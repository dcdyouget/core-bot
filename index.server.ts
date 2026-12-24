import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "./server/paseo-types";
import {
  CORE_BOT_TASK_ID_KEY,
  getBootstrapRpc,
  listTargetsRpc,
  monitorSubscription,
  refreshStateRpc,
  resetBotSessionRpc,
  resolveDecisionRpc,
  workerFollowupRpc,
  type MonitorSnapshot,
} from "./shared/contracts";
import {
  coreBotSettings,
  DEFAULT_CORE_BOT_SETTINGS,
  type CoreBotSettingsValues,
} from "./shared/settings";
import { BotSessionManager } from "./server/bot-session";
import { createCoreBotTools } from "./server/bot-tools";
import { DecisionRouter } from "./server/decision-router";
import { CoreBotEventStore, resolveHomePath } from "./server/event-store";
import { HostRegistry } from "./server/host-registry";
import { WorkerManager } from "./server/worker-manager";

interface CoreBotRuntime {
  hostRegistry: HostRegistry;
  eventStore: CoreBotEventStore;
  botSession: BotSessionManager;
  decisionRouter: DecisionRouter;
  workerManager: WorkerManager;
  getSettings: () => CoreBotSettingsValues;
  buildSnapshot: () => MonitorSnapshot;
  broadcast: () => void;
  addSubscriber: (push: (snap: MonitorSnapshot) => Promise<void>) => () => void;
  dispose: () => Promise<void>;
}

export default function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(coreBotSettings);
  let currentSettings: CoreBotSettingsValues = { ...DEFAULT_CORE_BOT_SETTINGS };

  let runtime: CoreBotRuntime | null = null;
  let runtimeInitPromise: Promise<CoreBotRuntime> | null = null;
  const subscribers = new Set<(snap: MonitorSnapshot) => Promise<void>>();

  const readCurrentSettings = async (): Promise<CoreBotSettingsValues> => {
    try {
      const state = await settingsHandle.read();
      if (state.status === "ready") {
        currentSettings = { ...DEFAULT_CORE_BOT_SETTINGS, ...state.values };
      }
    } catch {
      // keep defaults
    }
    return currentSettings;
  };

  const ensureRuntime = async (paseo: PaseoApi): Promise<CoreBotRuntime> => {
    if (runtime) return runtime;
    if (runtimeInitPromise) return runtimeInitPromise;

    runtimeInitPromise = (async () => {
      await readCurrentSettings();
      const hostRegistry = new HostRegistry(paseo);
      await hostRegistry.init();

      const self = hostRegistry.getSelf();
      const dataDir = resolveHomePath(currentSettings.dataDir, [".paseo", "core-bot", "data"]);
      const botWorkspacePath = resolveHomePath(currentSettings.botWorkspacePath, [
        ".paseo",
        "core-bot",
        "workspace",
      ]);

      const eventStore = new CoreBotEventStore({
        dataDir,
        botWorkspacePath,
        serverId: self.serverId,
      });
      await eventStore.init();

      const botSession = new BotSessionManager({
        paseo,
        hostRegistry,
        eventStore,
      });

      const decisionRouter = new DecisionRouter({
        localPaseo: paseo,
        hostRegistry,
        eventStore,
        botSession,
        notifications: server.notifications,
        getSettings: () => currentSettings,
      });

      const workerManager = new WorkerManager({
        localPaseo: paseo,
        hostRegistry,
        eventStore,
        botSession,
        decisionRouter,
        notifications: server.notifications,
        getSettings: () => currentSettings,
      });

      const buildSnapshot = (): MonitorSnapshot => {
        const selfInfo = hostRegistry.getSelf();
        const botState = botSession.getState();
        const projection = eventStore.getProjection();
        return {
          selfServerId: selfInfo.serverId,
          selfHostLabel: selfInfo.label,
          botAgentId: botState.agentId,
          botWorkspaceId: botState.workspaceId,
          botProvider: botState.provider,
          botStatus: botState.status,
          botInitError: botState.initError,
          hosts: hostRegistry.getHosts(),
          projects: hostRegistry.getProjects(),
          availableProviders: hostRegistry.getAvailableProviders(),
          agentProfiles: hostRegistry.getAgentProfiles(),
          tasks: projection.tasks,
          decisions: projection.decisions,
          memories: projection.memories,
          digests: projection.digests,
          syncInfo: eventStore.getSyncInfo(),
        };
      };

      const broadcast = () => {
        if (subscribers.size === 0) return;
        const snapshot = buildSnapshot();
        for (const push of subscribers) {
          void push(snapshot).catch(() => {});
        }
      };

      const unsubStore = eventStore.onChange(broadcast);
      const unsubHosts = hostRegistry.onChange(broadcast);

      const unsubLocalAgents = paseo.agents.subscribe((update) => {
        if (update.kind === "upsert" && update.agent) {
          botSession.updateLiveAgent(update.agent);
          broadcast();
        }
      });

      // Recover any previously active worker watchers after daemon/plugin reload
      await workerManager.recoverActiveWatchers();

      const instance: CoreBotRuntime = {
        hostRegistry,
        eventStore,
        botSession,
        decisionRouter,
        workerManager,
        getSettings: () => currentSettings,
        buildSnapshot,
        broadcast,
        addSubscriber(push) {
          subscribers.add(push);
          return () => {
            subscribers.delete(push);
          };
        },
        async dispose() {
          unsubStore();
          unsubHosts();
          unsubLocalAgents();
          workerManager.dispose();
          eventStore.dispose();
          await hostRegistry.dispose();
        },
      };

      runtime = instance;
      return instance;
    })().catch((err) => {
      runtimeInitPromise = null;
      throw err;
    });

    return runtimeInitPromise;
  };

  // Watch settings changes
  const unsubSettings = settingsHandle.subscribe(async (state) => {
    if (state.status !== "ready") return;
    currentSettings = { ...DEFAULT_CORE_BOT_SETTINGS, ...state.values };
    if (runtime) {
      const self = runtime.hostRegistry.getSelf();
      await runtime.eventStore.reconfigure({
        dataDir: resolveHomePath(currentSettings.dataDir, [".paseo", "core-bot", "data"]),
        botWorkspacePath: resolveHomePath(currentSettings.botWorkspacePath, [
          ".paseo",
          "core-bot",
          "workspace",
        ]),
        serverId: self.serverId,
      });
      runtime.broadcast();
    }
  });

  // Inject Core Bot Super-Agent System Prompt & Orchestration Tools ONLY into Core Bot main sessions
  const unsubOpenBefore = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.background) return;
    const rt = await ensureRuntime(paseo);
    if (!rt.botSession.isMainBotMetadata(request.metadata, request.labels)) {
      return;
    }

    // Refresh host/project view quickly in background if empty
    if (rt.hostRegistry.getProjects().length === 0) {
      await rt.hostRegistry.refreshAll().catch(() => {});
    }

    const tools = createCoreBotTools({
      hostRegistry: rt.hostRegistry,
      eventStore: rt.eventStore,
      workerManager: rt.workerManager,
      decisionRouter: rt.decisionRouter,
    });

    const systemPrompt = rt.botSession.buildSystemPrompt(currentSettings, request.metadata);

    return {
      ...request,
      ...(request.capabilities.appendSystemPrompt
        ? {
            appendSystemPrompt: [...(request.appendSystemPrompt ?? []), systemPrompt],
          }
        : {}),
      ...(request.capabilities.tools
        ? {
            tools: [...request.tools, ...tools],
          }
        : {}),
    };
  });

  // Fast-path local hooks for workers running on THIS host
  const unsubPermBefore = server.addHook(
    "agent.permission.before",
    async ({ agent, request }, { paseo }) => {
      const rt = await ensureRuntime(paseo);
      const taskId =
        typeof agent.metadata?.[CORE_BOT_TASK_ID_KEY] === "string"
          ? agent.metadata[CORE_BOT_TASK_ID_KEY]
          : undefined;
      const task =
        (taskId ? rt.eventStore.getTask(taskId) : undefined) ??
        rt.eventStore.getTaskByWorker(rt.hostRegistry.getSelf().serverId, agent.id);
      if (!task) return;

      await rt.decisionRouter.createFromPermissionRequest({
        taskId: task.id,
        targetServerId: task.targetServerId,
        targetHostLabel: task.targetHostLabel,
        projectName: task.projectName,
        workerAgentId: agent.id,
        request,
      });
    },
  );

  const unsubPermAfter = server.addHook(
    "agent.permission.after",
    async ({ agent, requestId, resolution }, { paseo }) => {
      const rt = await ensureRuntime(paseo);
      const self = rt.hostRegistry.getSelf();
      await rt.decisionRouter.markPermissionResolvedExternally({
        targetServerId: self.serverId,
        workerAgentId: agent.id,
        permissionRequestId: requestId,
        resolution,
      });
    },
  );

  const unsubTurnAfter = server.addHook(
    "agent.turn.after",
    async ({ agent, outcome }, { paseo }) => {
      const rt = await ensureRuntime(paseo);
      const self = rt.hostRegistry.getSelf();
      const task = rt.eventStore.getTaskByWorker(self.serverId, agent.id);
      if (!task) return;
      if (outcome.kind === "completed") {
        await rt.workerManager.handleWorkerTurnSettled(task.id, paseo, agent.id);
      } else if (outcome.kind === "failed") {
        await rt.eventStore.updateTask(task.id, {
          status: "failed",
          workerStatus: "error",
          lastError: outcome.error.message,
        });
      }
    },
  );

  // RPC handlers
  server.handle(getBootstrapRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.ensureBot !== false) {
      await rt.botSession.ensureMainSession(currentSettings);
    }
    const snapshot = rt.buildSnapshot();
    rt.broadcast();
    return snapshot;
  });

  server.handle(resetBotSessionRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    await rt.botSession.ensureMainSession(currentSettings, {
      forceNew: true,
      overrideProvider: input.provider,
    });
    const snapshot = rt.buildSnapshot();
    rt.broadcast();
    return snapshot;
  });

  server.handle(resolveDecisionRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    return await rt.decisionRouter.resolveDecision(input);
  });

  server.handle(workerFollowupRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    return await rt.workerManager.followupWorker(input);
  });

  server.handle(refreshStateRpc, async (_input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    await Promise.all([rt.hostRegistry.refreshAll(), rt.eventStore.mergeAll()]);
    await rt.workerManager.recoverActiveWatchers();
    const snapshot = rt.buildSnapshot();
    rt.broadcast();
    return snapshot;
  });

  server.handle(listTargetsRpc, async (_input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    return {
      hosts: rt.hostRegistry.getHosts(),
      projects: rt.hostRegistry.getProjects(),
    };
  });

  // Live Monitor subscription
  server.handle(monitorSubscription, async (_input, { paseo, push, signal }) => {
    const rt = await ensureRuntime(paseo);
    await rt.botSession.ensureMainSession(currentSettings);

    if (signal.aborted) return () => {};

    await push(rt.buildSnapshot());
    const remove = rt.addSubscriber(push);
    return () => {
      remove();
    };
  });

  return async () => {
    unsubSettings();
    unsubOpenBefore();
    unsubPermBefore();
    unsubPermAfter();
    unsubTurnAfter();
    subscribers.clear();
    if (runtime) {
      await runtime.dispose();
      runtime = null;
    }
    runtimeInitPromise = null;
  };
}
