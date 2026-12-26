import { committee, includedRuns } from "./committee-delivery";
import { deliveryFor, reportId } from "./execution";
import type { RunResult, TaskRecord } from "../shared/contracts";
import type { CoreBotEventStore } from "./event-store";
import type { BotSessionManager } from "./bot-session";
import type { OrchestrationAdvanceSummary } from "./worker-manager";
import type { PaseoApi } from "./paseo-types";

function awaitingSynthesis(members: TaskRecord[]) {
  if (!includedRuns(members)) return false;
  const results = members.map((m) => m.results!.at(-1)!);
  if (results.some((r) => r.deliveredAt || r.wakeSentAt)) return false;
  const readyAt = Math.max(...results.map((r) => Date.parse(r.at)));
  return !members.some((m) => m.nativeSubscribed) || Date.now() - readyAt >= 60000;
}

// Never spend the sole delivery key on a clipped summary while a full
// answer is temporarily unreadable. Recovery reads the same private file.
export async function independentBody(
  messages: BotSessionManager["messages"],
  result: RunResult,
  hasWorker = false,
) {
  if (result.status === "canceled") return "任务已停止。";
  if (result.status !== "completed") {
    const reason = result.lastError ?? "";
    if (/未取得可核实的本轮终答/.test(reason)) return "未取得可核实的本轮终答，请核对执行结果。";
    if (hasWorker) return "任务未能完成，请查看原会话。";
    if (/权限|受限|隔离|模式/.test(reason))
      return "无法核验执行端受限权限，未创建会话。请检查目标机器的权限模式。";
    if (/模型|提供方|登录/.test(reason)) return "执行端模型不可用，未创建会话。请核对模型和登录状态。";
    return "未取得执行会话，请核对目标项目和授权后重试。";
  }
  const body = await messages.savedPrompt("result-" + result.runId).catch(() => undefined);
  if (body) return body;
  if (result.summary && result.summary.length <= 900) return result.summary;
}

export interface DeliveryContext {
  botSession: BotSessionManager;
  eventStore: CoreBotEventStore;
  localPaseo: PaseoApi;
  reporting: Set<string>;
  authorized: (task: TaskRecord) => boolean;
  canPublish?: (task: TaskRecord, run: string) => boolean;
}

// Delivery is independent of which listener detected completion. A sender
// acknowledgement only means that the primary was woken, never that it replied.
export async function deliverResult(
  ctx: DeliveryContext,
  task: TaskRecord,
  runId: string,
  advance?: OrchestrationAdvanceSummary,
) {
  const state = ctx.botSession.getState();
  if (!ctx.authorized(task) || !state.agentId) return;
  if (task.jobId) {
    const result = ctx.eventStore.getTask(task.id)?.results?.find(r => r.runId === runId);
    const delivery = deliveryFor(task, runId);
    const remote = delivery && delivery.originServerId !== task.originServerId;
    if (remote && (delivery.publisher !== "executor" || !ctx.canPublish?.(task,runId))) return;
    if (!result?.sourceMessageId || result.deliveredAt) return;
    const messages = ctx.botSession.messages;
    const key = reportId(task, runId);
    if (ctx.reporting.has(key)) return;
    ctx.reporting.add(key);
    try {
      const body = await independentBody(messages, result, !!task.workerAgentId);
      if (!body || !ctx.authorized(task)) return;
      if (remote && !ctx.canPublish?.(task,runId)) return;
      await messages.independentReply(state.agentId, key, result.sourceMessageId, body, task.id, undefined,
        delivery?.sourceText);
      await ctx.eventStore.receipt(task.id, runId, "deliveredAt");
    } finally { ctx.reporting.delete(key); }
    return;
  }
  if (state.initError || state.pause) return;
  task = ctx.eventStore.getTask(task.id) ?? task;
  const result = task.results?.find((r) => r.runId === runId);
  if (result?.deliveredAt || result?.status === "canceled") return;
  const key = reportId(task, runId);
  if (ctx.reporting.has(key)) return;
  const botAgentId = state.agentId;
  const outcome = result?.status || task.status;
  const detail = result?.summary || result?.lastError || task.summary || task.lastError || "";
  const messages = ctx.botSession.messages;
  const internal = task.orchestrationKind === "committee_member";
  const members = internal ? committee(ctx.eventStore, task) : [];
  const current = members.map((m) => m.results?.find((r) => r.runId === m.runId));
  if (internal) {
    await messages?.load?.(botAgentId);
    for (const member of members) {
      for (const r of member.results ?? []) {
        const runs = messages?.consensusRuns?.(botAgentId, reportId(member, r.runId));
        if (runs?.some((x) => x.taskId === task.id && x.runId === runId)) {
          await ctx.eventStore.receipt(task.id, runId, "deliveredAt");
          return;
        }
      }
    }
    if (!awaitingSynthesis(members) || members[0].id !== task.id || task.runId !== runId) return;
    // Loading the conversation yields to other completion and timer listeners.
    if (ctx.reporting.has(key)) return;
  }
  if (messages?.hasMessage(botAgentId, key)) {
    await ctx.eventStore.receipt(task.id, runId, "deliveredAt");
    return;
  }
  if (!internal && task.nativeSubscribed && (!result || Date.now() - Date.parse(result.at) < 60000)) return;
  if (result?.wakeSentAt && Date.now() - Date.parse(result.wakeSentAt) < 180000) return;
  if (result && state.status === "running") return;
  ctx.reporting.add(key);
  try {
    const ref = (ctx.botSession.paseo ?? ctx.localPaseo).agents.ref(botAgentId);
    if (result) {
      const live = (await ref.refresh())?.agent;
      if (
        !live ||
        live.status === "running" ||
        live.nextTurnPending ||
        live.activeTurn ||
        live.pendingPermissions?.length
      )
        return;
      if (ref.queue && (await ref.queue.list()).items.length) return;
      const tail = await ref.timeline.refetch({ direction: "tail", limit: 40, wholeTurns: true });
      if (
        !result.wakeSentAt &&
        tail.entries.some(
          ({ item }) =>
            item.type === "user_message" && (item.clientMessageId === key || item.messageId === key),
        )
      ) {
        await ctx.eventStore.receipt(task.id, runId, "wakeSentAt");
        return;
      }
      if (result.wakeSentAt && !internal) {
        // An accepted wake did not produce a reply. Persist the frozen result directly.
        await messages.publish(botAgentId, task.title + " · " + detail, task.id, undefined, runId, "final", {
          resultFallback: true,
        });
        await ctx.eventStore.receipt(task.id, runId, "deliveredAt");
        return;
      }
    }
    const extraLines: string[] = [];
    if (advance?.launched.length) {
      extraLines.push(
        "",
        "已自动触发的下游依赖任务：",
        ...advance.launched.map(
          (t) =>
            `- 「${t.title}」(taskId: ${t.id}, workerId: ${t.workerAgentId ?? "pending"}, 模型: ${t.provider ?? "auto"})`,
        ),
      );
    }
    if (advance?.failedDependents.length) {
      extraLines.push(
        "",
        "因前置失败已跳过/取消的下游任务：",
        ...advance.failedDependents.map((d) => `- 「${d.title}」(${d.taskId})：${d.reason}`),
      );
    }
    const msg = [
      `[Worker 汇报] 任务「${task.title}」(${task.targetHostLabel} / ${task.projectName}, taskId: ${task.id}, workerId: ${task.workerAgentId ?? "unknown"}) 已${outcome === "completed" ? "完成本轮执行" : "执行失败"}。`,
      "",
      outcome === "completed" ? "Worker 汇报摘要：" : "错误信息：",
      detail,
      ...extraLines,
      "",
      `轮次 runId=${runId}。请调用 corebot_send_message，附上 taskId、runId、phase=final，用简洁清晰的中文向用户汇总关键结果/改动与建议的下一步（默认等待用户 Review，不要擅自 merge/push）；如果 Worker 提出了需要人类拍板的选项，请调用 corebot_post_decision 发出交互决策卡片。`,
    ].join("\n");

    if (!ctx.authorized(task) || ctx.botSession.getState().pause) return;
    let notification = msg;
    if (internal) {
      const latest = committee(ctx.eventStore, task);
      if (
        !awaitingSynthesis(latest) ||
        latest.some((m, i) => m.id !== members[i].id || m.runId !== members[i].runId)
      )
        return;
      notification = [
        `[Worker 汇报] ${key} Committee ${task.orchestrationGroupId} 双方本轮已成功。先核实双方仍为当前轮且 readyForSynthesis=true，若已换轮、失败或未就绪则静默结束。仅供内部审查，禁止直接发表成员摘要。有分歧用 corebot_committee_exchange，等待双方新轮完成。`,
        ...members.map((m, i) => `${m.id} / ${m.runId}：${current[i]?.summary || current[i]?.lastError}`),
        `达成共识后调用 corebot_send_message，taskId=${task.id}，runId=${runId}，phase=final，只发送综合结论。`,
      ].join("\n");
    }
    await ref.send(notification, { activeTurnBehavior: "queue", messageId: key });
    if (result) await ctx.eventStore.receipt(task.id, runId, "wakeSentAt");
  } catch (err) {
    console.warn("[core-bot] result pending", task.id, err);
  } finally {
    ctx.reporting.delete(key);
  }
}
