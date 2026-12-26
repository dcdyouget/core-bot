import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Node strips TypeScript directly; resolve extensionless relative TS imports.
registerHooks({
  resolve(id, context, next) {
    if (/^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts"))
      return next(id + ".ts", context);
    return next(id, context);
  },
});

const { CoreBotEventStore } = await import("../server/event-store.ts");
const { HostRegistry } = await import("../server/host-registry.ts");
const { WorkerManager } = await import("../server/worker-manager.ts");
const { BotSessionManager } = await import("../server/bot-session.ts");
const { MessageChannel } = await import("../server/message-channel.ts");
export async function makeHarness(t, opts = {}) {
  const dir = await mkdtemp(join(tmpdir(), "core-bot-orch-"));
  const resources = [];

  const selfId = opts.selfId ?? "mini";
  const sessions = [];
  const sentToBot = [];
  const sentToWorkers = [];
  const archivedWorkers = [];
  const workerAgents = new Map();
  const workerSummaries = new Map();
  const timelineEntries = new Map();
  let seq = 0;

  const projectRoot = join(dir, "repo");
  const projects = opts.projects ?? [
    {
      projectId: "proj-econtrol",
      projectRootPath: projectRoot,
      projectDisplayName: "econtrol",
      projectKind: "git",
    },
  ];

  const defaultProviders = opts.providers ?? [
    {
      enabled: true,
      status: "available",
      provider: "codex",
      label: "Codex",
      models: [
        { id: "gpt-5.4", label: "GPT-5.4", isDefault: true },
        { id: "gpt-5-mini", label: "GPT-5 Mini" },
      ],
    },
    {
      enabled: true,
      status: "available",
      provider: "antigravity",
      label: "Antigravity",
      models: [
        { id: "gemini-4-neon", label: "Gemini Neon", isDefault: true },
        { id: "gemini-4-flash", label: "Gemini Flash" },
      ],
    },
  ];

  const configPayload = opts.config ?? {
    mcp: { enabled: true, injectIntoAgents: true },
    tools: { enabled: true, groups: { orchestration: true } },
    daemon: {
      agentProfiles: opts.profiles ?? [
        {
          id: "document-writer",
          name: "文档写作",
          provider: "antigravity",
          model: "gemini-4-neon",
          thinkingOptionId: "high",
          notes: "用于撰写 README、技术文档、设计方案和报告。",
        },
      ],
    },
  };

  const makeWorkspaceHandle = (id, projectId) => ({
    id,
    projectId,
    directory: projects.find(p => p.projectId === projectId)?.projectRootPath ?? projectRoot,
    agents: {
      create: async (payload) => {
        const agentId = `worker_${++seq}`;
        const record = {
          id: agentId,
          workspaceId: id,
          status: "running",
          provider: payload.config.provider.split("/")[0],
          currentModeId: payload.config.modeId,
          model: payload.config.provider.split("/")[1],
          metadata: payload.metadata ?? {},
          labels: {
            ...(payload.labels ?? {}),
            "paseo.parent-agent-id": payload.parent?.agentId,
            "paseo.parent-server-id": payload.parent?.serverId,
          },
          parentAgentId: payload.parent?.agentId,
          pendingPermissions: [],
        };
        workerAgents.set(agentId, record);
        sessions.push({ agentId, workspaceId: id, ...payload });
        return { id: agentId, status: "running", current: () => record };
      },
    },
  });

  const workspaces = [
    {
      id: "ws-econtrol",
      projectId: "proj-econtrol",
      workspaceDirectory: projectRoot,
      workspaceKind: "directory",
      background: false,
      internal: false,
    },
  ];

  let botTimelineHandler = null;

  const paseo = {
    hosts: {
      list: async () => ({
        self: { serverId: selfId, label: "Mac mini" },
        hosts: opts.remoteHosts ?? [],
      }),
      observe: () => ({ subscribe() {}, release: async () => {} }),
      client: async (serverId) => {
        if (opts.remoteClients?.[serverId]) return opts.remoteClients[serverId];
        throw new Error(`unknown remote ${serverId}`);
      },
    },
    projects: {
      list: async () => ({ projects }),
      subscribe: () => () => {},
    },
    providers: {
      snapshot: async () => ({ entries: defaultProviders }),
      listModes: async () => ({
        modes: [{ id: "full-access", permissionTier: "dangerous", isUnattended: true }, { id: "auto", permissionTier: "moderate" }],
      }),
    },
    config: {
      get: async () => ({ config: {providers:{},...configPayload} }),
    },
    workspaces: {
      list: async ({ filter }) => ({
        entries: workspaces.filter((w) => !filter?.projectId || w.projectId === filter.projectId),
        pageInfo: {},
      }),
      ref: (w) =>
        makeWorkspaceHandle(
          typeof w === "string" ? w : w.id,
          typeof w === "string" ? "proj-econtrol" : w.projectId,
        ),
      create: async ({ source }) => {
        const id = `ws_${++seq}`;
        workspaces.push({
          id,
          projectId: source.projectId,
          workspaceDirectory: source.cwd ?? source.path,
          workspaceKind: source.kind,
          background: false,
          internal: false,
        });
        return makeWorkspaceHandle(id, source.projectId);
      },
    },
    agents: {
      ref: (agentId) => ({
        id: agentId,
        current: () => workerAgents.get(agentId) ?? { id: agentId, status: "idle" },
        refresh: async () => ({
          agent: workerAgents.get(agentId) ?? {
            id: agentId,
            status: "idle",
            provider: "codex",
            model: "gpt-5.4",
            currentModeId: opts.mode ?? "full-access",
          },
        }),
        subscribe: () => () => {},
        send: async (text, sendOpts) => {
          if (opts.ack)
            timelineEntries.set(agentId, [
              {
                item: { type: "user_message", clientMessageId: sendOpts.messageId, text },
                turnId: "resumed",
                seqEnd: 12,
              },
            ]);
          if (agentId === "bot-main") {
            sentToBot.push({ text, sendOpts });
          } else {
            sentToWorkers.push({ agentId, text, sendOpts });
            const w = workerAgents.get(agentId);
            if (w) w.status = "running";
          }
        },
        archive: async () => {
          archivedWorkers.push(agentId);
          const w = workerAgents.get(agentId);
          if (w) {
            w.archivedAt = new Date().toISOString();
            w.status = "closed";
          }
          return { archivedAt: new Date().toISOString() };
        },
        timeline: {
          subscribe: (handler) => {
            if (agentId === "bot-main") botTimelineHandler = handler;
            return { release: async () => {} };
          },
          refetch: async () => {
            if (timelineEntries.has(agentId)) return { entries: timelineEntries.get(agentId) };
            const text = workerSummaries.get(agentId);
            return {
              entries: text
                ? [{ item: { type: "assistant_message", text }, turnId: "t1", timestamp: Date.now() }]
                : [],
            };
          },
        },
      }),
    },
  };

  const eventStore = new CoreBotEventStore({
    privateDir: opts.privateStore ? join(dir, "messages") : undefined,
    dataDir: join(dir, "data"),
    botWorkspacePath: join(dir, "bot"),
    serverId: selfId,
  });
  await eventStore.init();


  const hostRegistry = new HostRegistry(paseo);
  await hostRegistry.init();


  const messages = new MessageChannel(
    join(dir, "messages"),
    () => {},
    undefined,
    (id) => eventStore.getTask(id),
  );

  const botSession = new BotSessionManager({
    messages,
    paseo,
    hostRegistry,
    eventStore,
    onChange: () => {},
  });
  // Put primary bot session into active observed state
  botSession.state = {
    agentId: "bot-main",
    workspaceId: "ws-bot",
    provider: opts.botProvider ?? "codex/gpt-5.4",
    status: "idle",
    initError: null,
    directory: join(dir, "bot"),
  };
  botSession.observePrimary("bot-main");

  const decisionRouter = {
    publishDecisionCard: async () => {},
    createFromPermissionRequest: async () => {},
    markPermissionResolvedExternally: async () => {},
    createQuestionDecision: async () => ({ id: "dec_1" }),
  };

  const notifications = { send: async () => ({ status: "sent" }) };
  const settings = {
    dataDir: join(dir, "data"),
    botWorkspacePath: join(dir, "bot"),
    defaultBotProvider: "",
    defaultWorkerProvider: opts.defaultWorkerProvider ?? "",
    workspaceMode: "directory",
    defaultPresetId: "implement",
    autoNotifyOnFinish: true,
    autoNotifyOnDecision: true,
  };

  const workerManager = new WorkerManager({
    unarchive: opts.unarchive,
    localPaseo: paseo,
    hostRegistry,
    eventStore,
    botSession,
    decisionRouter,
    notifications,
    getSettings: () => settings,
  });
  botSession.setNativeSubscriptionHandler((...args) => workerManager.setNativeSubscribedByWorker(...args));
  // Avoid background websocket tracking interference in deterministic unit tests
  workerManager.startTracking = async () => {};
  t.after(async () => {
    await Promise.all(resources.map(r => r.dispose()));
    await workerManager.dispose();
    await botSession.dispose();
    await messages.drain();
    eventStore.dispose();
    await hostRegistry.dispose();
    await rm(dir, { recursive: true, force: true });
  });

  const completeWorker = async (taskId, summary) => {
    const task = eventStore.getTask(taskId);
    assert.ok(task?.workerAgentId, `task ${taskId} has no workerAgentId`);
    workerSummaries.set(task.workerAgentId, summary);
    const w = workerAgents.get(task.workerAgentId);
    if (w) w.status = "idle";
    await workerManager.handleWorkerTurnSettled(taskId, paseo, task.workerAgentId);
  };

  const failWorker = async (taskId, reason) => {
    const task = eventStore.getTask(taskId);
    const w = task?.workerAgentId ? workerAgents.get(task.workerAgentId) : null;
    if (w) {
      w.status = "error";
      w.lastError = reason;
    }
    await workerManager.handleWorkerFailed(taskId, reason);
  };

  return {
    track: resource => {resources.push(resource);return resource;},
    dir,
    settings,
    timelineEntries,
    workspaces,
    paseo,
    eventStore,
    hostRegistry,
    messages,
    botSession,
    workerManager,
    sessions,
    sentToBot,
    sentToWorkers,
    archivedWorkers,
    workerAgents,
    workerSummaries,
    completeWorker,
    failWorker,
    emitBotTimeline: (ev) => botTimelineHandler?.(ev),
  };
}

// Only business-flow tests that need a successful read-only worker opt in.
// This fake mode has no provider and is never evidence of filesystem isolation.
export async function makeReadOnlySimulation(t, options) {
  const h = await makeHarness(t, options);
  const wm = h.workerManager;
  const original = wm.workerMode.bind(wm);
  t.mock.method(wm, "workerMode", async (task, ...args) =>
    task.readOnly ? "simulated-read-only" : original(task, ...args));
  return h;
}
