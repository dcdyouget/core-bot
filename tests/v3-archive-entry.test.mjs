import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { makeHarness } from "./orchestration-harness.mjs";

const contracts = await import("../shared/contracts.ts");
const { ChatReplica, chatPage } = await import("../server/chat-replica.ts");
const { WorkerLinkSchema, MonitorSnapshotSchema } = contracts;
const modules = {
  "../shared/contracts": contracts,
  // Also run this suite against the frozen QA source that predates the helper.
  "../shared/project-binding": existsSync(new URL("../shared/project-binding.ts", import.meta.url))
    ? await import("../shared/project-binding.ts")
    : undefined,
  "../shared/message-order": await import("../shared/message-order.ts"),
  "../shared/native-message": await import("../shared/native-message.ts"),
  "./state": await import("../client/state.ts"),
  "./target-scope": await import("../client/target-scope.ts"),
};
const compile = (name, dependencies) => {
  const code = ts.transpileModule(
    readFileSync(new URL("../client/" + name + ".tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const exports = {};
  new Function("exports", "require", code)(exports, (key) => dependencies[key] ?? {});
  return exports;
};
const flatten = (tree) =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree?.props
      ? [tree, ...flatten(tree.props.children)]
      : [tree];
const content = (tree) =>
  flatten(tree)
    .filter((x) => typeof x === "string")
    .join(" ");

async function fixture(t, remote = false, legacy = false) {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({
    projectId: "proj-econtrol",
    title: "review",
    mandate: "check",
  });
  await h.completeWorker(task.id, "archived");
  const archivedAt = new Date().toISOString();
  await h.eventStore.updateTask(task.id, { workerArchivedAt: archivedAt });
  const agent = h.workerAgents.get(task.workerAgentId);
  Object.assign(agent, { archivedAt, cwd: task.projectPath });
  const [{ pendingDispatch, ...record }] = h.eventStore.getProjection().tasks;
  const state = {
    reads: 0,
    host: "mini",
    result: {},
    projectId: record.projectId,
    name: "qa-shop",
    workspace: {
      id: record.workspaceId,
      projectId: record.projectId,
      workspaceDirectory: record.projectPath,
      workspaceKind: "directory",
      internal: false,
      background: false,
    },
  };
  const api = {
    hosts: { list: async () => ({ self: { serverId: state.host } }) },
    projects: {
      list: async () => ({
        projects: [
          { projectId: state.projectId, projectRootPath: record.projectPath, projectDisplayName: state.name },
          { projectId: "blue", projectRootPath: "/different", projectDisplayName: state.name },
        ],
      }),
    },
    workspaces: {
      list: async ({ page }) =>
        page.cursor
          ? { entries: state.workspace ? [state.workspace] : [], pageInfo: {} }
          : { entries: [], pageInfo: { nextCursor: "second" } },
    },
    agents: {
      ref: (id) => ({
        refresh: async () => ({
          agent: id === agent.id ? agent : { id, background: true, metadata: { "coreBot.role": "main" } },
        }),
        timeline: {
          refetch: async () => {
            state.reads++;
            state.duringRead?.();
            return { entries: [{ item: { type: "assistant_message", text: "SHOP-ANSWER" } }] };
          },
        },
      }),
    },
  };
  const jsx = (type, props) => (typeof type === "function" ? type(props) : { type, props });
  const noop = () => {};
  const deps = {
    ...modules,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      useState: (x) => [x, noop],
      useEffect: noop,
      useLayoutEffect: noop,
      useRef: (current) => ({ current }),
      useMemo: (f) => f(),
      useSyncExternalStore: (_, get) => get(),
      memo: (f) => f,
    },
    "react-native": { View: "View", Text: "Text", Platform: { OS: "web" }, StyleSheet: {} },
    "@getpaseo/plugin/client": {
      useRpc: () => noop,
      useHosts: () => [{ serverId: "mini", status: "online" }],
      getPaseoClient: (id) => {
        assert.equal(id, "mini");
        return api;
      },
    },
    "@getpaseo/plugin/client/ui": { useToast: () => ({}), AgentChat: "AgentChat", Loading: "Loading" },
    "@tanstack/react-query": {
      useQuery: (q) => {
        state.query = q;
        return state.result;
      },
    },
    "./web": { composerKeyPress: noop, protectPaste: noop, canAttach: () => false },
    "./dictation": {
      useCoreDictation: () => ({ supported: false, active: false, busy: false, cancel: noop }),
    },
    "./controls": { ActionButton: "button" },
    "./chat-motion": { useReducedMotion: () => true },
  };
  if (existsSync(new URL("../client/composer-bar.tsx", import.meta.url)))
    deps["./composer-bar"] = compile("composer-bar", deps);
  deps["./message"] = compile("message", deps);
  const { Conversation } = compile("conversation", deps);
  const { WorkerChat } = compile("worker-chat", deps);
  const link = WorkerLinkSchema.parse(record);
  if (legacy) {
    delete link.projectId;
    delete link.botAgentId;
    delete link.ownerGroup;
  }
  let message = { id: "m", role: "bot", taskId: task.id, text: "summary", createdAt: archivedAt };
  if (remote) {
    const replica = new ChatReplica("air", "air", ["mini", "air"], join(h.dir, "copy.log"), noop);
    const page = chatPage.parse({
      op: "chat",
      clock: [],
      changes: [{ origin: "mini", label: "M", seq: 1, message: { ...message, workerLink: link } }],
    });
    await replica.receive(page.changes);
    [message] = replica.remote();
    assert.equal(message.taskId, undefined);
  }
  const snapshot = MonitorSnapshotSchema.parse({
    selfServerId: remote ? "air" : "mini",
    selfHostLabel: "local",
    botAgentId: "bot-main",
    botWorkspaceId: "ws-bot",
    botProvider: null,
    botStatus: "idle",
    botWorking: false,
    botInitError: null,
    messageRevision: "1",
    messages: [message],
    hasEarlierMessages: false,
    hosts: [],
    projects: [],
    availableProviders: [],
    agentProfiles: [],
    tasks: remote ? [] : [record],
    decisions: [],
    memories: [],
    digests: [],
    syncInfo: h.eventStore.getSyncInfo(),
  });
  const theme = { colors: {} };
  state.open = () => {
    state.selected = undefined;
    const transcript = Conversation({
      theme,
      snapshot,
      openWorker: (task) => {
        state.selected = task;
      },
    });
    const button = flatten(transcript).find((x) => x?.type === "button" && x.props.label === record.title);
    button?.props.onPress();
    if (state.selected) state.render();
    return state.selected;
  };
  state.render = () => WorkerChat({ task: state.selected, theme, readOnly: remote, snapshot, close: noop });
  state.load = async () => {
    state.result = { data: await state.query.queryFn() };
    return content(state.render());
  };
  return Object.assign(state, { snapshot, record, agent });
}

for (const remote of [false, true]) {
  const path = remote ? "replica" : "task snapshot";
  test(
    "CB-02 A05 | " + path + " → message action → archived worker uses verified renamed project",
    async (t) => {
      const f = await fixture(t, remote);
      assert.equal(f.open().projectId, f.projectId);
      f.name = "new-shop";
      const text = await f.load();
      assert.match(text, /new-shop/);
      assert.doesNotMatch(text, /econtrol/);
      assert.match(text, /SHOP-ANSWER/);
      assert.equal(f.reads, 1);
    },
  );
  for (const conflict of ["workspace", "host", "missing", "same name"]) {
    test("CB-02 A05 | " + path + " refuses " + conflict + " conflict before timeline", async (t) => {
      const f = await fixture(t, remote);
      if (conflict === "host") f.host = "other";
      if (conflict === "workspace") f.workspace.projectId = "blue";
      if (conflict === "missing") f.workspace = null;
      if (conflict === "same name") {
        const binding = remote ? f.snapshot.messages[0].workerLink : f.snapshot.tasks[0];
        binding.projectId = "blue";
        binding.projectName = f.name;
      }
      assert.ok(f.open());
      await assert.rejects(f.load(), /归属|项目|主机/);
      assert.equal(f.reads, 0);
    });
  }
}

test("CB-02 | legacy ID-less link uses target workspace and verified parent, never the display name", async (t) => {
  const f = await fixture(t, true, true);
  assert.equal(f.open().projectId, undefined);
  assert.match(await f.load(), /qa-shop/);
  f.workspace = null;
  await assert.rejects(f.load(), /项目|归属/);
  assert.equal(f.reads, 1);
});

test("CB-02 | stale data cannot survive a snapshot rebind, placeholder, error or pending recheck", async (t) => {
  const f = await fixture(t);
  f.open();
  assert.match(await f.load(), /SHOP-ANSWER/);
  const key = f.query.queryKey;
  for (const flags of [{ isFetching: true }, { isPlaceholderData: true }, { error: Error("offline") }]) {
    const previous = f.result;
    f.result = { ...previous, ...flags };
    assert.doesNotMatch(content(f.render()), /SHOP-ANSWER/);
    f.result = previous;
  }
  f.snapshot.tasks[0] = { ...f.record, projectId: "blue" };
  assert.doesNotMatch(content(f.render()), /SHOP-ANSWER/);
  assert.notDeepEqual(f.query.queryKey, key);
  await assert.rejects(f.load(), /归属|项目/);
  assert.equal(f.reads, 1);
});

test("CB-02 | message and authoritative snapshot cannot silently override one another", async (t) => {
  const f = await fixture(t);
  f.snapshot.messages[0].workerLink = WorkerLinkSchema.parse({ ...f.record, projectId: "blue" });
  if (f.open()) await assert.rejects(f.load(), /项目|归属/);
  assert.equal(f.reads, 0);
});

test("CB-02 | workspace changes during fetch discard the reply", async (t) => {
  const f = await fixture(t, true);
  f.open();
  f.duringRead = () => {
    f.workspace.projectId = "blue";
  };
  await assert.rejects(f.load(), /归属|项目/);
  assert.doesNotMatch(content(f.render()), /SHOP-ANSWER/);
});

test("CB-02 | archive agent changes workspace during fetch, no old body survives", async (t) => {
  const f = await fixture(t);
  f.open();
  f.duringRead = () => {
    f.agent.workspaceId = "elsewhere";
  };
  await assert.rejects(f.load(), /归属|项目/);
  assert.doesNotMatch(content(f.render()), /SHOP-ANSWER/);
});

test("CB-02 | Windows directory spelling changes do not invalidate a confirmed project ID", async (t) => {
  const f = await fixture(t);
  f.record.projectPath = "C:\\QA\\shop";
  f.snapshot.tasks[0].projectPath = "c:/qa/Shop/";
  f.snapshot.tasks[0].workspaceDirectory = "C:\\qa\\shop";
  f.workspace.workspaceDirectory = "C:/qa/SHOP";
  f.agent.cwd = "c:\\QA\\SHOP";
  f.open();
  assert.match(await f.load(), /SHOP-ANSWER/);
});
