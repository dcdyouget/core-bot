import crypto from "node:crypto";
import type { PaseoApi } from "@getpaseo/client";
import type {
  AgentPermissionRequest,
  AgentPermissionResponse,
  JsonValue,
} from "@getpaseo/protocol/agent-types";
import type { PluginNotifications } from "@getpaseo/plugin/server";
import {
  CORE_BOT_DECISION_TIMELINE_KIND,
  CORE_BOT_DECISION_TIMELINE_VERSION,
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

export class DecisionRouter {
  private readonly localPaseo: PaseoApi;
  private readonly hostRegistry: HostRegistry;
  private readonly eventStore: CoreBotEventStore;
  private readonly botSession: BotSessionManager;
  private readonly notifications: PluginNotifications;
  private readonly getSettings: () => CoreBotSettingsValues;

  constructor(options: {
    localPaseo: PaseoApi;
    hostRegistry: HostRegistry;
    eventStore: CoreBotEventStore;
    botSession: BotSessionManager;
    notifications: PluginNotifications;
    getSettings: () => CoreBotSettingsValues;
  }) {
    this.localPaseo = options.localPaseo;
    this.hostRegistry = options.hostRegistry;
    this.eventStore = options.eventStore;
    this.botSession = options.botSession;
    this.notifications = options.notifications;
    this.getSettings = options.getSettings;
  }

  async publishDecisionCard(decision: DecisionRecord): Promise<void> {
    const botAgentId = this.botSession.getState().agentId;
    if (!botAgentId) return;

    const payload = toTimelineData(decision);
    try {
      await this.localPaseo.agents.ref(botAgentId).timeline.append({
        type: "plugin",
        id: `decision:${decision.id}`,
        kind: CORE_BOT_DECISION_TIMELINE_KIND,
        version: CORE_BOT_DECISION_TIMELINE_VERSION,
        data: payload as unknown as JsonValue,
      });
    } catch (err) {
      console.error("[core-bot] failed to append decision timeline card:", err);
    }
  }

  async createFromPermissionRequest(input: {
    taskId?: string;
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
      sourceType: "permission",
      targetServerId: input.targetServerId,
      targetHostLabel: input.targetHostLabel,
      projectName: input.projectName,
      workerAgentId: input.workerAgentId,
      permissionRequestId: input.request.id,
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
  }): Promise<DecisionRecord> {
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
    if (input.taskId) {
      await this.eventStore.updateTask(input.taskId, { status: "waiting_decision" });
    }
    await this.publishDecisionCard(stored);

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
      optionLabel:
        chosenOption?.label ?? (input.resolution.behavior === "allow" ? "已允许" : "已拒绝"),
      customText:
        input.resolution.behavior === "deny" ? input.resolution.message : undefined,
      resolvedByServerId: this.hostRegistry.getSelf().serverId,
      resolvedAt: new Date().toISOString(),
    });
    if (updated) {
      await this.publishDecisionCard(updated);
      await this.restoreTaskRunningIfUnblocked(updated.taskId);
    }
  }

  async resolveDecision(input: {
    decisionId: string;
    optionId?: string;
    customText?: string;
  }): Promise<{ ok: boolean; decision?: DecisionRecord; error?: string }> {
    const decision = this.eventStore.getDecision(input.decisionId);
    if (!decision) {
      return { ok: false, error: `未找到决策项 ${input.decisionId}` };
    }
    if (decision.status !== "pending") {
      return { ok: true, decision };
    }

    const chosenOption = input.optionId
      ? decision.options.find((opt) => opt.id === input.optionId)
      : undefined;
    const customText = input.customText?.trim();
    if (!chosenOption && !customText) {
      return { ok: false, error: "请选择一个选项或输入回复内容。" };
    }

    try {
      const targetApi = await this.hostRegistry.getClient(decision.targetServerId);
      const workerRef = targetApi.agents.ref(decision.workerAgentId);

      if (decision.sourceType === "permission" && decision.permissionRequestId) {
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

        try {
          await workerRef.respondToPermission({
            requestId: decision.permissionRequestId,
            response,
          });
        } catch (err) {
          // If permission was already answered in the native worker tab, still settle our card
          const msg = err instanceof Error ? err.message : String(err);
          if (!/not found|already|expired|resolved/i.test(msg)) {
            throw err;
          }
        }

        if (behavior === "allow" && customText) {
          await workerRef
            .send(`用户补充说明：${customText}`, { activeTurnBehavior: "queue" })
            .catch(() => {});
        }
      } else {
        const lines: string[] = [`[Core Bot 用户决策回复] 针对「${decision.title}」：`];
        if (chosenOption) {
          lines.push(`已选择方案：${chosenOption.payload || chosenOption.label}`);
        }
        if (customText) {
          lines.push(`补充说明：${customText}`);
        }
        await workerRef.send(lines.join("\n"), { activeTurnBehavior: "queue" });
      }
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

    if (updated) {
      await this.publishDecisionCard(updated);
      await this.restoreTaskRunningIfUnblocked(updated.taskId);
    }

    return { ok: true, decision: updated ?? decision };
  }

  private async restoreTaskRunningIfUnblocked(taskId?: string): Promise<void> {
    if (!taskId) return;
    const task = this.eventStore.getTask(taskId);
    if (!task || task.status !== "waiting_decision") return;
    const stillPending = this.eventStore
      .getProjection()
      .decisions.some((d) => d.taskId === taskId && d.status === "pending");
    if (!stillPending) {
      await this.eventStore.updateTask(taskId, { status: "running" });
    }
  }
}
