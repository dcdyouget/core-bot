import { createHash, randomUUID } from "node:crypto";
import type { ModelPause, TaskRecord, TaskStatus, RunResult } from "../shared/contracts";

export function terminal(status: TaskStatus): status is RunResult["status"] {
  return status === "completed" || status === "canceled" || status === "failed";
}
export const runOf = (task: TaskRecord) => task.runId || task.id;
export const ownsSource = (task: TaskRecord, source: string) =>
  task.sourceMessageId === source || task.runSourceMessageId === source ||
  !!task.results?.some(r => r.sourceMessageId === source);
export const sourceOf = (task: TaskRecord) => task.runSourceMessageId || task.sourceMessageId;
export const deliveryFor = (task: TaskRecord, run: string) => task.runOrigins?.[run] ?? task.execution;
export const reportId = (task: TaskRecord, run: string) =>
  ["corebot-result", deliveryFor(task, run)?.originServerId ?? task.originServerId, task.id, run].join(":");

// Private stop receipt. A later attempt on the same task cannot satisfy it.
export function stopTarget(t: TaskRecord) {
  return createHash("sha256").update(JSON.stringify([
    t.id, t.jobId, runOf(t), t.attempt, sourceOf(t), t.workerAgentId, t.workspaceId,
    t.botAgentId, t.originServerId, t.targetServerId, t.projectId, t.projectPath,
  ])).digest("hex");
}
export const stopStates = ["canceled", "completed", "failed", "changed", "pending", "unknown", "denied", "creating", "busy"] as const;
export type StopState = typeof stopStates[number];
export const stopNotice: Record<StopState, string> = {
  canceled: "停止请求已确认，本轮已停止。",
  completed: "本轮已完成，停止请求未改变结果。",
  failed: "本轮执行失败，请核对原任务结果。",
  changed: "原会话或轮次已变化，未确认原轮停止。请核对原任务。",
  pending: "已提交停止请求，等待执行端确认。",
  unknown: "尚未确认本轮是否停止，请核对原任务进度。",
  denied: "未能提交停止请求，请核对会话归属和权限。",
  busy: "原任务正在操作中，本次未提交停止，请稍后重试。",
  creating: "已记录停止请求，创建结果仍待核对。请勿重复启动。",
};
export function stopState(key: string, task?: TaskRecord): StopState | undefined {
  if (!task || key !== stopTarget(task)) return "changed";
  if (!terminal(task.status)) return;
  if (task.jobId && !task.results?.some(r => r.runId === runOf(task) && r.status === task.status &&
    r.sourceMessageId === sourceOf(task) && (!r.turnId || !task.turnId || r.turnId === task.turnId)))
    return "unknown";
  return task.status;
}

export function upstreamFor(task: TaskRecord, dep: TaskRecord): TaskRecord | undefined {
  const runId = task.dependencyRuns?.[dep.id];
  if (!runId || runOf(dep) === runId) return dep;
  const result = dep.results?.find((r) => r.runId === runId);
  return result && { ...dep, ...result, summary: result.summary, lastError: result.lastError };
}

export function errorText(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? String(error.code ?? "") : "";
  const message =
    typeof error === "object" && error && "message" in error ? String(error.message) : String(error);
  return [code, message]
    .filter(Boolean)
    .join(" ")
    .replace(/(?:Bearer\s+|sk-)[\w.-]{10,}/gi, "[redacted]")
    .slice(0, 800);
}

const individualQuota =
  /^⚠ Individual quota reached\. Please upgrade your subscription to increase your limits\. Resets in (?:\d+d)?(?:\d+h)?(?:\d+m)?\d+s\.$/;

// Only execution failures may carry a host error code before the exact provider text.
export function executionQuota(reason: string, prompts: string[] = []) {
  const warning = reason
    .trim()
    .replace(
      /^(?:(?:provider_error|turn_failed|unknown_error|internal_error|RESOURCE_EXHAUSTED|429)(?::\s*|\s+)){1,2}(?=⚠)/i,
      "",
    );
  if (!individualQuota.test(warning)) return;
  if (prompts.some((input) => input.includes("Individual quota reached"))) return;
  return warning;
}

export function quotaWarning(items: { type: string; text?: unknown }[], prompts: string[], failure = "") {
  // Turn boundaries and usage records carry no conversational output.
  const metadata = [
    "thread_started",
    "turn_started",
    "turn_completed",
    "turn_failed",
    "usage_updated",
    "model_changed",
    "mode_changed",
    "thinking_option_changed",
  ];
  const replies = items.filter((item) => item.type !== "user_message" && !metadata.includes(item.type));
  if (replies.length > 1 || (replies.length && replies[0]?.type !== "assistant_message")) return;
  // Paseo can report the provider warning solely in the failed turn's error.
  const inputs = items.filter((item) => item.type === "user_message").map((item) => String(item.text));
  const context = [...inputs, ...prompts];
  if (!replies.length) return executionQuota(failure, context);
  const text = replies[0]?.text;
  if (typeof text === "string" && individualQuota.test(text.trim())) return executionQuota(text, context);
}

// Only classify failures from execution/creation. Billing and transport diagnostics never settle a run.
export function classifyFailure(reason: string, trustedTurn = false) {
  if (trustedTurn && individualQuota.test(reason.trim())) return "model";
  if (
    /(?:tool|curl|npm|github|business API|业务接口).*(?:401|invalid.api.key|authentication.error|unauthorized)/i.test(
      reason,
    )
  )
    return "business";
  if (
    /quota[_ -]?(query|check|fetch)|usage[_ -]?(query|fetch|check)|(?:fetch|query|check)(?:ing)? (?:the )?(?:quota|usage)|额度查询|查询额度/i.test(
      reason,
    )
  )
    return "quota_query";
  if (
    /subscribe_agent|通知订阅|subscription (cleanup|request|failed|error)|worker subscription|event subscription/i.test(
      reason,
    )
  )
    return "notification";
  if (
    /usage[_ -]?limit[_ -]?exceeded|hit your usage limit|insufficient[_ -]?(quota|credits)|quota[_ -]?(exceeded|exhausted)|billing[_ -]?(hard[_ -]?limit|disabled)|model (?:is )?(?:no longer available|not supported)|(?:api|auth|oauth)[_ -]?token[_ -]?(expired|invalid)|requires? (?:login|authentication)|please (?:sign|log) in|out of credits|credit balance is too low|subscription[_ -]?(expired|inactive)|authentication[_ -]?(error|failed|required)|invalid[_ -]?(api[_ -]?key|auth[_ -]?token)|token[_ -]?expired|not logged in|model[_ -]?(unavailable|not[_ -]?found|not available|disabled)|provider[_ -]?(unavailable|offline)|额度(已)?(耗尽|用尽|不足)|订阅(已)?过期|认证(已)?失效|模型(暂时)?不可用|未检测到可用的 Agent Provider/i.test(
      reason,
    )
  )
    return "model";
  if (
    /timeout|timed out|disconnect|offline|ECONN|network error|connection|socket|rate.limit|429|断连|离线|超时|暂时不可用|连接失败|无法连接|目录查询/i.test(
      reason,
    )
  )
    return "connection";
  if (/权限模式|无法确认权限|完全访问模式|无法验证权限/.test(reason)) return "permission";
  return "business";
}
export function pauseFor(
  reason: string,
  provider: string,
  stage: ModelPause["stage"],
  turnId?: string,
): ModelPause {
  return { id: randomUUID(), reason, provider, stage, turnId, at: new Date().toISOString() };
}
