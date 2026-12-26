import { readOnlyUnavailable, requiresReadOnly, resolveWorkerMode, verifiedWorker } from "./worker-ownership";
import crypto from "node:crypto";
import type { PluginNotifications } from "@getpaseo/plugin/server";
import type { AgentPermissionRequest, AgentPermissionResponse, JsonValue, PaseoApi } from "./paseo-types";
import {
  CORE_BOT_DECISION_TIMELINE_KIND,
  CORE_BOT_DECISION_TIMELINE_VERSION,
  type TaskRecord,
  type DecisionOption,
  type DecisionRecord,
  type DecisionTimelineData,
} from "../shared/contracts";
import type { CoreBotSettingsValues } from "../shared/settings";
import type { BotSessionManager } from "./bot-session";
import type { CoreBotEventStore } from "./event-store";
import type { HostRegistry } from "./host-registry";

function summarizePermissionDetail(request: AgentPermissionRequest): string | undefined {
  const detail = request.detail;
  if (detail) {
    switch (detail.type) {
      case "shell":
        return `$ ${detail.command}${detail.cwd ? ` (cwd: ${detail.cwd})` : ""}`;
      case "edit":
      case "write":
      case "read":
        return `${detail.type.toUpperCase()}: ${detail.filePath}`;
      case "search":
        return `SEARCH: ${detail.query}`;
      case "fetch":
        return `FETCH: ${detail.url}`;
      case "plan":
        return detail.text.slice(0, 320);
      case "plain_text":
        return detail.text?.slice(0, 320);
      default:
        break;
    }
  }
  if (request.input && Object.keys(request.input).length > 0) {
    try {
      return JSON.stringify(request.input).slice(0, 320);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// Hash the complete structured payload. A display summary may omit the
// changed part of a command, edit or plan even when the request ID matches.
export function requestFingerprint(request: AgentPermissionRequest) {
  const { id, provider, name, kind, input, detail, title, description, actions } = request;
  const payload = JSON.stringify({ id, provider, name, kind, input, detail, title, description, actions },
    (_key, value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function mapPermissionOptions(request: AgentPermissionRequest): DecisionOption[] {
  if (request.actions && request.actions.length > 0) {
    return request.actions.map((action) => ({
      id: action.id,
      label: action.label,
      behavior: action.behavior,
      variant: action.variant ?? (action.behavior === "allow" ? "primary" : "danger"),
    }));
  }
  return [
    {
      id: "allow",
      label: "允许执行",
      behavior: "allow",
      variant: "primary",
    },
    {
      id: "deny",
      label: "拒绝",
      behavior: "deny",
      variant: "danger",
    },
  ];
}

function toTimelineData(decision: DecisionRecord): DecisionTimelineData {
  return {
    decisionId: decision.id,
    taskId: decision.taskId,
    sourceType: decision.sourceType,
    targetServerId: decision.targetServerId,
    targetHostLabel: decision.targetHostLabel,
    projectName: decision.projectName,
    workerAgentId: decision.workerAgentId,
    title: decision.title,
    description: decision.description,
    detailSummary: decision.detailSummary,
    options: decision.options,
    allowCustomReply: decision.allowCustomReply,
    status: decision.status,
    resolution: decision.resolution,
    createdAt: decision.createdAt,
    updatedAt: decision.updatedAt,
  };
}

type DecisionResult = { ok: boolean; decision?: DecisionRecord; error?: string };
type DecisionInput = { decisionId: string; optionId?: string; customText?: string };

function matchesResolution(decision: DecisionRecord, input: DecisionInput) {
  const result = decision.resolution;
  if (decision.status !== "resolved" || !result || (result.customText || undefined) !== input.customText)
    return false;
  if (result.optionId === input.optionId) return true;
  // Paseo may echo the deny action ID in permission.after even for a
  // free-form refusal sent without a selectedActionId.
  return (
    decision.sourceType === "permission" &&
    !input.optionId &&
    !!input.customText &&
    decision.options.some((o) => o.id === result.optionId && o.behavior === "deny")
  );
}

export class DecisionRouter {
  private readonly localPaseo: PaseoApi;
  private readonly hostRegistry: HostRegistry;
  private readonly eventStore: CoreBotEventStore;
  private readonly botSession: BotSessionManager;
  private readonly notifications: PluginNotifications;
  private readonly getSettings: () => CoreBotSettingsValues;

  private readonly followupWorker?: (input: {
    taskId: string;
    action: "send";
    message: string;
    decision: DecisionRecord;
  }) => Promise<{ ok: boolean; error?: string }>;

  constructor(options: {
    followupWorker?: DecisionRouter["followupWorker"];
    localPaseo: PaseoApi;
    hostRegistry: HostRegistry;
    eventStore: CoreBotEventStore;
    botSession: BotSessionManager;
    notifications: PluginNotifications;
    getSettings: () => CoreBotSettingsValues;
  }) {
    this.followupWorker = options.followupWorker;
    this.localPaseo = options.localPaseo;
    this.hostRegistry = options.hostRegistry;
    this.eventStore = options.eventStore;
    this.botSession = options.botSession;
    this.notifications = options.notifications;
    this.getSettings = options.getSettings;
  }

  async publishDecisionCard(decision: DecisionRecord, expectedAgent?: string): Promise<void> {
    const botAgentId =
      this.botSession.getState().agentId ?? (!decision.taskId ? decision.botAgentId : undefined);
    if (expectedAgent && expectedAgent !== botAgentId) throw Error("决策已保存，原会话已切换，未发送卡片");
    if (!botAgentId) return;

    const payload = toTimelineData(decision);
    try {
      await (this.botSession.paseo ?? this.localPaseo).agents.ref(botAgentId).timeline.append({
        type: "plugin",
        id: `decision:${decision.id}`,
        kind: CORE_BOT_DECISION_TIMELINE_KIND,
        version: CORE_BOT_DECISION_TIMELINE_VERSION,
        data: payload as unknown as JsonValue,
      });
    } catch (err) {
      if (expectedAgent) throw Error("决策已保存，卡片未确认送达，请查看需要我关注");
      console.error("[core-bot] failed to append decision timeline card:", err);
    }
  }

  authorize?: (task: TaskRecord) => Promise<boolean>;
  private pending = new Map<string, Promise<DecisionRecord>>();

  async createFromPermissionRequest(input: Parameters<DecisionRouter["createPermission"]>[0]) {
    const key = JSON.stringify([input.targetServerId, input.workerAgentId, input.request.id]);
    const pending = this.pending.get(key);
    if (pending) return pending;
    const creation = this.createPermission(input).finally(() => this.pending.delete(key));
    this.pending.set(key, creation);
    return creation;
  }

  private async createPermission(input: {
    taskId?: string;
    botAgentId?: string;
    targetServerId: string;
    targetHostLabel: string;
    projectName: string;
    workerAgentId: string;
    request: AgentPermissionRequest;
  }): Promise<DecisionRecord> {
    const existing = this.eventStore.findPendingPermissionDecision(
      input.targetServerId,
      input.workerAgentId,
      input.request.id,
    );
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    const self = this.hostRegistry.getSelf();
    const decision: DecisionRecord = {
      id: `dec_${crypto.randomBytes(6).toString("hex")}`,
      taskId: input.taskId,
      runId: input.taskId ? this.eventStore.getTask(input.taskId)?.runId : undefined,
      attempt: input.taskId ? this.eventStore.getTask(input.taskId)?.attempt : undefined,
      botAgentId: this.botSession.getState().agentId ?? input.botAgentId ?? undefined,
      sourceType: "permission",
      targetServerId: input.targetServerId,
      targetHostLabel: input.targetHostLabel,
      projectName: input.projectName,
      workerAgentId: input.workerAgentId,
      permissionRequestId: input.request.id,
      ...(input.taskId && this.eventStore.getTask(input.taskId)?.jobId && { requestFingerprint: requestFingerprint(input.request) }),
      title: input.request.title || `需要审批：${input.request.name}`,
      description:
        input.request.description ||
        `主机 ${input.targetHostLabel} 的项目 ${input.projectName} 请求执行 ${input.request.name}（${input.request.kind}）`,
      detailSummary: summarizePermissionDetail(input.request),
      options: mapPermissionOptions(input.request),
      allowCustomReply: true,
      status: "pending",
      originServerId: self.serverId,
      createdAt: now,
      updatedAt: now,
    };

    const stored = await this.eventStore.createDecision(decision);
    if (input.taskId) {
      await this.eventStore.updateTask(input.taskId, { status: "waiting_decision" });
    }
    await this.publishDecisionCard(stored);

    if (this.getSettings().autoNotifyOnDecision) {
      void this.notifications
        .send({
          title: `Core Bot 待决策 · ${input.projectName}`,
          body: stored.title,
          key: `core-bot-decision-${stored.id}`,
          open: { type: "screen", screenId: "core-bot" },
        })
        .catch(() => {});
    }

    return stored;
  }

  async createQuestionDecision(input: {
    taskId?: string;
    botAgentId?: string;
    targetServerId: string;
    targetHostLabel: string;
    projectName: string;
    workerAgentId: string;
    sourceType?: "question" | "review";
    title: string;
    description: string;
    detailSummary?: string;
    options: DecisionOption[];
    allowCustomReply?: boolean;
  }, expectedAgent?: string): Promise<DecisionRecord> {
    const now = new Date().toISOString();
    const self = this.hostRegistry.getSelf();
    const normalizedOptions =
      input.options.length > 0
        ? input.options
        : [
            { id: "confirm", label: "确认继续", variant: "primary" as const },
            { id: "cancel", label: "先暂停", variant: "secondary" as const },
          ];

    const decision: DecisionRecord = {
      id: `dec_${crypto.randomBytes(6).toString("hex")}`,
      taskId: input.taskId,
      runId: input.taskId ? this.eventStore.getTask(input.taskId)?.runId : undefined,
      attempt: input.taskId ? this.eventStore.getTask(input.taskId)?.attempt : undefined,
      botAgentId: this.botSession.getState().agentId ?? input.botAgentId ?? undefined,
      sourceType: input.sourceType ?? "question",
      targetServerId: input.targetServerId,
      targetHostLabel: input.targetHostLabel,
      projectName: input.projectName,
      workerAgentId: input.workerAgentId,
      title: input.title,
      description: input.description,
      detailSummary: input.detailSummary,
      options: normalizedOptions,
      allowCustomReply: input.allowCustomReply ?? true,
      status: "pending",
      originServerId: self.serverId,
      createdAt: now,
      updatedAt: now,
    };

    const stored = await this.eventStore.createDecision(decision);
    const task = input.taskId && this.eventStore.getTask(input.taskId);
    if (
      task &&
      task.status === "running" &&
      task.runId === decision.runId &&
      task.attempt === decision.attempt
    ) {
      await this.eventStore.updateTask(task.id, { status: "waiting_decision" }, task);
    }
    await this.publishDecisionCard(stored, expectedAgent);

    if (this.getSettings().autoNotifyOnDecision) {
      void this.notifications
        .send({
          title: `Core Bot 待你决策 · ${input.projectName}`,
          body: stored.title,
          key: `core-bot-decision-${stored.id}`,
          open: { type: "screen", screenId: "core-bot" },
        })
        .catch(() => {});
    }

    return stored;
  }

  async markPermissionResolvedExternally(input: {
    targetServerId: string;
    workerAgentId: string;
    permissionRequestId: string;
    resolution: AgentPermissionResponse;
  }): Promise<void> {
    const existing = this.eventStore.findPendingPermissionDecision(
      input.targetServerId,
      input.workerAgentId,
      input.permissionRequestId,
    );
    if (!existing || existing.status !== "pending") return;

    const chosenOption = input.resolution.selectedActionId
      ? existing.options.find((o) => o.id === input.resolution.selectedActionId)
      : existing.options.find((o) => o.behavior === input.resolution.behavior);

    const updated = await this.eventStore.resolveDecision(existing.id, "resolved", {
      optionId: chosenOption?.id ?? input.resolution.selectedActionId,
      optionLabel: chosenOption?.label ?? (input.resolution.behavior === "allow" ? "已允许" : "已拒绝"),
      customText: input.resolution.behavior === "deny" ? input.resolution.message : undefined,
      resolvedByServerId: this.hostRegistry.getSelf().serverId,
      resolvedAt: new Date().toISOString(),
    });
    if (updated) {
      await this.publishDecisionCard(updated);
      await this.restoreTaskRunningIfUnblocked(updated.taskId);
    }
  }

  // Acquire before the first await, including the host lookup. Keep a receipt
  // if delivery succeeded but persisting the result has to be retried.
  private readonly resolving = new Map<string, { choice: string; promise: Promise<DecisionResult> }>();
  private readonly delivered = new Map<string, string>();

  async resolveDecision(input: DecisionInput): Promise<DecisionResult> {
    const { decisionId, optionId } = input;
    const customText = input.customText?.trim() || undefined;
    const choice = JSON.stringify([optionId, customText]);
    const existing = this.resolving.get(decisionId);
    if (existing) {
      if (existing.choice === choice) return existing.promise;
      return { ok: false, error: "该问题正在提交另一项选择，请等待处理结果。" };
    }
    const promise = this.submitDecision({ decisionId, optionId, customText }, choice).finally(() =>
      this.resolving.delete(decisionId),
    );
    this.resolving.set(decisionId, { choice, promise });
    return promise;
  }

  private async submitDecision(input: DecisionInput, choice: string): Promise<DecisionResult> {
    const decision = this.eventStore.getDecision(input.decisionId);
    if (!decision) {
      return { ok: false, error: `未找到决策项 ${input.decisionId}` };
    }
    if (decision.status !== "pending") {
      const r = decision.resolution;
      return matchesResolution(decision, input)
        ? { ok: true, decision }
        : {
            ok: false,
            decision,
            error:
              "该问题已处理，无法改选。当前结果为「" + (r?.optionLabel || r?.customText || "已关闭") + "」。",
          };
    }

    const chosenOption = input.optionId
      ? decision.options.find((opt) => opt.id === input.optionId)
      : undefined;
    const customText = input.customText?.trim();
    if (input.optionId && !chosenOption) return { ok: false, error: "该选项已不可用。" };
    if (customText && (chosenOption || !decision.allowCustomReply))
      return { ok: false, error: "请选择快捷选项或单独提交自定义内容。" };
    if (!chosenOption && !customText) {
      return { ok: false, error: "请选择一个选项或输入回复内容。" };
    }

    const receipt = this.delivered.get(decision.id);
    if (receipt && receipt !== choice)
      return { ok: false, error: "该选择已送达，不能改选。请重试保存原选择。" };
    if (!receipt)
      try {
        const self = this.hostRegistry.getSelf().serverId;
        const task = decision.taskId ? this.eventStore.getTask(decision.taskId) : undefined;
        if (decision.originServerId !== self) throw new Error("该决策不属于本机");
        if (task?.jobId && (decision.sourceType !== "permission" || !decision.runId ||
            decision.botAgentId !== task.botAgentId || !await this.authorize?.(task)))
          throw Error("该任务授权已变化");
        const denyOnly = decision.sourceType === "permission" &&
          (chosenOption?.behavior === "deny" || !!customText);
        if (task && !denyOnly && this.botSession.messages?.readOnly) throw Error("本机身份待核对，已暂停派发");
        if (task && !denyOnly && requiresReadOnly(task)) throw Error(readOnlyUnavailable);
        const purpose = denyOnly ? "stop_or_deny" : "live";
        const completed = task?.status === "completed";
        if (
          completed &&
          (!this.followupWorker ||
            !decision.workerAgentId ||
            task.workerArchivedAt ||
            decision.botAgentId !== this.botSession.getState().agentId ||
            decision.runId !== task.runId ||
            decision.attempt !== task.attempt ||
            (decision.sourceType !== "question" && decision.sourceType !== "review"))
        )
          throw new Error("该任务无法继续答复");
        if (decision.taskId) {
          if (
            !task ||
            (!completed && !["running", "waiting_decision"].includes(task.status)) ||
            (task.controllerId || task.botAgentId) !== this.botSession.getState().agentId ||
            (decision.runId && (decision.runId !== task.runId || decision.attempt !== task.attempt)) ||
            task.workerStatus === "unverified" ||
            task.originServerId !== self ||
            decision.targetServerId !== task.targetServerId ||
            task.workerAgentId !== decision.workerAgentId
          )
            throw new Error("决策与子会话不匹配");
        } else {
          if (
            decision.sourceType !== "permission" ||
            decision.targetServerId !== self ||
            decision.workerAgentId !== this.botSession.getState().agentId
          )
            throw new Error("该请求不属于当前主会话");
          await this.botSession.assertSendable(decision.workerAgentId);
        }
        let workerRef;
        if (task) {
          const api = await this.hostRegistry.getClient(task.targetServerId);
          const verified = await verifiedWorker(api, task, self, purpose);
          const mainId = this.botSession.getState().agentId;
          if (!mainId) throw new Error("主会话已变更");
          const main = (await (this.botSession.paseo ?? this.localPaseo).agents.ref(mainId).refresh())?.agent;
          if (!main || main.id !== mainId || main.archivedAt) throw new Error("主会话已变更");
          if (task.jobId && !denyOnly && (main.provider !== verified.agent.provider ||
              (main.currentModeId !== "full-access" && main.currentModeId !== task.modeCeiling)))
            throw Error("主会话权限已变更");
          const mode = denyOnly ? undefined : task.jobId ? task.modeCeiling :
            await resolveWorkerMode(api, verified.agent.provider, task.projectPath, main);
          if (mode && mode !== verified.agent.currentModeId)
            throw new Error("权限模式已变更，请核实子会话权限");
          workerRef = verified.ref;
        } else workerRef = (this.botSession.paseo ?? this.localPaseo).agents.ref(decision.workerAgentId);
        if (decision.sourceType === "permission" && !decision.permissionRequestId)
          throw new Error("缺少审批请求标识");

        if (decision.sourceType === "permission" && decision.permissionRequestId) {
          const live = task?.jobId ? (await verifiedWorker(this.localPaseo, task, self, purpose)).agent :
            (await workerRef.refresh())?.agent;
          if (task && (this.eventStore.getTask(task.id)?.runId !== task.runId ||
              this.eventStore.getTask(task.id)?.attempt !== task.attempt)) throw Error("原轮次已变更");
          const request = live?.pendingPermissions?.find((p) => p.id === decision.permissionRequestId);
          if (!request || (task?.jobId && (requestFingerprint(request) !== decision.requestFingerprint ||
              JSON.stringify(mapPermissionOptions(request)) !== JSON.stringify(decision.options) ||
              (request.title || `需要审批：${request.name}`) !== decision.title ||
              summarizePermissionDetail(request) !== decision.detailSummary)))
            throw new Error("审批请求已失效");
          const behavior = chosenOption?.behavior ?? (customText ? "deny" : "allow");
          const response: AgentPermissionResponse =
            behavior === "allow"
              ? {
                  behavior: "allow",
                  ...(chosenOption?.id ? { selectedActionId: chosenOption.id } : {}),
                }
              : {
                  behavior: "deny",
                  ...(chosenOption?.id ? { selectedActionId: chosenOption.id } : {}),
                  ...(customText ? { message: customText } : {}),
                };

          if (task?.jobId) {
            if (!await this.authorize?.(task)) throw Error("该任务授权已变化");
            const key = JSON.stringify([self, task.workerAgentId, decision.permissionRequestId]);
            await this.botSession.messages.claim(key, JSON.stringify([task.runId, task.attempt, response]));
          }
          await workerRef.respondToPermission({ requestId: decision.permissionRequestId, response });
        } else {
          const lines: string[] = [`[Core Bot 用户决策回复] 针对「${decision.title}」：`];
          if (chosenOption) {
            lines.push(`已选择方案：${chosenOption.payload || chosenOption.label}`);
          }
          if (customText) {
            lines.push(`补充说明：${customText}`);
          }
          if (completed && this.followupWorker && task) {
            const result = await this.followupWorker({
              taskId: task.id,
              action: "send",
              message: lines.join("\n"),
              decision,
            });
            if (!result.ok) throw new Error(result.error || "追问失败");
          } else
            await workerRef.send(lines.join("\n"), {
              activeTurnBehavior: "queue",
              messageId: "core-bot-decision-" + decision.id,
            });
        }
        this.delivered.set(decision.id, choice);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `回传到目标主机失败：${msg}` };
      }

    const updated = await this.eventStore.resolveDecision(decision.id, "resolved", {
      optionId: chosenOption?.id,
      optionLabel: chosenOption?.label ?? (customText ? "自定义回复" : undefined),
      customText,
      resolvedByServerId: this.hostRegistry.getSelf().serverId,
      resolvedAt: new Date().toISOString(),
    });

    if (!updated) return { ok: false, error: "回传已送达，请重试保存结果。" };
    this.delivered.delete(decision.id);
    if (!matchesResolution(updated, input)) {
      return { ok: false, decision: updated, error: "该问题已在其他入口处理。" };
    }
    await this.publishDecisionCard(updated);
    await this.restoreTaskRunningIfUnblocked(updated.taskId);
    return { ok: true, decision: updated };
  }

  private async restoreTaskRunningIfUnblocked(taskId?: string): Promise<void> {
    if (!taskId) return;
    const task = this.eventStore.getTask(taskId);
    if (!task || task.status !== "waiting_decision") return;
    const stillPending = this.eventStore
      .getProjection()
      .decisions.some((d) => d.taskId === taskId && d.status === "pending");
    if (!stillPending) {
      await this.eventStore.updateTask(taskId, { status: "running", workerStatus: "running" });
    }
  }
}
