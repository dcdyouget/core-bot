import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Match the extensionless relative imports resolved by Paseo's plugin bundler.
registerHooks({
  resolve(id, context, next) {
    return next(
      /^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts")
        ? id + ".ts"
        : id,
      context,
    );
  },
});
const { MessageChannel } = await import("../server/message-channel.ts");
const { createCoreBotTools } = await import("../server/bot-tools.ts");
const { BotSessionManager } = await import("../server/bot-session.ts");
const { HostRegistry } = await import("../server/host-registry.ts");
const { WorkerManager } = await import("../server/worker-manager.ts");
const { mainToolPolicy } = await import("../server/tool-policy.ts");

async function fixture(t, cleanup) {
  const dir = await mkdtemp(join(tmpdir(), "core-bot-test-"));
  t.after(async () => {
    await cleanup?.();
    await rm(dir, { recursive: true, force: true });
  });
  const sent = [];
  const changed = [];
  const messages = new MessageChannel(dir, (id) => changed.push(id));
  const paseo = {
    agents: {
      ref: (agentId) => ({
        send: async (text, options) => {
          sent.push({ agentId, text, options });
        },
      }),
    },
  };
  const tools = createCoreBotTools({ messages });
  async function run(agentId, name, params) {
    const tool = tools.find((t) => t.name === name);
    const result = await tool.execute(tool.input.parse(params), { agent: { id: agentId } });
    assert.ok(!result.isError, result.text);
    return JSON.parse(result.text);
  }
  return { dir, sent, changed, messages, paseo, run };
}

test("visible messages are scoped to the caller, editable in place and durable", async (t) => {
  const { dir, sent, changed, messages, paseo, run } = await fixture(t);
  const user = await messages.send(paseo, "a", "检查这个项目", {
    serverId: "s",
    projectId: "p",
    projectName: "project",
  });
  assert.equal(sent[0].options.activeTurnBehavior, "queue");
  assert.equal(sent[0].options.messageId, user.messageId);
  assert.equal(messages.scopeFor("a", user.messageId).projectId, "p");
  assert.equal(messages.scopeFor("b", user.messageId), undefined);
  messages.begin("a", "turn1");
  const { messageId } = await run("a", "corebot_send_message", { text: "开始" });
  await assert.rejects(messages.manage("a", user.messageId, "覆盖用户消息"));
  await assert.rejects(messages.manage("b", messageId, "跨会话编辑"));
  await run("a", "corebot_manage_message", { messageId, action: "edit", text: "完成" });
  const list = await run("a", "corebot_list_messages", {});
  assert.deepEqual(
    list.map((m) => m.text),
    ["检查这个项目", "完成"],
  );
  assert.equal(list[1].id, messageId);
  assert.deepEqual(changed, ["a", "a", "a"]);
  const tail = messages.page("a", undefined, 1);
  assert.equal(tail.hasEarlierMessages, true);
  assert.deepEqual(messages.page("a", tail.messages[0].id, 1), {
    messages: [list[0]],
    hasEarlierMessages: false,
  });
  assert.ok(!("turnId" in list[1]));
  assert.deepEqual(await run("b", "corebot_list_messages", {}), []);
  // The mock has no timeline. A second delivery would try to read it and fail.
  await messages.finish(paseo, "a", "turn1", { kind: "completed" });
  const reopened = new MessageChannel(dir, () => {});
  await reopened.load("a");
  await reopened.finish(paseo, "a", "turn1", { kind: "completed" });
  assert.deepEqual(reopened.list("a"), list);
  await run("a", "corebot_manage_message", { messageId, action: "recall" });
  assert.equal(messages.list("a").length, 1);
  await assert.rejects(messages.manage("a", messageId, "再编辑"));
});

test("failed sends restore the composer path without leaving phantom messages", async (t) => {
  const { messages, paseo } = await fixture(t);
  paseo.agents.ref = () => ({
    send: async () => {
      throw Error("offline");
    },
  });
  await assert.rejects(messages.send(paseo, "a", "test"), /offline/);
  assert.deepEqual(messages.list("a"), []);
});

test("only a final answer can be delivered as fallback, scoped to the finished turn", async (t) => {
  const { messages, paseo } = await fixture(t);
  const entries = [
    { turnId: "A", item: { type: "assistant_message", text: "我先看看" } },
    { turnId: "A", item: { type: "tool_call", name: "list" } },
    { turnId: "A", item: { type: "reasoning", text: "private" } },
    { turnId: "B", item: { type: "assistant_message", text: "结果" } },
    { turnId: "C", item: { type: "assistant_message", text: "下一轮" } },
  ];
  paseo.agents.ref = () => ({ timeline: { refetch: async () => ({ entries }) } });
  await messages.finish(paseo, "a", "A", { kind: "completed" });
  assert.deepEqual(messages.list("a"), []);
  messages.begin("a","B");
  await messages.write("a",()=>({role:"user",id:"b",turnId:"B",text:"问题",createdAt:new Date().toISOString(),delivery:"processing"}));
  await messages.finish(paseo, "a", "B", { kind: "completed" });
  messages.begin("a", "C");
  messages.markDelivered("a");
  await messages.finish(paseo, "a", "C", { kind: "completed" });
  assert.deepEqual(
    messages.list("a").map((m) => m.text),
    ["问题","结果"],
  );
  await messages.finish(paseo, "a", "D", { kind: "failed", error: { message: "断开" } });
  assert.equal(messages.list("a").at(-1).role, "bot"); // No source on D.
});

test("concurrent opens, legacy resets and reloads reuse the same primary and hidden workspace", async (t) => {
  const { dir, messages, paseo } = await fixture(t);
  const spaces = [],
    agents = [];
  function ref(workspace) {
    return {
      id: workspace.id,
      projectId: workspace.projectId,
      directory: dir,
      setMetadata: async (patch) => Object.assign(workspace.metadata, patch),
      agents: {
        create: async (input) => {
          assert.equal(input.background, true);
          assert.deepEqual(input.config.toolPolicy, mainToolPolicy);
          assert.equal(input.config.modeId, undefined);
          const agent = {
            ...input,
            id: "a" + agents.length,
            workspaceId: workspace.id,
            status: "idle",
            provider: input.config.provider,
            createdAt: new Date().toISOString(),
            cwd: dir,
          };
          agents.push(agent);
          return { refresh: async () => ({ agent }) };
        },
      },
    };
  }
  paseo.projects = { list: async () => ({ projects: [{ projectId: "p", projectRootPath: dir }] }) };
  paseo.workspaces = {
    list: async ({ filter }) => {
      assert.equal(filter.includeBackground, true);
      return { entries: spaces, pageInfo: {} };
    },
    ref: (workspace) => ref(workspace),
    create: async (input) => {
      assert.equal(input.title, "Core Bot Workspace");
      assert.equal(input.background, true);
      assert.deepEqual(input.source, { kind: "managed_directory" });
      assert.equal(input.metadata["coreBot.managed"], true);
      const workspace = {
        ...input,
        id: "workspace",
        projectId: null,
        name: input.title,
        workspaceDirectory: dir,
      };
      spaces.push(workspace);
      return ref(workspace);
    },
  };
  paseo.agents.list = async ({ filter }) => {
    assert.equal(filter.includeBackground, true);
    return { entries: agents.map((agent) => ({ agent })), pageInfo: {} };
  };
  const create = () =>
    new BotSessionManager({ paseo, messages, eventStore: { getBotWorkspacePath: () => dir },
      hostRegistry:{getSelf:()=>({serverId:"mini"}),fetchProvidersForHost:async()=>[{provider:"test",model:"available",id:"test/available"}]} });
  const manager = create();
  const settings = { defaultBotProvider: "test/available" };
  const [a, b] = await Promise.all([
    manager.ensureMainSession(settings),
    manager.ensureMainSession(settings),
  ]);
  assert.equal(a.agentId, "a0");
  assert.equal(b.agentId, a.agentId);
  const fresh = await manager.ensureMainSession(settings, { forceNew: true });
  assert.equal(fresh.agentId, "a0");
  assert.equal((await manager.ensureMainSession(settings, { selectId: "manual" })).agentId, "a0");
  assert.equal((await create().ensureMainSession(settings)).agentId, "a0");
  assert.equal(spaces.length, 1);
  assert.equal(agents.length, 1);
});

test("a new primary never consumes legacy results without explicit adoption", async (t) => {
  const { paseo, sent } = await fixture(t);
  const task = {
    id: "task1",
    botAgentId: "original",
    originServerId: "host",
    workerAgentId: "child",
    status: "running",
    steps: [],
  };
  const store = {
    getTask: () => task,
    getProjection: () => ({ decisions: [] }),
    updateTask: async (_, patch) => Object.assign(task, patch),
  };
  const workers = new WorkerManager({
    eventStore: store,
    localPaseo: paseo,
    hostRegistry: { getSelf: () => ({ serverId: "host" }) },
    botSession: { getState: () => ({ agentId: "new" }) },
    getSettings: () => ({ autoNotifyOnFinish: false }),
  });
  const targetApi = {
    agents: {
      ref: () => ({
        current: () => null,
        timeline: {
          refetch: async () => ({ entries: [{ item: { type: "assistant_message", text: "done" } }] }),
        },
      }),
    },
  };
  const finish = () => workers.handleWorkerTurnSettled("task1", targetApi, "child");
  await Promise.all([finish(), finish()]);
  await finish();
  assert.equal(sent.length, 0);
  assert.equal(task.botAgentId, "original");

});

test("explicit targets win over the default and private bot paths are excluded", async () => {
  const projects = ["C:\\Users\\demo\\.paseo\\core-bot\\Core Bot Workspace", "/a", "/b"];
  const api = {
    hosts: { list: async () => ({ self: { serverId: "s", label: "local" }, hosts: [] }) },
    projects: {
      list: async () => ({
        projects: projects.map((projectRootPath, i) => ({
          projectId: String(i),
          projectDisplayName: String(i),
          projectRootPath,
        })),
      }),
    },
    providers: { snapshot: async () => ({ entries: [] }) },
  };
  const hosts = new HostRegistry(api);
  await hosts.refreshAll();
  assert.equal(hosts.getProjects().length, 2);
  const scopeHint = { serverId: "s", projectId: "1", projectPath: "/a" };
  assert.equal(hosts.resolveTarget({ scopeHint }).project.rootPath, "/a");
  assert.equal(hosts.resolveTarget({ scopeHint, projectQuery: "2" }).project.rootPath, "/b");
  assert.equal(hosts.resolveTarget({ scopeHint, hostQuery: "offline" }).kind, "not_found");
});

test("working indicator stops in the same update as a reply, before the provider finishes", async (t) => {
  const { dir, paseo } = await fixture(t);
  const states = [];
  const channel = new MessageChannel(dir, (agentId) => {
    states.push({
      agentId,
      waiting: channel.awaitingReply(agentId),
      text: channel.list(agentId).at(-1)?.text,
    });
  });
  assert.equal(channel.awaitingReply(null), false);
  channel.begin("a", "turn-1");
  channel.begin("b", "turn-1");
  assert.equal(channel.awaitingReply("a"), true);
  const message = await channel.publish("a", "第一条");
  assert.deepEqual(states[0], { agentId: "a", waiting: false, text: "第一条" });
  assert.equal(channel.awaitingReply("b"), true);
  const restored = new MessageChannel(dir, () => {});
  await restored.load("a");
  restored.restoreTurn("a", "turn-1");
  assert.equal(restored.awaitingReply("a"), false);
  await channel.finish(paseo, "a", "turn-1", { kind: "completed" });
  channel.begin("a", "turn-2");
  assert.equal(channel.awaitingReply("a"), true);
  await channel.manage("a", message.id, "已完成");
  assert.deepEqual(states.at(-1), { agentId: "a", waiting: false, text: "已完成" });
  channel.markDelivered("b");
  assert.equal(states.at(-1).waiting, false);
  assert.equal(channel.awaitingReply("b"), false);
});

test("waiting state is cleared on cancellation, error and normal completion without a message tool", async (t) => {
  const { paseo, messages } = await fixture(t);
  paseo.agents.ref = () => ({ timeline: { refetch: async () => ({ entries: [] }) } });
  for (const outcome of [
    { kind: "canceled" },
    { kind: "failed", error: { message: "failed" } },
    { kind: "completed" },
  ]) {
    messages.begin("bot", null);
    assert.equal(messages.awaitingReply("bot"), true);
    await messages.finish(paseo, "bot", null, outcome);
    assert.equal(messages.awaitingReply("bot"), false);
  }
});

test("the main policy only trusts this plugin's exact Paseo chat and query identities", async () => {
  const approvals = [];
  const policy = mainToolPolicy;
  assert.equal(policy.unmatched, "ask");
  assert.deepEqual(
    policy.preapproved,
    [
      "corebot_list_targets",
      "corebot_list_tasks",
      "corebot_inspect_worker",
      "corebot_list_messages",
      "corebot_search_memory",
      "corebot_send_message",
      "corebot_manage_message",
      "list_agent_subscriptions",
    ].map((tool) => ({ kind: "mcp", server: "paseo", tool })),
  );
  const manager = new BotSessionManager({
    eventStore: { getBotWorkspacePath: () => "/project" },
    paseo: {
      workspaces: {
        ref: (id) => ({
          refresh: async () => ({
            background: true,
            workspaceDirectory: "/project",
            metadata: { "coreBot.workspace": id, "coreBot.activeSession": "bot" },
          }),
        }),
      },
      agents: {
        ref: (id) => ({ respondToPermission: async (request) => approvals.push({ id, ...request }) }),
      },
    },
  });
  const agent = {
    id: "bot",
    workspaceId: "main",
    background: true,
    metadata: { "coreBot.role": "main" },
  };
  const request = {
    id: "request",
    kind: "tool",
    mcp: { server: "paseo", tool: "corebot_list_targets" },
    description: 'Allow the paseo MCP server to run tool "corebot_list_targets"?',
    actions: [
      { id: "mcp_persist_always", behavior: "allow" },
      { id: "allow_once", behavior: "allow" },
    ],
  };
  const approve = (patch = {}, override = {}) =>
    manager.approveMainTool({ ...agent, ...override }, { ...request, ...patch });
  assert.deepEqual(await Promise.all([approve(), approve()]), [true, true]);
  assert.deepEqual(approvals, [
    { id: "bot", requestId: "request", response: { behavior: "allow", selectedActionId: "allow_once" } },
  ]);
  for (const patch of [
    { kind: "question" },
    { mcp: undefined },
    { mcp: { server: "other", tool: "corebot_list_targets" } },
    ...[
      "shell",
      "create_workspace",
      "corebot_list_targets_extra",
      "corebot_dispatch_worker",
      "corebot_send_to_worker",
      "corebot_save_memory",
    ].map((tool) => ({ mcp: { server: "paseo", tool } })),
    { actions: [{ id: "deny", behavior: "deny" }] },
  ])
    assert.equal(await approve(patch), false);
  for (const other of [
    { metadata: { "coreBot.role": "worker" } },
    { background: false },
    { workspaceId: "unrelated" },
    { id: "superseded" },
    { workspaceId: null },
  ]) {
    assert.equal(await approve({}, other), false);
  }
  assert.equal(approvals.length, 1);
  const lookup = { server: "paseo", tool: "corebot_search_memory" };
  assert.equal(await approve({ mcp: lookup }), true);
  assert.equal(await approve({ mcp: { ...lookup, server: "other" } }), false);
  assert.equal(await approve({ mcp: lookup }, { metadata: { "coreBot.role": "worker" } }), false);
  for (const tool of ["corebot_save_digest", "corebot_forget_memory", "corebot_compact_memory"])
    assert.equal(await approve({ mcp: { ...lookup, tool } }), false);
  assert.equal(approvals.length, 2);
});

test("a new router cannot register its private directory as a project", async (t) => {
  const { dir, paseo, messages } = await fixture(t);
  t.mock.method(console, "error", () => {});
  paseo.projects = { list: async () => ({ projects: [] }) };
  const created = [];
  paseo.workspaces = {
    list: async () => ({ entries: [], pageInfo: {} }),
    create: async ({ source }) => {
      created.push(source);
      throw new Error("storage offline");
    },
  };
  const manager = new BotSessionManager({
    paseo,
    messages,
    eventStore: { getBotWorkspacePath: () => dir },
  });
  const state = await manager.ensureMainSession({ defaultBotProvider: "test" });
  assert.match(state.initError, /storage offline/);
  assert.deepEqual(created, [{ kind: "managed_directory" }]);
});

function dispatchFixture(defaultWorkerProvider = "codex") {
  const root = "/registered/econtrol-v1.34.0";
  const projects = [
    { projectId: "p1", projectDisplayName: "E 控制台", projectRootPath: root, projectKind: "non_git" },
  ];
  const calls = { opened: 0, created: [], sessions: [], tasks: [] };
  const handle = (id, projectId) => ({
    id,
    projectId,
    agents: {
      create: async (input) => {
        calls.sessions.push({ id, config: input.config });
        return { id: "worker" };
      },
    },
  });
  const api = {
    hosts: { list: async () => ({ self: { serverId: "local-id", label: "Mac" }, hosts: [] }) },
    agents: {ref: id=>({refresh:async()=>({agent:{id,provider:"codex",currentModeId:"full-access"}})})},
    projects: { list: async () => ({ projects }) },
    providers: {
      snapshot: async () => ({ entries: ["codex","other","pi"].map(provider=>({provider,enabled:true,status:"ready",models:provider==="pi"?[]:[{id:provider==="codex"?"gpt-5.4":"model"}]})) }),
      listModes: async () => ({ modes: [{ id: "auto" }, { id: "full-access" }] }),
    },
    workspaces: {
      open: async () => {
        calls.opened++;
        throw Error("must never open an arbitrary directory");
      },
      list: async () => ({ entries: [], pageInfo: {} }),
      ref: (w) => handle(w.id, w.projectId),
      create: async ({ source }) => {
        calls.created.push(source);
        return handle("new", source.projectId);
      },
    },
  };
  const registry = new HostRegistry(api);
  const manager = new WorkerManager({
    hostRegistry: registry,
    localPaseo:api,
    botSession: { getState: () => ({ agentId: "main" }) },
    eventStore: {
      getTask:id=>calls.tasks.find(t=>t.id===id),
      createTask: async (task) => calls.tasks.push(task),
      updateTask: async (id, patch) =>
        Object.assign(
          calls.tasks.find((t) => t.id === id),
          patch,
        ),
    },
    getSettings: () => ({
      defaultPresetId: "implement",
      defaultWorkerProvider,
      workspaceMode: "directory",
    }),
  });
  manager.startTracking = async () => {};
  const dispatch = (opts = {}) =>
    manager.dispatchWorker({ title: "实现需求", mandate: "实现获准的修改", ...opts });
  return { api, registry, calls, dispatch, projects, root, manager };
}

test("new workers use full access even when a profile would ask for every command", async () => {
  const { api, registry, dispatch, calls } = dispatchFixture();
  const profile = {
    id: "dev", provider: "codex", model: "gpt-5.4", modeId: "auto",
    thinkingOptionId: "high", options: { fast_mode: true }, systemPrompt: "Keep changes focused.",
  };
  api.config = { get: async () => ({ config: { daemon: { agentProfiles: [profile] } } }) };
  await registry.refreshAll();
  assert.ok((await dispatch({ projectId: "p1", profileId: "dev" })).ok);
  const { config } = calls.sessions[0];
  assert.equal(config.provider, "codex/gpt-5.4");
  assert.equal(config.modeId, "full-access");
  assert.equal(config.thinkingOptionId, "high");
  assert.deepEqual(config.options, profile.options);
  assert.match(config.systemPrompt, /Keep changes focused/);
  assert.equal(profile.modeId, "auto");
});

test("automatic remote dispatch resolves full access on the destination before starting work", async (t) => {
  const { api, registry, calls, dispatch } = dispatchFixture("");
  t.after(() => registry.dispose());
  const { windows, project, remote, directory } = connectedFixture(t);
  directory.hosts.push(windows);
  api.hosts = { list: async () => directory, client: async () => remote };
  api.providers.listModes = async () => assert.fail("queried the dispatching host");
  remote.workspaces = api.workspaces;
  remote.providers = {
    snapshot: async () => ({
      entries: [{ enabled: true, status: "ready", provider: "antigravity", models: [{ id: "gemini" }] }],
    }),
    listModes: async (provider, { cwd }) => {
      assert.equal(provider, "antigravity");
      assert.equal(cwd, project.projectRootPath);
      assert.equal(calls.created.length, 0);
      return { modes: [
        { id: "auto", permissionTier: "dangerous", isUnattended: false },
        { id: "full-access", permissionTier: "dangerous", isUnattended: true },
      ] };
    },
  };
  const result = await dispatch({ hostQuery: windows.serverId, projectId: project.projectId });
  assert.equal(result.ok, true);
  assert.equal(calls.sessions[0].config.provider, "antigravity/gemini");
  assert.equal(calls.sessions[0].config.modeId, "full-access");
});

test("only equivalent unattended modes qualify and Pi receives no mode ID", async () => {
  const { api, registry, dispatch, calls } = dispatchFixture();
  await registry.refreshAll();
  api.providers.listModes = async () => ({ modes: [
    { id: "auto", permissionTier: "dangerous", isUnattended: false },
    { id: "unattended-read", permissionTier: "safe", isUnattended: true },
    { id: "unrestricted", permissionTier: "dangerous", isUnattended: true },
  ] });
  assert.ok((await dispatch({ projectId: "p1", provider: "other/model" })).ok);
  assert.equal(calls.sessions[0].config.modeId, "unrestricted");
  api.providers.listModes = async () => ({ modes: [] });
  assert.ok((await dispatch({ projectId: "p1", provider: "pi" })).ok);
  assert.equal("modeId" in calls.sessions[1].config, false);
});

test("an unavailable full access mode stops dispatch before creating a worktree", async () => {
  const { api, registry, dispatch, calls } = dispatchFixture();
  await registry.refreshAll();
  for (const response of [{ modes: [{ id: "auto" }] }, { modes: [] }, { error: "offline" }]) {
    api.providers.listModes = async () => response;
    const result = await dispatch({ projectId: "p1", workspaceMode: "worktree" });
    assert.equal(result.ok, false);
    assert.match(result.error, /完全访问|offline/);
    assert.equal(calls.tasks.at(-1).status, "blocked");
  }
  assert.deepEqual(calls.created, []);
  assert.deepEqual(calls.sessions, []);
});

test("E CONTROL resolves through the registry and reuses a matching root workspace on a later page", async () => {
  const { api, registry, calls, dispatch, root } = dispatchFixture();
  await registry.refreshAll();
  const workspace = {
    id: "existing",
    projectId: "p1",
    workspaceKind: "directory",
    workspaceDirectory: root,
  };
  api.workspaces.list = async ({ filter, page }) => {
    assert.deepEqual(filter, { projectId: "p1" });
    return page.cursor
      ? { entries: [workspace], pageInfo: {} }
      : {
          entries: [
            { ...workspace, id: "other", projectId: "p2" },
            { ...workspace, id: "background", background: true },
            { ...workspace, id: "wrong-directory", workspaceDirectory: root + "/sub" },
            { ...workspace, id: "tree", workspaceKind: "worktree" },
          ],
          pageInfo: { nextCursor: "2" },
        };
  };
  const result = await dispatch({ projectQuery: "E CONTROL" });
  assert.equal(result.ok, true);
  assert.equal(result.task.projectId, "p1");
  assert.equal(result.task.workspaceId, "existing");
  assert.equal(calls.sessions.length, 1);
  assert.equal(calls.sessions[0].config.toolPolicy, undefined);
  assert.equal(calls.sessions[0].config.modeId, "full-access");
  assert.equal(calls.opened, 0);
  assert.deepEqual(calls.created, []);
});

test("missing, ambiguous, removed or contradictory targets never open a workspace or start work", async () => {
  const { registry, projects, calls, dispatch, root } = dispatchFixture();
  await registry.refreshAll();
  for (const opts of [
    {},
    { projectPath: "/unregistered" },
    { projectPath: root + "/sub", projectId: "p1" },
    { projectId: "wrong", projectQuery: "econtrol" },
    { projectQuery: "registered" },
    { projectPath: root, hostQuery: "unknown" },
    { projectPath: root, projectQuery: "wrong" },
    { projectPath: "/unregistered", workspaceMode: "worktree" },
  ])
    assert.equal((await dispatch(opts)).ok, false);
  projects.push({ projectId: "p2", projectDisplayName: "econtrol-v2", projectRootPath: "/second" });
  const result = await dispatch({ projectQuery: "econtrol" });
  assert.equal(result.ambiguousCandidates.length, 2);
  projects.splice(0, 1);
  assert.equal((await dispatch({ projectId: "p1" })).ok, false);
  assert.deepEqual(calls, { opened: 0, created: [], sessions: [], tasks: [] });
});

test("a new directory or worktree always has a registered owner and an authoritative path", async () => {
  const { registry, dispatch, root, calls } = dispatchFixture();
  await registry.refreshAll();
  assert.equal((await dispatch({ projectId: "p1" })).ok, true);
  assert.equal(
    (await dispatch({ projectPath: root + "/", workspaceMode: "worktree", branchName: "feature" })).ok,
    true,
  );
  assert.deepEqual(calls.created, [
    { kind: "directory", projectId: "p1", path: root },
    { kind: "worktree", projectId: "p1", cwd: root, branchName: "feature", action: "branch-off" },
  ]);
  assert.deepEqual(calls.sessions.map((s) => s.config.modeId), ["full-access", "full-access"]);
  assert.equal(calls.opened, 0);
});

test("failed workspace listing or inconsistent ownership does not start a worker", async () => {
  const { registry, api, calls, dispatch } = dispatchFixture();
  await registry.refreshAll();
  api.workspaces.list = async () => {
    throw Error("offline");
  };
  assert.equal((await dispatch({ projectId: "p1" })).ok, false);
  assert.deepEqual(calls.created, []);
  api.workspaces.list = async () => ({ entries: [], pageInfo: {} });
  api.workspaces.create = async () => ({
    projectId: "other",
    agents: { create: async () => calls.sessions.push("wrong") },
  });
  const result = await dispatch({ projectId: "p1" });
  assert.equal(result.ok, false);
  assert.match(result.error, /所属项目/);
  assert.equal(calls.opened, 0);
  assert.deepEqual(calls.sessions, []);
});

test("concurrent tasks share workspace creation and a mid-lookup project removal stops creation", async () => {
  const { registry, dispatch, calls, api, projects } = dispatchFixture();
  await registry.refreshAll();
  const results = await Promise.all([dispatch({ projectId: "p1" }), dispatch({ projectId: "p1" })]);
  assert.ok(results.every((result) => result.ok));
  assert.equal(calls.created.length, 1);
  assert.equal(calls.sessions.length, 2);
  api.workspaces.list = async () => {
    projects.length = 0;
    return { entries: [], pageInfo: {} };
  };
  assert.equal((await dispatch({ projectId: "p1" })).ok, false);
  assert.equal(calls.created.length, 1);
  assert.equal(calls.sessions.length, 2);
});

test("the installed permission hook skips cards only after a matching request succeeds", async (t) => {
  const { default: contribute } = await import("../index.server.ts");
  const { dir } = await fixture(t,()=>stop());
  t.mock.method(os, "homedir", () => dir);
  const cards = [],
    answers = [],
    hooks = {};
  const stop = contribute({
    addHook(name, handle) {
      hooks[name] = handle;
      return () => {};
    },
    handle() {},
    registerSettings() {
      return {
        read: async () => ({
          status: "ready",
          values: { dataDir: dir, botWorkspacePath: dir, autoNotifyOnDecision: false },
        }),
        subscribe: () => () => {},
      };
    },
  });

  const paseo = {
    hosts: {
      list: async () => ({ self: { serverId: "test", label: "Test" }, hosts: [] }),
      observe: () => ({ subscribe() {}, release: async () => {} }),
    },
    providers: { snapshot: async () => ({ entries: [] }) },
    projects: { list: async () => ({ projects: [] }) },
    workspaces: {},
    agents: {
      subscribe: () => () => {},
      ref: () => ({
        respondToPermission: async (answer) => {
          if (answer.requestId === "offline") throw Error("connection lost");
          answers.push(answer);
        },
        timeline: { append: async (item) => cards.push(item) },
      }),
    },
  };
  const agent = { id: "main", workspaceId: "w", metadata: { "coreBot.role": "main" }, background: true };
  t.mock.method(BotSessionManager.prototype, "restoreExisting", async function () {
    this.state = { ...this.state, agentId: agent.id, workspaceId: agent.workspaceId };
  });
  const request = {
    id: "query",
    kind: "tool",
    provider: "codex",
    name: "paseo.corebot_list_targets",
    mcp: { server: "paseo", tool: "corebot_list_targets" },
    title: "MCP approval: paseo",
    description: 'Allow the paseo MCP server to run tool "corebot_list_targets"?',
    actions: [{ id: "allow_once", label: "Allow once", behavior: "allow" }],
  };
  const run = (changes) =>
    hooks["agent.permission.before"]({ agent, request: { ...request, ...changes } }, { paseo });
  await run({});
  assert.equal(answers.length, 1);
  assert.equal(cards.length, 0);
  await run({ id: "other", mcp: { server: "different", tool: "corebot_list_targets" } });
  assert.equal(cards.length, 1);
  t.mock.method(console, "warn", () => {});
  await run({ id: "offline" });
  assert.equal(cards.length, 2);
  assert.equal(answers.length, 1);
});

test("Windows paths match the registered root only and the host's original spelling wins", async () => {
  const { registry, dispatch, calls, projects } = dispatchFixture();
  projects[0].projectRootPath = "D:\\Vanke\\econtrol-v1.34.0";
  await registry.refreshAll();
  assert.equal((await dispatch({ projectPath: "d:/vanke/econtrol-v1.34.0/" })).ok, true);
  assert.equal(calls.created[0].path, projects[0].projectRootPath);
  assert.equal((await dispatch({ projectPath: "D:/Vanke/econtrol-v1.34.0/web" })).ok, false);
  assert.equal(calls.created.length, 1);
});

function workerFixture(t) {
  const task = {
    id: "task",
    originServerId: "mac",
    targetServerId: "remote",
    botAgentId: "old",controllerId:"primary",
    workspaceId: "workspace",
    workerAgentId: "child",
    workerStatus: "running",
    status: "running",
    steps: [],
  };
  const agent = {
    id: "child",provider:"codex",currentModeId:"full-access",
    workspaceId: "workspace",
    status: "running",
    metadata: { "coreBot.role": "worker", "coreBot.taskId": "task" },
    labels: { "paseo.parent-agent-id": "old", "paseo.parent-server-id": "mac" },
  };
  const calls = [],
    reports = [];
  let onAgent, onTimeline;
  const ref = {
    current: () => agent,
    refresh: async () => ({ agent: { ...agent } }),
    subscribe: (fn) => {
      calls.push("subscribe");
      onAgent = fn;
      return () => calls.push("unsubscribe");
    },
    send: async () => calls.push("send"),
    archive: async () => calls.push("archive"),
    respondToPermission: async () => calls.push("permission"),
    timeline: {
      subscribe: (fn) => {
        calls.push("timeline");
        onTimeline = fn;
        return { release: async () => calls.push("release") };
      },
      refetch: async () => {
        calls.push("read");
        return { entries: [{ item: { type: "assistant_message", text: "ok" } }] };
      },
    },
  };
  const api = {
    hosts:{list:async()=>({self:{serverId:"remote"}})},
    providers:{listModes:async()=>({modes:[{id:"full-access"}]})},
    agents: {
      ref: (id) => {
        assert.equal(id, "child");
        return ref;
      },
    },
  };
  const hostRegistry = {
    getSelf: () => ({ serverId: "mac" }),
    getClient: async (id) => {
      assert.equal(id, "remote");
      return api;
    },
  };
  const eventStore = {
    getTask: (id) => (id === task.id ? task : undefined),
    getProjection: () => ({ tasks: [task], decisions: [] }),
    updateTask: async (id, patch) => Object.assign(task, patch),
  };
  const manager = new WorkerManager({
    hostRegistry,
    eventStore,
    botSession: { getState: () => ({ agentId: "primary" }),messages:{savePrompt:async()=>{},hasMessage:()=>false} },
    localPaseo: {
      agents: { ref: (id) => ({refresh:async()=>({agent:{id,provider:"codex",currentModeId:"full-access"}}), send: async (text, options) => reports.push({ id, text, options }) }) },
    },
    decisionRouter: {
      createFromPermissionRequest: async () => calls.push("decision"),
      publishDecisionCard: async () => calls.push("card"),
    },
    getSettings: () => ({ autoNotifyOnFinish: false }),
  });
  t.after(() => manager.dispose());
  return {
    manager,
    api,
    task,
    agent,
    calls,
    hostRegistry,
    eventStore,
    reports,
    emit: (event) => onTimeline({ event }),
    update: (patch) => onAgent({ kind: "upsert", agent: { ...agent, ...patch } }),
  };
}

test("manual, moved, relabeled and foreign sessions cannot be read, tracked, messaged, archived or approved", async (t) => {
  const { DecisionRouter } = await import("../server/decision-router.ts");
  for (const patch of [
    { metadata: {}, labels: {} },
    { metadata: { "coreBot.role": "worker", "coreBot.taskId": "other" } },
    { id: "someone-else" },
    { workspaceId: "another-workspace" },
    { labels: { "paseo.parent-agent-id": "manual" } },
    { labels: { "paseo.parent-server-id": "win" } },
  ]) {
    const { manager, task, agent, calls, eventStore, hostRegistry } = workerFixture(t);
    Object.assign(agent, patch);
    assert.equal((await manager.inspectWorker(task.id)).ok, false);
    for (const action of ["archive", "cancel", "send"])
      assert.equal(
        (await manager.followupWorker({ action, message: "test", taskId: task.id })).ok,
        false,
      );
    const decision = {
      id: "d",
      taskId: task.id,
      originServerId: "mac",
      workerAgentId: "child",
      targetServerId: "remote",
      sourceType: "permission",
      permissionRequestId: "simulated",
      options: [{ id: "allow" }],
      status: "pending",
    };
    eventStore.getDecision = () => decision;
    const router = new DecisionRouter({ eventStore, hostRegistry });
    assert.equal((await router.resolveDecision({ decisionId: "d", optionId: "allow" })).ok, false);
    await manager.startTracking(task);
    assert.equal(task.workerStatus, "unverified");
    assert.deepEqual(calls, []);
  }
});

test("remote worker subscriptions are unique, replay steps, skip queued turn breaks and release on completion", async (t) => {
  const { manager, task, calls, api, emit, update, reports } = workerFixture(t);
  await Promise.all([
    manager.startTracking(task),
    manager.startTracking(task),
    manager.recoverActiveWatchers(),
  ]);
  assert.deepEqual(calls, ["subscribe", "timeline"]);
  emit({ type: "timeline", item: { type: "todo", items: [{ text: "验收", status: "in_progress" }] } });
  assert.equal(task.steps[0].title, "验收");
  emit({ type: "turn_completed", nextTurnPending: true });
  assert.equal(task.status, "running");
  emit({ type: "turn_completed" });
  update({ status: "idle" });
  await manager.handleWorkerTurnSettled(task.id, api, "child");
  await new Promise((r) => setImmediate(r));
  assert.equal(task.status, "completed");
  assert.deepEqual(calls, ["subscribe", "timeline", "read", "unsubscribe", "release"]);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, "primary");
  emit({ type: "permission_requested", request: {} });
  assert.ok(!calls.includes("decision"));
  assert.ok((await manager.followupWorker({ taskId: task.id, action: "send", message: "再检查" })).ok);
  await new Promise((r) => setImmediate(r));
  assert.equal(task.status, "running");
  assert.equal(calls.filter((x) => x === "subscribe").length, 2);
  emit({ type: "turn_canceled" });
  await new Promise((r) => setImmediate(r));
  assert.equal(task.status, "canceled");
  assert.equal(reports.length, 1);
});

test("host reconnect replaces the prior remote watch and only one failure is reported", async (t) => {
  const { manager, task, calls, emit, reports } = workerFixture(t);
  await manager.startTracking(task);
  await manager.recoverActiveWatchers(true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, ["subscribe", "timeline", "unsubscribe", "release", "subscribe", "timeline"]);
  emit({ type: "turn_failed", error: "simulated" });
  emit({ type: "turn_failed", error: "duplicate" });
  await new Promise((r) => setImmediate(r));
  assert.equal(task.lastError, "simulated");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, "primary");
});

test("a worker losing its binding closes only its own cards, with no permission response", async (t) => {
  const { manager, eventStore, task, calls, update, emit } = workerFixture(t);
  const d = { id: "pending", status: "pending", taskId: task.id };
  const decisions = [d, { ...d, id: "other", taskId: "other" }];
  eventStore.getProjection = () => ({ tasks: [task], decisions });
  eventStore.resolveDecision = async (id, status) =>
    Object.assign(
      decisions.find((d) => d.id === id),
      { status },
    );
  await manager.startTracking(task);
  update({ metadata: {} });
  await new Promise((r) => setImmediate(r));
  emit({ type: "permission_requested", request: {} });
  assert.equal(task.workerStatus, "unverified");
  assert.deepEqual(
    decisions.map((d) => d.status),
    ["dismissed", "pending"],
  );
  assert.deepEqual(calls, ["subscribe", "timeline", "unsubscribe", "release", "card"]);
});

test("idle between queued turns cannot trigger a premature result, even through the hook", async (t) => {
  const { manager, api, task, agent, update, reports } = workerFixture(t);
  agent.nextTurnPending = true;
  await manager.startTracking(task);
  update({ status: "idle" });
  await manager.handleWorkerTurnSettled(task.id, api, agent.id);
  assert.equal(reports.length, 0);
  assert.equal(task.status, "running");
  agent.nextTurnPending = false;
  update({ status: "running" });
  update({ status: "idle" });
  await new Promise((r) => setImmediate(r));
  assert.equal(reports.length, 1);
});

test("a completed fast worker can be recovered without observing the initial running transition", async (t) => {
  const { manager, task, agent, reports } = workerFixture(t);
  agent.lastUserMessageAt = new Date().toISOString();
  task.workerStatus = agent.status = "idle";
  await manager.startTracking(task);
  assert.equal(task.status, "completed");
  assert.equal(reports.length, 1);
});

function connectedFixture(t) {
  const directory = { self: { serverId: "mini", label: "Mac mini" }, hosts: [] };
  const windows = {
    serverId: "desktop",
    label: "office",
    registrationId: "win-id",
    status: "online",
    metadata: { os: "windows" },
  };
  const offline = { serverId: null, registrationId: "air-id", label: "Air", status: "offline" };
  const project = {
    projectDisplayName: "econtrol",
    projectId: "remote-id",
    projectRootPath: "C:\\Projects\\econtrol",
    projectKind: "git",
  };
  const localProjects = [];
  const remote = { hosts:{list:async()=>({self:windows})},projects: { list: async () => ({ projects: [project] }) }, dispose: async () => {} };
  let reads = 0;
  const local = {
    hosts: {
      list: async () => directory,
      client: async (id) => {
        assert.equal(id, "desktop");
        reads++;
        return remote;
      },
    },
    projects: { list: async () => ({ projects: localProjects }) },
    providers: { snapshot: async () => ({ entries: [] }) },
  };
  const registry = new HostRegistry(local);
  t.after(() => registry.dispose());
  const tool = createCoreBotTools({ hostRegistry: registry }).find(
    (tool) => tool.name === "corebot_list_targets",
  );
  const search = async (projectQuery, refresh = true) =>
    JSON.parse((await tool.execute(tool.input.parse({ projectQuery, refresh }), {})).text);
  return {
    directory,
    windows,
    offline,
    project,
    localProjects,
    remote,
    local,
    registry,
    search,
    reads: () => reads,
  };
}

test("cross-host lookup refreshes saved hosts, finds Windows E CONTROL and reports a never-connected host", async (t) => {
  const { directory, windows, offline, project, search, registry, reads } = connectedFixture(t);
  const before = await search("E CONTROL");
  assert.equal(before.match, "not_found");
  assert.deepEqual(before.coverage, { searched: ["Mac mini"], unavailable: [] });
  directory.hosts.push(windows, offline);
  const found = await search("E CONTROL");
  assert.equal(found.match, "matched");
  assert.deepEqual(
    found.projects.map((p) => [p.serverId, p.projectId, p.rootPath]),
    [["desktop", "remote-id", project.projectRootPath]],
  );
  assert.deepEqual(found.coverage.searched, ["Mac mini", "office"]);
  assert.deepEqual(found.coverage.unavailable, [{ label: "Air", reason: "离线" }]);
  assert.equal(
    registry.resolveTarget({ hostQuery: "Windows", projectQuery: "e_control" }).project.serverId,
    "desktop",
  );
  assert.equal(registry.resolveTarget({ hostQuery: "Air", projectQuery: "econtrol" }).kind, "not_found");
  assert.equal(reads(), 1);
});

test("duplicate project names across hosts need an explicit target and disconnected hosts never use a cached route", async (t) => {
  const { directory, windows, localProjects, project, search, registry } = connectedFixture(t);
  directory.hosts.push(windows);
  localProjects.push({ ...project, projectRootPath: "/work/econtrol", projectId: "on-mac" });
  const all = await search("econtrol");
  assert.equal(all.match, "ambiguous");
  assert.equal(all.projects.length, 2);
  assert.equal(
    registry.resolveTarget({ hostQuery: "desktop", projectId: "remote-id" }).project.serverId,
    "desktop",
  );
  windows.status = "offline";
  const after = await search("econtrol");
  assert.equal(after.projects.length, 1);
  assert.equal(after.projects[0].serverId, "mini");
  assert.equal(after.coverage.unavailable[0].reason, "离线");
  assert.equal(
    registry.resolveTarget({ hostQuery: "office", projectQuery: "econtrol" }).kind,
    "not_found",
  );
});

test("failed project lists are distinct from an empty project registry and can recover", async (t) => {
  t.mock.method(console, "error", () => {});
  const { directory, windows, remote, search, reads } = connectedFixture(t);
  directory.hosts.push(windows);
  t.mock.method(
    remote.projects,
    "list",
    async () => {
      throw Error("disconnected");
    },
    { times: 1 },
  );
  const first = await search("econtrol");
  assert.equal(first.match, "not_found");
  assert.deepEqual(first.coverage.searched, ["Mac mini"]);
  assert.equal(first.coverage.unavailable[0].reason, "项目读取失败");
  const second = await search("econtrol");
  assert.equal(second.match, "matched");
  assert.deepEqual(second.coverage.unavailable, []);
  assert.equal(reads(), 2);
});

test("losing access to the host directory cannot silently dispatch using stale targets", async (t) => {
  const { local, directory, windows, search } = connectedFixture(t);
  directory.hosts.push(windows);
  await search("econtrol");
  t.mock.method(console, "warn", () => {});
  local.hosts.list = async () => {
    throw Error("access denied");
  };
  const result = await search("econtrol");
  assert.equal(result.match, "not_found");
  assert.match(result.coverage.note, /主机目录刷新失败/);
  assert.deepEqual(result.coverage.searched, ["Mac mini"]);
});

test("a named search cannot reuse a local-only cache after a Windows host connects", async (t) => {
  const { directory, windows, search } = connectedFixture(t);
  assert.equal((await search("E CONTROL")).match, "not_found");
  directory.hosts.push(windows);
  const found = await search("E CONTROL", false);
  assert.equal(found.match, "matched");
  assert.equal(found.projects[0].serverId, "desktop");
});

test("remote project updates refresh the panel automatically and disconnect releases the subscription", async (t) => {
  const { directory, windows, remote, registry } = connectedFixture(t);
  directory.hosts.push(windows);
  const listeners = new Set();
  remote.projects.subscribe = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  await registry.refreshTargets();
  await registry.refreshTargets();
  assert.equal(listeners.size, 1);
  assert.equal(registry.getProjects().length, 1);
  remote.projects.list = async () => ({ projects: [] });
  const updated = new Promise((resolve) => {
    const stop = registry.onChange(() => {
      stop();
      resolve();
    });
  });
  for (const fn of listeners) fn({ kind: "remove", projectId: "remote-id" });
  await updated;
  assert.deepEqual(registry.getProjects(), []);
  windows.status = "offline";
  await registry.refreshTargets();
  assert.equal(listeners.size, 0);
});

test("the primary open hook actually exposes all-host search, preserves tool restrictions and checks independent inbox input", async (t) => {
  const { default: contribute } = await import("../index.server.ts");
  const { sendMessageRpc, BOT_WORKSPACE_TITLE } = await import("../shared/contracts.ts");
  const { dir } = await fixture(t,()=>stop());
  t.mock.method(os, "homedir", () => dir);
  const { local: paseo, directory, windows, localProjects } = connectedFixture(t);
  const hooks = new Map(),
    handlers = new Map();
  const stop = contribute({
    addHook(name, handler) {
      hooks.set(name, handler);
      return () => hooks.delete(name);
    },
    handle(contract, handler) {
      handlers.set(contract.name, handler);
    },
    registerSettings: () => ({
      read: async () => ({ status: "ready", values: { dataDir: dir, botWorkspacePath: dir } }),
      subscribe: () => () => {},
    }),
  });

  const agent = {
    id: "primary",
    workspaceId: "w",
    metadata: { "coreBot.role": "main" },
    background: true,
    status: "idle",
    provider: "codex",
  };
  const workspace = {
    id: "w",
    name: BOT_WORKSPACE_TITLE,
    projectId: "local",
    background: true,
    workspaceDirectory: dir,
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": agent.id },
  };
  localProjects.push({
    projectId: "local",
    projectRootPath: dir,
    projectDisplayName: "core-bot",
    projectKind: "git",
  });
  paseo.hosts.observe = () => ({ subscribe() {}, release: async () => {} });
  paseo.workspaces = {
    list: async () => ({ entries: [workspace], pageInfo: {} }),
    ref: () => ({ id: "w", refresh: async () => workspace }),
  };
  paseo.agents = {
    list: async () => ({ entries: [{ agent }], pageInfo: {} }),
    ref: () => ({ refresh: async () => ({ agent }), subscribe: () => () => {} }),
  };
  const capabilities = { tools: true, disabledTools: [], appendSystemPrompt: true };
  const open = (patch = {}) =>
    hooks.get("agent.open.before")(
      {
        request: {
          agentId: agent.id,
          workspaceId: "w",
          background: true,
          labels: {},
          metadata: agent.metadata,
          tools: [],
          capabilities,
          ...patch,
        },
      },
      { paseo },
    );
  assert.equal(await open({ background: false }), undefined);
  assert.equal(await open({ agentId: "other" }), undefined);
  assert.equal(await open({ purpose: "history" }), undefined);
  const denied = await open({
    capabilities: { ...capabilities, disabledTools: ["corebot_list_targets"] },
  });
  assert.ok(!denied.tools.some((tool) => tool.name === "corebot_list_targets"));
  const primary = await open();
  const lookup = primary.tools.filter((tool) => tool.name === "corebot_list_targets");
  assert.equal(lookup.length, 1);
  assert.match(primary.appendSystemPrompt.join(" "), /跨所有在线主机/);
  directory.hosts.push(windows);
  const input = lookup[0].input.parse({ projectQuery: "E CONTROL" });
  const foreign = await lookup[0].execute(input, { agent: { ...agent, id: "other" } });
  assert.equal(foreign.isError, true);
  const result = JSON.parse((await lookup[0].execute(input, { agent })).text);
  assert.deepEqual(result.coverage.searched, ["Mac mini", "office"]);
  assert.deepEqual(
    result.projects.map((p) => [p.serverId, p.projectId]),
    [["desktop", "remote-id"]],
  );
  const check = (agentId) => handlers.get(sendMessageRpc.name)({agentId,text:"测试",provider:"invalid/model",clientMessageId:"af9c602f-c9cd-4b9a-b966-50632fed9d96"},{paseo});
  const ack = await check("primary");
  assert.ok(ack.messageId);
  assert.equal((await check("primary")).messageId,ack.messageId);
  await assert.rejects(check("other"), /切换/);
  workspace.archivingAt = new Date().toISOString();
  await assert.rejects(check("primary"), /失效/);
});

test("a stalled desktop cannot delay startup or refreshing the local project list", async (t) => {
  const { local, directory, project, remote, windows, registry, localProjects } = connectedFixture(t);
  localProjects.push({ ...project, projectId: "local", projectRootPath: "/src/here" });
  directory.hosts.push(windows);
  local.hosts.observe = () => ({ subscribe() {}, async release() {} });
  const stalled = Promise.withResolvers();
  const started = Promise.withResolvers();
  remote.projects.list = async () => {
    started.resolve();
    return stalled.promise;
  };
  const within = async (fn) => {
    let timer;
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("blocked on remote")), 500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    await within(() => registry.init());
    await within(() => started.promise);
    assert.deepEqual(
      registry.getProjects().map((p) => p.projectId),
      ["local"],
    );
    localProjects.push({ ...project, projectId: "second", projectRootPath: "/src/second" });
    await within(() => registry.refreshLocalProjects());
    assert.equal(registry.resolveTarget({ hostQuery: "mini", projectId: "second" }).kind, "matched");
  } finally {
    stalled.resolve({ projects: [project] });
  }
  await registry.refreshTargets();
  assert.equal(registry.getProjects().length, 3);
});

test("single-machine mode works without terminal, project creation, or a remote connection", async (t) => {
  const { directory, localProjects, project, search, windows, reads, registry, local } =
    connectedFixture(t);
  localProjects.push({ ...project, projectId: "local", projectRootPath: "/src/econtrol" });
  local.hosts.observe = () => ({ subscribe() {}, async release() {} });
  await registry.init();
  const single = await search("econtrol");
  assert.equal(single.match, "matched");
  assert.equal(single.projects[0].serverId, "mini");
  assert.deepEqual(single.coverage, { searched: ["Mac mini"], unavailable: [] });
  directory.hosts.push({ ...windows, status: "offline" });
  assert.equal((await search("econtrol")).projects[0].serverId, "mini");
  assert.equal(registry.resolveTarget({ hostQuery: "desktop", projectId: "local" }).kind, "not_found");
  assert.equal(reads(), 0);
});

test("cold passive bootstrap, sessions and sidebar restore the persisted address without opening it", async (t) => {
  const { default: contribute } = await import("../index.server.ts");
  const { dir } = await fixture(t);
  t.mock.method(os, "homedir", () => dir);
  const { local: paseo, localProjects } = connectedFixture(t);
  localProjects.push({ projectId: "p", projectRootPath: dir, projectDisplayName: "Test" });
  const workspace = {
    id: "w", projectId: "p", name: "legacy name", background: true, workspaceDirectory: dir,
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": "primary" },
  };
  const agents = ["primary", "legacy", "removed"].map((id, i) => ({
    agent: { id, workspaceId: "w", background: true, metadata: { "coreBot.role": "main" },
      createdAt: "2026-01-0" + (i + 1), archivedAt: i === 2 ? "2026-02-01" : null,
      provider: "test", status: "idle" },
  }));
  const history = new MessageChannel(join(dir, ".paseo/core-bot/messages/mini"), () => {});
  for (const { agent } of agents) await history.publish(agent.id, agent.id);
  const effects = t.mock.fn();
  paseo.hosts.observe = () => ({ subscribe() {}, async release() {} });
  paseo.workspaces = {
    list: async () => ({ entries: [workspace], pageInfo: {} }),
    ref: () => ({ id: "w", setTitle: effects, setMetadata: effects, agents: { create: effects } }),
    create: effects,
  };
  paseo.agents = {
    list: async () => ({ entries: agents, pageInfo: {} }),
    ref: () => ({ subscribe: () => () => {}, respondToPermission: effects }),
  };
  for (const active of ["primary", "removed", undefined]) {
    workspace.metadata["coreBot.activeSession"] = active;
    const handlers = new Map();
    const stop = contribute({
      addHook: () => () => {},
      handle: (contract, fn) => handlers.set(contract.name, fn),
      registerSettings: () => ({
        read: async () => ({ status: "ready", values: { dataDir: dir, botWorkspacePath: dir } }),
        subscribe: () => () => {},
      }),
    });
    const snapshots = [];
    const [unsubscribe, boot, sessions] = await Promise.all([
      handlers.get("core-bot.monitor.stream")({ passive: true }, {
        paseo, signal: new AbortController().signal, push: async (s) => snapshots.push(s),
      }),
      handlers.get("core-bot.bootstrap")({ ensureBot: false }, { paseo }),
      handlers.get("core-bot.sessions")({}, { paseo }),
    ]);
    unsubscribe();
    await stop();
    const valid = active === "primary";
    assert.equal(sessions.length, valid ? 1 : 0);
    assert.ok(snapshots.length);
    for (const snap of [boot, ...snapshots]) {
      assert.equal(snap.botAgentId, valid ? active : null);
      assert.equal(snap.botInitError, null);
      assert.deepEqual(snap.messages.map((m) => m.text).sort(), valid ? ["legacy", "primary","removed"] : []);
    }
    assert.equal(effects.mock.callCount(), 0);
  }
});

test("native dispatch records its originating request before the worker reports in a different turn", async (t) => {
  const { dir } = await fixture(t);
  const { manager, calls, registry } = dispatchFixture();
  t.after(() => registry.dispose());
  const getTask = (id) => calls.tasks.find((task) => task.id === id);
  const open = () => new MessageChannel(dir, () => {}, undefined, getTask);
  const id = "msg_1000000000000_first", other = "msg_1000000000001_other";
  const entries = [];
  const paseo = { agents: { ref: () => ({ timeline: { refetch: async () => ({ entries }) } }) } };
  const user = (turnId, clientMessageId, text) => ({
    turnId, timestamp: Date.now(), item: { type: "user_message", clientMessageId, text },
  });
  const messages = open();
  await messages.attachHistory("main", []);
  messages.enableNativeInput("main");
  entries.push(user("dispatch", id, "查 econtrol 的 Issue"));
  messages.begin("main", "dispatch");
  const linking = messages.linkTurn(paseo, "main", "dispatch");
  const tools = createCoreBotTools({ messages, workerManager: manager, eventStore: { getTask } });
  const tool = tools.find((t) => t.name === "corebot_dispatch_worker");
  const result = await tool.execute(
    tool.input.parse({ title: "econtrol", projectId: "p1", mandate: "查 econtrol 的 Issue" }),
    { agent: { id: "main" } },
  );
  await linking;
  assert.ok(!result.isError, result.text);
  const task = getTask(JSON.parse(result.text).taskId);
  assert.equal(task.sourceMessageId, id);
  // There is deliberately no earlier acknowledgement for this task.
  const afterReload = open();
  await afterReload.attachHistory("main", []);
  afterReload.enableNativeInput("main");
  entries.push(user("mixed", other, "圣诞的由来是什么？"),
    user("mixed", "report", "[Worker 汇报] econtrol"));
  afterReload.begin("main", "mixed");
  await afterReload.linkTurn(paseo, "main", "mixed");
  const report = await afterReload.publish("main", "Issue 核查完成", task.id, other);
  assert.equal(report.replyToMessageId, id);
  assert.equal(report.quotedText, "查 econtrol 的 Issue");
  assert.ok(afterReload.awaitingReply("main"));
  const normal = await afterReload.publish("main", "圣诞节的由来");
  assert.equal(normal.replyToMessageId, other);
  assert.equal(afterReload.awaitingReply("main"), false);
  const second = await afterReload.publish("main", "补充说明", task.id);
  assert.equal(second.replyToMessageId, id);
  assert.equal(second.quotedText, "查 econtrol 的 Issue");
});
