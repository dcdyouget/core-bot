import { randomUUID } from "node:crypto";
import type { ModelPause, TaskRecord, TaskStatus, RunResult } from "../shared/contracts";

export function terminal(status: TaskStatus): status is RunResult["status"] {
  return status === "completed" || status === "canceled" || status === "failed";
}
export const runOf = (task: TaskRecord) => task.runId || task.id;
export const sourceOf = (task: TaskRecord) => task.runSourceMessageId || task.sourceMessageId;
export const reportId = (task: TaskRecord, run: string) =>
  ["corebot-result", task.originServerId, task.id, run].join(":");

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
