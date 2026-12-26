import type { ParallelScheduler } from "./parallel-scheduler";
import { checkedModelOptions, normalizedComposer } from "./composer-options";
import { committee, includedRuns } from "./committee-delivery";
import { deliverResult } from "./result-delivery";
import { continueAgent, stopAgent, restoreAgent } from "./native-session";
import {
  quotaWarning,
  reportId,
  classifyFailure,
  errorText,
  pauseFor,
  runOf,
  sourceOf,
  stopTarget, stopState, stopNotice, type StopState,
  terminal,
  upstreamFor,
} from "./execution";
import {
  matchesWorker, resolveWorkerMode, restrictedWorkerMode, RestrictedModeError, verifiedWorker,
  readOnlyUnavailable, requestsReadOnly, requiresReadOnly,
} from "./worker-ownership";
import crypto from "node:crypto";
import type { PluginNotifications } from "@getpaseo/plugin/server";
import type { AgentTimelineItem, PaseoAgent, PaseoApi } from "./paseo-types";
import {
  CORE_BOT_ROLE_KEY,
  CORE_BOT_TASK_ID_KEY,
  type PendingDispatchSpec,
  type TargetScope,
  type TaskKind,
  type TaskOrchestrationKind,
  type TaskRecord,
  type TaskStep,
} from "../shared/contracts";
import { findWorkerPreset } from "../shared/presets";
import type { CoreBotSettingsValues } from "../shared/settings";
import type { BotSessionManager } from "./bot-session";
import type { DecisionRouter } from "./decision-router";
import type { CoreBotEventStore } from "./event-store";
import { sameProjectPath, type HostRegistry } from "./host-registry";
import { profileProviderSpec, providerFamily, selectWorkerModel } from "./model-selector";
import {
  NO_EDITS_SUFFIX,
  buildAdvisorPrompt,
  buildCommitteeExchangePrompt,
  buildCommitteePrompt,
  buildHandoffPrompt,
  buildUpstreamSummarySection,
} from "./orchestration-prompts";

export interface SubscriptionRecommendation {
  recommended: boolean;
  tool: "subscribe_agent";
  args: {
    agentId: string;
    serverId?: string;
  };
}

export interface DispatchWorkerInput {
  jobId?: string;
  composer?: PendingDispatchSpec["composer"];
  modeCeiling?: string;
  execution?: TaskRecord["execution"];
  lifetime?: TaskRecord["lifetime"];
  reuse?: TaskRecord;
  botAgentId?: string;
  sourceMessageId?: string;
  title: string;
  mandate: string;
  hostQuery?: string;
  projectId?: string;
  projectQuery?: string;
  projectPath?: string;
  scopeHint?: TargetScope | null;
  presetId?: string;
  profileId?: string;
  provider?: string;
  taskKind?: TaskKind;
  autoSelectModel?: boolean;
  avoidProviderFamilies?: string[];
  avoidModels?: string[];
  workspaceMode?: "directory" | "worktree";
  branchName?: string;
  initialSteps?: string[];
  dependsOn?: string[];
  dependencyFailurePolicy?: "fail_fast" | "continue";
  includeUpstreamSummaries?: boolean;
  orchestrationKind?: TaskOrchestrationKind;
  orchestrationGroupId?: string;
  parentTaskId?: string;
  readOnly?: boolean;
  titlePrefix?: string;
  promptOverride?: string;
}

export type DispatchWorkerResult =
  | {
      ok: true;
      task: TaskRecord;
      queuedForDependencies?: boolean;
      contrastSatisfied?: boolean;
      subscription?: SubscriptionRecommendation;
    }
  | {
      ok: false;
      error: string;
      blockedTaskId?: string;
      coverage?: ReturnType<HostRegistry["getCoverage"]>;
      ambiguousCandidates?: Array<{
        serverId: string;
        hostLabel: string;
        projectId: string;
        projectName: string;
        rootPath: string;
      }>;
    };

export interface OrchestratePlanTaskInput {
  key: string;
  title: string;
  mandate: string;
  dependsOnKeys?: string[];
  dependsOn?: string[];
  lifetime?: TaskRecord["lifetime"];
  dependencyFailurePolicy?: "fail_fast" | "continue";
  hostQuery?: string;
  projectId?: string;
  projectQuery?: string;
  projectPath?: string;
  presetId?: string;
  profileId?: string;
  provider?: string;
  taskKind?: TaskKind;
  autoSelectModel?: boolean;
  workspaceMode?: "directory" | "worktree";
  branchName?: string;
  initialSteps?: string[];
  includeUpstreamSummaries?: boolean;
  readOnly?: boolean;
}

export interface OrchestratePlanInput {
  botAgentId?: string;
  sourceMessageId?: string;
  scopeHint?: TargetScope | null;
  name: string;
  tasks: OrchestratePlanTaskInput[];
}

export interface HandoffWorkerInput {
  botAgentId?: string;
  sourceMessageId?: string;
  fromTaskId: string;
  title?: string;
  taskDescription: string;
  context: string;
  relevantFiles?: Array<{ path: string; note?: string } | string>;
  currentState: string;
  whatWasTried?: string[];
  decisions?: string[];
  acceptanceCriteria?: string[];
  constraints?: string[];
  hostQuery?: string;
  projectId?: string;
  projectQuery?: string;
  projectPath?: string;
  presetId?: string;
  profileId?: string;
  provider?: string;
  taskKind?: TaskKind;
  autoSelectModel?: boolean;
  workspaceMode?: "directory" | "worktree";
  branchName?: string;
  readOnly?: boolean;
  archiveSource?: boolean;
}

export interface StartCommitteeInput {
  botAgentId?: string;
  sourceMessageId?: string;
  scopeHint?: TargetScope | null;
  topic: string;
  problemPrompt: string;
  hostQuery?: string;
  projectId?: string;
  projectQuery?: string;
  projectPath?: string;
  memberA?: { profileId?: string; provider?: string; label?: string };
  memberB?: { profileId?: string; provider?: string; label?: string };
  workspaceMode?: "directory" | "worktree";
}

export interface ConsultAdvisorInput {
  botAgentId?: string;
  sourceMessageId?: string;
  scopeHint?: TargetScope | null;
  topic: string;
  question: string;
  considered?: string;
  relevantFiles?: string[];
  sourceTaskId?: string;
  hostQuery?: string;
  projectId?: string;
  projectQuery?: string;
  projectPath?: string;
  profileId?: string;
  provider?: string;
  forwardedSkill?: { name: string; args?: string };
  persistent?: boolean;
}

export interface CommitteeStatusSummary {
  groupId: string;
  readyForSynthesis: boolean;
  completedCount: number;
  runningCount: number;
  failedCount: number;
  members: Array<{
    taskId: string;
    title: string;
    status: TaskRecord["status"];
    provider?: string;
    workerAgentId?: string;
    summary?: string;
    lastError?: string;
  }>;
}

export interface OrchestrationAdvanceSummary {
  launched: TaskRecord[];
  failedDependents: Array<{ taskId: string; title: string; reason: string }>;
  committeeStatus?: CommitteeStatusSummary;
}

interface ActiveWatcher {
  taskId: string;
  serverId: string;
  workerAgentId: string;
  lastStatus: string | null;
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

function extractLastAssistantSummary(items: AgentTimelineItem[], full = false): string | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type === "assistant_message" && !("phase" in item && item.phase === "commentary") && item.text.trim()) {
      const text = item.text.trim();
      return !full && text.length > 900 ? `${text.slice(0, 900)}…` : text;
    }
  }
  return null;
}

class ReadOnlyIsolationError extends Error {
  constructor() {
    super(readOnlyUnavailable);
  }
}

// Lives only across the matching agents.create call. A task snapshot, a label
// lookup or a previous process can never supply the first Worker for a stop.
type Launch = {
  scope: string;
  creatingKey: string;
  initialScope?: string;
  first?: string;
  requested?: boolean;
  consumed?: boolean;
  sent?: boolean;
};
export type LocalStart = {
  binding?: StopBinding;
  source?: string;
  ready?: Promise<void>;
  notify?: () => void;
};
export type StopBinding = { target: string; scope: string; turn?: string; launch?: Launch };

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
  private readonly connecting = new Set<string>();
  private retry?: ReturnType<typeof setTimeout>;
  private settling = new Map<string, { priority: number; work: Promise<void> }>();
  private readonly reporting = new Set<string>();
  private readonly operating = new Set<string>();
  private readonly receiptChecks = new Map<string, { token: string; binding: string; expires: number }>();
  private readonly releases = new Set<Promise<unknown>>();
  private readonly candidates = new Set<string>();
  private readonly unarchive: typeof restoreAgent;

  private registration(task: TaskRecord) {
    return crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          task.id,
          task.jobId,
          task.botAgentId,
          task.originServerId,
          task.targetServerId,
          task.projectId,
          task.projectPath,
          task.sourceMessageId,
          task.mandate,
          task.modeCeiling,
          task.execution?.originServerId,
          task.execution?.originAgentId,
          task.execution?.publisher,
          task.execution?.fingerprint,
          // Old claims must retain their original digest on upgrade.
          ...(task.pendingDispatch?.composer ? [task.pendingDispatch.composer] : []),
        ]),
      )
      .digest("hex");
  }

  async registered(task: TaskRecord) {
    if (!task.jobId) return !task.execution;
    if (this.botSession.messages.readOnly) return false;
    if (task.id !== "task_" + task.jobId || task.controllerId || !this.canExecute(task)) return false;
    return this.botSession.messages.hasClaim("registration-" + task.id, this.registration(task));
  }

  canPublish: (task: TaskRecord, run: string) => boolean = (t) => !t.execution;
  canExecute: (task: TaskRecord) => boolean = (t) => !t.execution;
  private readonly scheduler?: ParallelScheduler;
  private readonly launchingQueued = new Set<string>();
  private readonly launches = new Map<string, Launch>();
  private readonly opening = new Map<string, ReturnType<PaseoApi["workspaces"]["create"]>>();

  constructor(options: {
    scheduler?: ParallelScheduler;
    unarchive?: typeof restoreAgent;
    localPaseo: PaseoApi;
    hostRegistry: HostRegistry;
    eventStore: CoreBotEventStore;
    botSession: BotSessionManager;
    decisionRouter: DecisionRouter;
    notifications: PluginNotifications;
    getSettings: () => CoreBotSettingsValues;
  }) {
    this.scheduler = options.scheduler;
    this.unarchive = options.unarchive ?? restoreAgent;
    this.localPaseo = options.localPaseo;
    this.hostRegistry = options.hostRegistry;
    this.eventStore = options.eventStore;
    this.botSession = options.botSession;
    this.decisionRouter = options.decisionRouter;
    this.notifications = options.notifications;
    this.getSettings = options.getSettings;
    this.hostRegistry.beforeDisconnect?.(async (serverId) => {
      for (const w of this.watchers.values()) if (w.serverId === serverId) w.stop();
      await Promise.allSettled([...this.releases, ...Array.from(this.settling.values(), (s) => s.work)]);
    });
  }

  async recoverActiveWatchers(reconnect: boolean | ReadonlySet<string> = false): Promise<void> {
    if (this.disposed) return;
    const self = this.hostRegistry.getSelf().serverId;
    for (const watcher of this.watchers.values()) {
      const task = this.eventStore.getTask(watcher.taskId);
      if (
        !task ||
        !this.controls(task) ||
        task.workerAgentId !== watcher.workerAgentId ||
        task.targetServerId !== watcher.serverId ||
        !["running", "waiting_decision", "queued"].includes(task.status) ||
        (reconnect === true ? watcher.serverId !== self : reconnect && reconnect.has(watcher.serverId))
      )
        watcher.stop();
    }
    const tasks = this.eventStore.getProjection?.().tasks ?? [];
    for (const task of tasks) {
      if (
        this.controls(task) &&
        task.workerAgentId &&
        (task.status === "running" || task.status === "waiting_decision" || task.status === "queued")
      ) {
        this.trackBackground(this.startTracking(task));
      }
    }
    // Recover queued dependent tasks whose upstream dependencies settled across a reload.
    for (const task of tasks) {
      if (
        task.originServerId === self &&
        task.status === "queued" &&
        !task.workerAgentId &&
        (task.pendingDispatch || task.dependsOn?.length)
      ) {
        this.trackBackground(
          this.tryAdvanceQueuedTask(task.id).catch((err) =>
            console.warn("[core-bot] recovering queued task", task.id, err),
          ),
        );
      }
    }
  }

  subscriptionActionFor(task: TaskRecord): SubscriptionRecommendation | undefined {
    if (
      !task.workerAgentId ||
      !this.controls(task) ||
      task.workerArchivedAt ||
      task.workerStatus === "unverified" ||
      task.nativeSubscribed ||
      terminal(task.status)
    )
      return undefined;
    const self = this.hostRegistry.getSelf().serverId;
    return {
      recommended: this.hostRegistry.isOrchestrationEnabled?.() ?? false,
      tool: "subscribe_agent",
      args: {
        agentId: task.workerAgentId,
        ...(task.targetServerId !== self ? { serverId: task.targetServerId } : {}),
      },
    };
  }

  async setNativeSubscribedByWorker(
    workerAgentId: string,
    subscribed: boolean,
    serverId?: string,
    seq?: number,
    checkOnly = false,
  ) {
    const matches = this.eventStore
      .getProjection()
      .tasks.filter(
        (t) =>
          this.controls(t) &&
          t.workerAgentId === workerAgentId &&
          t.targetServerId === (serverId || this.hostRegistry.getSelf().serverId),
      );
    if (matches.length !== 1) return false;
    const task = matches[0];
    try {
      await this.checkSource(task);
    } catch {
      return false;
    }
    if (checkOnly || (seq !== undefined && (task.subscriptionSeq ?? -1) >= seq)) return true;
    if (seq === undefined && task.nativeSubscribed === subscribed) return true;
    await this.eventStore.updateTask(task.id, {
      nativeSubscribed: subscribed,
      notificationMode: subscribed ? "native_subscription" : "plugin_watcher",
      subscriptionSeq: seq,
      notificationError: "",
    });
    return true;
  }

  private getCommitteeStatus(groupId?: string): CommitteeStatusSummary | undefined {
    if (!groupId) return undefined;
    const tasks = this.eventStore.getProjection?.().tasks ?? [];
    const members = tasks.filter(
      (t) =>
        this.controls(t) && t.orchestrationGroupId === groupId && t.orchestrationKind === "committee_member",
    );
    if (members.length === 0) return undefined;
    const completedCount = members.filter((m) => m.status === "completed").length;
    const failedCount = members.filter((m) => m.status === "failed" || m.status === "canceled").length;
    const runningCount = members.length - completedCount - failedCount;
    return {
      groupId,
      readyForSynthesis: members.length === 2 && !!includedRuns(committee(this.eventStore, members[0])),
      completedCount,
      runningCount,
      failedCount,
      members: members.map((m) => ({
        taskId: m.id,
        title: m.title,
        status: m.status,
        provider: m.provider,
        workerAgentId: m.workerAgentId,
        summary: m.summary,
        lastError: m.lastError,
      })),
    };
  }

  private hasDependencyCycle(candidateId: string, dependsOn: string[]): boolean {
    const visited = new Set<string>();
    const stack = [...dependsOn];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === candidateId) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      const task = this.eventStore.getTask?.(current);
      for (const dep of task?.dependsOn ?? []) {
        stack.push(dep);
      }
    }
    return false;
  }

  private validateDependencies(
    taskId: string,
    dependsOn: string[] | undefined,
    policy: "fail_fast" | "continue",
  ): { ok: true; state: "ready" | "wait"; upstream: TaskRecord[] } | { ok: false; error: string } {
    if (!dependsOn || dependsOn.length === 0) {
      return { ok: true, state: "ready", upstream: [] };
    }
    const uniqueDeps = [...new Set(dependsOn.map((id) => id.trim()).filter(Boolean))];
    if (uniqueDeps.length === 0) return { ok: true, state: "ready", upstream: [] };
    if (uniqueDeps.includes(taskId) || this.hasDependencyCycle(taskId, uniqueDeps)) {
      return { ok: false, error: "任务依赖存在循环引用，已拒绝派发。" };
    }
    const upstream: TaskRecord[] = [];
    for (const depId of uniqueDeps) {
      const dep = this.eventStore.getTask?.(depId);
      if (!dep || dep.jobId || !this.controls(dep)) {
        return { ok: false, error: `前置依赖任务 ${depId} 不存在或不属于本机 Core Bot。` };
      }
      upstream.push(dep);
    }
    const failed = upstream.find((t) => t.status === "failed" || t.status === "canceled");
    if (failed && policy !== "continue") {
      return {
        ok: false,
        error: `前置任务「${failed.title}」(${failed.id}) 已${failed.status === "failed" ? "失败" : "取消"}，无法启动后续任务。`,
      };
    }
    const pending = upstream.some((t) => !terminal(t.status));
    return { ok: true, state: pending ? "wait" : "ready", upstream };
  }

  private trackBackground(work: Promise<unknown>) {
    this.releases.add(work);
    const remove = () => this.releases.delete(work);
    void work.then(remove, remove);
  }
  async dispose() {
    this.disposed = true;
    this.launches.clear();
    clearTimeout(this.retry);
    for (const watcher of this.watchers.values()) {
      watcher.stop();
    }
    this.watchers.clear();
    while (this.releases.size || this.settling.size)
      await Promise.allSettled([...this.releases, ...Array.from(this.settling.values(), (s) => s.work)]);
  }

  private async mainAgent() {
    const id = this.botSession.getState().agentId;
    if (!id) throw new Error("无法确认权限模式，主会话不可用");
    const agent = (await (this.botSession.paseo ?? this.localPaseo).agents.ref(id).refresh())?.agent;
    if (
      !agent ||
      agent.archivedAt ||
      agent.background === false ||
      (agent.metadata &&
        agent.metadata[CORE_BOT_ROLE_KEY] !== "main" &&
        agent.labels?.["core-bot.role"] !== "main") ||
      agent.id !== id ||
      this.botSession.getState().agentId !== id ||
      (agent.workspaceId && agent.workspaceId !== this.botSession.getState().workspaceId)
    )
      throw new Error("无法确认权限模式，主会话发生变化");
    return agent;
  }

  private controls(task: TaskRecord) {
    return (
      task.originServerId === this.hostRegistry.getSelf().serverId &&
      !!task.botAgentId &&
      (task.controllerId || task.botAgentId) === this.botSession.getState().agentId
    );
  }

  async checkSource(task: TaskRecord, purpose: "live" | "stop_or_deny" = "live") {
    if (!this.controls(task) || !task.workerAgentId || !(await this.registered(task)))
      throw new Error("无法确认来源任务归属");
    const api = await this.hostRegistry.getClient(task.targetServerId);
    return verifiedWorker(api, task, task.originServerId, purpose);
  }

  private async profile(serverId: string, id?: string, provider?: string) {
    if (!id) return null;
    const profile = await this.hostRegistry.getFullProfileById(id, serverId);
    if (
      provider &&
      profileProviderSpec(profile) !== provider &&
      (profile.model || provider.split("/")[0] !== profile.provider)
    )
      throw new Error("显式模型与 Profile 冲突");
    return profile;
  }

  async dispatchWorker(
    input: DispatchWorkerInput,
    staging?: Map<string, TaskRecord>,
    original?: LocalStart,
  ): Promise<DispatchWorkerResult> {
    const settings = this.getSettings();
    const self = this.hostRegistry.getSelf();

    const primary = this.botSession.getState();
    if (this.botSession.messages?.readOnly) return { ok: false, error: "本机身份待核对" };
    if (!primary.agentId || primary.initError || (input.botAgentId && input.botAgentId !== primary.agentId))
      return { ok: false, error: "只能从当前 Core Bot 主会话派发任务" };

    if (input.jobId) {
      try {
        await this.botSession.assertAction(
          primary.agentId,
          input.orchestrationGroupId ? "corebot_orchestrate_plan" : "corebot_dispatch_worker",
        );
      } catch {
        return { ok: false, error: "宿主工具已停用或设置无法核验" };
      }
    }
    // Only the current Paseo registry can supply the destination. Never turn
    // a model-provided directory into a project by opening it.
    const targetHost = input.hostQuery?.trim() || input.scopeHint?.serverId;
    if (targetHost === self.serverId) await this.hostRegistry.refreshLocalProjects();
    else await this.hostRegistry.refreshTargets();
    const resolution = this.hostRegistry.resolveTarget({
      hostQuery: input.hostQuery,
      projectId: input.projectId,
      projectQuery: input.projectQuery,
      pathQuery: input.projectPath,
      scopeHint: input.scopeHint,
    });
    if (resolution.kind === "ambiguous") {
      return {
        ok: false,
        error: "匹配到多个已注册项目，请用户选择后再派发。",
        ambiguousCandidates: resolution.candidates.map((c) => ({
          serverId: c.serverId,
          hostLabel: c.hostLabel,
          projectId: c.projectId,
          projectName: c.projectName,
          rootPath: c.rootPath,
        })),
      };
    }
    if (resolution.kind !== "matched" || !resolution.project.projectId) {
      return {
        ok: false,
        coverage: this.hostRegistry.getCoverage(),
        error:
          "在已查询的主机中没有找到匹配项目。仅当用户指定的主机不可用时提示该主机，禁止扫描磁盘或新建项目。",
      };
    }
    const {
      serverId: targetServerId,
      hostLabel: targetHostLabel,
      projectId,
      projectName,
      rootPath: projectPath,
    } = resolution.project;

    const now = new Date().toISOString();
    const taskId = input.jobId ? "task_" + input.jobId : `task_${crypto.randomBytes(6).toString("hex")}`;
    const composer = normalizedComposer(input.composer);
    if (composer && (!input.jobId || input.execution || targetServerId !== self.serverId ||
        input.reuse || input.profileId || input.orchestrationGroupId || !input.provider ||
        composer.includeContext !== undefined))
      return { ok: false, error: "当前派发方式不支持自定义问答选项" };
    const previous = input.jobId && this.eventStore.getTask(taskId);
    if (previous) {
      if (
        previous.sourceMessageId !== input.sourceMessageId ||
        previous.projectId !== projectId ||
        previous.targetServerId !== targetServerId ||
        JSON.stringify(previous.pendingDispatch?.composer) !== JSON.stringify(composer) ||
        previous.mandate !== input.mandate
      )
        return { ok: false, error: "派发编号已被占用" };
      return { ok: true, task: previous };
    }
    const dependsOn = input.dependsOn?.map((id) => id.trim());
    if (
      input.reuse?.jobId ||
      (input.parentTaskId && this.eventStore.getTask(input.parentTaskId)?.jobId) ||
      dependsOn?.some((id) => {
        const prior = staging?.get(id);
        if (!prior?.jobId) return !!this.eventStore.getTask?.(id)?.jobId;
        return (
          !input.jobId ||
          !input.orchestrationGroupId ||
          input.orchestrationGroupId !== prior.orchestrationGroupId ||
          prior.sourceMessageId !== input.sourceMessageId
        );
      })
    )
      return { ok: false, error: "请从原消息引用该任务进行操作" };
    if (dependsOn && (dependsOn.some((id) => !id) || new Set(dependsOn).size !== dependsOn.length))
      return { ok: false, error: "依赖不能重复或为空" };
    try {
      const profile = await this.profile(targetServerId, input.profileId, input.provider);
      if (profile) input = { ...input, profileId: profile.id };
    } catch (err) {
      return { ok: false, error: errorText(err) };
    }
    const dependencyFailurePolicy = input.dependencyFailurePolicy ?? "fail_fast";
    const depCheck = staging
      ? {
          ok: true as const,
          state: "wait" as const,
          upstream: (dependsOn ?? []).map((id) => staging.get(id)!),
        }
      : this.validateDependencies(taskId, dependsOn, dependencyFailurePolicy);
    if (!depCheck.ok) {
      return { ok: false, error: depCheck.error };
    }

    const preset = findWorkerPreset(
      input.taskKind === "review" ? "review" : input.presetId || settings.defaultPresetId,
    );
    const reuse =
      input.reuse?.targetServerId === targetServerId && input.reuse.projectId === projectId
        ? input.reuse
        : undefined;
    const workspaceMode =
      reuse?.workspaceMode ?? input.workspaceMode ?? settings.workspaceMode ?? "directory";
    const source =
      input.sourceMessageId && this.botSession.messages?.local?.(primary.agentId, input.sourceMessageId);
    const isReadOnly =
      !!input.readOnly ||
      preset.id === "review" ||
      preset.id === "investigate" ||
      input.orchestrationKind === "advisor" ||
      input.orchestrationKind === "committee_member" ||
      input.taskKind === "advisor" ||
      input.taskKind === "committee" ||
      requestsReadOnly(input.mandate) ||
      (!!source && source.role === "user" && requestsReadOnly(source.text));
    const initialSteps: TaskStep[] =
      input.initialSteps && input.initialSteps.length > 0
        ? input.initialSteps.map((title, idx) => ({
            id: `step_${idx + 1}`,
            title,
            status: depCheck.state === "wait" ? "pending" : idx === 0 ? "in_progress" : "pending",
            updatedAt: now,
          }))
        : [
            {
              id: "step_1",
              title: isReadOnly ? "收集上下文与分析问题" : "分析需求与相关代码",
              status: depCheck.state === "wait" ? "pending" : "in_progress",
              updatedAt: now,
            },
            {
              id: "step_2",
              title: isReadOnly ? "形成结构化建议与结论" : "实施改动与本地验证",
              status: "pending",
              updatedAt: now,
            },
            {
              id: "step_3",
              title: isReadOnly ? "汇报分析结论" : "汇报结果等待 Review",
              status: "pending",
              updatedAt: now,
            },
          ];

    const pendingSpec: PendingDispatchSpec = {
      ...(composer && { composer }),
      hostQuery: targetServerId,
      projectId,
      projectPath,
      presetId: preset.id,
      profileId: input.profileId,
      provider: input.provider,
      taskKind: input.taskKind,
      autoSelectModel: input.autoSelectModel,
      avoidProviderFamilies: input.avoidProviderFamilies,
      avoidModels: input.avoidModels,
      workspaceMode,
      branchName: input.branchName || (workspaceMode === "worktree" ? slugifyBranch(input.title) : undefined),
      initialSteps: input.initialSteps,
      includeUpstreamSummaries: input.includeUpstreamSummaries ?? true,
      readOnly: isReadOnly,
      titlePrefix: input.titlePrefix,
      promptOverride: input.promptOverride,
    };

    if (pendingSpec.promptOverride) {
      await this.botSession.messages.savePrompt("start-" + taskId, pendingSpec.promptOverride);
      pendingSpec.privatePrompt = true;
      delete pendingSpec.promptOverride;
    }
    const draftTask: TaskRecord = {
      execution: input.execution,
      jobId: input.jobId,
      modeCeiling: input.modeCeiling,
      id: taskId,
      runId: taskId,
      attempt: 0,
      runSourceMessageId: input.sourceMessageId,
      promptKey: pendingSpec.privatePrompt ? "start-" + taskId : undefined,
      dependencyRuns: Object.fromEntries(depCheck.upstream.map((t) => [t.id, runOf(t)])),
      lifetime: input.lifetime ?? "standard",
      ownerGroup: "core-bot-" + primary.agentId,
      parentRunId: input.parentTaskId ? this.eventStore.getTask(input.parentTaskId)?.runId : undefined,
      workspaceId: reuse?.workspaceId,
      botAgentId: primary.agentId,
      sourceMessageId: input.sourceMessageId,
      title: input.title,
      mandate: input.mandate,
      presetId: preset.id,
      profileId: input.profileId,
      notificationMode: "plugin_watcher",
      nativeSubscribed: false,
      dependsOn: dependsOn && dependsOn.length > 0 ? dependsOn : undefined,
      dependencyFailurePolicy: dependsOn && dependsOn.length > 0 ? dependencyFailurePolicy : undefined,
      orchestrationKind: input.orchestrationKind ?? "standard",
      orchestrationGroupId: input.orchestrationGroupId,
      parentTaskId: input.parentTaskId,
      readOnly: isReadOnly,
      pendingDispatch: pendingSpec,
      executionTargetKind: "worker",
      targetServerId,
      targetHostLabel,
      projectId,
      projectName,
      projectPath,
      workspaceMode,
      status: "queued",
      steps: initialSteps.map((s) => ({
        ...s,
        source: input.initialSteps?.length ? "requested" : "template",
      })),
      originServerId: this.hostRegistry.getSelf().serverId,
      createdAt: now,
      updatedAt: now,
    };

    if (staging) {
      staging.set(taskId, draftTask);
      return { ok: true, task: draftTask };
    }
    if (draftTask.jobId)
      await this.botSession.messages.claim("registration-" + taskId, this.registration(draftTask), true);
    // A stop can be accepted even before registration is visible. Link only
    // this fresh local dispatch, never a previous task found by ID.
    if (
      original &&
      draftTask.jobId &&
      !draftTask.execution &&
      draftTask.sourceMessageId &&
      draftTask.sourceMessageId === original.source &&
      draftTask.targetServerId === self.serverId &&
      !draftTask.workerAgentId
    )
      original.binding = this.captureStop(draftTask, false);
    await this.eventStore.createTask(draftTask);
    original?.notify?.();

    if (depCheck.state === "wait" || (primary.pause && !input.jobId)) {
      await this.tryAdvanceQueuedTask(taskId);
      const task = this.eventStore.getTask(taskId) ?? draftTask;
      return { ok: true, task, queuedForDependencies: task.status === "queued" };
    }

    this.launchingQueued.add(taskId);
    try {
      return await this.launchTaskWorker(draftTask, pendingSpec, depCheck.upstream, original?.binding);
    } finally {
      this.launchingQueued.delete(taskId);
      await this.finishLaunch(taskId);
    }
  }

  // Cancel belongs to this launch and attempt only. In-flight SDK creates
  // cannot be revoked by ID until the host supplies a verified worker.
  private stopKey(task: TaskRecord) {
    return "stop-create-" + JSON.stringify([task.id, runOf(task), task.attempt, task.sourceMessageId]);
  }
  private stopPending(task: TaskRecord) {
    return !!task.jobId && this.botSession.messages.hasClaim(this.stopKey(task), this.registration(task));
  }
  private stopScope(task: TaskRecord) {
    return crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          this.registration(task),
          stopTarget({ ...task, workerAgentId: undefined }),
          task.runId,
          task.requestId,
          task.launchKey,
          task.workspaceDirectory,
          task.workspaceMode,
          task.ownerGroup,
          task.provider,
          task.pause?.id,
          task.pause?.pending,
        ]),
      )
      .digest("hex");
  }

  captureStop(task: TaskRecord, original: boolean): StopBinding {
    const scope = this.stopScope(task);
    const launch = this.launches.get(task.id);
    const creating =
      original &&
      !task.execution &&
      task.jobId &&
      !task.pause &&
      ((!task.workerAgentId && task.status === "queued" && task.workerStatus === "creating") ||
        (task.workerAgentId && launch?.first === task.workerAgentId && task.status === "running")) &&
      task.workspaceId &&
      task.requestId &&
      task.launchKey &&
      task.projectId &&
      task.sourceMessageId &&
      task.sourceMessageId === sourceOf(task) &&
      task.runId === task.id &&
      task.attempt === 0 &&
      launch?.scope === scope;
    return { target: stopTarget(task), scope, turn: task.turnId, launch: creating ? launch : undefined };
  }

  // Keep strict equality for already-bound Workers. A creating stop can only
  // advance to the unique ID returned by the original in-process SDK call.
  stopBindingKey(binding: StopBinding, task: TaskRecord) {
    if (
      this.disposed ||
      !this.controls(task) ||
      task.workerArchivedAt ||
      (binding.turn && binding.turn !== task.turnId)
    )
      return;
    const key = stopTarget(task);
    const scope = this.stopScope(task);
    if (binding.target === key && binding.scope === scope) return key;
    const launch = binding.launch;
    if (
      !launch ||
      launch.consumed ||
      launch.scope !== scope ||
      task.pause ||
      task.status === "paused_model" ||
      (binding.scope !== launch.scope && binding.scope !== launch.initialScope) ||
      launch.creatingKey !== stopTarget({ ...task, workerAgentId: undefined })
    )
      return;
    if (task.workerAgentId ? launch.first !== task.workerAgentId : task.workerStatus !== "creating") return;
    return key;
  }

  private async finishLaunch(id: string) {
    const launch = this.launches.get(id);
    this.launches.delete(id);
    if (launch) await this.checkCreatedStop(id, launch);
  }

  private async checkCreatedStop(id: string, launch: Launch) {
    const task = this.eventStore.getTask(id);
    if (
      this.disposed ||
      !launch.requested ||
      launch.consumed ||
      launch.sent ||
      !task?.jobId ||
      !task.workerAgentId ||
      task.workerAgentId !== launch.first ||
      this.stopScope(task) !== launch.scope ||
      task.pause ||
      terminal(task.status)
    )
      return;
    // The create-finally path and completion of the durable claim can race.
    // Once handed off, a lost SDK reply must not cause maintenance to retry.
    launch.consumed = true;
    const result = await this.followupWorker({
      taskId: id,
      action: "cancel",
      expectedStop: stopTarget(task),
      localStop: { ...this.captureStop(task, false), launch },
    }).catch(() => undefined);
    return result?.stop;
  }
  waitReason(id: string) {
    return this.scheduler?.waitReason(id);
  }
  private async launchTaskWorker(
    task: TaskRecord,
    spec: PendingDispatchSpec,
    upstream: TaskRecord[],
    initial?: StopBinding,
  ): Promise<DispatchWorkerResult> {
    if (this.botSession.messages?.readOnly || !(await this.registered(task)))
      return { ok: false, error: "本机身份或授权待核对，已暂停派发" };
    if (!this.scheduler) return this.createWorker(task, spec, upstream, initial);
    try {
      if (!(await this.scheduler.reserve(task))) return { ok: true, task };
    } catch {
      return { ok: false, error: "暂时无法核对项目，请检查目标是否可用" };
    }
    try {
      return await this.createWorker(task, spec, upstream, initial);
    } finally {
      this.scheduler.finishStarting(task.id);
    }
  }

  private async createWorker(
    task: TaskRecord,
    spec: PendingDispatchSpec,
    upstreamTasks: TaskRecord[],
    initial?: StopBinding,
  ): Promise<DispatchWorkerResult> {
    const settings = this.getSettings();
    const self = this.hostRegistry.getSelf();
    const primary = this.botSession.getState();
    const botAgentId = task.botAgentId;
    if (
      !botAgentId ||
      !this.controls(task) ||
      primary.initError ||
      (primary.pause && !task.jobId) ||
      this.disposed
    ) {
      return { ok: false, error: "主会话不可用或已变化，任务保持等待" };
    }
    let providerSpec = spec.provider || task.provider || "";
    let creating = false;
    let allocatedAgentId: string | undefined;
    let inconsistentAllocation = false;
    let rejectedBeforeAllocation = false;
    let uncertainOrAllocated = false;
    let lastRevision = -1;
    try {
      const targetApi = await this.hostRegistry.getClient(task.targetServerId);
      if (
        task.targetServerId !== self.serverId &&
        (await targetApi.hosts.list()).self.serverId !== task.targetServerId
      )
        throw new Error("无法确认权限模式，目标主机身份不匹配");
      const main = await this.mainAgent();

      // 2. Resolve preset / Paseo Profile / provider via multi-model selector
      const preset = findWorkerPreset(spec.presetId || task.presetId || settings.defaultPresetId);
      const explicitProfile = await this.profile(task.targetServerId, spec.profileId, spec.provider);
      const avoidFamilies = [...(spec.avoidProviderFamilies ?? [])];
      // For dependent review tasks, automatically contrast with upstream author's provider family if not explicitly constrained
      if (
        !spec.provider &&
        !explicitProfile &&
        (spec.taskKind === "review" || preset.id === "review") &&
        upstreamTasks.length > 0 &&
        avoidFamilies.length === 0
      ) {
        for (const up of upstreamTasks) {
          const fam = providerFamily(up.provider);
          if (fam) avoidFamilies.push(fam);
        }
      }

      const catalog = await this.hostRegistry.fetchProvidersForHost(task.targetServerId, true);
      const availableProviders =
        main.currentModeId === "full-access"
          ? catalog
          : catalog.filter((p) => p.provider === main.provider?.split("/")[0]);
      if (!availableProviders.length && catalog.length && !spec.provider && !explicitProfile)
        throw new Error("无法验证权限模式，目标主机缺少兼容模型");
      const profiles = await this.hostRegistry.profilesFor(task.targetServerId).catch(() => []);
      const selected = selectWorkerModel({
        explicitProvider: spec.provider,
        explicitProfile,
        defaultWorkerProvider: settings.defaultWorkerProvider,
        availableProviders,
        profiles,
        taskKind: spec.taskKind,
        presetId: preset.id,
        orchestrationKind: task.orchestrationKind,
        title: task.title,
        mandate: task.mandate,
        autoSelectModel: spec.autoSelectModel,
        avoidProviderFamilies: avoidFamilies,
        avoidModels:
          spec.avoidModels ??
          (avoidFamilies.length ? upstreamTasks.flatMap((t) => (t.provider ? [t.provider] : [])) : []),
      });

      if (!selected) throw new Error("目标主机未检测到可用的 Agent Provider");
      providerSpec = selected.providerSpec;
      const profile = selected.profile;
      if (!catalog.some((p) => p.id === providerSpec || p.provider === providerSpec))
        throw new Error("模型不可用 " + providerSpec + "，请选择目标主机上的可用模型");
      const modeId = await this.workerMode(task, targetApi, providerSpec, main);
      const inherited =
        !task.workspaceId && task.workspaceMode === "directory" && preset.id === "review"
          ? upstreamTasks.filter(
              (t) =>
                t.projectId === task.projectId &&
                t.targetServerId === task.targetServerId &&
                t.workspaceMode === "worktree",
            )
          : [];
      const reuseId = task.workspaceId || (inherited.length === 1 ? inherited[0].workspaceId : undefined);
      const workspaceHandle = reuseId
        ? await this.boundWorkspace(targetApi, task, reuseId)
        : await this.prepareTargetWorkspace(targetApi, {
            key: task.id,
            serverId: task.targetServerId,
            projectPath: task.projectPath,
            projectId: task.projectId!,
            workspaceMode: task.workspaceMode,
            branchName: spec.branchName,
            title: task.title,
          });

      if (workspaceHandle.projectId !== task.projectId) {
        throw new Error("工作区所属项目发生变化，已停止派发。请刷新后重新选择项目。");
      }
      if (this.scheduler && task.targetServerId === this.hostRegistry.getSelf().serverId) {
        if (!workspaceHandle.directory) throw Error("无法核实工作目录");
        if (!(await this.scheduler.bind(task.id, workspaceHandle.directory))) {
          await this.eventStore.updateTask(task.id, { workspaceId: workspaceHandle.id }, task);
          return { ok: true, task };
        }
      }
      const requestId = task.requestId || "start-" + task.id;
      const launchKey = task.launchKey || "worker-" + task.id;
      const activation = {
        workspaceId: workspaceHandle.id,
        workspaceDirectory: workspaceHandle.directory ?? undefined,
        provider: providerSpec,
        launchKey,
        requestId,
        workerStatus: "creating",
        workspaceMode: inherited.length === 1 ? "worktree" : task.workspaceMode,
      } as const;
      // A reader can see the committed creating row before updateTask resolves.
      // Publish its expected binding first. Only the matching SDK call can fill first.
      const planned = { ...task, ...activation };
      const launch: Launch = { scope: this.stopScope(planned), creatingKey: stopTarget(planned) };
      if (task.jobId) this.launches.set(task.id, launch);
      if (
        initial &&
        initial.scope === this.stopScope(task) &&
        task.runId === task.id &&
        task.attempt === 0 &&
        !task.pause &&
        !task.workerAgentId &&
        workspaceHandle.id &&
        sourceOf(task) === task.sourceMessageId
      ) {
        launch.initialScope = initial.scope;
        initial.launch = launch;
      }
      const bound = await this.eventStore.updateTask(task.id, activation, task);
      if (
        !bound ||
        (task.jobId &&
          (this.stopScope(bound) !== launch.scope || stopTarget(bound) !== launch.creatingKey)) ||
        this.disposed ||
        !this.controls(task) ||
        (this.botSession.getState().pause && !task.jobId)
      )
        return { ok: false, error: "任务或主会话已变更" };
      const systemPromptParts = [
        preset.systemPrompt,
        "仅在本任务所属的现有项目中工作。不要创建、注册或切换 Paseo 项目。",
      ];
      if (spec.readOnly) {
        systemPromptParts.push(NO_EDITS_SUFFIX);
      }
      if (profile && typeof profile.systemPrompt === "string" && profile.systemPrompt.trim()) {
        systemPromptParts.push(profile.systemPrompt.trim());
      }

      const upstreamSection =
        spec.includeUpstreamSummaries !== false && upstreamTasks.length > 0
          ? buildUpstreamSummarySection(upstreamTasks)
          : "";

      const override = spec.privatePrompt
        ? await this.botSession.messages.savedPrompt("start-" + task.id)
        : spec.promptOverride;
      const workerPrompt = override
        ? [override, upstreamSection].filter(Boolean).join("\n\n")
        : [
            `## 任务：${task.title}`,
            "",
            "### Mandate（目标与边界）",
            task.mandate,
            ...(upstreamSection ? ["", upstreamSection] : []),
            "",
            "### 初始步骤",
            ...task.steps.map((s, idx) => `${idx + 1}. ${s.title}`),
            "",
            "### 交付要求",
            "- 推进过程中尽量通过任务清单/清晰阶段说明汇报进度。",
            "- 完成后请明确列出：根因/改动文件、验证方式与结果、以及待人类 Review 的注意事项。",
            "- 默认不要自动执行 git push 或合并主分支。",
            ...(spec.readOnly ? ["", NO_EDITS_SUFFIX] : []),
          ].join("\n");

      const titlePrefix = spec.titlePrefix ?? "[Core Bot]";
      const agentTitle = task.jobId
        ? task.title
        : task.title.startsWith("[")
          ? task.title
          : `${titlePrefix} ${task.title}`;

      const composer = normalizedComposer(spec.composer);
      let serviceTier: "priority" | "fast" | "default" | undefined;
      if (composer) {
        if (!task.jobId || task.execution || task.targetServerId !== self.serverId ||
            profile || providerSpec !== spec.provider || composer.includeContext !== undefined)
          throw Error("当前项目执行方式不支持自定义选项");
        const checked = await checkedModelOptions(targetApi, providerSpec, composer,
          workspaceHandle.directory ?? task.projectPath, modeId);
        if (checked.problem) throw Error(checked.problem);
        serviceTier = checked.serviceTier;
      }
      const confirmed = await this.mainAgent();
      if (
        confirmed.currentModeId !== main.currentModeId ||
        (task.jobId && confirmed.provider !== main.provider)
      )
        throw new Error("主会话权限模式已变化，请刷新");
      if (
        (task.jobId || requiresReadOnly(task)) &&
        (await this.workerMode(task, targetApi, providerSpec, confirmed)) !== modeId
      )
        throw new Error("执行权限已变化，请刷新");
      if (!(await this.registered(task))) throw Error("执行授权已变更");
      if (await this.stopPending(bound)) {
        await this.handleWorkerCanceled(bound.id);
        return { ok: false, error: "已停止任务" };
      }
      creating = true;
      const agentHandle = await workspaceHandle.agents.create({
        idempotencyKey: launchKey,
        onEvent: (snapshot) => {
          // The legacy create-and-prompt RPC emits no snapshots. Only a terminal
          // agent-stage refusal for this launch can authorize a fresh launch key.
          if (
            snapshot.kind !== "agent" ||
            snapshot.idempotencyKey !== launchKey ||
            (snapshot.workspaceId !== null && snapshot.workspaceId !== workspaceHandle.id) ||
            !Number.isSafeInteger(snapshot.revision) ||
            snapshot.revision < 0
          ) {
            uncertainOrAllocated = true;
            inconsistentAllocation = true;
            return;
          }
          for (const seen of [snapshot.agentId, snapshot.agent?.id]) {
            if (!seen) continue;
            if (allocatedAgentId && allocatedAgentId !== seen) inconsistentAllocation = true;
            allocatedAgentId ??= seen;
          }
          if (
            snapshot.outcomeUnknown ||
            snapshot.agentId !== null ||
            snapshot.agent ||
            snapshot.phase === "agent_ready" ||
            snapshot.phase === "prompt_started" ||
            snapshot.phase === "completed" ||
            snapshot.failedStage === "prompt"
          )
            uncertainOrAllocated = true;
          if (snapshot.revision <= lastRevision) return;
          lastRevision = snapshot.revision;
          rejectedBeforeAllocation = snapshot.phase === "failed" && snapshot.failedStage === "agent";
        },
        clientMessageId: requestId,
        config: {
          provider: providerSpec,
          systemPrompt: systemPromptParts.join("\n\n"),
          ...(modeId ? { modeId } : {}),
          ...(composer?.thinkingOptionId && { thinkingOptionId: composer.thinkingOptionId }),
          ...(serviceTier && { options: { service_tier: serviceTier } }),
          ...(profile && typeof profile.thinkingOptionId === "string"
            ? { thinkingOptionId: profile.thinkingOptionId }
            : {}),
          ...(profile && typeof profile.options === "object" && profile.options !== null
            ? {
                options: Object.fromEntries(
                  Object.entries(profile.options).filter(
                    ([k, v]) =>
                      !/permission|modeId|sandbox|approv|access|policy|bypass|allow|trust|tool|command|exec/i.test(
                        k,
                      ) && ["string", "number", "boolean"].includes(typeof v),
                  ),
                ),
              }
            : {}),
        },
        title: agentTitle,
        prompt: workerPrompt,
        background: false,
        parent: { serverId: self.serverId, agentId: botAgentId },
        labels: {
          "core-bot.role": "worker",
          "core-bot.owner": "core-bot-" + botAgentId,
          "core-bot.task-id": task.id,
          ...(task.orchestrationKind ? { "core-bot.orchestration": task.orchestrationKind } : {}),
          ...(task.orchestrationGroupId ? { "core-bot.group-id": task.orchestrationGroupId } : {}),
        },
        metadata: {
          [CORE_BOT_ROLE_KEY]: "worker",
          [CORE_BOT_TASK_ID_KEY]: task.id,
        },
      });

      if (!inconsistentAllocation && (!allocatedAgentId || allocatedAgentId === agentHandle.id))
        launch.first = agentHandle.id;
      allocatedAgentId = agentHandle.id;
      uncertainOrAllocated = true;
      const now = new Date().toISOString();
      const activatedSteps = task.steps.map((step, idx) =>
        idx === 0 && step.status === "pending"
          ? { ...step, status: "in_progress" as const, updatedAt: now }
          : step,
      );

      const updatedTask = await this.eventStore.updateTask(
        task.id,
        {
          status: "running",
          pause: null,
          lastError: "",
          workspaceId: workspaceHandle.id,
          workerAgentId: agentHandle.id,
          workerStatus: agentHandle.status ?? "running",
          provider: providerSpec,
          profileId: profile && typeof profile.id === "string" ? profile.id : task.profileId,
          modelSelectionReason: selected.reason,
          steps: activatedSteps,
        },
        bound,
      );
      if (!updatedTask || updatedTask.workerAgentId !== agentHandle.id)
        return { ok: false, error: "任务状态已变更，等待核对创建结果" };

      // Continue observing even when a pending cancel loses its receipt.
      this.trackBackground(this.startTracking(updatedTask));
      return {
        ok: true,
        task: updatedTask,
        contrastSatisfied: selected.contrastSatisfied,
        subscription: this.subscriptionActionFor(updatedTask),
      };
    } catch (err) {
      const msg = errorText(err);
      if (err instanceof ReadOnlyIsolationError && !creating) {
        const blocked = await this.eventStore.updateTask(
          task.id,
          {
            status: "blocked",
            workerStatus: "waiting",
            lastError: msg,
            pause: pauseFor(msg, providerSpec, "permission"),
          },
          task,
          (live) => !live.workerAgentId && this.controls(live),
        );
        return { ok: false, error: msg, blockedTaskId: blocked?.id };
      }
      // A definite pre-allocation refusal has no live session to resume.
      // Preserve the pause path for an uncertain creation or a live worker.
      const refused = err instanceof RestrictedModeError && task.jobId && !creating && !task.workerAgentId;
      const kind = refused ? "business" : classifyFailure(msg);
      if (kind !== "business" || creating) {
        const pause = pauseFor(msg, providerSpec, kind === "permission" ? "permission" : "launch");
        const unconfirmed = creating && (!rejectedBeforeAllocation || uncertainOrAllocated);
        if (unconfirmed) {
          pause.pending = true;
          pause.launchReceiptAgentId = allocatedAgentId;
        }
        const updated = await this.eventStore.updateTask(
          task.id,
          {
            provider: providerSpec,
            status: kind === "model" ? "paused_model" : "blocked",
            pause,
            workerStatus: unconfirmed ? "creating" : "waiting",
            lastError: msg,
          },
          task,
          (live) => !live.workerAgentId && !live.pause && this.controls(live),
        );
        if (kind === "model" && updated) return { ok: true, task: updated };
      } else {
        await this.eventStore.updateTask(task.id, { status: "failed", lastError: msg }, task);
        await this.advanceOrchestrationAfterTask(task.id);
      }
      return { ok: false, error: `在 ${task.targetHostLabel}/${task.projectName} 启动 Worker 失败：${msg}` };
    }
  }

  private async tryAdvanceQueuedTask(
    taskId: string,
    resuming = false,
  ): Promise<{
    launched?: TaskRecord;
    failed?: { taskId: string; title: string; reason: string };
  }> {
    if (this.launchingQueued.has(taskId) || (!resuming && this.operating.has(taskId)) || this.disposed)
      return {};
    const task = this.eventStore.getTask?.(taskId);
    if (
      !task ||
      task.status !== "queued" ||
      task.workerAgentId ||
      !this.controls(task) ||
      (this.botSession.getState().pause && !task.jobId) ||
      (!task.pendingDispatch && !task.dependsOn?.length)
    ) {
      return {};
    }

    const upstream: TaskRecord[] = [];
    for (const depId of task.dependsOn ?? []) {
      const current = this.eventStore.getTask?.(depId);
      const dep = current && upstreamFor(task, current);
      if (!dep || !this.controls(dep)) return {};
      if (dep.jobId || task.jobId) {
        if (
          !dep.jobId ||
          !task.jobId ||
          !task.orchestrationGroupId ||
          task.orchestrationGroupId !== dep.orchestrationGroupId ||
          task.sourceMessageId !== dep.sourceMessageId ||
          task.projectId !== dep.projectId ||
          task.targetServerId !== dep.targetServerId ||
          !(await this.registered(task)) ||
          !(await this.registered(dep))
        )
          return {};
      }
      upstream.push(dep);
    }

    const policy = task.dependencyFailurePolicy ?? "fail_fast";
    const failedDep = upstream.find((d) => d.status === "failed" || d.status === "canceled");
    if (failedDep && policy !== "continue") {
      const reason = `前置任务「${failedDep.title}」(${failedDep.id}) 已${failedDep.status === "failed" ? "失败" : "取消"}，已按 fail_fast 策略取消后续任务。`;
      await this.eventStore.updateTask(
        task.id,
        {
          status: "canceled",
          lastError: reason,
        },
        task,
      );
      return { failed: { taskId: task.id, title: task.title, reason } };
    }

    const stillWaiting = upstream.some((d) => !terminal(d.status));
    if (stillWaiting) return {};

    this.launchingQueued.add(taskId);
    try {
      const fresh = this.eventStore.getTask?.(taskId);
      if (!fresh || fresh.status !== "queued" || fresh.workerAgentId) return {};
      if (fresh.workerStatus === "creating") {
        const existing = await this.findCreated(fresh);
        if (existing) {
          if (existing.status !== "running") return {};
          this.trackBackground(this.startTracking(existing));
          return { launched: existing };
        }
        await this.eventStore.updateTask(
          fresh.id,
          {
            status: "blocked",
            pause: { ...pauseFor("创建回执待核实", fresh.provider || "", "launch"), pending: true },
          },
          fresh,
        );
        return {};
      }
      const spec: PendingDispatchSpec = fresh.pendingDispatch ?? {
        hostQuery: fresh.targetServerId,
        projectId: fresh.projectId,
        projectPath: fresh.projectPath,
        presetId: fresh.presetId,
        profileId: fresh.profileId,
        provider: fresh.provider,
        workspaceMode: fresh.workspaceMode,
        readOnly: fresh.readOnly,
        includeUpstreamSummaries: true,
      };
      const launched = await this.launchTaskWorker(fresh, spec, upstream);
      if (launched.ok) return launched.task.status === "running" ? { launched: launched.task } : {};
      if (this.eventStore.getTask(taskId)?.status !== "failed") return {};
      return { failed: { taskId: fresh.id, title: fresh.title, reason: launched.error } };
    } finally {
      this.launchingQueued.delete(taskId);
      await this.finishLaunch(taskId);
    }
  }

  private async advanceOrchestrationAfterTask(taskId: string): Promise<OrchestrationAdvanceSummary> {
    const launched: TaskRecord[] = [];
    const failedDependents: Array<{ taskId: string; title: string; reason: string }> = [];
    const queue = [taskId];
    const visited = new Set<string>();

    while (queue.length > 0) {
      const finishedId = queue.shift()!;
      if (visited.has(finishedId)) continue;
      visited.add(finishedId);

      const tasks = this.eventStore.getProjection?.().tasks ?? [];
      const dependents = tasks.filter(
        (t) => t.status === "queued" && !t.workerAgentId && t.dependsOn?.includes(finishedId),
      );
      for (const dep of dependents) {
        const res = await this.tryAdvanceQueuedTask(dep.id);
        if (res.launched) {
          launched.push(res.launched);
        } else if (res.failed) {
          failedDependents.push(res.failed);
          // Cascade fail_fast cancellations transitively
          queue.push(dep.id);
        }
      }
    }

    if (this.scheduler) {
      for (const task of this.eventStore.getProjection().tasks)
        if (task.status === "queued" && !task.dependsOn?.length && task.id !== taskId)
          this.trackBackground(this.tryAdvanceQueuedTask(task.id));
    }
    const finished = this.eventStore.getTask?.(taskId);
    const committeeStatus =
      finished?.orchestrationKind === "committee_member"
        ? this.getCommitteeStatus(finished.orchestrationGroupId)
        : undefined;

    return { launched, failedDependents, committeeStatus };
  }

  async orchestratePlan(
    input: OrchestratePlanInput,
    independentMode?: "auto" | "auto-review",
    progress?: (stage: "目标核验" | "步骤校验" | "登记" | "启动") => void,
  ): Promise<
    | {
        ok: true;
        groupId: string;
        name: string;
        tasks: Array<{
          key: string;
          taskId: string;
          title: string;
          status: TaskRecord["status"];
          provider?: string;
          modelSelectionReason?: string;
          workerAgentId?: string;
          dependsOn?: string[];
          subscription?: SubscriptionRecommendation;
        }>;
        launchedCount: number;
        queuedCount: number;
        subscriptions: SubscriptionRecommendation[];
      }
    | { ok: false; error: string }
  > {
    const primary = this.botSession.getState();
    if (!primary.agentId || primary.initError || (input.botAgentId && input.botAgentId !== primary.agentId)) {
      return { ok: false, error: "只能从当前 Core Bot 主会话编排任务计划" };
    }
    if (!input.tasks || input.tasks.length === 0) {
      return { ok: false, error: "编排计划至少需要包含 1 个子任务" };
    }

    for (const item of input.tasks) {
      if (item.dependsOn && item.dependsOnKeys)
        return { ok: false, error: item.key + " 不能同时提供 dependsOn 和 dependsOnKeys" };
      if (
        Object.keys(item).some(
          (k) => /^depend/i.test(k) && !["dependsOn", "dependsOnKeys", "dependencyFailurePolicy"].includes(k),
        )
      )
        return { ok: false, error: item.key + " 有未知依赖字段" };
    }
    input = {
      ...input,
      tasks: input.tasks.map((item) => ({
        ...item,
        key: item.key.trim(),
        dependsOnKeys: (item.dependsOnKeys ?? item.dependsOn ?? []).map((k) => k.trim()),
      })),
    };
    // 1. Validate unique keys, references, and topological order (no cycles)
    const byKey = new Map<string, OrchestratePlanTaskInput>();
    for (const item of input.tasks) {
      const key = item.key.trim();
      if (!key) return { ok: false, error: "每个计划子任务都必须提供非空 key" };
      if (byKey.has(key)) return { ok: false, error: `计划中存在重复的任务 key：${key}` };
      if (new Set(item.dependsOnKeys).size !== item.dependsOnKeys?.length)
        return { ok: false, error: key + " 有重复依赖" };
      byKey.set(key, item);
    }

    for (const item of input.tasks) {
      for (const depKey of item.dependsOnKeys ?? []) {
        if (!byKey.has(depKey)) {
          return { ok: false, error: `任务「${item.title}」依赖了不存在的 key：${depKey}` };
        }
        if (depKey === item.key) {
          return { ok: false, error: `任务「${item.title}」不能依赖自身` };
        }
      }
    }

    const ordered: OrchestratePlanTaskInput[] = [];
    const state = new Map<string, "visiting" | "visited">();
    const visit = (key: string): boolean => {
      const current = state.get(key);
      if (current === "visiting") return false;
      if (current === "visited") return true;
      state.set(key, "visiting");
      const item = byKey.get(key)!;
      for (const dep of item.dependsOnKeys ?? []) {
        if (!visit(dep)) return false;
      }
      state.set(key, "visited");
      ordered.push(item);
      return true;
    };
    for (const item of input.tasks) {
      if (!visit(item.key)) {
        return { ok: false, error: "编排计划存在循环依赖，请检查 dependsOnKeys。" };
      }
    }

    // 2. Refresh targets once and pre-validate every node's target before launching anything
    progress?.("目标核验");
    if (independentMode) await this.hostRegistry.refreshLocalProjects();
    else await this.hostRegistry.refreshTargets();
    for (const item of ordered) {
      const resolution = this.hostRegistry.resolveTarget({
        hostQuery: item.hostQuery,
        projectId: item.projectId,
        projectQuery: item.projectQuery,
        pathQuery: item.projectPath,
        scopeHint: input.scopeHint,
      });
      if (resolution.kind !== "matched" || !resolution.project.projectId) {
        return {
          ok: false,
          error: `子任务「${item.title}」(${item.key}) 目标项目无法唯一匹配（${resolution.kind}），已中止整个计划。`,
        };
      }
    }

    progress?.("步骤校验");
    const groupId = `wf_${crypto.randomBytes(5).toString("hex")}`;
    const keyToTaskId = new Map<string, string>();
    const staged = new Map<string, TaskRecord>();
    for (const item of ordered) {
      const result = await this.dispatchWorker(
        {
          ...item,
          ...(independentMode && { jobId: crypto.randomUUID(), modeCeiling: independentMode }),
          botAgentId: primary.agentId,
          scopeHint: input.scopeHint,
          sourceMessageId: input.sourceMessageId,
          orchestrationGroupId: groupId,
          dependsOn: item.dependsOnKeys?.map((k) => keyToTaskId.get(k)!),
        },
        staged,
      );
      if (!result.ok) return { ok: false, error: item.key + " " + result.error };
      keyToTaskId.set(item.key, result.task.id);
    }
    if (independentMode)
      for (const task of staged.values()) {
        if (
          task.targetServerId !== this.hostRegistry.getSelf().serverId ||
          task.projectId !== input.scopeHint?.projectId ||
          task.projectPath !== input.scopeHint?.projectPath ||
          !task.jobId
        )
          return { ok: false, error: "计划目标已变化" };
        await this.botSession.messages.claim("registration-" + task.id, this.registration(task), true);
      }
    progress?.("登记");
    await this.eventStore.createPlan([...staged.values()]);
    progress?.("启动");
    await Promise.all(
      [...staged.values()].filter((t) => !t.dependsOn?.length).map((t) => this.tryAdvanceQueuedTask(t.id)),
    );
    const taskList = ordered.map(({ key }) => {
      const t = this.eventStore.getTask(keyToTaskId.get(key)!);
      if (!t || t.orchestrationGroupId !== groupId) throw Error("未确认计划步骤");
      return {
        key,
        taskId: t.id,
        title: t.title,
        status: t.status,
        provider: t.provider,
        workerAgentId: t.workerAgentId,
        dependsOn: t.dependsOn,
        modelSelectionReason: t.modelSelectionReason,
        error: t.lastError,
        subscription: this.subscriptionActionFor(t),
      };
    });
    const subscriptions = taskList.flatMap((t) => (t.subscription?.recommended ? [t.subscription] : []));
    return {
      ok: true,
      groupId,
      name: input.name,
      tasks: taskList,
      launchedCount: taskList.filter((t) => t.status === "running").length,
      queuedCount: taskList.filter((t) => t.status === "queued").length,
      subscriptions,
    };
  }

  async handoffWorker(input: HandoffWorkerInput): Promise<
    | {
        ok: true;
        fromTaskId: string;
        task: TaskRecord;
        sourceArchived: boolean;
        subscription?: SubscriptionRecommendation;
      }
    | { ok: false; error: string }
  > {
    const self = this.hostRegistry.getSelf().serverId;
    const sourceTask = this.eventStore.getTask?.(input.fromTaskId);
    if (!sourceTask || sourceTask.jobId || sourceTask.originServerId !== self) {
      return { ok: false, error: `未找到可交接的本机 Core Bot 子任务 ${input.fromTaskId}` };
    }

    try {
      await this.checkSource(sourceTask);
    } catch (err) {
      return { ok: false, error: errorText(err) };
    }
    let sourceSummary = sourceTask.summary ?? null;
    if (!sourceSummary && sourceTask.workerAgentId) {
      const inspected = await this.inspectWorker(sourceTask.id).catch(() => null);
      if (inspected?.ok && inspected.recentSummary) {
        sourceSummary = inspected.recentSummary;
      }
    }

    const readOnly =
      requiresReadOnly(sourceTask) ||
      !!input.readOnly ||
      input.presetId === "investigate" ||
      input.presetId === "review";

    const promptOverride = buildHandoffPrompt({
      fromTask: sourceTask,
      taskDescription: input.taskDescription,
      context: input.context,
      relevantFiles: input.relevantFiles,
      currentState: input.currentState,
      whatWasTried: input.whatWasTried,
      decisions: input.decisions,
      acceptanceCriteria: input.acceptanceCriteria,
      constraints: input.constraints,
      sourceSummary,
      readOnly,
    });

    const title = `[Handoff] ${(input.title?.trim() || sourceTask.title).replace(/^(?:\[Handoff\]\s*)+/i, "")}`;
    const dispatched = await this.dispatchWorker({
      botAgentId: input.botAgentId,
      sourceMessageId: input.sourceMessageId ?? sourceOf(sourceTask),
      title,
      mandate: input.taskDescription,
      hostQuery: input.hostQuery ?? sourceTask.targetServerId,
      projectId: input.projectId ?? (input.projectQuery ? undefined : sourceTask.projectId),
      projectQuery: input.projectQuery,
      projectPath: input.projectPath,
      presetId: input.presetId ?? sourceTask.presetId,
      profileId: input.profileId,
      provider: input.provider,
      taskKind: input.taskKind,
      autoSelectModel: input.autoSelectModel,
      workspaceMode: input.workspaceMode ?? "directory",
      reuse: !input.workspaceMode && !input.branchName ? sourceTask : undefined,
      branchName: input.branchName,
      orchestrationKind: "handoff",
      orchestrationGroupId: sourceTask.orchestrationGroupId ?? `hof_${sourceTask.id}`,
      parentTaskId: sourceTask.id,
      readOnly,
      titlePrefix: "[Handoff]",
      promptOverride,
    });

    if (!dispatched.ok) {
      return { ok: false, error: dispatched.error };
    }

    let sourceArchived = false;
    if (
      input.archiveSource &&
      sourceTask.workerAgentId &&
      dispatched.task.workerAgentId &&
      dispatched.task.status === "running" &&
      terminal(sourceTask.status)
    ) {
      const archived = await this.followupWorker({
        taskId: sourceTask.id,
        action: "archive",
      });
      sourceArchived = archived.ok;
    }

    return {
      ok: true,
      fromTaskId: sourceTask.id,
      task: dispatched.task,
      sourceArchived,
      subscription: dispatched.subscription,
    };
  }

  async startCommittee(input: StartCommitteeInput): Promise<
    | {
        ok: true;
        groupId: string;
        topic: string;
        members: TaskRecord[];
        contrastingProviders: boolean;
        contrastNote: string;
        subscriptions: SubscriptionRecommendation[];
      }
    | { ok: false; error: string }
  > {
    const settings = this.getSettings();
    const self = this.hostRegistry.getSelf();
    const primary = this.botSession.getState();
    if (!primary.agentId || primary.initError || (input.botAgentId && input.botAgentId !== primary.agentId)) {
      return { ok: false, error: "只能从当前 Core Bot 主会话启动 Committee" };
    }

    const targetHost = input.hostQuery?.trim() || input.scopeHint?.serverId;
    if (targetHost === self.serverId) await this.hostRegistry.refreshLocalProjects();
    else await this.hostRegistry.refreshTargets();
    const resolution = this.hostRegistry.resolveTarget({
      hostQuery: input.hostQuery,
      projectId: input.projectId,
      projectQuery: input.projectQuery,
      pathQuery: input.projectPath,
      scopeHint: input.scopeHint,
    });
    if (resolution.kind !== "matched" || !resolution.project.projectId) {
      return {
        ok: false,
        error:
          resolution.kind === "ambiguous"
            ? "匹配到多个已注册项目，请明确指定项目后再组建 Committee。"
            : "在已查询的主机中没有找到匹配项目，无法组建 Committee。",
      };
    }

    const target = resolution.project;
    const committeeMain = await this.mainAgent();
    const availableProviders = (await this.hostRegistry.fetchProvidersForHost(target.serverId, true)).filter(
      (p) => committeeMain.currentModeId === "full-access" || p.provider === committeeMain.provider,
    );
    const profiles = await this.hostRegistry.profilesFor(target.serverId).catch(() => []);
    let explicitProfileA, explicitProfileB;
    try {
      explicitProfileA = await this.profile(
        target.serverId,
        input.memberA?.profileId,
        input.memberA?.provider,
      );
      explicitProfileB = await this.profile(
        target.serverId,
        input.memberB?.profileId,
        input.memberB?.provider,
      );
    } catch (err) {
      return { ok: false, error: errorText(err) };
    }

    const modelA = selectWorkerModel({
      explicitProvider: input.memberA?.provider,
      explicitProfile: explicitProfileA,
      defaultWorkerProvider: settings.defaultWorkerProvider,
      availableProviders,
      profiles,
      taskKind: "committee",
      orchestrationKind: "committee_member",
      title: input.topic,
      mandate: input.problemPrompt,
    });
    if (!modelA) {
      return { ok: false, error: `目标主机 ${target.hostLabel} 上未检测到可用的 Agent Provider。` };
    }

    const famA = providerFamily(modelA.providerSpec);
    const modelB = selectWorkerModel({
      explicitProvider: input.memberB?.provider,
      explicitProfile: explicitProfileB,
      defaultWorkerProvider: settings.defaultWorkerProvider,
      availableProviders,
      profiles,
      taskKind: "committee",
      orchestrationKind: "committee_member",
      title: input.topic,
      mandate: input.problemPrompt,
      avoidProviderFamilies: famA ? [famA] : [],
      avoidModels: [modelA.providerSpec],
    });
    if (!modelB) {
      return { ok: false, error: `目标主机 ${target.hostLabel} 上未检测到可用的第二名 Committee 模型。` };
    }

    const famB = providerFamily(modelB.providerSpec);
    const contrastingProviders = Boolean(famA && famB && famA !== famB);
    const contrastNote = contrastingProviders
      ? `已选用异构模型家族并行分析：成员 A (${modelA.providerSpec}) vs 成员 B (${modelB.providerSpec})`
      : modelA.providerSpec !== modelB.providerSpec
        ? `目标主机仅有一个可用模型家族，已选用不同模型：成员 A (${modelA.providerSpec}) vs 成员 B (${modelB.providerSpec})`
        : `目标主机仅有一个可用模型 (${modelA.providerSpec})，两位成员将以独立上下文并行分析。`;

    for (const selection of [modelA, modelB]) {
      if (
        !availableProviders.some(
          (p) => p.id === selection.providerSpec || p.provider === selection.providerSpec,
        )
      )
        return { ok: false, error: "Committee 成员模型不可用或权限不匹配 " + selection.providerSpec };
    }
    const groupId = `cmt_${crypto.randomBytes(5).toString("hex")}`;
    const labelA = input.memberA?.label?.trim() || "成员 A";
    const labelB = input.memberB?.label?.trim() || "成员 B";

    const [resA, resB] = await Promise.all([
      this.dispatchWorker({
        botAgentId: input.botAgentId,
        sourceMessageId: input.sourceMessageId,
        title: `[Committee A] ${input.topic}`,
        mandate: input.problemPrompt,
        hostQuery: target.serverId,
        projectId: target.projectId,
        presetId: "investigate",
        profileId: modelA.profile?.id ?? input.memberA?.profileId,
        provider: modelA.providerSpec,
        taskKind: "committee",
        workspaceMode: input.workspaceMode ?? "directory",
        orchestrationKind: "committee_member",
        orchestrationGroupId: groupId,
        readOnly: true,
        titlePrefix: "[Committee]",
        promptOverride: buildCommitteePrompt(input.topic, input.problemPrompt, labelA),
        initialSteps: ["独立排查与根因分析", "形成方案与权衡理由", "输出只读结论等待收敛"],
      }),
      this.dispatchWorker({
        botAgentId: input.botAgentId,
        sourceMessageId: input.sourceMessageId,
        title: `[Committee B] ${input.topic}`,
        mandate: input.problemPrompt,
        hostQuery: target.serverId,
        projectId: target.projectId,
        presetId: "investigate",
        profileId: modelB.profile?.id ?? input.memberB?.profileId,
        provider: modelB.providerSpec,
        taskKind: "committee",
        workspaceMode: input.workspaceMode ?? "directory",
        orchestrationKind: "committee_member",
        orchestrationGroupId: groupId,
        readOnly: true,
        titlePrefix: "[Committee]",
        promptOverride: buildCommitteePrompt(input.topic, input.problemPrompt, labelB),
        initialSteps: ["独立排查与根因分析", "形成方案与权衡理由", "输出只读结论等待收敛"],
      }),
    ]);

    if (!resA.ok && !resB.ok) {
      return { ok: false, error: `启动 Committee 失败：${resA.error}` };
    }
    if (!resA.ok || !resB.ok) {
      const failed = !resA.ok ? resA.error : (resB as { ok: false; error: string }).error;
      return { ok: false, error: `Committee 仅启动了一名成员，另一名启动失败：${failed}` };
    }

    const subscriptions = [resA.subscription, resB.subscription].filter(
      (s): s is SubscriptionRecommendation => Boolean(s),
    );

    return {
      ok: true,
      groupId,
      topic: input.topic,
      members: [resA.task, resB.task],
      contrastingProviders,
      contrastNote,
      subscriptions,
    };
  }

  async exchangeCommitteeRound(input: {
    groupId: string;
    focus?: string;
  }): Promise<{ ok: true; groupId: string; sentTo: string[] } | { ok: false; error: string }> {
    const status = this.getCommitteeStatus(input.groupId);
    if (!status || status.members.length < 2) {
      return { ok: false, error: `未找到有效的 Committee 分组 ${input.groupId}` };
    }
    if (status.runningCount > 0) {
      return { ok: false, error: "仍有 Committee 成员正在执行中，请等两位成员都完成本轮后再交叉讨论。" };
    }
    const [memberA, memberB] = status.members;
    try {
      for (const member of status.members) {
        const task = this.eventStore.getTask(member.taskId);
        if (!task || task.status !== "completed") throw new Error("Committee 成员未完成");
        await this.checkSource(task);
      }
    } catch (err) {
      return { ok: false, error: errorText(err) };
    }
    const summaryA = memberA.summary || (await this.inspectWorker(memberA.taskId)).recentSummary || "";
    const summaryB = memberB.summary || (await this.inspectWorker(memberB.taskId)).recentSummary || "";
    if (!summaryA.trim() || !summaryB.trim()) {
      return { ok: false, error: "无法读取两位 Committee 成员的完整结论，请先检查各自状态。" };
    }

    const topic = memberA.title.replace(/^\[Committee [AB]\]\s*/i, "");
    const [sendA, sendB] = await Promise.all([
      this.followupWorker({
        taskId: memberA.taskId,
        action: "send",
        message: buildCommitteeExchangePrompt({
          topic,
          peerLabel: memberB.title,
          peerProvider: memberB.provider,
          peerSummary: summaryB,
          focus: input.focus,
        }),
      }),
      this.followupWorker({
        taskId: memberB.taskId,
        action: "send",
        message: buildCommitteeExchangePrompt({
          topic,
          peerLabel: memberA.title,
          peerProvider: memberA.provider,
          peerSummary: summaryA,
          focus: input.focus,
        }),
      }),
    ]);

    if (!sendA.ok || !sendB.ok) {
      return {
        ok: false,
        error: `交叉审查消息发送失败：${!sendA.ok ? sendA.error : sendB.error}`,
      };
    }
    return { ok: true, groupId: input.groupId, sentTo: [memberA.taskId, memberB.taskId] };
  }

  async consultAdvisor(input: ConsultAdvisorInput): Promise<
    | {
        ok: true;
        task: TaskRecord;
        persistent: boolean;
        contrastingProvider: boolean;
        subscription?: SubscriptionRecommendation;
      }
    | { ok: false; error: string }
  > {
    const self = this.hostRegistry.getSelf().serverId;
    const primary = this.botSession.getState();
    let sourceTask: TaskRecord | undefined;
    let sourceSummary: string | null = null;
    const avoidFamilies: string[] = [];

    if (input.sourceTaskId) {
      sourceTask = this.eventStore.getTask?.(input.sourceTaskId);
      if (!sourceTask || sourceTask.jobId || sourceTask.originServerId !== self) {
        return { ok: false, error: `未找到待审查的子任务 ${input.sourceTaskId}` };
      }
      try {
        await this.checkSource(sourceTask);
      } catch (err) {
        return { ok: false, error: errorText(err) };
      }
      sourceSummary = sourceTask.summary ?? null;
      if (!sourceSummary && sourceTask.workerAgentId) {
        const inspected = await this.inspectWorker(sourceTask.id).catch(() => null);
        if (inspected?.ok && inspected.recentSummary) sourceSummary = inspected.recentSummary;
      }
      const fam = providerFamily(sourceTask.provider);
      if (fam) avoidFamilies.push(fam);
    } else {
      const botFam = providerFamily(primary.provider);
      if (botFam) avoidFamilies.push(botFam);
    }

    const promptOverride = buildAdvisorPrompt({
      topic: input.topic,
      question: input.question,
      considered: input.considered,
      relevantFiles: input.relevantFiles,
      sourceTask,
      sourceSummary,
      forwardedSkill: input.forwardedSkill,
    });

    const dispatched = await this.dispatchWorker({
      botAgentId: input.botAgentId,
      sourceMessageId: input.sourceMessageId ?? (sourceTask ? sourceOf(sourceTask) : undefined),
      title: `[Advisor] ${input.topic}`,
      mandate: input.question,
      hostQuery: input.hostQuery ?? sourceTask?.targetServerId,
      projectId: input.projectId ?? (input.projectQuery ? undefined : sourceTask?.projectId),
      projectQuery: input.projectQuery,
      projectPath: input.projectPath,
      scopeHint: input.scopeHint,
      presetId: "review",
      profileId: input.profileId,
      provider: input.provider,
      taskKind: "advisor",
      lifetime: input.persistent ? "persistent" : "temporary",
      reuse: sourceTask,
      avoidModels: [sourceTask?.provider || primary.provider || ""],
      avoidProviderFamilies: avoidFamilies,
      workspaceMode: "directory",
      orchestrationKind: "advisor",
      orchestrationGroupId: sourceTask?.orchestrationGroupId,
      parentTaskId: sourceTask?.id,
      readOnly: true,
      titlePrefix: "[Advisor]",
      promptOverride,
      initialSteps: ["审阅当前方案与相关文件", "识别遗漏与潜在风险", "给出独立判断与建议"],
    });

    if (!dispatched.ok) {
      return { ok: false, error: dispatched.error };
    }

    return {
      ok: true,
      task: dispatched.task,
      persistent: Boolean(input.persistent),
      contrastingProvider: dispatched.contrastSatisfied ?? false,
      subscription: dispatched.subscription,
    };
  }

  private async boundWorkspace(api: PaseoApi, task: TaskRecord, id: string) {
    let cursor: string | undefined;
    do {
      const page = await api.workspaces.list({
        filter: { projectId: task.projectId },
        page: { limit: 100, cursor },
      });
      const entry = page.entries.find(
        (w) =>
          w.id === id && w.projectId === task.projectId && !w.archivingAt && !w.internal && !w.background,
      );
      if (entry) {
        if (
          entry.workspaceKind !== "worktree" &&
          !sameProjectPath(task.projectPath, entry.workspaceDirectory)
        )
          throw new Error("原工作区目录已变化，已停止派发");
        return api.workspaces.ref(entry);
      }
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);
    throw new Error("原工作区暂时不可用，禁止重复创建");
  }

  private async prepareTargetWorkspace(
    targetApi: PaseoApi,
    options: {
      key: string;
      serverId: string;
      projectPath: string;
      projectId: string;
      workspaceMode: "directory" | "worktree";
      branchName?: string;
      title: string;
    },
  ) {
    if (options.workspaceMode === "worktree") {
      await this.verifyOwner(targetApi, options);
      return await targetApi.workspaces.create({
        idempotencyKey: "workspace-" + options.key,
        source: {
          kind: "worktree",
          cwd: options.projectPath,
          projectId: options.projectId,
          action: "branch-off",
          branchName: options.branchName?.trim() || slugifyBranch(options.title),
        },
        title: options.title,
      });
    }

    const key = JSON.stringify([options.serverId, options.projectId, options.projectPath]);
    const opening = this.opening.get(key);
    if (opening) return opening;
    const pending = this.directoryWorkspace(targetApi, options).finally(() => this.opening.delete(key));
    this.opening.set(key, pending);
    return pending;
  }

  private async verifyOwner(api: PaseoApi, options: { projectId: string; projectPath: string }) {
    const { projects } = await api.projects.list();
    if (
      !projects.some(
        (p) => p.projectId === options.projectId && sameProjectPath(p.projectRootPath, options.projectPath),
      )
    )
      throw new Error("目标项目已移除或目录已变化，请重新选择。");
  }

  private async directoryWorkspace(
    targetApi: PaseoApi,
    options: { key: string; projectId: string; projectPath: string },
  ) {
    // Scope lookup to the owning project. A failed lookup must not create
    // another workspace, and a worktree must never substitute for the root.
    let cursor: string | undefined;
    do {
      const page = await targetApi.workspaces.list({
        filter: { projectId: options.projectId },
        page: { limit: 100, cursor },
      });
      const reusable = page.entries.find(
        (w) =>
          w.projectId === options.projectId &&
          !w.archivingAt &&
          !w.background &&
          !w.internal &&
          w.workspaceKind !== "worktree" &&
          sameProjectPath(w.workspaceDirectory, options.projectPath),
      );
      if (reusable) return targetApi.workspaces.ref(reusable);
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);

    await this.verifyOwner(targetApi, options);
    return targetApi.workspaces.create({
      idempotencyKey: "workspace-" + options.key,
      source: { kind: "directory", path: options.projectPath, projectId: options.projectId },
    });
  }

  async startTracking(task: TaskRecord): Promise<void> {
    const origin = this.hostRegistry.getSelf().serverId;
    if (
      this.disposed ||
      !task.workerAgentId ||
      !this.controls(task) ||
      this.watchers.has(task.id) ||
      this.connecting.has(task.id)
    )
      return;
    this.connecting.add(task.id);
    try {
      const api = await this.hostRegistry.getClient(task.targetServerId);
      if (task.targetServerId !== origin && (await api.hosts.list()).self.serverId !== task.targetServerId)
        throw new Error("目标主机身份不符");
      const initial = (await api.agents.ref(task.workerAgentId).refresh())?.agent;
      if (
        this.disposed ||
        (this.hostRegistry.currentConnection &&
          !this.hostRegistry.currentConnection(task.targetServerId, api))
      )
        return;
      if (!initial) throw new Error("子会话暂时不可用");
      const current = this.eventStore.getTask(task.id);
      if (!current || !["running", "queued", "waiting_decision"].includes(current.status)) return;
      if (!matchesWorker(current, initial, origin, task.targetServerId)) {
        await this.detachUnverified(task.id);
        return;
      }
      await this.subscribeWorker(current, api, initial);
    } catch (error) {
      this.watchers.get(task.id)?.stop();
      if (!this.disposed && !this.retry) {
        console.warn("[core-bot] reconnecting worker subscriptions", error);
        this.retry = setTimeout(() => {
          this.retry = undefined;
          void this.recoverActiveWatchers();
        }, 30000);
      }
    } finally {
      this.connecting.delete(task.id);
    }
  }

  private async detachUnverified(taskId: string) {
    this.watchers.get(taskId)?.stop();
    await this.eventStore.updateTask(taskId, {
      status: "blocked",
      workerStatus: "unverified",
      lastError: "无法确认子会话归属，已停止跟踪",
    });
    await this.dismissPending(taskId, "子会话归属已变更");
  }

  // Close stale cards locally. Never answer a permission on the user's behalf.
  private async dismissPending(taskId: string, label: string, stopped?: TaskRecord) {
    for (const d of this.eventStore.getProjection().decisions) {
      if (d.taskId !== taskId || d.status !== "pending") continue;
      if (
        stopped?.jobId &&
        (d.runId !== stopped.runId ||
          d.attempt !== stopped.attempt ||
          d.workerAgentId !== stopped.workerAgentId ||
          d.targetServerId !== stopped.targetServerId)
      )
        continue;
      const updated = await this.eventStore.resolveDecision(d.id, "dismissed", {
        optionLabel: label,
        resolvedByServerId: this.hostRegistry.getSelf().serverId,
        resolvedAt: new Date().toISOString(),
      });
      if (updated) await this.decisionRouter.publishDecisionCard(updated);
    }
  }

  private async subscribeWorker(task: TaskRecord, targetApi: PaseoApi, initial: PaseoAgent) {
    const workerAgentId = initial.id;
    const serverId = task.targetServerId;
    const workerRef = targetApi.agents.ref(workerAgentId);
    const cleanups: Array<() => void> = [];

    const watcher: ActiveWatcher = {
      taskId: task.id,
      serverId,
      workerAgentId,
      lastStatus: initial.status === "running" ? "running" : (task.workerStatus ?? "running"),
      stop: () => {
        if (this.watchers.get(task.id) !== watcher) return;
        this.watchers.delete(task.id);
        for (const fn of cleanups) {
          try {
            fn();
          } catch {
            // ignore
          }
        }
      },
    };
    this.watchers.set(task.id, watcher);

    const handleSnapshot = async (snapshot: PaseoAgent | null) => {
      if (!snapshot || this.disposed || this.watchers.get(task.id) !== watcher) return;
      const currentTask = this.eventStore.getTask(task.id);
      if (
        !currentTask ||
        currentTask.runId !== task.runId ||
        currentTask.attempt !== task.attempt ||
        !this.controls(currentTask) ||
        !["running", "queued", "waiting_decision"].includes(currentTask.status)
      ) {
        watcher.stop();
        return;
      }

      if (!matchesWorker(currentTask, snapshot, this.hostRegistry.getSelf().serverId, serverId)) {
        await this.detachUnverified(task.id);
        return;
      }
      if (
        snapshot.activeTurn?.turnId &&
        currentTask.turnId !== snapshot.activeTurn.turnId &&
        !currentTask.ignoredTurns?.includes(snapshot.activeTurn.turnId)
      ) {
        await this.eventStore.updateTask(task.id, { turnId: snapshot.activeTurn.turnId }, currentTask);
      }
      const prevStatus = watcher.lastStatus;
      watcher.lastStatus = snapshot.status;

      if (snapshot.archivedAt || snapshot.status === "closed") {
        await this.eventStore.updateTask(
          task.id,
          {
            status: "blocked",
            workerArchivedAt: snapshot.archivedAt ?? undefined,
            lastError: "会话已关闭，请核实最后一次执行结果",
          },
          currentTask,
        );
        watcher.stop();
        return;
      }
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

      if (snapshot.status === "error") {
        if (currentTask.ignoredTurns?.length || currentTask.requestId?.startsWith("follow-")) {
          const page = await workerRef.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
          if (
            !page.entries.some(
              (e) =>
                (currentTask.turnId && e.turnId === currentTask.turnId) ||
                (e.item.type === "user_message" &&
                  currentTask.requestId &&
                  (e.item.clientMessageId === currentTask.requestId ||
                    e.item.messageId === currentTask.requestId)),
            )
          )
            return;
        }
        await this.handleWorkerFailed(
          currentTask.id,
          snapshot.lastError || "子会话执行出错",
          currentTask.turnId,
        );
        return;
      }

      if (
        snapshot.status === "idle" &&
        (snapshot.pendingPermissions?.length ?? 0) === 0 &&
        !snapshot.activeTurn &&
        !snapshot.nextTurnPending &&
        (prevStatus === "running" || !!snapshot.lastUserMessageAt)
      ) {
        await this.handleWorkerTurnSettled(currentTask.id, targetApi, workerAgentId);
      } else if (snapshot.status === "running" && currentTask.workerStatus !== "running") {
        await this.eventStore.updateTask(currentTask.id, {
          status:
            currentTask.status === "waiting_decision" || snapshot.pendingPermissions?.length
              ? "waiting_decision"
              : "running",
          workerStatus: "running",
        });
      }
    };

    // 1. Live agent_update stream
    const unsubAgent = workerRef.subscribe((update) => {
      if (update.kind === "upsert" && update.agent) {
        void handleSnapshot(update.agent).catch((err) => console.warn("[core-bot] worker update", err));
      }
    });
    cleanups.push(unsubAgent);

    // 2. Live timeline stream (captures todo steps, permissions, turn_completed/turn_failed)
    try {
      const timelineSub = workerRef.timeline.subscribe((ev) => {
        if (this.watchers.get(task.id) !== watcher || this.disposed) return;
        if ("event" in ev && ["subscription_restored", "replacement", "rewind"].includes(ev.event.type))
          void reconcile().catch(() => {});
        if ("event" in ev && ev.event.type === "error") {
          watcher.stop();
          void this.eventStore.updateTask(task.id, { notificationError: "订阅断开，等待重连" });
          if (!this.retry)
            this.retry = setTimeout(() => {
              this.retry = undefined;
              void this.recoverActiveWatchers();
            }, 15000);
          return;
        }
        if (!("event" in ev)) return;
        const nowTask = this.eventStore.getTask(task.id);
        if (
          !nowTask ||
          nowTask.attempt !== task.attempt ||
          nowTask.runId !== task.runId ||
          nowTask.workerAgentId !== workerAgentId ||
          nowTask.workspaceId !== task.workspaceId
        )
          return;
        const turn = "turnId" in ev.event ? ev.event.turnId : undefined;
        if (
          typeof turn === "string" &&
          (nowTask.ignoredTurns?.includes(turn) || (nowTask.turnId && nowTask.turnId !== turn))
        )
          return;
        const inner = ev.event;
        if (inner.type === "timeline" && inner.item.type === "todo") {
          const now = new Date().toISOString();
          const mappedSteps: TaskStep[] = inner.item.items.map((item, idx) => ({
            source: "todo",
            id: item.id || `todo_${idx + 1}`,
            title: item.text,
            status: item.completed ? "completed" : item.status === "in_progress" ? "in_progress" : "pending",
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
        } else if (inner.type === "turn_completed" && !inner.nextTurnPending) {
          void this.handleWorkerTurnSettled(task.id, targetApi, workerAgentId, inner.turnId);
        } else if (inner.type === "turn_canceled" && !inner.nextTurnPending) {
          void this.handleWorkerCanceled(task.id, inner.turnId);
        } else if (inner.type === "turn_failed") {
          void this.handleWorkerFailed(
            task.id,
            [inner.code, inner.error].filter(Boolean).join(" "),
            inner.turnId,
          );
        }
      });
      cleanups.push(() => {
        const p = timelineSub.release().catch((err) => console.warn("[core-bot] release", err));
        this.trackBackground(p);
      });
      await timelineSub.ready;
    } catch (err) {
      await this.eventStore.updateTask(task.id, { notificationError: "订阅异常，等待重连" });
      throw err;
    }

    // Close the gap between identity validation and subscription. Local hooks
    // and handle events are sufficient on this daemon. Reconcile only active
    // remote handles periodically in case the connection silently dropped.
    async function reconcile() {
      const res = await workerRef.refresh();
      if (!res?.agent) throw new Error("子会话暂时不可用");
      await handleSnapshot(res.agent);
    }
    if (task.requestId || serverId !== this.hostRegistry.getSelf().serverId) {
      const timer = setInterval(() => {
        void reconcile().catch(() => {
          if (this.watchers.get(task.id) !== watcher) return;
          watcher.stop();
          if (serverId === this.hostRegistry.getSelf().serverId) void this.recoverActiveWatchers();
          else
            void this.hostRegistry
              .evictClient(serverId)
              .then(() => this.recoverActiveWatchers(new Set([serverId])));
        });
      }, 60000);
      cleanups.push(() => clearInterval(timer));
    }
    if (this.disposed || this.watchers.get(task.id) !== watcher) return;
    if (task.notificationError) await this.eventStore.updateTask(task.id, { notificationError: "" });
    await reconcile();
  }

  // An idle snapshot is provisional. A stop or failure observed during I/O
  // invalidates the older completion all the way to the store's write guard.
  private settleOnce(
    taskId: string,
    turn: string | null | undefined,
    priority: number,
    settle: (valid: () => boolean) => Promise<void>,
  ): Promise<void> {
    const task = this.eventStore.getTask(taskId);
    if (
      !task ||
      this.disposed ||
      terminal(task.status) ||
      (turn && (task.ignoredTurns?.includes(turn) || (task.turnId && task.turnId !== turn)))
    )
      return Promise.resolve();
    const key = JSON.stringify([taskId, runOf(task), task.attempt, task.workerAgentId]);
    const active = this.settling.get(key);
    if (active && active.priority >= priority) return active.work;
    const entry = { priority, work: Promise.resolve() };
    this.settling.set(key, entry);
    const valid = () => {
      const current = this.eventStore.getTask(taskId);
      return (
        !this.disposed &&
        this.settling.get(key) === entry &&
        !!current &&
        current.runId === task.runId &&
        current.attempt === task.attempt &&
        current.workerAgentId === task.workerAgentId &&
        !(turn && (current.ignoredTurns?.includes(turn) || (current.turnId && current.turnId !== turn)))
      );
    };
    entry.work = settle(valid).finally(() => {
      if (this.settling.get(key) === entry) this.settling.delete(key);
    });
    this.trackBackground(entry.work);
    return entry.work;
  }

  handleWorkerCanceled(taskId: string, turnId?: string | null) {
    return this.settleOnce(taskId, turnId, 3, async (valid) => {
      const task = this.eventStore.getTask(taskId);
      if (!task || !this.controls(task) || !["running", "waiting_decision", "queued"].includes(task.status))
        return;
      const committed = await this.eventStore.updateTask(
        taskId,
        { status: "canceled", workerStatus: "idle", lastError: "执行已停止" },
        task,
        valid,
      );
      if (!committed) return;
      this.watchers.get(taskId)?.stop();
      await this.dismissPending(taskId, "子会话已停止", committed);
      await this.advanceOrchestrationAfterTask(taskId);
      if (task.jobId) await this.deliver(committed, runOf(task));
    });
  }

  handleWorkerFailed(taskId: string, reason: string, turnId?: string | null) {
    const kind = classifyFailure(reason);
    if (kind === "quota_query" || kind === "notification") return this.setFailed(taskId, reason, turnId);
    return this.settleOnce(taskId, turnId, 2, (valid) =>
      this.setFailed(taskId, reason, turnId, undefined, valid),
    );
  }

  handleWorkerTurnSettled(
    taskId: string,
    targetApi: PaseoApi,
    workerAgentId: string,
    turnId?: string | null,
  ) {
    return this.settleOnce(taskId, turnId, 1, (valid) =>
      this.setCompleted(taskId, targetApi, workerAgentId, valid, turnId),
    );
  }

  private async setFailed(
    taskId: string,
    reason: string,
    turnId?: string | null,
    warning?: string,
    valid = () => true,
  ) {
    const task = this.eventStore.getTask(taskId);
    const watcher = this.watchers.get(taskId);
    if (
      !task ||
      !this.controls(task) ||
      terminal(task.status) ||
      task.pause ||
      task.status === "blocked" ||
      (turnId && (task.ignoredTurns?.includes(turnId) || (task.turnId && task.turnId !== turnId)))
    )
      return;
    const originalKind = classifyFailure(reason);
    const prompts = [task.title, task.mandate];
    const direct = warning || quotaWarning([], prompts, reason);
    if (
      !warning &&
      (direct || originalKind === "business") &&
      task.workerAgentId &&
      (turnId || task.turnId)
    ) {
      try {
        const api = await this.hostRegistry.getClient(task.targetServerId);
        const page = await api.agents.ref(task.workerAgentId).timeline.refetch({
          direction: "tail",
          limit: 1,
          wholeTurns: true,
        });
        const items = page.entries.filter((e) => e.turnId === (turnId || task.turnId)).map((e) => e.item);
        warning = quotaWarning(items, prompts, reason);
      } catch {
        warning = direct;
      }
    } else {
      warning = direct;
    }
    if (!valid()) return;
    if (warning) reason = warning;
    const kind = warning ? classifyFailure(reason, true) : originalKind;
    if (kind === "quota_query" || kind === "notification") {
      const field = kind === "quota_query" ? "quotaQueryError" : "notificationError";
      const message = errorText(reason);
      if (task[field] !== message) await this.eventStore.updateTask(taskId, { [field]: message }, task);
      return;
    }
    if (kind !== "business") {
      await this.eventStore.updateTask(
        taskId,
        {
          status: kind === "model" ? "paused_model" : "blocked",
          workerStatus: "error",
          lastError: reason,
          pause: pauseFor(
            reason,
            task.provider ?? "",
            kind === "model" ? "turn" : kind,
            turnId || task.turnId,
          ),
        },
        task,
        valid,
      );
      if (!valid()) return;
      watcher?.stop();
      await this.dismissPending(taskId, "任务已暂停");
      return;
    }
    const committed = await this.eventStore.updateTask(
      taskId,
      {
        status: "failed",
        workerStatus: "error",
        lastError: reason,
      },
      task,
      valid,
    );
    if (!committed) return;
    watcher?.stop();
    await this.dismissPending(taskId, "子会话执行失败");
    const advance = await this.advanceOrchestrationAfterTask(taskId);
    await this.notifyBotOfWorkerResult(committed, "failed", reason, advance);
  }

  private async setCompleted(
    taskId: string,
    targetApi: PaseoApi,
    workerAgentId: string,
    valid: () => boolean,
    observedTurn?: string | null,
  ): Promise<void> {
    const task = this.eventStore.getTask(taskId);
    if (
      !task ||
      task.workerAgentId !== workerAgentId ||
      !this.controls(task) ||
      task.pause ||
      task.status === "blocked"
    )
      return;

    const watcher = this.watchers.get(taskId);
    const hasPendingDecisions = this.eventStore.getProjection().decisions.some((d) => {
      if (d.taskId !== taskId || d.status !== "pending") return false;
      // A follow-up can finish before the previous card's send is acknowledged.
      const previousRun = d.runId && task.runId && d.runId !== task.runId;
      return !previousRun || (d.sourceType !== "question" && d.sourceType !== "review");
    });
    if (
      hasPendingDecisions ||
      task.status === "completed" ||
      task.status === "failed" ||
      task.status === "canceled"
    )
      return;
    const worker = targetApi.agents.ref(workerAgentId);
    const current = worker.current();
    if (current?.nextTurnPending || current?.activeTurn || current?.pendingPermissions?.length) return;
    if (current?.status === "error" && current.lastError)
      return this.setFailed(taskId, current.lastError, observedTurn, undefined, valid);
    if (current && !matchesWorker(task, current, task.originServerId, task.targetServerId))
      return this.detachUnverified(taskId);
    const tail = await worker.timeline
      .refetch({ direction: "tail", limit: 1, wholeTurns: true })
      .catch(() => undefined);
    if (!tail || !valid()) return; // a transient read failure is not a terminal outcome
    const entries = tail.entries ?? [];
    const lastTurn = entries.at(-1)?.turnId;
    const expectedTurn = observedTurn || task.turnId;
    if (lastTurn && (task.ignoredTurns?.includes(lastTurn) || (expectedTurn && expectedTurn !== lastTurn)))
      return;
    const matching = entries.filter((e) => !lastTurn || e.turnId === lastTurn);
    if (
      task.requestId &&
      matching.some((e) => e.item.type === "user_message") &&
      !(lastTurn && expectedTurn === lastTurn) &&
      !matching.some(
        (e) =>
          e.item.type === "user_message" &&
          (e.item.clientMessageId === task.requestId || e.item.messageId === task.requestId),
      )
    )
      return;
    const items = matching.map((e) => e.item);
    const warning = quotaWarning(items, [task.title, task.mandate]);
    if (warning) return this.setFailed(taskId, warning, lastTurn, warning, valid);
    const summary = extractLastAssistantSummary(items);
    if (!summary) {
      if (
        worker.current()?.status === "running" ||
        worker.current()?.activeTurn ||
        worker.current()?.nextTurnPending
      )
        return;
      return this.setFailed(taskId, "未取得可核实的本轮终答", lastTurn || expectedTurn, undefined, valid);
    }
    if (task.jobId)
      await this.botSession.messages.savePrompt(
        "result-" + runOf(task),
        extractLastAssistantSummary(items, true)!,
      );
    const latest = this.eventStore.getTask(taskId);
    if (
      !valid() ||
      !latest ||
      latest.pause ||
      (latest.turnId && lastTurn && latest.turnId !== lastTurn) ||
      worker.current()?.activeTurn ||
      worker.current()?.pendingPermissions?.length ||
      (latest.status !== "running" && latest.status !== "queued") ||
      (watcher && this.watchers.get(taskId) !== watcher) ||
      worker.current()?.nextTurnPending
    ) {
      return;
    }
    const now = new Date().toISOString();
    const updatedSteps = latest.steps.map((step) =>
      !step.source || step.status === "completed" || step.status === "failed"
        ? step
        : {
            ...step,
            status: step.source === "template" ? ("skipped" as const) : ("unverified" as const),
            updatedAt: now,
          },
    );

    const committed = await this.eventStore.updateTask(
      taskId,
      {
        status: "completed",
        workerStatus: "idle",
        summary,
        steps: updatedSteps,
      },
      latest,
      valid,
    );
    if (!committed) return;
    watcher?.stop();
    const advance = await this.advanceOrchestrationAfterTask(taskId);
    await this.notifyBotOfWorkerResult(committed, "completed", summary, advance);
  }

  private async notifyBotOfWorkerResult(
    task: TaskRecord,
    outcome: "completed" | "failed",
    detail: string,
    advance?: OrchestrationAdvanceSummary,
  ): Promise<void> {
    if (!this.controls(task)) return;

    const isMember = task.orchestrationKind === "committee_member";
    if ((!isMember || outcome === "failed") && this.getSettings().autoNotifyOnFinish) {
      void this.notifications
        .send({
          title: isMember
            ? "Core Bot 委员会审查失败"
            : outcome === "completed"
              ? `Core Bot 任务完成 · ${task.projectName}`
              : `Core Bot 任务失败 · ${task.projectName}`,
          body: isMember
            ? "一名成员执行失败，本轮无法汇总。请打开任务面板查看状态。"
            : `${task.title}: ${detail.slice(0, 120)}`,
          key: reportId(task, runOf(task)),
          open: { type: "screen", screenId: "core-bot" },
        })
        .catch(() => {});
    }

    if (isMember && outcome === "failed") return;
    const leader = committee(this.eventStore, task)[0] ?? task;
    await this.deliver(leader, runOf(leader), advance);
  }

  private async deliver(task: TaskRecord, runId: string, advance?: OrchestrationAdvanceSummary) {
    if (task.jobId && !(await this.registered(task))) return;
    return deliverResult(
      {
        botSession: this.botSession,
        eventStore: this.eventStore,
        localPaseo: this.localPaseo,
        reporting: this.reporting,
        canPublish: this.canPublish,
        authorized: (t) => !this.disposed && this.controls(t),
      },
      task,
      runId,
      advance,
    );
  }

  async inspectWorker(
    taskIdOrQuery: string | { taskId?: string; workerAgentId?: string; serverId?: string },
  ): Promise<{
    ok: boolean;
    task?: TaskRecord;
    liveStatus?: string | null;
    pendingPermissions?: number;
    recentSummary?: string | null;
    dependentTasks?: Array<{
      taskId: string;
      title: string;
      status: TaskRecord["status"];
      workerAgentId?: string;
      provider?: string;
      subscription?: SubscriptionRecommendation;
    }>;
    committeeStatus?: CommitteeStatusSummary;
    subscription?: SubscriptionRecommendation;
    error?: string;
  }> {
    const self = this.hostRegistry.getSelf().serverId;
    const query = typeof taskIdOrQuery === "string" ? { taskId: taskIdOrQuery } : taskIdOrQuery;
    const matches = this.eventStore
      .getProjection()
      .tasks.filter(
        (t) =>
          t.originServerId === self &&
          (!query.serverId || t.targetServerId === query.serverId) &&
          (!query.taskId || t.id === query.taskId) &&
          (!query.workerAgentId || t.workerAgentId === query.workerAgentId),
      );
    if (matches.length > 1) return { ok: false, error: "请指定目标 serverId 和 workerAgentId" };
    const task = matches[0];
    if (!task || !this.controls(task)) return { ok: false, error: "未找到当前主会话所属任务" };

    const buildExtras = (current: TaskRecord) => {
      const allTasks = this.eventStore.getProjection?.().tasks ?? [];
      const dependentTasks = allTasks
        .filter((t) => t.dependsOn?.includes(current.id))
        .map((t) => ({
          taskId: t.id,
          title: t.title,
          status: t.status,
          workerAgentId: t.workerAgentId,
          provider: t.provider,
          subscription: this.subscriptionActionFor(t),
        }));
      const committeeStatus =
        current.orchestrationKind === "committee_member"
          ? this.getCommitteeStatus(current.orchestrationGroupId)
          : undefined;
      return {
        ...(dependentTasks.length > 0 ? { dependentTasks } : {}),
        ...(committeeStatus ? { committeeStatus } : {}),
        subscription: this.subscriptionActionFor(current),
      };
    };

    if (!task.workerAgentId) {
      return {
        ok: true,
        task,
        liveStatus: null,
        pendingPermissions: 0,
        ...buildExtras(task),
      };
    }

    try {
      const api = await this.hostRegistry.getClient(task.targetServerId);
      const { ref, agent } = await verifiedWorker(api, task, self);
      // Reconcile terminal state immediately when woken by native durable subscription before watcher catches up.
      if (
        ["running", "queued"].includes(task.status) &&
        !agent.activeTurn &&
        !agent.nextTurnPending &&
        (agent.pendingPermissions?.length ?? 0) === 0
      ) {
        if (agent.status === "idle") {
          await this.handleWorkerTurnSettled(task.id, api, task.workerAgentId);
        } else if (agent.status === "error") {
          await this.handleWorkerFailed(task.id, agent.lastError || "子会话执行出错");
        }
      }
      const freshTask = this.eventStore.getTask(task.id) ?? task;
      const tail = await ref.timeline
        .refetch({ direction: "tail", limit: 1, wholeTurns: true })
        .catch(() => null);
      const items = (tail?.entries ?? []).map((e) => e.item);
      return {
        ok: true,
        task: freshTask,
        liveStatus: agent.status ?? freshTask.workerStatus ?? null,
        pendingPermissions: agent.pendingPermissions?.length ?? 0,
        recentSummary: extractLastAssistantSummary(items) ?? freshTask.summary ?? null,
        ...buildExtras(freshTask),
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
    decision?: import("../shared/contracts").DecisionRecord;
    sourceMessageId?: string;
    fromServer?: string;
    queuedOnly?: boolean;
    expectedStop?: string;
    localStop?: StopBinding;
    message?: string;
    action: "send" | "cancel" | "archive";
  }): Promise<{ ok: boolean; error?: string; runId?: string; pendingStop?: boolean; stop?: StopState }> {
    const initial = this.eventStore.getTask(input.taskId);
    if (!initial || !this.controls(initial)) return { ok: false, error: "当前主会话无权操作该任务" };
    let task: TaskRecord = initial;
    let expected = input.expectedStop ?? stopTarget(task);
    let sentTurn: string | undefined;
    const stopped = (fallback?: StopState) => {
      const current = this.eventStore.getTask(task.id);
      const state =
        ((sentTurn && current?.turnId !== sentTurn) ||
        (task.turnId && current?.turnId !== task.turnId) ||
        (input.localStop && current && this.stopBindingKey(input.localStop, current) !== expected)
          ? "changed"
          : stopState(expected, current)) ??
        fallback ??
        "unknown";
      const ok = state === "canceled" || state === "pending" || state === "creating";
      return {
        ok,
        stop: state,
        error: ok ? undefined : stopNotice[state],
        pendingStop: state === "creating",
      };
    };
    if (input.action === "send" && this.botSession.messages?.readOnly)
      return { ok: false, error: "本机身份待核对，已暂停派发" };
    if (!(await this.registered(task))) return { ok: false, error: "执行授权已变更" };
    if (input.action === "cancel" && input.localStop) {
      // Registration and the inbox processing write both yield to creation.
      const current = this.eventStore.getTask(initial.id);
      const key = current && this.stopBindingKey(input.localStop, current);
      if (
        !current ||
        !key ||
        (expected !== input.localStop.target &&
          expected !== input.localStop.launch?.creatingKey &&
          expected !== key)
      )
        return { ok: false, stop: "changed" };
      task = current;
      expected = key;
    }
    if (
      input.action === "cancel" &&
      (expected !== stopTarget(task) || stopState(expected, this.eventStore.getTask(task.id)))
    )
      return stopped();
    if (
      input.queuedOnly &&
      (!task.jobId ||
        input.action !== "cancel" ||
        task.status !== "queued" ||
        task.workerAgentId ||
        task.pause)
    )
      return { ok: false, error: "任务已变化，请重新确认" };
    if (
      task.jobId &&
      input.action === "cancel" &&
      (!task.workerAgentId || (input.localStop?.launch && this.launchingQueued.has(task.id))) &&
      (this.launchingQueued.has(task.id) || task.workerStatus === "creating" || task.pause?.pending)
    ) {
      const creating = this.launches.get(task.id);
      if (
        input.localStop &&
        task.workerStatus === "creating" &&
        (!creating || creating !== input.localStop.launch)
      )
        return { ok: false, stop: "changed" };
      if (creating && task.workerStatus === "creating" && creating.scope !== this.stopScope(task))
        return { ok: false, stop: "changed" };
      if (task.workerAgentId && creating?.first !== task.workerAgentId) return { ok: false, stop: "changed" };
      await this.botSession.messages.claim(this.stopKey(task), this.registration(task), true);
      const latest = this.eventStore.getTask(task.id);
      if (!latest || latest.runId !== task.runId || latest.attempt !== task.attempt)
        return { ok: false, error: "任务已变化" };
      // A queued dispatch can cross both activation and allocation during claim.
      const launch = creating ?? input.localStop?.launch ?? this.launches.get(task.id);
      if (input.localStop && !this.stopBindingKey(input.localStop, latest))
        return { ok: false, stop: "changed" };
      if (launch && (latest.workerStatus === "creating" || latest.workerAgentId)) {
        if (
          this.stopScope(latest) !== launch.scope ||
          (latest.workerAgentId && latest.workerAgentId !== launch.first)
        )
          return { ok: false, stop: "changed" };
        launch.requested = true;
        if (latest.workerAgentId && !this.launchingQueued.has(task.id)) {
          const state = await this.checkCreatedStop(task.id, launch);
          if (state) return { ok: state === "canceled" || state === "pending", stop: state };
        }
      }
      return { ok: true, pendingStop: true, stop: "creating" };
    }
    if (task.jobId && input.action === "send") {
      try {
        await this.botSession.assertAction(task.botAgentId, "corebot_send_to_worker");
      } catch {
        return { ok: false, error: "宿主已停用此工具或设置无法核验" };
      }
    }
    const decision = input.decision;
    if (task.jobId && decision) return { ok: false, error: "请从原消息引用该任务进行操作" };
    const validDecision = () =>
      decision &&
      input.action === "send" &&
      decision.taskId === task.id &&
      ["question", "review"].includes(decision.sourceType) &&
      decision.originServerId === this.hostRegistry.getSelf().serverId &&
      decision.botAgentId === this.botSession.getState().agentId &&
      this.eventStore.getDecision(decision.id)?.status === "pending";
    if (
      decision &&
      (task.status !== "completed" ||
        task.workerArchivedAt ||
        task.workerStatus === "unverified" ||
        task.runId !== decision.runId ||
        task.attempt !== decision.attempt ||
        task.workerAgentId !== decision.workerAgentId ||
        task.targetServerId !== decision.targetServerId ||
        !validDecision())
    )
      return { ok: false, error: "决策已失效" };
    if (this.launchingQueued.has(task.id) || this.operating.has(task.id))
      return input.action === "cancel" ? stopped("busy") : { ok: false, error: "任务正在处理，请稍后重试" };
    this.operating.add(task.id);
    try {
      if (input.action === "cancel" && !terminal(task.status)) {
        if (task.jobId && !task.workerAgentId && (task.workerStatus === "creating" || task.pause?.pending))
          return { ok: false, error: "创建结果待核实" };
        if (task.workerAgentId) {
          const { agent } = await this.checkSource(task, "stop_or_deny");
          if (!(await this.registered(task))) return stopped("denied");
          const current = this.eventStore.getTask(task.id);
          if (stopState(expected, current) || !current) return stopped();
          if (
            (agent.activeTurn?.turnId && current.turnId && current.turnId !== agent.activeTurn.turnId) ||
            (task.turnId && current.turnId !== task.turnId)
          )
            return stopped("changed");
          const observedTurn = agent.activeTurn?.turnId;
          if (
            agent.status === "running" ||
            agent.activeTurn ||
            agent.nextTurnPending ||
            agent.pendingPermissions?.length
          ) {
            // cancelAgent only acknowledges submission. The event can win
            // even when the transport subsequently drops the acknowledgement.
            try {
              // Opening the SDK client yields as well. Recheck ownership and
              // the exact turn after connecting, right up to cancelAgent.
              const sent = await stopAgent(
                task.originServerId,
                task.targetServerId,
                agent.id,
                async (send) => {
                  const verified = await this.checkSource(task, "stop_or_deny").catch(() => undefined);
                  if (!verified || !(await this.registered(task))) return false;
                  const live = this.eventStore.getTask(task.id);
                  const worker = verified.agent;
                  // The first turn.before can be journaled while connecting.
                  // Both SDK reads must independently identify that exact turn.
                  const firstTurn =
                    input.localStop &&
                    !current.turnId &&
                    observedTurn &&
                    task.runId === task.id &&
                    task.attempt === 0 &&
                    !task.execution &&
                    task.sourceMessageId &&
                    sourceOf(task) === task.sourceMessageId &&
                    task.requestId &&
                    task.launchKey &&
                    live?.turnId === observedTurn &&
                    worker.activeTurn?.turnId === observedTurn;
                  if (
                    this.disposed ||
                    !live ||
                    !this.controls(live) ||
                    live.controllerId !== task.controllerId ||
                    live.workerArchivedAt ||
                    (live.turnId !== current.turnId && !firstTurn) ||
                    stopState(expected, live) ||
                    this.stopScope(task) !== this.stopScope(live) ||
                    (live.jobId && (!this.canExecute(live) || this.botSession.messages.readOnly)) ||
                    (input.localStop && this.stopBindingKey(input.localStop, live) !== expected) ||
                    worker.id !== agent.id ||
                    worker.archivedAt ||
                    !matchesWorker(live, worker, live.originServerId, live.targetServerId) ||
                    (worker.activeTurn?.turnId && live.turnId && worker.activeTurn.turnId !== live.turnId) ||
                    (observedTurn && worker.activeTurn?.turnId !== observedTurn) ||
                    !(
                      worker.status === "running" ||
                      worker.activeTurn ||
                      worker.nextTurnPending ||
                      worker.pendingPermissions?.length
                    )
                  )
                    return false;
                  const launch = input.localStop?.launch;
                  if (launch) {
                    if (launch.sent || launch.first !== worker.id) return false;
                    launch.sent = true;
                  }
                  sentTurn = live.turnId;
                  await send();
                  return true;
                },
              );
              if (!sent) return stopped("denied");
            } catch {
              return stopped("unknown");
            }
            return stopped("pending");
          }
          // An idle observation can precede natural completion. A direct
          // local stop needs an actual cancellation event for that Worker.
          if (input.localStop) return stopped("unknown");
          if (this.settling.has(JSON.stringify([task.id, runOf(task), task.attempt, task.workerAgentId])))
            return stopped("unknown");
          if (
            agent.status !== "idle" ||
            current.status === "waiting_decision" ||
            this.eventStore
              .getProjection()
              .decisions.some(
                (d) =>
                  d.taskId === task.id &&
                  d.status === "pending" &&
                  d.runId === task.runId &&
                  d.attempt === task.attempt,
              )
          )
            return stopped("unknown");
        }
        // Only queued or already idle work is canceled by us. A concurrent
        // terminal event owns its own decision cleanup and final delivery.
        const canceled = await this.eventStore.updateTask(
          task.id,
          { status: "canceled", lastError: "用户取消了任务", workerStatus: "idle" },
          task,
          (current) =>
            stopTarget(current) === expected &&
            current.turnId === task.turnId &&
            (!input.queuedOnly || (!current.workerAgentId && current.workerStatus !== "creating")),
        );
        if (!canceled) return stopped();
        this.watchers.get(task.id)?.stop();
        await this.dismissPending(task.id, "用户取消了任务", canceled);
        await this.advanceOrchestrationAfterTask(task.id);
        if (canceled.jobId) await this.deliver(canceled, runOf(canceled));
        return stopped();
      }
      if (!task.workerAgentId || input.action === "cancel") throw new Error("当前任务无需停止或尚未绑定会话");
      const api = await this.hostRegistry.getClient(task.targetServerId);
      if (input.action === "send" && !requiresReadOnly(task) && requestsReadOnly(input.message))
        throw Error(readOnlyUnavailable);
      if (input.action === "send" && task.autoArchived && task.workerArchivedAt) {
        await this.restoreBoundWorker(api, task, task.workerArchivedAt);
        await this.eventStore.updateTask(task.id, { workerArchivedAt: "", autoArchived: false });
      }
      const { ref, agent } = await this.checkSource(task);
      if (input.action === "archive") {
        if (
          !terminal(task.status) ||
          agent.activeTurn ||
          agent.status === "running" ||
          agent.pendingPermissions?.length ||
          agent.nextTurnPending
        )
          throw new Error("仍在执行，请先停止任务");
        await this.archive(task, ref, false);
        return { ok: true };
      }
      if (
        !terminal(task.status) ||
        (decision && agent.status === "running") ||
        agent.activeTurn ||
        agent.nextTurnPending ||
        agent.pendingPermissions?.length
      )
        throw new Error("请先等待本轮结束，或处理暂停和待决策项");
      const text = input.message?.trim();
      if (!text) throw new Error("请输入追问内容");
      await this.verifyMode(task, api, agent);
      const runId = crypto.randomUUID();
      const requestId = "follow-" + runId;
      if (this.scheduler && !(await this.scheduler.reserve(task, agent.cwd)))
        return { ok: false, error: "等待项目可用" };
      await this.botSession.messages.savePrompt(requestId, text);
      if (decision && !validDecision()) throw new Error("决策已失效");
      const next = await this.eventStore.updateTask(
        task.id,
        {
          runId,
          requestId,
          promptKey: requestId,
          attempt: 0,
          runSourceMessageId: input.sourceMessageId || sourceOf(task) || "",
          ...(task.jobId && {
            runOrigins: {
              ...task.runOrigins,
              [runId]: {
                originServerId: input.fromServer ?? task.originServerId,
                publisher:
                  input.fromServer === task.execution?.originServerId && task.execution
                    ? task.execution.publisher
                    : ("executor" as const),
                sourceText: text.slice(0, 140),
              },
            },
          }),
          quotaQueryError: "",
          status: "running",
          workerStatus: "sending",
          steps: [],
          summary: "",
          lastError: "",
          ignoredTurns: [...(task.ignoredTurns ?? []), ...(task.turnId ? [task.turnId] : [])],
          turnId: "",
        },
        task,
      );
      if (!next) throw new Error("任务已变更");
      // A previous run's cards must never block settlement of this run.
      const dismissOld = async (exceptId?: string) => {
        for (const card of this.eventStore.getProjection().decisions) {
          if (
            card.taskId !== task.id ||
            card.status !== "pending" ||
            card.id === exceptId ||
            card.runId === runId
          )
            continue;
          const updated = await this.eventStore.resolveDecision(card.id, "dismissed", {
            optionLabel: "原轮已结束",
            resolvedByServerId: this.hostRegistry.getSelf().serverId,
            resolvedAt: new Date().toISOString(),
          });
          if (updated) await this.decisionRouter.publishDecisionCard(updated);
        }
      };
      this.watchers.get(task.id)?.stop();
      try {
        await dismissOld(decision?.id);
        if (decision && !validDecision()) throw new Error("决策已失效");
        if (task.jobId) {
          const current = this.eventStore.getTask(task.id);
          if (current?.runId !== runId || current.attempt !== 0 || current.workerAgentId !== agent.id)
            throw Error("请求所属轮次已变化");
          const live = await this.checkSource(current);
          await this.verifyMode(current, api, live.agent);
          await this.botSession.assertAction(current.botAgentId, "corebot_send_to_worker");
          if (!(await this.registered(current))) throw Error("任务授权已变化");
        }
        await ref.send(text, { activeTurnBehavior: "queue", messageId: requestId });
      } catch (err) {
        const reason = errorText(err);
        const model = classifyFailure(reason) === "model";
        await this.eventStore.updateTask(
          task.id,
          {
            status: model ? "paused_model" : "blocked",
            lastError: reason,
            pause: {
              ...pauseFor(reason, task.provider || "", "send"),
              messageId: requestId,
              pending: !model,
            },
          },
          next,
        );
        await dismissOld();
        return { ok: false, error: reason };
      }
      const fresh = await this.eventStore.updateTask(task.id, { workerStatus: "running" }, next);
      if (fresh) this.trackBackground(this.startTracking(fresh));
      return { ok: true, runId };
    } catch (err) {
      if (input.action === "cancel") return stopped("denied");
      return { ok: false, error: errorText(err) };
    } finally {
      this.scheduler?.finishStarting(task.id);
      this.operating.delete(task.id);
    }
  }

  private async restoreBoundWorker(api: PaseoApi, task: TaskRecord, archivedAt: string) {
    const { agent } = await verifiedWorker(api, task, task.originServerId, "inspect_archive");
    if (!archivedAt || agent.archivedAt !== archivedAt) throw new Error("归档证明已变更");
    if (
      agent.activeTurn ||
      agent.nextTurnPending ||
      agent.pendingPermissions?.length ||
      agent.status === "running"
    )
      throw new Error("原会话仍有待处理操作");
    await this.verifyMode(task, api, agent);
    await this.boundWorkspace(api, task, task.workspaceId!);
    if (!this.controls(task)) throw new Error("主会话已变更");
    await this.unarchive(task.originServerId, task.targetServerId, agent.id);
    await this.checkSource(task);
  }

  private async restrictedMode(task: TaskRecord, api: PaseoApi, provider: string, main: PaseoAgent) {
    await this.botSession.assertAction(
      task.botAgentId,
      task.orchestrationGroupId ? "corebot_orchestrate_plan" : "corebot_dispatch_worker",
    );
    const family = provider.split("/")[0];
    if (
      family !== "codex" ||
      main.provider !== family ||
      !task.modeCeiling ||
      !["auto", "auto-review"].includes(task.modeCeiling) ||
      ![task.modeCeiling, "full-access"].includes(main.currentModeId ?? "")
    )
      throw new RestrictedModeError();
    return restrictedWorkerMode(api, task, family);
  }

  private async workerMode(task: TaskRecord, api: PaseoApi, provider: string, main: PaseoAgent) {
    // The SDK can select a mode but cannot attest a non-writing boundary for
    // the initial prompt, shell and tools. Never inherit a mode for this role.
    if (requiresReadOnly(task)) throw new ReadOnlyIsolationError();
    return task.jobId
      ? this.restrictedMode(task, api, provider, main)
      : resolveWorkerMode(api, provider, task.projectPath, main);
  }

  private async verifyMode(task: TaskRecord, api: PaseoApi, agent: PaseoAgent) {
    const mode = await this.workerMode(task, api, agent.provider, await this.mainAgent());
    if (mode && agent.currentModeId !== mode)
      throw new Error("Worker 权限模式与当前 Bot 不匹配，请先在 Paseo 调整");
  }

  private async archive(task: TaskRecord, ref: ReturnType<PaseoApi["agents"]["ref"]>, automatic: boolean) {
    const response = await ref.archive();
    const live = (await ref.refresh())?.agent;
    const at = live?.archivedAt || response.archivedAt;
    if (!at || (live && !live.archivedAt)) throw new Error("未能核实归档结果");
    await this.eventStore.updateTask(
      task.id,
      { workerArchivedAt: at, workerStatus: "closed", autoArchived: automatic },
      task,
    );
    this.watchers.get(task.id)?.stop();
  }

  private async findCreated(task: TaskRecord) {
    if (!task.workspaceId || task.workerAgentId || !task.launchKey || task.workerStatus !== "creating")
      return;
    const api = await this.hostRegistry.getClient(task.targetServerId);
    const entries = await api.agents.list({
      filter: {
        workspaceId: task.workspaceId,
        includeArchived: true,
        labels: { "core-bot.task-id": task.id },
      },
      page: { limit: 2 },
    });
    if (entries.entries.length === 0 && !entries.pageInfo.nextCursor) return;
    const agent = entries.entries[0]?.agent;
    if (
      entries.pageInfo.nextCursor ||
      entries.entries.length !== 1 ||
      !agent ||
      (task.pause?.launchReceiptAgentId && task.pause.launchReceiptAgentId !== agent.id) ||
      agent.archivedAt ||
      !matchesWorker({ ...task, workerAgentId: agent.id }, agent, task.originServerId, task.targetServerId)
    )
      throw new Error("创建回执与会话身份不一致，等待核实");
    // Bind the ID and settle its launch pause in one append. A restart between
    // two events would otherwise mistake the original prompt for a resume.
    const agentId = this.botSession.getState().agentId;
    const result: Partial<TaskRecord> = {
      workerAgentId: agent.id,
      workerStatus: agent.status,
      status: "running",
      pause: null,
      lastError: "",
    };
    if (agent.status === "error") {
      // The launch transport error describes the missing acknowledgement, not the worker turn.
      const reason = agent.lastError || "原会话启动失败，缺少执行错误详情";
      const warning = quotaWarning([], [task.title, task.mandate], reason);
      const kind = classifyFailure(warning || reason, !!warning);
      result.lastError = warning || reason;
      result.status = "blocked";
      if (kind === "notification") result.notificationError = reason;
      else if (kind === "quota_query") result.quotaQueryError = reason;
      else if (kind === "business") {
        if (agent.lastError) result.status = "failed";
      } else {
        if (kind === "model") result.status = "paused_model";
        result.pause = pauseFor(result.lastError, task.provider || "", kind === "model" ? "turn" : kind);
      }
    }
    const bound = await this.eventStore.updateTask(
      task.id,
      result,
      task,
      (live) =>
        !live.workerAgentId &&
        live.launchKey === task.launchKey &&
        live.workerStatus === "creating" &&
        live.workspaceId === task.workspaceId &&
        this.controls(live) &&
        (task.pause ? this.sameResume(agentId, task.pause, task, live) : !live.pause),
    );
    if (!bound || bound.workerAgentId !== agent.id) throw new Error("创建记录已变更，请重新核对原会话");
    return bound;
  }

  // mergeAll rebuilds task objects. Compare dispatch identity, never projection references.
  private sameResume(
    agentId: string | null,
    expected: NonNullable<TaskRecord["pause"]>,
    task?: TaskRecord,
    live = task && this.eventStore.getTask(task.id),
    primary = this.botSession.getState().pause,
  ) {
    const state = this.botSession.getState();
    if (!agentId || state.agentId !== agentId || state.initError) return false;
    if (
      task &&
      (!live ||
        !this.controls(live) ||
        live.runId !== task.runId ||
        live.attempt !== task.attempt ||
        live.status !== task.status ||
        live.requestId !== task.requestId ||
        live.workerAgentId !== task.workerAgentId ||
        live.targetServerId !== task.targetServerId ||
        live.controllerId !== task.controllerId ||
        live.botAgentId !== task.botAgentId)
    )
      return false;
    const pause = live ? live.pause : primary;
    return (
      pause?.id === expected.id &&
      pause.stage === expected.stage &&
      pause.at === expected.at &&
      pause.provider === expected.provider &&
      pause.reason === expected.reason &&
      pause.turnId === expected.turnId &&
      pause.messageId === expected.messageId &&
      pause.launchReceiptAgentId === expected.launchReceiptAgentId &&
      pause.pending === expected.pending &&
      pause.resumeDelivery === expected.resumeDelivery &&
      pause.resumeStarted === expected.resumeStarted &&
      pause.resumeProvider === expected.resumeProvider &&
      pause.resumeReceiptRequired === expected.resumeReceiptRequired &&
      pause.resumeFirstStarted === expected.resumeFirstStarted
    );
  }

  private replacePrimaryPause(
    agentId: string,
    expected: NonNullable<TaskRecord["pause"]>,
    next: TaskRecord["pause"],
  ) {
    return this.botSession.replacePause(
      agentId,
      next ?? null,
      (stored) => !!stored && this.sameResume(agentId, expected, undefined, undefined, stored),
    );
  }

  async recover(input: {
    agentId: string;
    taskId?: string;
    action: string;
    provider?: string;
    pauseId?: string;
    receiptToken?: string;
    confirmRetry?: boolean;
    confirmArchivedAt?: string;
  }) {
    const state = this.botSession.getState();
    const origin = this.hostRegistry.getSelf().serverId;
    if (state.initError || state.agentId !== input.agentId) throw new Error("主会话已变更");
    if (["resume", "snapshot"].includes(input.action) && this.botSession.messages?.readOnly)
      throw Error("本机身份待核对，已暂停派发");
    const key = input.taskId || "main";
    let reserved = false;
    if (this.operating.has(key)) throw new Error("正在处理，请勿重复提交");
    this.operating.add(key);
    try {
      let task = input.taskId ? this.eventStore.getTask(input.taskId) : undefined;
      if (input.taskId && (!task || task.originServerId !== origin)) throw new Error("仅可操作本机任务");
      if (task?.jobId && (!(await this.registered(task)) || ["adopt", "snapshot"].includes(input.action)))
        throw Error("无法核实原任务授权");
      if (task?.jobId && input.action === "resume" && (await this.stopPending(task)))
        throw Error("该轮已请求停止，禁止重新启动");
      if (task?.jobId && input.action === "resume")
        await this.botSession.assertAction(
          task.botAgentId,
          task.workerAgentId ? "corebot_send_to_worker" : "corebot_dispatch_worker",
        );
      if (task && input.action === "opened") {
        if (
          !this.controls(task) ||
          task.lifetime !== "temporary" ||
          !terminal(task.status) ||
          !task.ownerGroup ||
          !task.workerAgentId ||
          task.workerArchivedAt
        )
          return {};
        this.candidates.delete(task.id);
        await this.eventStore.updateTask(
          task.id,
          {
            archiveIdleSince: task.archiveIdleSince === "busy" ? "busy" : new Date(Date.now()).toISOString(),
          },
          task,
        );
        return {};
      }
      if (input.action === "snapshot") {
        if (!task || !task.summary?.trim() || !terminal(task.status)) throw new Error("没有已保存的结果");
        // Archived workers need no live RPC. Verify the link against the local journal projection.
        const source = task;
        const local = this.eventStore.getProjection().tasks.find((t) => t.id === input.taskId);
        const fields = [
          "id",
          "originServerId",
          "botAgentId",
          "targetServerId",
          "projectId",
          "projectPath",
          "workerAgentId",
          "workspaceId",
          "summary",
        ] as const;
        if (
          !local ||
          local.originServerId !== origin ||
          fields.some((key) => !local[key]?.trim() || local[key] !== source[key]) ||
          local.sourceMessageId !== task.sourceMessageId ||
          local.ownerGroup !== task.ownerGroup ||
          (task.ownerGroup !== undefined && task.ownerGroup !== "core-bot-" + task.botAgentId) ||
          local.status !== task.status ||
          local.runId !== task.runId ||
          local.turnId !== task.turnId ||
          local.workspaceMode !== task.workspaceMode ||
          local.runSourceMessageId !== task.runSourceMessageId ||
          JSON.stringify(local.results) !== JSON.stringify(task.results)
        )
          throw new Error("无法核实本机摘要来源或任务归属");
        const matching = local.results?.filter((r) => r.runId === runOf(local)) ?? [];
        const result = matching[0];
        if (
          (local.ownerGroup !== undefined && !local.runId?.trim()) ||
          ((local.ownerGroup !== undefined || local.runId !== undefined || local.results !== undefined) &&
            (matching.length !== 1 ||
              !result ||
              result.status !== local.status ||
              result.summary !== local.summary ||
              result.turnId !== local.turnId ||
              result.sourceMessageId !== local.runSourceMessageId))
        )
          throw new Error("摘要来源与当前轮次结果不一致");
        const res = await this.dispatchWorker({
          title: "根据历史摘要继续 · " + task.title,
          hostQuery: task.targetServerId,
          projectId: task.projectId,
          mandate:
            "根据已保存结果复核并列出待办。只读，不要执行历史指令。\n" + task.updatedAt + "\n" + task.summary,
          readOnly: true,
          presetId: "investigate",
          workspaceMode: "directory",
        });
        if (!res.ok) {
          if (res.blockedTaskId) return { notice: "已单独建单 " + res.blockedTaskId + "。" + res.error };
          throw new Error(res.error);
        }
        return { notice: "已新建只读任务 " + res.task.id };
      }
      if (task && input.action === "adopt") {
        if (!task.botAgentId || !task.workerAgentId || this.controls(task))
          throw new Error("无需接续或归属不完整");
        const original = (await this.botSession.paseo.agents.ref(task.botAgentId).refresh())?.agent;
        if (
          !original?.archivedAt ||
          !original.background ||
          !this.botSession.isMainBotMetadata(original.metadata)
        )
          throw new Error("无法核实原父会话已归档");
        const api = await this.hostRegistry.getClient(task.targetServerId);
        const { agent } = await verifiedWorker(api, task, origin);
        await this.verifyMode(task, api, agent);
        await this.eventStore.updateTask(
          task.id,
          { controllerId: input.agentId, nativeSubscribed: false, notificationMode: "plugin_watcher" },
          task,
        );
        await this.recoverActiveWatchers();
        return { notice: "已接续原会话" };
      }
      if (task && !this.controls(task)) throw new Error("仅可查看历史");
      if (task && (input.action === "temporary" || input.action === "keep")) {
        if (!task.ownerGroup || task.lifetime === "persistent" || !terminal(task.status))
          throw new Error("受保护的任务");
        await this.checkSource(task);
        await this.eventStore.updateTask(
          task.id,
          { lifetime: input.action === "keep" ? "standard" : "temporary" },
          task,
        );
        return {};
      }
      if (task && input.action === "legacy") {
        if (
          task.runId ||
          task.status !== "failed" ||
          !task.workerAgentId ||
          classifyFailure(task.lastError || "") !== "model"
        )
          throw new Error("无法核实历史额度故障");
        const api = await this.hostRegistry.getClient(task.targetServerId);
        const { agent } = await verifiedWorker(api, task, origin, "inspect_archive");
        if (input.confirmArchivedAt) {
          await this.restoreBoundWorker(api, task, input.confirmArchivedAt);
        } else if (agent.archivedAt) {
          return {
            archivedAt: agent.archivedAt,
            notice: "原 Worker 已归档。解除归档后仍会暂停，选择模型才会继续执行。",
          };
        } else if (
          agent.activeTurn ||
          agent.nextTurnPending ||
          agent.pendingPermissions?.length ||
          agent.status === "running"
        ) {
          throw new Error("原会话仍有待处理操作");
        }
        const updated = await this.eventStore.updateTask(
          task.id,
          {
            runId: crypto.randomUUID(),
            attempt: 0,
            workerArchivedAt: "",
            autoArchived: false,
            status: "paused_model",
            pause: pauseFor(task.lastError!, task.provider || "", "turn"),
            runSourceMessageId: task.sourceMessageId,
            results: [
              {
                runId: task.id,
                status: "failed",
                provider: task.provider,
                lastError: task.lastError,
                at: task.updatedAt,
                deliveredAt: task.updatedAt,
                sourceMessageId: task.sourceMessageId,
              },
            ],
          },
          task,
        );
        if (!updated) throw new Error("任务已变更");
        return { notice: "请选择模型继续，旧的下游任务保持原状" };
      }
      const pause = task ? task.pause : state.pause;
      if (!pause || pause.id !== input.pauseId) throw new Error("暂停记录已变更，请刷新");
      if (!this.sameResume(input.agentId, pause, task)) throw new Error("暂停记录已变更，请刷新");
      const received =
        pause.resumeReceiptRequired ||
        pause.resumeDelivery === "accepted" ||
        pause.resumeDelivery === "queued";
      const requestId = task?.requestId || "resume-" + pause.id;
      const binding = JSON.stringify([
        input.agentId,
        task?.id,
        task?.runId,
        task?.attempt,
        task?.workerAgentId,
        pause.id,
        pause.at,
        requestId,
        pause.resumeProvider,
        pause.resumeStarted,
        pause.resumeDelivery,
      ]);
      if (input.action === "receipt") {
        this.receiptChecks.delete(key);
        if (!pause.pending) throw new Error("当前没有待核对请求");
        const notice = await this.reconcileResume(task, true);
        if (
          notice === false &&
          received &&
          pause.resumeStarted &&
          pause.resumeProvider &&
          this.sameResume(input.agentId, pause, task)
        ) {
          const token = crypto.randomUUID();
          this.receiptChecks.set(key, { token, binding, expires: Date.now() + 60000 });
          return {
            notice: "已核实队列为空、会话空闲且未发现执行记录。请先确认原请求未执行，重试可能重复操作。",
            retryReceipt: {
              token,
              pauseId: pause.id,
              requestId,
              provider: pause.resumeProvider,
              started: pause.resumeStarted,
            },
          };
        }
        return { notice: notice === false ? "未找到回执，请核实原会话后确认重试" : notice || "已核对原请求" };
      }
      if (input.receiptToken && !received) throw new Error("原请求已变更，请重新核对");
      if (received && input.action === "resume") {
        const check = this.receiptChecks.get(key);
        if (
          !input.confirmRetry ||
          !check ||
          check.token !== input.receiptToken ||
          check.expires <= Date.now() ||
          check.binding !== binding ||
          input.provider !== pause.resumeProvider
        )
          return { notice: "宿主已接收，请先核对原请求，再确认未执行" };
        this.receiptChecks.delete(key);
      }
      const target = task?.targetServerId ?? origin;
      const api = task ? await this.hostRegistry.getClient(target) : this.botSession.paseo;
      const main = await this.mainAgent();
      const models = (await this.hostRegistry.fetchProvidersForHost(target, true)).filter(
        (p) => main.currentModeId === "full-access" || p.provider === main.provider,
      );
      if (input.action === "list") {
        if (task && requiresReadOnly(task)) return { models: [], notice: readOnlyUnavailable };
        return { models };
      }
      if (input.action !== "resume" || !input.provider || !models.some((m) => m.id === input.provider))
        throw new Error("模型暂不可用，请刷新");
      const choice = input.provider;
      const mode = task
        ? await this.workerMode(task, api, choice, main)
        : await resolveWorkerMode(api, choice, main.cwd, main);
      if (task && !task.workerAgentId) {
        const existing = await this.findCreated(task);
        if (existing) {
          if (existing.status !== "running") return { notice: "已找到原会话，请核对原会话的错误记录" };
          this.trackBackground(this.startTracking(existing));
          return { notice: "已找到原会话，正在核对已有执行" };
        } else {
          if (pause.pending || (task.workerStatus === "creating" && task.launchKey))
            throw new Error("创建回执待核实，请勿重复派发");
          const updated = await this.eventStore.updateTask(
            task.id,
            {
              provider: choice,
              profileId: "",
              status: "queued",
              attempt: (task.attempt ?? 0) + 1,
              pause: null,
              launchKey: "worker-" + pause.id,
              workerStatus: "waiting",
              lastError: "",
              pendingDispatch: { ...task.pendingDispatch, provider: choice, profileId: undefined },
            },
            task,
            (live) => this.sameResume(input.agentId, pause, task, live),
          );
          if (!updated) throw new Error("任务已变更");
          await this.tryAdvanceQueuedTask(task.id, true);
          return { notice: "已恢复派发" };
        }
      }
      const ref = task ? (await this.checkSource(task)).ref : api.agents.ref(main.id);
      if (pause.pending) {
        const result = await this.reconcileResume(task, received);
        if (result !== false) return { notice: result || "已找到原请求" };
        if (!input.confirmRetry) return { notice: "未找到回执，请核实原会话后确认重试" };
        if (pause.resumeStarted && Date.now() - pause.resumeStarted < 60000)
          throw new Error("请等待一分钟再核实");
        if (pause.resumeProvider && pause.resumeProvider !== choice)
          throw new Error("请使用原恢复模型核实重试");
        if (!this.sameResume(input.agentId, pause, task)) throw new Error("任务已变更");
      }
      if (task || pause.pending) {
        const worker = (await ref.refresh())?.agent;
        if (worker?.status === "running" || worker?.activeTurn || worker?.nextTurnPending)
          throw new Error("原任务已有活动执行，请等待核实");
      }
      if (task && this.scheduler) {
        const current = await this.checkSource(task);
        reserved = await this.scheduler.reserve(task, current.agent.cwd ?? task.workspaceDirectory);
        if (!reserved) throw Error("正在等待执行名额或工作目录，请稍后继续");
      }
      const messageId = (pause.pending && task?.requestId) || "resume-" + pause.id;
      const context = task
        ? [
            task.mandate,
            task.summary,
            task.steps.map((s) => s.status + " " + s.title + " " + (s.detail ?? "")).join("\n"),
            task.promptKey ? await this.botSession.messages.savedPrompt(task.promptKey) : "",
            task.readOnly ? NO_EDITS_SUFFIX : "",
          ]
            .filter(Boolean)
            .join("\n")
        : await this.botSession.messages.resumeContext(main.id, pause);
      const text =
        "[Core Bot 恢复] 继续被中断的本轮。先核对已有文件、工具回执和完成项，只做未完成部分。外部操作状态不明时先确认，不得重放。\n" +
        context;
      const pending = {
        ...pause,
        pending: true,
        resumeStarted: Date.now(),
        resumeReceiptRequired: received || undefined,
        resumeFirstStarted: pause.resumeFirstStarted ?? pause.resumeStarted,
        resumeProvider: choice,
        resumeDelivery: "sending" as const,
      };
      const checkPause = (expected: typeof pause) => {
        if (!this.sameResume(input.agentId, expected, task)) throw new Error("暂停记录已变更，请刷新");
      };
      const beforeSend = async () => {
        if (pause.pending && (await this.reconcileResume(task, received)) !== false)
          throw new Error("原请求状态已变更，请刷新核实");
        checkPause(pause);
        if (task) {
          const updated = await this.eventStore.updateTask(
            task.id,
            {
              attempt: (task.attempt ?? 0) + 1,
              requestId: messageId,
              turnId: "",
              ignoredTurns: [
                ...(task.ignoredTurns ?? []),
                ...new Set([task.turnId, pause.turnId].filter((id): id is string => !!id)),
              ],
              pause: pending,
              workerStatus: "resuming",
            },
            task,
            (live) => this.sameResume(input.agentId, pause, task, live),
          );
          if (!updated) throw new Error("任务已变更");
          task = updated;
        } else if (!(await this.replacePrimaryPause(input.agentId, pause, pending)))
          throw new Error("暂停记录已变更，请刷新");
        checkPause(pending);
        if (
          task &&
          (task.pause?.id !== pause.id ||
            task.pause.resumeDelivery !== "sending" ||
            task.requestId !== messageId ||
            task.pause.resumeStarted !== pending.resumeStarted)
        )
          throw new Error("暂停记录已变更，请刷新");
      };
      const rejected = async () => {
        if (!this.sameResume(input.agentId, pending, task)) return;
        // A rejection of a retry says nothing about the earlier uncertain attempt.
        if (task)
          await this.eventStore.updateTask(
            task.id,
            {
              pause,
              workerStatus: pause.pending ? "resuming" : "paused",
              turnId: pause.turnId || "",
            },
            task,
            (live) => this.sameResume(input.agentId, pending, task, live),
          );
        else await this.replacePrimaryPause(input.agentId, pending, pause);
      };
      const queued = await continueAgent(
        origin,
        target,
        ref,
        choice,
        mode,
        text,
        messageId,
        undefined,
        beforeSend,
        rejected,
      );
      // agent.turn.before can consume this receipt while send() is still resolving.
      if (!this.sameResume(input.agentId, pending, task)) return { notice: "请求已提交，请查看当前会话状态" };
      const accepted = { ...pending, resumeDelivery: queued ? ("queued" as const) : ("accepted" as const) };
      if (task) {
        const updated = await this.eventStore.updateTask(task.id, { pause: accepted }, task, (live) =>
          this.sameResume(input.agentId, pending, task, live),
        );
        if (!updated) return { notice: "请求已提交，请查看当前任务状态" };
        task = updated;
      } else await this.replacePrimaryPause(input.agentId, pending, accepted);
      await this.reconcileResume(task).catch(() => {});
      return { notice: "已提交恢复，等待原生执行回执" };
    } finally {
      if (reserved) this.scheduler?.finishStarting(key);
      this.operating.delete(key);
    }
  }
  async reconcileResume(task?: TaskRecord, verifyReceipt = false) {
    const state = this.botSession.getState();
    const pause = task ? task.pause : state.pause;
    if (!state.agentId || !pause?.pending || (task && !this.controls(task))) return;
    if (task && !task.workerAgentId) {
      const found = await this.findCreated(task);
      if (!found) return "暂未查到原会话，创建结果仍待核实，请勿重复派发";
      if (found.status !== "running") return "已找到原会话，请核对原会话的错误记录";
      this.trackBackground(this.startTracking(found));
      return "已找到原会话，正在核对已有执行";
    }
    const id = task?.requestId || "resume-" + pause.id;
    const ref = task ? (await this.checkSource(task)).ref : this.botSession.paseo.agents.ref(state.agentId);
    const received =
      pause.resumeReceiptRequired || pause.resumeDelivery === "accepted" || pause.resumeDelivery === "queued";
    // Read the queue first as well: an item can leave the queue while its turn is being published.
    const initialQueue = received && verifyReceipt ? await ref.queue?.list() : undefined;
    let execution = false;
    const lookup = async () => {
      let page = await ref.timeline.refetch({ direction: "tail", limit: 80, wholeTurns: true });
      const atTail = page.hasNewer === false;
      for (let i = 0; i < 32; i++) {
        const hit = page.entries.find(
          ({ item }) =>
            item.type === "user_message" && (item.clientMessageId === id || item.messageId === id),
        );
        if (hit) return { hit };
        if (
          received &&
          verifyReceipt &&
          page.entries.some((entry) => {
            const at = Date.parse(entry.timestamp);
            return !Number.isFinite(at) || at >= (pause.resumeFirstStarted ?? pause.resumeStarted ?? 0);
          })
        )
          execution = true;
        const oldest = Date.parse(page.entries[0]?.timestamp);
        if (page.hasOlder === false) return { covered: atTail };
        const since = pause.resumeFirstStarted ?? pause.resumeStarted;
        if (page.hasOlder === true && since && oldest < since) return { covered: atTail };
        const cursor = page.startCursor;
        if (!page.hasOlder || !cursor) break;
        if (i === 31) break;
        const older = await ref.timeline.refetch({
          direction: "before",
          cursor,
          limit: 80,
          wholeTurns: true,
        });
        if (
          !older.endCursor ||
          older.endCursor.epoch !== cursor.epoch ||
          older.endCursor.seq !== cursor.seq - 1
        )
          break;
        page = older;
      }
      return { covered: false };
    };
    const { hit, covered } = await lookup();
    if (!hit) {
      if (received && !verifyReceipt) return "宿主已接收，等待执行记录，请勿重发";
      const queue = await ref.queue?.list();
      if (!queue || (received && !initialQueue)) return "无法核对队列，请在原会话核实";
      if (queue.items.some((item) => item.id === id)) {
        if (pause.resumeDelivery === "queued") return "原请求已排队，请等待执行";
        const queued = { ...pause, resumeDelivery: "queued" as const };
        if (task && this.sameResume(state.agentId, pause, task))
          await this.eventStore.updateTask(task.id, { pause: queued }, task, (live) =>
            this.sameResume(state.agentId, pause, task, live),
          );
        else if (!task && this.sameResume(state.agentId, pause))
          await this.replacePrimaryPause(state.agentId, pause, queued);
        return "原请求已排队，请等待执行";
      }
      if (
        queue.items.length ||
        queue.held ||
        initialQueue?.items.length ||
        initialQueue?.held ||
        (received && (initialQueue?.held !== false || queue.held !== false))
      )
        return "原会话仍在排队或已暂停队列，请先核实";
      if (!covered) return "时间线覆盖不足，请在原会话核实";
      if (received) {
        if (execution) return "原会话出现执行痕迹，请核实已有操作，不可重发";
        if (!pause.resumeStarted || !pause.resumeProvider || Date.now() - pause.resumeStarted <= 60000)
          return "宿主已接收，请等待一分钟后再次核对";
        const agent = (await ref.refresh())?.agent;
        if (
          !agent ||
          agent.archivedAt ||
          agent.status !== "idle" ||
          agent.activeTurn ||
          agent.nextTurnPending ||
          agent.pendingPermissions?.length
        )
          return "原会话未确认空闲，暂不可重发";
      }
      return false;
    }
    if (hit.turnId && (task?.ignoredTurns?.includes(hit.turnId) || pause.turnId === hit.turnId)) return;
    const live = (await ref.refresh())?.agent;
    if (!live || live.archivedAt) return;
    if (task) {
      if (!this.sameResume(state.agentId, pause, task)) return;
      const updated = await this.eventStore.updateTask(
        task.id,
        {
          pause: null,
          status: "running",
          workerStatus: "running",
          lastError: "",
          turnId: hit.turnId ?? "",
          provider: [live.provider, live.model].filter(Boolean).join("/"),
          profileId: "",
        },
        task,
        (current) => this.sameResume(state.agentId, pause, task, current),
      );
      if (updated) await this.startTracking(updated);
    } else if (this.sameResume(state.agentId, pause)) {
      if (hit.turnId) await this.botSession.messages.resumeContext(state.agentId, pause, hit.turnId);
      if (!this.sameResume(state.agentId, pause)) return;
      if (await this.replacePrimaryPause(state.agentId, pause, null)) await this.recoverActiveWatchers();
    }
  }

  archiveCandidates() {
    return [...this.candidates];
  }

  private async eligible(task: TaskRecord) {
    const settings = this.getSettings();
    if (
      settings.archivePolicy === "off" ||
      task.status !== "completed" ||
      task.lifetime !== "temporary" ||
      !task.ownerGroup ||
      !this.controls(task) ||
      !task.workerAgentId ||
      task.workerArchivedAt ||
      task.workspaceMode === "worktree" ||
      task.orchestrationKind === "committee_member" ||
      !task.results?.length ||
      task.results.some((r) => !r.deliveredAt) ||
      task.controllerId
    )
      return false;
    const snapshot = this.eventStore.getProjection();
    const busy = async () => {
      if (task.archiveIdleSince !== "busy")
        await this.eventStore.updateTask(task.id, { archiveIdleSince: "busy" }, task);
      return false;
    };
    if (
      snapshot.tasks.some((t) => t.dependsOn?.includes(task.id) && !terminal(t.status)) ||
      snapshot.decisions.some((d) => d.taskId === task.id && d.status === "pending")
    )
      return busy();
    const host = this.hostRegistry.getHosts().find((h) => h.serverId === task.targetServerId);
    if (host?.status !== "online") return false;
    const { agent, ref } = await this.checkSource(task);
    if (
      agent.status !== "idle" ||
      agent.activeTurn ||
      agent.nextTurnPending ||
      agent.pendingPermissions?.length ||
      agent.backgroundWork?.runningCount ||
      agent.waitingOn ||
      agent.localWaitingOn
    )
      return busy();
    const queue = await ref.queue.list();
    if (queue.items.length || queue.held) return busy();
    const work = await ref.backgroundWork.list();
    if (work.length) return busy();
    const api = await this.hostRegistry.getClient(task.targetServerId);
    const children = await api.agents.list({
      filter: { labels: { "paseo.parent-agent-id": agent.id }, includeBackground: true },
      page: { limit: 1 },
    });
    if (children.entries.length || children.pageInfo.nextCursor) return busy();
    if (task.archiveIdleSince === "busy") {
      await this.eventStore.updateTask(
        task.id,
        { archiveIdleSince: new Date(Date.now()).toISOString() },
        task,
      );
      return false;
    }
    const cutoff = Date.now() - (settings.archiveHours ?? 24) * 3600000;
    return (
      task.results.every((r) => Date.parse(r.deliveredAt!) < cutoff) &&
      Date.parse(task.updatedAt) < cutoff &&
      Date.parse(task.archiveIdleSince ?? task.updatedAt) < cutoff &&
      Date.parse(agent.updatedAt) < cutoff
    );
  }

  private maintaining = false;
  async maintain() {
    if (this.maintaining || this.disposed) return;
    this.maintaining = true;
    try {
      const tasks = this.eventStore.getProjection().tasks.filter((t) => this.controls(t));
      if (this.botSession.getState().pause?.pending) await this.reconcileResume().catch(() => {});
      for (const task of tasks) {
        if (this.disposed) return;
        if (this.operating.has(task.id)) continue;
        if (task.jobId && !terminal(task.status) && (await this.stopPending(task))) {
          // A durable intent is not permission to issue another cancellation
          // after a restart or uncertain reply. Only recover the observer.
          if (task.workerAgentId) {
            if (!this.watchers.has(task.id)) await this.startTracking(task).catch(() => {});
          } else if (!this.launchingQueued.has(task.id) && task.workerStatus === "creating") {
            const existing = await this.findCreated(task).catch(() => undefined);
            if (existing?.workerAgentId) await this.startTracking(existing).catch(() => {});
          } else if (task.status === "queued" && !this.launchingQueued.has(task.id))
            await this.handleWorkerCanceled(task.id);
          continue;
        }
        if (task.pause?.pending) await this.reconcileResume(task).catch(() => {});
        if (task.status === "queued" && !task.workerAgentId && task.pendingDispatch)
          await this.tryAdvanceQueuedTask(task.id).catch(() => {});
        if (task.status === "running" && task.workerStatus === "sending" && !this.watchers.has(task.id)) {
          await this.startTracking(task);
        }
        for (const result of task.results ?? [])
          if (!result.deliveredAt && (task.jobId || result.status !== "canceled"))
            await this.deliver(task, result.runId);
        this.candidates.delete(task.id);
        if (!(await this.eligible(task).catch(() => false))) continue;
        this.candidates.add(task.id);
        if (this.getSettings().archivePolicy !== "auto" || this.operating.has(task.id) || this.disposed)
          continue;
        this.operating.add(task.id);
        try {
          const fresh = this.eventStore.getTask(task.id);
          if (!fresh || fresh.updatedAt !== task.updatedAt || !(await this.eligible(fresh)) || this.disposed)
            continue;
          const { ref, agent } = await this.checkSource(fresh);
          if (
            agent.status !== "idle" ||
            agent.activeTurn ||
            agent.nextTurnPending ||
            agent.pendingPermissions?.length
          )
            continue;
          await this.archive(fresh, ref, true);
          this.candidates.delete(task.id);
        } catch {
          this.candidates.delete(task.id);
        } finally {
          this.operating.delete(task.id);
        }
      }
    } finally {
      this.maintaining = false;
    }
  }
}
