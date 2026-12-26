import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "./server/paseo-types";
import {
  BOT_WORKSPACE_TITLE,
  CORE_BOT_TASK_ID_KEY,
  CORE_BOT_ROLE_KEY,
  CORE_BOT_SCOPE_KEY,
  TargetScopeSchema,
  recoveryRpc,
  previousMessagesRpc,
  searchMessagesRpc,
  sendMessageRpc,
  manageMemoryRpc,
  clarifyMessageRpc,
  listSessionsRpc,
  selectSessionRpc,
  getBootstrapRpc,
  listTargetsRpc,
  monitorSubscription,
  refreshStateRpc,
  resetBotSessionRpc,
  resolveDecisionRpc,
  workerFollowupRpc,
  type MonitorSnapshot,
} from "./shared/contracts";
import { coreBotSettings, DEFAULT_CORE_BOT_SETTINGS, type CoreBotSettingsValues } from "./shared/settings";
import { ChatReplica } from "./server/chat-replica";
import { connectLocalSession } from "./server/local-session";
import { BotSessionManager } from "./server/bot-session";
import { createCoreBotTools } from "./server/bot-tools";
import { DecisionRouter } from "./server/decision-router";
import { CoreBotEventStore, resolveHomePath } from "./server/event-store";
import { SessionObserver } from "./server/session-observer";
import { HostRegistry } from "./server/host-registry";
import { MemoryLinks, memoryExchangeRpc } from "./server/memory-sync";
import { matchesWorker, verifiedWorker } from "./server/worker-ownership";
import { ExecutionRegistry, executionRpc } from "./server/execution-registry";
import { manageMemory } from "./server/memory-tools";
import { privateQuestionRpc } from "./shared/attachments";
import { registerDictation } from "./server/dictation";
import { modelProblem, primaryProblem, RecentChatUsage } from "./server/composer-options";
import { ChatUnavailable, restrictedChat } from "./server/restricted-chat";
import { ParallelScheduler } from "./server/parallel-scheduler";
import { MessageInbox } from "./server/message-inbox";
import { MessageIdentityLog } from "./server/message-identity";
import { MessageChannel } from "./server/message-channel";
import { classifyFailure, errorText, executionQuota } from "./server/execution";
import { WorkerManager } from "./server/worker-manager";

interface CoreBotRuntime {
  inbox: MessageInbox;
  executions: ExecutionRegistry;
  messages: MessageChannel;
  links: MemoryLinks;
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
        BOT_WORKSPACE_TITLE,
      ]);

      const eventStore = new CoreBotEventStore({
        dataDir,
        privateDir: resolveHomePath("", [".paseo", "core-bot", "messages", self.serverId]),
        botWorkspacePath,
        serverId: self.serverId,
      });
      await eventStore.init();

      const chat = await ChatReplica.open(resolveHomePath("", [".paseo", "core-bot"]), self, () => {
        links.request();
        broadcast();
      }, true).catch(() => {
        console.warn("[core-bot] chat replication unavailable");
        return undefined;
      });
      const messages = new MessageChannel(
        resolveHomePath("", [".paseo", "core-bot", "messages", self.serverId]),
        (id) => {
          if (botSession.getState().agentId === id) broadcast();
        },
        chat,
        (id) => eventStore.getTask(id),
        await MessageIdentityLog.open(resolveHomePath("", [".paseo", "core-bot", "messages", self.serverId]), self.serverId),
      );
      messages.setCallbackHost(self.serverId, (id) => hostRegistry.getClient(id));
      messages.setWorkerVerifier(async (task) => {
        const api = await hostRegistry.getClient(task.targetServerId);
        await verifiedWorker(api, task, self.serverId, "inspect_archive");
        return true;
      });
      const botSession = new BotSessionManager({
        connectLocal: () => connectLocalSession(self.serverId),
        onChange: () => broadcast(),
        messages,
        paseo,
        hostRegistry,
        eventStore,
      });

      const decisionRouter: DecisionRouter = new DecisionRouter({
        followupWorker: (input) => workerManager.followupWorker(input),
        localPaseo: paseo,
        hostRegistry,
        eventStore,
        botSession,
        notifications: server.notifications,
        getSettings: () => currentSettings,
      });

      const workerManager = new WorkerManager({
        scheduler: new ParallelScheduler(self.serverId, () => eventStore.getProjection().tasks),
        localPaseo: paseo,
        hostRegistry,
        eventStore,
        botSession,
        decisionRouter,
        notifications: server.notifications,
        getSettings: () => currentSettings,
      });
      const usage = new RecentChatUsage();
      const inbox = new MessageInbox(botSession, eventStore, workerManager, self.serverId, async (input) => {
        const agent = botSession.getState().agentId;
        const problem = await modelProblem(botSession.paseo, input.provider, input.composer);
        if (problem) throw new ChatUnavailable(problem);
        if (!agent || botSession.getState().agentId !== agent || messages.readOnly || input.signal.aborted)
          throw Error("已暂停");
        if (input.attachment) return restrictedChat(input);
        const turn = usage.begin(agent, input.provider);
        const question = { ...input, onUsage: turn.onUsage };
        const result = await restrictedChat(question);
        if (result.trim()) turn.complete(botSession.getState().agentId, input.signal);
        // The inbox publishes the final reply and broadcasts a fresh snapshot.
        return result;
      });
      inbox.hosts = hostRegistry;
      botSession.setNativeSubscriptionHandler((...args) =>
        workerManager.setNativeSubscribedByWorker(...args),
      );

      const observer = new SessionObserver(hostRegistry, () => broadcast());
      const buildSnapshot = (): MonitorSnapshot => {
        const selfInfo = hostRegistry.getSelf();
        const botState = botSession.getState();
        const page = messages.page(botState.agentId);
        if (botState.agentId)
          for (const message of page.messages) {
            if (message.role !== "user" || !["queued", "processing"].includes(message.delivery ?? ""))
              continue;
            message.waitReason =
              inbox.waitReason(botState.agentId, message.id) ?? executions.waitReason(message.id);
          }
        const projection = eventStore.getProjection();
        const tasks = projection.tasks.map(({ pendingDispatch, ...task }) => ({
          ...task,
          legacyRecovery: !task.runId && task.status === "failed" && !!task.workerAgentId &&
            classifyFailure(task.lastError || "") === "model",
        }));
        const decisions = projection.decisions.filter(d => d.taskId || d.workerAgentId === botState.agentId);
        observer.setPrimary(decisions.some(d => d.workerAgentId === botState.agentId && d.status === "pending")
          ? botState.agentId : null, botSession.paseo);
        const activity = observer.summary(tasks, decisions, botState.agentId, !!botState.pause);
        activity.questions = [...inbox.attention(botState.agentId), ...executions.recoveries()];
        for (const card of executions.pending()) {
          decisions.push(card);
          activity.decisions.push(card.id);
          activity.sessions = activity.sessions.filter(s =>
            s.targetServerId !== card.targetServerId || s.workerAgentId !== card.workerAgentId);
        }
        return {
          projectMode: botState.mode === "auto-review" ? "auto-review" : "auto",
          projectBlockedReason: primaryProblem(botState.provider, botState.mode),
          lastChatUsage: usage.read(botState.agentId),
          historyReadOnly: messages.readOnly,
          selfServerId: selfInfo.serverId,
          selfHostLabel: selfInfo.label,
          botAgentId: botState.agentId,
          botWorkspaceId: botState.workspaceId,
          botProvider: botState.provider,
          botStatus: botState.status,
          botPause: botState.pause,
          archiveCandidates: workerManager.archiveCandidates(),
          botWorking:
            !botState.pause &&
            !botState.initError &&
            botState.status === "running" &&
            messages.awaitingReply(botState.agentId) &&
            !projection.decisions.some(
              (d) =>
                d.status === "pending" &&
                d.sourceType === "permission" &&
                d.workerAgentId === botState.agentId,
            ),
          botInitError: botState.initError,
          hosts: hostRegistry.getHosts(),
          coverage: hostRegistry.getCoverage(),
          projects: hostRegistry.getProjects(),
          availableProviders: hostRegistry.getAvailableProviders(),
          agentProfiles: hostRegistry.getAgentProfiles(),
          activity, tasks,
          decisions: decisions.filter(d => d.status !== "pending" || activity.decisions.includes(d.id)),
          memories: projection.memories.slice(0, 100),
          digests: projection.digests.slice(0, 30),
          messageRevision: messages.revision(botState.agentId),
          ...page,
          syncInfo: {
            ...eventStore.getSyncInfo(),
            memoryVersion: eventStore.memory.version,
            memoryPeers: links.status(),
            botWorkspacePath: botState.directory ?? currentSettings.botWorkspacePath,
          },
        };
      };

      const broadcast = () => {
        usage.read(botSession.getState().agentId);
        if (subscribers.size === 0) return;
        const snapshot = buildSnapshot();
        for (const push of subscribers) {
          void push(snapshot).catch(() => {});
        }
      };

      const links = new MemoryLinks(self.serverId, () => eventStore.memory, broadcast, chat);
      const executions = new ExecutionRegistry({ hosts: hostRegistry, workers: workerManager, store: eventStore,
        bot: botSession, decisions: decisionRouter, links, settings: () => currentSettings });
      inbox.remote = executions.route;
      inbox.inspectRemote = (target, project, task, source) => executions.inspect(target, project, task, source);
      inbox.resolveScope = (serverId, projectId) => {
        const host = hostRegistry.getHosts().find(h => h.serverId === serverId && h.status === "online");
        const project = hostRegistry.getProjects().find(p => p.serverId === serverId && p.projectId === projectId);
        if (host && project) return { serverId, projectId, hostLabel: host.label,
          projectName: project.projectName, projectPath: project.rootPath };
      };
      await links.start().catch(() => console.warn("[core-bot] memory pairing unavailable"));
      void links.useFiles(dataDir);
      links.setOnlineHosts(hostRegistry.getHosts());
      const unsubStore = eventStore.onChange(() => {
        void messages.refreshWorkerLinks();
        links.request();
        broadcast();
      });
      const unsubHosts = hostRegistry.onChange((changed) => {
        links.setOnlineHosts(hostRegistry.getHosts());
        observer.refresh();
        if (changed.size) void messages.refreshWorkerLinks();
        if (changed.size) void workerManager.recoverActiveWatchers(changed);
        broadcast();
      });

      const unsubWorkspaces = paseo.workspaces.subscribe?.((update) => {
        const id = botSession.getState().workspaceId;
        if (
          (update.kind === "remove" && update.id === id) ||
          (update.kind === "upsert" &&
            update.workspace.id === id &&
            (update.workspace.archivingAt || !update.workspace.background))
        ) {
          botSession.invalidate("工作区已失效，请重试");
          broadcast();
        }
      });
      const unsubProjects = paseo.projects.subscribe?.((update) => {
        if (
          update.kind === "remove" &&
          hostRegistry
            .getProjects()
            .some(
              (p) =>
                p.isLocal &&
                p.projectId === update.projectId &&
                p.rootPath === botSession.getState().directory,
            )
        ) {
          botSession.invalidate("后台工作区已移除，请重试以使用独立工作区");
          broadcast();
        }
        void hostRegistry.refreshLocalProjects().then(broadcast);
      });
      // Attach the persisted address before any subscriber or worker can see
      // the runtime. Never create/open an agent for a passive connection.
      await botSession
        .restoreExisting()
        .catch((err) => console.warn("[core-bot] restoring existing conversation", err));
      // Recover any previously active worker watchers after daemon/plugin reload
      await workerManager.recoverActiveWatchers();

      observer.start();
      inbox.start();
      const maintenance = setInterval(() => {
        void messages.flushPublications().catch(() => {});
        void workerManager
          .maintain()
          .then(broadcast)
          .catch((err) => console.warn("[core-bot] maintenance", err));
      }, 30000);
      const instance: CoreBotRuntime = {
        inbox,
        executions,
        links,
        messages,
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
          const executing = executions.dispose();
          const pending = inbox.dispose();
          observer.dispose();
          const closing = links.dispose();
          unsubStore();
          unsubHosts();
          clearInterval(maintenance);
          await Promise.all([pending, closing, executing]);
          await workerManager.dispose();
          await botSession.dispose();
          await messages.drain();
          unsubProjects?.();
          unsubWorkspaces?.();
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

  // Paseo snapshots the RPC manifest during contribution. Audio never starts
  // a runtime: an uninitialized or unloaded screen cannot bind a host.
  const disposeDictation = registerDictation(server, () => runtime?.hostRegistry.getSelf().serverId);
  server.handle(executionRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    return rt.links.receiveExecution(input, (peer, body) => rt.executions.handle(peer, body));
  });

  server.handle(memoryExchangeRpc, async (input, { paseo }) =>
    (await ensureRuntime(paseo)).links.receive(input),
  );

  // Watch settings changes
  const unsubSettings = settingsHandle.subscribe(async (state) => {
    if (state.status !== "ready") return;
    const changed = currentSettings.botWorkspacePath !== state.values.botWorkspacePath;
    currentSettings = { ...DEFAULT_CORE_BOT_SETTINGS, ...state.values };
    if (runtime) {
      if (changed) {
        runtime.botSession.invalidate();
        runtime.broadcast();
      }
      const self = runtime.hostRegistry.getSelf();
      await runtime.eventStore.reconfigure({
        dataDir: resolveHomePath(currentSettings.dataDir, [".paseo", "core-bot", "data"]),
        botWorkspacePath: resolveHomePath(currentSettings.botWorkspacePath, [
          ".paseo",
          "core-bot",
          BOT_WORKSPACE_TITLE,
        ]),
        serverId: self.serverId,
      });
      void runtime.links.useFiles(resolveHomePath(currentSettings.dataDir, [".paseo", "core-bot", "data"]));
      await runtime.workerManager.recoverActiveWatchers(true);
      runtime.broadcast();
    }
  });

  // Inject Core Bot Super-Agent System Prompt & Orchestration Tools ONLY into Core Bot main sessions
  const unsubOpenBefore = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (
      request.purpose === "history" ||
      !request.background ||
      (request.metadata?.[CORE_BOT_ROLE_KEY] !== "main" && request.labels["core-bot.role"] !== "main")
    )
      return;
    const rt = await ensureRuntime(paseo);

    if (!(await rt.botSession.isPrimary(request.agentId, request.workspaceId, request.reason === "create")))
      return;

    // Refresh host/project view quickly in background if empty
    if (rt.hostRegistry.getProjects().length === 0) {
      void rt.hostRegistry.refreshTargets().catch(() => {});
    }

    await rt.messages.load(request.agentId);
    const tools = createCoreBotTools({
      messages: rt.messages,
      hostRegistry: rt.hostRegistry,
      eventStore: rt.eventStore,
      workerManager: rt.workerManager,
      decisionRouter: rt.decisionRouter,
    }).map((tool) => ({
      ...tool,
      async execute(input: unknown, context: Parameters<typeof tool.execute>[1]) {
        const { agent } = context;
        if (
          !agent.background ||
          agent.id !== request.agentId ||
          !(await rt.botSession.isPrimary(agent.id, agent.workspaceId))
        )
          return { isError: true, text: "只能从 Core Bot 主会话使用此工具" };
        if (!rt.botSession.getState().agentId) await rt.botSession.ensureMainSession(currentSettings);
        const main = rt.botSession.getState();
        if (main.agentId !== agent.id || main.initError)
          return { isError: true, text: "Core Bot 主会话不可用" };
        return tool.execute(input, context);
      },
    }));

    const systemPrompt = rt.botSession.buildSystemPrompt(currentSettings, request.metadata);
    const available = request.capabilities.tools
      ? tools.filter((tool) => !request.capabilities.disabledTools.includes(tool.name))
      : [];
    rt.botSession.observeToolPolicy(request.agentId, request.capabilities.disabledTools);
    const instructions = available.some((t) => t.name === "corebot_send_message")
      ? systemPrompt
      : "请直接简洁回答，只有最终答复会发给用户。任务工具不可用时告知用户，禁止自行查找磁盘目录、创建项目或通过其他方式派发任务。";

    return {
      ...request,
      ...(request.capabilities.appendSystemPrompt
        ? {
            appendSystemPrompt: [...(request.appendSystemPrompt ?? []), instructions],
          }
        : {}),
      ...(request.capabilities.tools
        ? {
            tools: [...request.tools, ...available],
          }
        : {}),
    };
  });

  // Hooks are global in Paseo. Ignore unrelated agents before loading any state.
  const tagged = (agent: { metadata: Record<string, unknown> }) =>
    agent.metadata[CORE_BOT_ROLE_KEY] === "main" || agent.metadata[CORE_BOT_ROLE_KEY] === "worker";
  function localWorker(rt: CoreBotRuntime, agent: Parameters<typeof matchesWorker>[1]) {
    const id = agent.metadata?.[CORE_BOT_TASK_ID_KEY];
    const task = typeof id === "string" ? rt.eventStore.getTask(id) : undefined;
    const local = rt.hostRegistry.getSelf().serverId;
    return task &&
      (task.controllerId || task.botAgentId) === rt.botSession.getState().agentId &&
      matchesWorker(task, agent, local, local)
      ? task
      : undefined;
  }
  const unsubPermBefore = server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
    if (!tagged(agent)) return;
    const rt = await ensureRuntime(paseo);
    if (rt.botSession.isMainBotMetadata(agent.metadata)) {
      rt.botSession.permissionChanged(agent.id);
      if (!agent.background || !(await rt.botSession.isPrimary(agent.id, agent.workspaceId))) return;
      if (await rt.botSession.approveMainTool(agent, request)) return;
      const self = rt.hostRegistry.getSelf();
      await rt.decisionRouter.createFromPermissionRequest({
        botAgentId: agent.id,
        targetServerId: self.serverId,
        targetHostLabel: self.label,
        projectName: "Core Bot",
        workerAgentId: agent.id,
        request,
      });
      return;
    }
    const task = localWorker(rt, agent);
    if (!task) return;

    await rt.decisionRouter.createFromPermissionRequest({
      taskId: task.id,
      targetServerId: task.targetServerId,
      targetHostLabel: task.targetHostLabel,
      projectName: task.projectName,
      workerAgentId: agent.id,
      request,
    });
  });

  const unsubPermAfter = server.addHook(
    "agent.permission.after",
    async ({ agent, requestId, resolution }, { paseo }) => {
      if (!tagged(agent)) return;
      const rt = await ensureRuntime(paseo);
      rt.botSession.permissionChanged(agent.id);
      if (
        rt.botSession.isMainBotMetadata(agent.metadata)
          ? !agent.background || !(await rt.botSession.isPrimary(agent.id, agent.workspaceId))
          : !localWorker(rt, agent)
      )
        return;
      const self = rt.hostRegistry.getSelf();
      await rt.decisionRouter.markPermissionResolvedExternally({
        targetServerId: self.serverId,
        workerAgentId: agent.id,
        permissionRequestId: requestId,
        resolution,
      });
    },
  );

  const unsubTurnBefore = server.addHook("agent.turn.before", async ({ agent, turnId }, { paseo }) => {
    if (!tagged(agent)) return;
    const rt = await ensureRuntime(paseo);
    if (agent.metadata[CORE_BOT_ROLE_KEY] === "worker") {
      const task = localWorker(rt, agent);
      if (task && turnId && !task.ignoredTurns?.includes(turnId)) {
        if (task.pause?.pending) await rt.workerManager.reconcileResume(task);
        else if (task.status === "running") await rt.eventStore.updateTask(task.id, { turnId }, task);
        else if (
          (task.status === "completed" || task.status === "failed") &&
          !task.results?.some((r) => r.turnId === turnId)
        ) {
          const resumed = await rt.eventStore.updateTask(
            task.id,
            {
              turnId,
              runId: "native-" + turnId,
              attempt: 0,
              steps: [],
              summary: "",
              lastError: "",
              status: "running",
              workerStatus: "running",
            },
            task,
          );
          if (resumed) void rt.workerManager.startTracking(resumed);
        }
      }
      return;
    }
    if (!agent.background || !(await rt.botSession.isPrimary(agent.id, agent.workspaceId))) return;
    const scope = TargetScopeSchema.safeParse(agent.metadata[CORE_BOT_SCOPE_KEY]);
    rt.messages.begin(agent.id, turnId, scope.success ? scope.data : undefined);
    if (rt.botSession.getState().pause?.pending) await rt.workerManager.reconcileResume();
    void rt.messages
      .linkTurn(rt.botSession.paseo, agent.id, turnId)
      .catch((e) => console.warn("[core-bot] turn reference", e));
    rt.botSession.updateLiveAgent({ ...agent, status: "running" });
    rt.broadcast();
  });

  const unsubTurnAfter = server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, { paseo }) => {
    if (!tagged(agent)) return;
    const rt = await ensureRuntime(paseo);
    if (rt.botSession.isMainBotMetadata(agent.metadata)) {
      if (!agent.background || !(await rt.botSession.isPrimary(agent.id, agent.workspaceId))) return;
      rt.botSession.updateLiveAgent({
        ...agent,
        status: outcome.kind === "failed" ? "error" : "idle",
      });
      rt.broadcast();
      if (rt.botSession.getState().pause?.pending) await rt.workerManager.reconcileResume();
      const reason = outcome.kind === "failed" ? errorText(outcome.error) : "";
      const direct = executionQuota(reason);
      const warning =
        outcome.kind === "completed" ||
        (outcome.kind === "failed" && (direct || classifyFailure(reason) === "business"))
          ? await rt.messages
              .turnQuotaWarning(rt.botSession.paseo, agent.id, turnId, reason)
              .catch(() => direct)
          : undefined;
      const paused = warning
        ? await rt.botSession.failure(warning, turnId, undefined, true)
        : outcome.kind === "failed" && (await rt.botSession.failure(reason, turnId));
      await rt.messages.finish(rt.botSession.paseo, agent.id, turnId, outcome, paused);
      return;
    }
    const task = localWorker(rt, agent);
    if (
      !task ||
      paseo.agents.ref(agent.id).current()?.nextTurnPending ||
      (turnId && (task.ignoredTurns?.includes(turnId) || (task.turnId && task.turnId !== turnId)))
    )
      return;
    if (task.pause?.pending) await rt.workerManager.reconcileResume(task);
    if (outcome.kind === "completed") {
      await rt.workerManager.handleWorkerTurnSettled(task.id, paseo, agent.id, turnId);
    } else if (outcome.kind === "failed") {
      await rt.workerManager.handleWorkerFailed(
        task.id,
        [outcome.error.code, outcome.error.message].filter(Boolean).join(" "),
        turnId,
      );
    } else {
      await rt.workerManager.handleWorkerCanceled(task.id, turnId);
    }
  });

  // The channel owns user-visible history. Internal agent prompts never enter this log.
  server.handle(recoveryRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    const result = await rt.workerManager.recover(input);
    rt.broadcast();
    return result;
  });

  server.handle(searchMessagesRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.agentId !== rt.botSession.getState().agentId) throw new Error("请重新连接主会话");
    await rt.messages.load(input.agentId);
    return rt.messages.search(input.agentId, input.query);
  });

  server.handle(previousMessagesRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.agentId !== rt.botSession.getState().agentId) throw new Error("当前对话已切换");
    return rt.messages.page(input.agentId, input.before);
  });

  server.handle(clarifyMessageRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.agentId !== rt.botSession.getState().agentId) throw Error("会话已切换");
    if (input.id.startsWith("resume:")) return rt.executions.resume(input.id, input.taskId);
    return rt.inbox.clarify(input.agentId, input.id, input.taskId);
  });

  server.handle(manageMemoryRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    await rt.botSession.assertSendable(input.agentId);
    const rows = await manageMemory(rt.botSession, rt.eventStore, rt.hostRegistry, input);
    if (input.op !== "search") rt.broadcast();
    return rows;
  });
  server.handle(privateQuestionRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    await rt.botSession.assertSendable(input.agentId);
    return rt.inbox.privateQuestion(input);
  });
  server.handle(sendMessageRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (rt.messages.readOnly) throw Error("本机身份待核对，暂时只能查看历史");
    if (input.agentId !== rt.botSession.getState().agentId) {
      throw new Error("当前会话已切换，请重新确认后再发送");
    }

    const host = rt.hostRegistry
      .getHosts()
      .find((h) => h.serverId === input.serverId && h.status === "online");
    const project = rt.hostRegistry
      .getProjects()
      .find((p) => p.serverId === input.serverId && p.projectId === input.projectId);
    if ((input.serverId && !host) || (input.projectId && !project) ||
        (input.expectedRoot && input.expectedRoot !== project?.rootPath)) {
      rt.broadcast();
      throw new Error("所选目标已不可用，请刷新并重新选择");
    }
    // Authorize the current session, then durably acknowledge the request.
    // No model turn or project side effect is awaited by this RPC.
    if (!input.clientMessageId) throw Error("缺少请求编号");
    await rt.botSession.assertSendable(input.agentId);
    return rt.inbox.submit(
      input,
      host && {
        serverId: host.serverId,
        hostLabel: host.label,
        projectId: project?.projectId,
        projectName: project?.projectName,
        projectPath: project?.rootPath,
      },
    );
  });

  server.handle(listSessionsRpc, async (_, { paseo }) => (await ensureRuntime(paseo)).botSession.sessions());

  server.handle(selectSessionRpc, async ({ agentId }, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    const state = await rt.botSession.ensureMainSession(currentSettings);
    if (agentId !== state.agentId) throw new Error("Core Bot 只使用一个主会话，请通过搜索查看旧消息");
    rt.broadcast();
    if (state.initError) throw new Error(state.initError);
    return rt.buildSnapshot();
  });

  // RPC handlers
  server.handle(getBootstrapRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.ensureBot !== false) {
      const state = await rt.botSession.ensureMainSession(currentSettings);
    } else {
      await rt.botSession.reconcileClosedPrimary();
    }
    const snapshot = rt.buildSnapshot();
    rt.broadcast();
    return snapshot;
  });

  server.handle(resetBotSessionRpc, async (_, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    await rt.botSession.ensureMainSession(currentSettings);
    const snapshot = rt.buildSnapshot();
    rt.broadcast();
    return snapshot;
  });

  server.handle(resolveDecisionRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.decisionId.startsWith("peer:")) {
      const result = await rt.executions.decide(input);
      rt.broadcast();
      return result;
    }
    const result = await rt.decisionRouter.resolveDecision(input);
    if (result.ok && result.decision?.taskId) await rt.workerManager.recoverActiveWatchers();
    return result;
  });

  server.handle(workerFollowupRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (rt.eventStore.getTask(input.taskId)?.jobId) throw Error("请引用原消息进行操作");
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

  server.handle(listTargetsRpc, async (input, { paseo }) => {
    const rt = await ensureRuntime(paseo);
    if (input.localOnly) {
      await rt.hostRegistry.refreshLocalProjects();
      return {
        hosts: rt.hostRegistry.getHosts().filter((h) => h.isLocal),
        projects: rt.hostRegistry.getProjects().filter((p) => p.isLocal),
      };
    }
    await rt.hostRegistry.refreshTargets();
    return {
      hosts: rt.hostRegistry.getHosts(),
      coverage: rt.hostRegistry.getCoverage(),
      projects: rt.hostRegistry.getProjects(),
    };
  });

  // Live Monitor subscription
  server.handle(monitorSubscription, async (_input, { paseo, push, signal }) => {
    const rt = await ensureRuntime(paseo);
    if (!_input.passive) {
      const state = await rt.botSession.ensureMainSession(currentSettings);
    }

    if (signal.aborted) return () => {};

    await push(rt.buildSnapshot());
    const remove = rt.addSubscriber(push);
    // Also reconcile after a screen reconnect. Deliver the existing transcript
    // first so neither directory I/O nor a remote host holds up the composer.
    if (!_input.passive) {
      void Promise.all([rt.hostRegistry.refreshTargets(), rt.eventStore.mergeAll()])
        .then(() => rt.workerManager.recoverActiveWatchers())
        .then(rt.broadcast)
        .catch((err) => console.warn("[core-bot] monitor recovery", err));
    }
    return () => {
      remove();
    };
  });

  return async () => {
    disposeDictation();
    unsubSettings();
    unsubOpenBefore();
    unsubPermBefore();
    unsubPermAfter();
    unsubTurnBefore();
    unsubTurnAfter();
    subscribers.clear();
    if (runtime) {
      await runtime.dispose();
      runtime = null;
    }
    runtimeInitPromise = null;
  };
}
