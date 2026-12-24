import crypto from "node:crypto";
import path from "node:path";
import type { PaseoAgent, PaseoApi } from "@getpaseo/client";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import type { PluginNotifications } from "@getpaseo/plugin/server";
import {
  CORE_BOT_ROLE_KEY,
  CORE_BOT_TASK_ID_KEY,
  type TargetScope,
  type TaskRecord,
  type TaskStep,
} from "../shared/contracts";
import { findWorkerPreset } from "../shared/presets";
import type { CoreBotSettingsValues } from "../shared/settings";
import type { BotSessionManager } from "./bot-session";
import type { DecisionRouter } from "./decision-router";
import type { CoreBotEventStore } from "./event-store";
import type { HostRegistry } from "./host-registry";

export interface DispatchWorkerInput {
  title: string;
  mandate: string;
  hostQuery?: string;
  projectQuery?: string;
  projectPath?: string;
  scopeHint?: TargetScope | null;
  presetId?: string;
  profileId?: string;
  provider?: string;
  workspaceMode?: "directory" | "worktree";
  branchName?: string;
  initialSteps?: string[];
}

export type DispatchWorkerResult =
  | { ok: true; task: TaskRecord }
  | { ok: false; error: string; ambiguousCandidates?: Array<{ serverId: string; hostLabel: string; projectName: string; rootPath: string }> };

interface ActiveWatcher {
  taskId: string;
  serverId: string;
  workerAgentId: string;
  lastStatus: string | null;
  notifiedTerminal: boolean;
  stop: () => void;
}

function slugifyBranch(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = crypto.randomBytes(2).toString("hex");
  return `core-bot/${cleaned || "task"}-${suffix}`;
}

function extractLastAssistantSummary(items: AgentTimelineItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type === "assistant_message" && item.text.trim()) {
      const text = item.text.trim();
      return text.length > 900 ? `${text.slice(0, 900)}…` : text;
    }
  }
  return null;
}

export class WorkerManager {
  private readonly localPaseo: PaseoApi;
  private readonly hostRegistry: HostRegistry;
  private readonly eventStore: CoreBotEventStore;
  private readonly botSession: BotSessionManager;
  private readonly decisionRouter: DecisionRouter;
  private readonly notifications: PluginNotifications;
  private readonly getSettings: () => CoreBotSettingsValues;
  private watchers = new Map<string, ActiveWatcher>();
  private disposed = false;

  constructor(options: {
    localPaseo: PaseoApi;
    hostRegistry: HostRegistry;
    eventStore: CoreBotEventStore;
    botSession: BotSessionManager;
    decisionRouter: DecisionRouter;
    notifications: PluginNotifications;
    getSettings: () => CoreBotSettingsValues;
  }) {
    this.localPaseo = options.localPaseo;
    this.hostRegistry = options.hostRegistry;
    this.eventStore = options.eventStore;
    this.botSession = options.botSession;
    this.decisionRouter = options.decisionRouter;
    this.notifications = options.notifications;
    this.getSettings = options.getSettings;
  }

  async recoverActiveWatchers(): Promise<void> {
    const tasks = this.eventStore.getProjection().tasks;
    for (const task of tasks) {
      if (
        task.workerAgentId &&
        (task.status === "running" || task.status === "waiting_decision" || task.status === "queued")
      ) {
        void this.startTracking(task);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const watcher of this.watchers.values()) {
      watcher.stop();
    }
    this.watchers.clear();
  }

  async dispatchWorker(input: DispatchWorkerInput): Promise<DispatchWorkerResult> {
    const settings = this.getSettings();
    const self = this.hostRegistry.getSelf();

    // 1. Resolve target host + project
    let targetServerId = self.serverId;
    let targetHostLabel = self.label;
    let projectId: string | undefined;
    let projectName = "";
    let projectPath = "";

    const resolution = this.hostRegistry.resolveTarget({
      hostQuery: input.hostQuery,
      projectQuery: input.projectQuery,
      pathQuery: input.projectPath,
      scopeHint: input.scopeHint,
    });

    if (resolution.kind === "matched") {
      targetServerId = resolution.project.serverId;
      targetHostLabel = resolution.project.hostLabel;
      projectId = resolution.project.projectId;
      projectName = resolution.project.projectName;
      projectPath = resolution.project.rootPath;
    } else if (resolution.kind === "ambiguous" && !input.projectPath) {
      return {
        ok: false,
        error: "匹配到多个候选项目，请先向用户确认具体目标主机和项目。",
        ambiguousCandidates: resolution.candidates.map((c) => ({
          serverId: c.serverId,
          hostLabel: c.hostLabel,
          projectName: c.projectName,
          rootPath: c.rootPath,
        })),
      };
    } else if (input.projectPath) {
      // Allow explicit path when not registered as a Paseo project yet
      const matchedHost = input.hostQuery
        ? this.hostRegistry
            .getHosts()
            .find(
              (h) =>
                h.serverId === input.hostQuery ||
                h.label.toLowerCase().includes(input.hostQuery!.toLowerCase()),
            )
        : undefined;
      targetServerId = matchedHost?.serverId ?? input.scopeHint?.serverId ?? self.serverId;
      targetHostLabel = matchedHost?.label ?? this.hostRegistry.getHostLabel(targetServerId);
      projectPath = input.projectPath;
      projectName = input.projectQuery || path.basename(input.projectPath) || input.projectPath;
    } else {
      return {
        ok: false,
        error:
          "未找到匹配的项目。请先调用 corebot_list_targets 查看各主机已注册项目，或向用户确认目标路径。",
      };
    }

    // 2. Resolve target host API
    let targetApi: PaseoApi;
    try {
      targetApi = await this.hostRegistry.getClient(targetServerId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `无法连接到目标主机 ${targetHostLabel}：${msg}` };
    }

    // 3. Resolve preset / Paseo Profile / provider
    const preset = findWorkerPreset(input.presetId || settings.defaultPresetId);
    const profile = input.profileId
      ? await this.hostRegistry.getFullProfileById(input.profileId)
      : null;

    let providerSpec = input.provider?.trim() || "";
    if (!providerSpec && profile && typeof profile.provider === "string") {
      providerSpec =
        typeof profile.model === "string" && profile.model
          ? `${profile.provider}/${profile.model}`
          : profile.provider;
    }
    if (!providerSpec && settings.defaultWorkerProvider.trim()) {
      providerSpec = settings.defaultWorkerProvider.trim();
    }
    if (!providerSpec) {
      const targetProviders = await this.hostRegistry.getProvidersForHost(targetServerId);
      if (targetProviders.length === 0) {
        return {
          ok: false,
          error: `目标主机 ${targetHostLabel} 上未检测到可用的 Agent Provider。`,
        };
      }
      providerSpec = targetProviders[0].id;
    }

    const workspaceMode = input.workspaceMode ?? settings.workspaceMode ?? "directory";
    const now = new Date().toISOString();
    const taskId = `task_${crypto.randomBytes(6).toString("hex")}`;
    const initialSteps: TaskStep[] =
      input.initialSteps && input.initialSteps.length > 0
        ? input.initialSteps.map((title, idx) => ({
            id: `step_${idx + 1}`,
            title,
            status: idx === 0 ? "in_progress" : "pending",
            updatedAt: now,
          }))
        : [
            { id: "step_1", title: "分析需求与相关代码", status: "in_progress", updatedAt: now },
            { id: "step_2", title: "实施改动与本地验证", status: "pending", updatedAt: now },
            { id: "step_3", title: "汇报结果等待 Review", status: "pending", updatedAt: now },
          ];

    const draftTask: TaskRecord = {
      id: taskId,
      title: input.title,
      mandate: input.mandate,
      presetId: preset.id,
      profileId: profile && typeof profile.id === "string" ? profile.id : undefined,
      executionTargetKind: "worker",
      targetServerId,
      targetHostLabel,
      projectId,
      projectName,
      projectPath,
      workspaceMode,
      status: "queued",
      steps: initialSteps,
      originServerId: self.serverId,
      createdAt: now,
      updatedAt: now,
    };

    await this.eventStore.createTask(draftTask);

    // 4. Open or create workspace on target host
    try {
      const workspaceHandle = await this.prepareTargetWorkspace(targetApi, {
        projectPath,
        projectId,
        workspaceMode,
        branchName: input.branchName,
        title: input.title,
      });

      const systemPromptParts = [preset.systemPrompt];
      if (profile && typeof profile.systemPrompt === "string" && profile.systemPrompt.trim()) {
        systemPromptParts.push(profile.systemPrompt.trim());
      }

      const workerPrompt = [
        `## 任务：${input.title}`,
        "",
        "### Mandate（目标与边界）",
        input.mandate,
        "",
        "### 初始步骤",
        ...initialSteps.map((s, idx) => `${idx + 1}. ${s.title}`),
        "",
        "### 交付要求",
        "- 推进过程中尽量通过任务清单/清晰阶段说明汇报进度。",
        "- 完成后请明确列出：根因/改动文件、验证方式与结果、以及待人类 Review 的注意事项。",
        "- 默认不要自动执行 git push 或合并主分支。",
      ].join("\n");

      const botAgentId = this.botSession.getState().agentId;
      const agentHandle = await workspaceHandle.agents.create({
        config: {
          provider: providerSpec,
          systemPrompt: systemPromptParts.join("\n\n"),
          ...(profile && typeof profile.modeId === "string" ? { modeId: profile.modeId } : {}),
          ...(profile && typeof profile.thinkingOptionId === "string"
            ? { thinkingOptionId: profile.thinkingOptionId }
            : {}),
          ...(profile && typeof profile.options === "object" && profile.options !== null
            ? { options: profile.options as Record<string, unknown> }
            : {}),
        },
        title: `[Core Bot] ${input.title}`,
        prompt: workerPrompt,
        ...(botAgentId ? { parent: { serverId: self.serverId, agentId: botAgentId } } : {}),
        labels: {
          "core-bot.role": "worker",
          "core-bot.task-id": taskId,
        },
        metadata: {
          [CORE_BOT_ROLE_KEY]: "worker",
          [CORE_BOT_TASK_ID_KEY]: taskId,
        },
      });

      const updatedTask =
        (await this.eventStore.updateTask(taskId, {
          status: "running",
          workspaceId: workspaceHandle.id,
          workerAgentId: agentHandle.id,
          workerStatus: agentHandle.status ?? "running",
        })) ?? {
          ...draftTask,
          status: "running",
          workspaceId: workspaceHandle.id,
          workerAgentId: agentHandle.id,
        };

      void this.startTracking(updatedTask);
      return { ok: true, task: updatedTask };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.eventStore.updateTask(taskId, {
        status: "failed",
        lastError: msg,
      });
      return { ok: false, error: `在 ${targetHostLabel}/${projectName} 启动 Worker 失败：${msg}` };
    }
  }

  private async prepareTargetWorkspace(
    targetApi: PaseoApi,
    options: {
      projectPath: string;
      projectId?: string;
      workspaceMode: "directory" | "worktree";
      branchName?: string;
      title: string;
    },
  ) {
    if (options.workspaceMode === "worktree") {
      return await targetApi.workspaces.create({
        source: {
          kind: "worktree",
          cwd: options.projectPath,
          ...(options.projectId ? { projectId: options.projectId } : {}),
          action: "branch-off",
          branchName: options.branchName?.trim() || slugifyBranch(options.title),
        },
        title: options.title,
      });
    }

    // Default: directly work in the project's local directory (reuse existing active directory workspace if present)
    try {
      const listed = await targetApi.workspaces.list({
        filter: { cwd: options.projectPath },
        page: { limit: 20 },
      });
      const reusable = (listed.entries ?? []).find(
        (w) =>
          w.workspaceKind !== "worktree" &&
          (w.workspaceDirectory === options.projectPath ||
            w.projectRootPath === options.projectPath),
      );
      if (reusable) {
        return targetApi.workspaces.ref(reusable.id);
      }
    } catch {
      // fall through to open/create
    }

    try {
      return await targetApi.workspaces.open(options.projectPath);
    } catch {
      return await targetApi.workspaces.create({
        source: {
          kind: "directory",
          path: options.projectPath,
          ...(options.projectId ? { projectId: options.projectId } : {}),
        },
      });
    }
  }

  async startTracking(task: TaskRecord): Promise<void> {
    if (this.disposed || !task.workerAgentId) return;
    if (this.watchers.has(task.id)) return;

    const workerAgentId = task.workerAgentId;
    const serverId = task.targetServerId;

    let targetApi: PaseoApi;
    try {
      targetApi = await this.hostRegistry.getClient(serverId);
    } catch (err) {
      console.error(`[core-bot] cannot track worker ${workerAgentId} on ${serverId}:`, err);
      return;
    }

    const workerRef = targetApi.agents.ref(workerAgentId);
    const cleanups: Array<() => void> = [];

    const watcher: ActiveWatcher = {
      taskId: task.id,
      serverId,
      workerAgentId,
      lastStatus: task.workerStatus ?? "running",
      notifiedTerminal: false,
      stop: () => {
        for (const fn of cleanups) {
          try {
            fn();
          } catch {
            // ignore
          }
        }
        this.watchers.delete(task.id);
      },
    };
    this.watchers.set(task.id, watcher);

    const handleSnapshot = async (snapshot: PaseoAgent | null) => {
      if (!snapshot || this.disposed) return;
      const currentTask = this.eventStore.getTask(task.id);
      if (!currentTask) {
        watcher.stop();
        return;
      }

      const prevStatus = watcher.lastStatus;
      watcher.lastStatus = snapshot.status;

      // Sync any pending permissions to interactive Decision Cards
      for (const perm of snapshot.pendingPermissions ?? []) {
        await this.decisionRouter.createFromPermissionRequest({
          taskId: currentTask.id,
          targetServerId: serverId,
          targetHostLabel: currentTask.targetHostLabel,
          projectName: currentTask.projectName,
          workerAgentId,
          request: perm,
        });
      }

      if (snapshot.archivedAt && currentTask.status !== "canceled" && currentTask.status !== "completed") {
        await this.eventStore.updateTask(currentTask.id, {
          status: "canceled",
          workerStatus: "closed",
        });
        watcher.stop();
        return;
      }

      if (snapshot.status === "error") {
        const errMsg = snapshot.lastError || "Worker 执行发生错误";
        await this.eventStore.updateTask(currentTask.id, {
          status: "failed",
          workerStatus: "error",
          lastError: errMsg,
        });
        if (!watcher.notifiedTerminal) {
          watcher.notifiedTerminal = true;
          await this.notifyBotOfWorkerResult(currentTask.id, "failed", errMsg);
        }
        return;
      }

      if (
        snapshot.status === "idle" &&
        (snapshot.pendingPermissions?.length ?? 0) === 0 &&
        prevStatus === "running"
      ) {
        await this.handleWorkerTurnSettled(currentTask.id, targetApi, workerAgentId);
      } else if (snapshot.status === "running" && currentTask.workerStatus !== "running") {
        watcher.notifiedTerminal = false;
        await this.eventStore.updateTask(currentTask.id, {
          status: (snapshot.pendingPermissions?.length ?? 0) > 0 ? "waiting_decision" : "running",
          workerStatus: "running",
        });
      }
    };

    // 1. Live agent_update stream
    const unsubAgent = workerRef.subscribe((update) => {
      if (update.kind === "upsert" && update.agent) {
        void handleSnapshot(update.agent);
      }
    });
    cleanups.push(unsubAgent);

    // 2. Live timeline stream (captures todo steps, permissions, turn_completed/turn_failed)
    try {
      const timelineSub = workerRef.timeline.subscribe((ev) => {
        if (!("event" in ev)) return;
        const inner = ev.event;
        if (inner.type === "timeline" && inner.item.type === "todo") {
          const now = new Date().toISOString();
          const mappedSteps: TaskStep[] = inner.item.items.map((item, idx) => ({
            id: item.id || `todo_${idx + 1}`,
            title: item.text,
            status: item.completed
              ? "completed"
              : item.status === "in_progress"
                ? "in_progress"
                : "pending",
            updatedAt: now,
          }));
          if (mappedSteps.length > 0) {
            void this.eventStore.updateTask(task.id, { steps: mappedSteps });
          }
        } else if (inner.type === "permission_requested") {
          const currentTask = this.eventStore.getTask(task.id);
          if (currentTask) {
            void this.decisionRouter.createFromPermissionRequest({
              taskId: currentTask.id,
              targetServerId: serverId,
              targetHostLabel: currentTask.targetHostLabel,
              projectName: currentTask.projectName,
              workerAgentId,
              request: inner.request,
            });
          }
        } else if (inner.type === "permission_resolved") {
          void this.decisionRouter.markPermissionResolvedExternally({
            targetServerId: serverId,
            workerAgentId,
            permissionRequestId: inner.requestId,
            resolution: inner.resolution,
          });
        } else if (inner.type === "turn_completed") {
          void this.handleWorkerTurnSettled(task.id, targetApi, workerAgentId);
        } else if (inner.type === "turn_failed") {
          void this.eventStore
            .updateTask(task.id, {
              status: "failed",
              workerStatus: "error",
              lastError: inner.error,
            })
            .then(() => this.notifyBotOfWorkerResult(task.id, "failed", inner.error));
        }
      });
      cleanups.push(() => {
        void timelineSub.release().catch(() => {});
      });
    } catch (err) {
      console.error("[core-bot] failed to subscribe worker timeline:", err);
    }

    // 3. Initial refresh + resilient fallback poll (covers remote reconnect gaps)
    const poll = async () => {
      try {
        const res = await workerRef.refresh();
        if (res?.agent) {
          await handleSnapshot(res.agent);
        }
      } catch {
        // transient network error on remote host
      }
    };
    void poll();
    const timer = setInterval(() => {
      const currentTask = this.eventStore.getTask(task.id);
      if (
        !currentTask ||
        currentTask.status === "completed" ||
        currentTask.status === "canceled" ||
        currentTask.status === "failed"
      ) {
        watcher.stop();
        return;
      }
      void poll();
    }, 15000);
    cleanups.push(() => clearInterval(timer));
  }

  async handleWorkerTurnSettled(
    taskId: string,
    targetApi: PaseoApi,
    workerAgentId: string,
  ): Promise<void> {
    const task = this.eventStore.getTask(taskId);
    if (!task) return;

    const watcher = this.watchers.get(taskId);
    const hasPendingDecisions = this.eventStore
      .getProjection()
      .decisions.some((d) => d.taskId === taskId && d.status === "pending");
    if (hasPendingDecisions) {
      return;
    }

    let summary = task.summary || "Worker 已完成本轮执行，请查看详细改动。";
    try {
      const tail = await targetApi.agents.ref(workerAgentId).timeline.refetch({
        direction: "tail",
        limit: 1,
        wholeTurns: true,
      });
      const items = (tail.entries ?? []).map((entry) => entry.item);
      const extracted = extractLastAssistantSummary(items);
      if (extracted) {
        summary = extracted;
      }
    } catch {
      // keep fallback summary
    }

    const now = new Date().toISOString();
    const updatedSteps = task.steps.map((step) =>
      step.status === "in_progress" ? { ...step, status: "completed" as const, updatedAt: now } : step,
    );

    await this.eventStore.updateTask(taskId, {
      status: "completed",
      workerStatus: "idle",
      summary,
      steps: updatedSteps,
    });

    if (watcher && !watcher.notifiedTerminal) {
      watcher.notifiedTerminal = true;
      await this.notifyBotOfWorkerResult(taskId, "completed", summary);
    }
  }

  private async notifyBotOfWorkerResult(
    taskId: string,
    outcome: "completed" | "failed",
    detail: string,
  ): Promise<void> {
    const task = this.eventStore.getTask(taskId);
    if (!task) return;

    const botAgentId = this.botSession.getState().agentId;
    if (botAgentId) {
      const msg = [
        `[Worker 汇报] 任务「${task.title}」(${task.targetHostLabel} / ${task.projectName}, taskId: ${task.id}, workerId: ${task.workerAgentId ?? "unknown"}) 已${outcome === "completed" ? "完成本轮执行" : "执行失败"}。`,
        "",
        outcome === "completed" ? "Worker 汇报摘要：" : "错误信息：",
        detail,
        "",
        "请用简洁清晰的中文向用户汇总关键结果/改动与建议的下一步（默认等待用户 Review，不要擅自 merge/push）；如果 Worker 提出了需要人类拍板的选项，请调用 corebot_post_decision 发出交互决策卡片。",
      ].join("\n");

      try {
        await this.localPaseo.agents
          .ref(botAgentId)
          .send(msg, { activeTurnBehavior: "queue" });
      } catch (err) {
        console.error("[core-bot] failed to notify main bot agent:", err);
      }
    }

    if (this.getSettings().autoNotifyOnFinish) {
      void this.notifications
        .send({
          title:
            outcome === "completed"
              ? `Core Bot 任务完成 · ${task.projectName}`
              : `Core Bot 任务失败 · ${task.projectName}`,
          body: `${task.title}: ${detail.slice(0, 120)}`,
          key: `core-bot-task-${task.id}-${outcome}`,
          open: { type: "screen", screenId: "core-bot" },
        })
        .catch(() => {});
    }
  }

  async inspectWorker(taskId: string): Promise<{
    ok: boolean;
    task?: TaskRecord;
    liveStatus?: string | null;
    pendingPermissions?: number;
    recentSummary?: string | null;
    error?: string;
  }> {
    const task = this.eventStore.getTask(taskId);
    if (!task) return { ok: false, error: `未找到任务 ${taskId}` };
    if (!task.workerAgentId) return { ok: true, task, liveStatus: null, pendingPermissions: 0 };

    try {
      const api = await this.hostRegistry.getClient(task.targetServerId);
      const ref = api.agents.ref(task.workerAgentId);
      const refreshed = await ref.refresh();
      const tail = await ref.timeline
        .refetch({ direction: "tail", limit: 1, wholeTurns: true })
        .catch(() => null);
      const items = (tail?.entries ?? []).map((e) => e.item);
      return {
        ok: true,
        task,
        liveStatus: refreshed?.agent.status ?? task.workerStatus ?? null,
        pendingPermissions: refreshed?.agent.pendingPermissions?.length ?? 0,
        recentSummary: extractLastAssistantSummary(items),
      };
    } catch (err) {
      return {
        ok: false,
        task,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async followupWorker(input: {
    taskId: string;
    message?: string;
    action: "send" | "cancel" | "archive";
  }): Promise<{ ok: boolean; error?: string }> {
    const task = this.eventStore.getTask(input.taskId);
    if (!task) return { ok: false, error: `未找到任务 ${input.taskId}` };
    if (!task.workerAgentId) return { ok: false, error: "该任务尚未关联 Worker Session" };

    try {
      const api = await this.hostRegistry.getClient(task.targetServerId);
      const ref = api.agents.ref(task.workerAgentId);

      if (input.action === "archive" || input.action === "cancel") {
        await ref.archive();
        await this.eventStore.updateTask(task.id, {
          status: "canceled",
          workerStatus: "closed",
        });
        this.watchers.get(task.id)?.stop();
        return { ok: true };
      }

      const text = input.message?.trim();
      if (!text) return { ok: false, error: "请输入要发送给 Worker 的消息内容" };

      await ref.send(text, { activeTurnBehavior: "queue" });
      await this.eventStore.updateTask(task.id, {
        status: "running",
        workerStatus: "running",
      });
      const existingWatcher = this.watchers.get(task.id);
      if (existingWatcher) {
        existingWatcher.notifiedTerminal = false;
        existingWatcher.lastStatus = "running";
      } else {
        const refreshedTask = this.eventStore.getTask(task.id);
        if (refreshedTask) {
          void this.startTracking(refreshedTask);
        }
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
