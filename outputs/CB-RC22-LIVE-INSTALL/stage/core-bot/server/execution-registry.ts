import { createHash } from "node:crypto";
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { DecisionRecordSchema, WorkerLinkSchema, type TaskRecord } from "../shared/contracts";
import type { CoreBotSettingsValues } from "../shared/settings";
import type { BotSessionManager } from "./bot-session";
import type { CoreBotEventStore } from "./event-store";
import { requestFingerprint, type DecisionRouter } from "./decision-router";
import type { HostRegistry } from "./host-registry";
import type { WorkerManager } from "./worker-manager";
import type { RemoteRoute } from "./message-inbox";
import { Wire, type MemoryLinks } from "./memory-sync";
import { invokePeer } from "./native-session";
import { independentBody } from "./result-delivery";
import { deliveryFor, ownsSource, reportId, stopNotice, stopState, stopStates, stopTarget, terminal } from "./execution";

const method = "core-bot.execution.v3";
export const executionRpc = defineRpc({ name: method, input: Wire, output: Wire });
const id = z.string().min(1).max(512);
const binding = z.object({
  server: id,
  parent: id,
  worker: id,
  workspace: id,
  project: id,
  runId: id,
  attempt: z.number().int().nonnegative(),
  mode: id,
});
// No worker exists yet for a queued job. Only a conditional stop may
// use this registration. A creating worker can only record stop intent.
const queuedBinding = z.object({
  server: id,
  parent: id,
  project: id,
  runId: id,
  attempt: z.number().int().nonnegative(),
  source: id,
});
const sourceSchema = z.object({
  text: z.string().min(1).max(32000),
  agentId: id,
  provider: id,
  mode: z.enum(["auto", "auto-review"]),
  path: id,
  share: z.boolean(),
});
const request = z.object({
  version: z.literal(3),
  target: id,
  project: id,
  task: id,
  message: id,
  related: id.optional(),
  op: z.enum(["offer", "start", "read", "follow", "stop", "approve", "resume", "receipt"]),
  source: sourceSchema.optional(),
  expected: binding.optional(),
  queued: queuedBinding.optional(),
  decisionId: id.optional(),
  optionId: id.optional(),
  customText: z.string().max(32000).optional(),
  pauseId: id.optional(),
  provider: id.optional(),
  report: id.optional(),
});
type Request = z.infer<typeof request>;
const response = z.object({
  supported: z.boolean(),
  stop: z.enum(stopStates).optional(),
  stopTarget: z.string().length(64).optional(),
  control: z.boolean().optional(),
  projectName: id.optional(),
  state: z.string().optional(),
  binding: binding.optional(),
  queued: queuedBinding.optional(),
  link: WorkerLinkSchema.optional(),
  publisher: z.enum(["executor", "origin"]).optional(),
  decisions: z.array(DecisionRecordSchema).optional(),
  pauseId: id.optional(),
  resumeProvider: id.optional(),
  result: z.object({ key: id, body: z.string().optional(), published: z.boolean() }).optional(),
  waiting: z.enum(["等待同一目录释放","等待可用任务槽","等待原轮结束","等待恢复","等待决定"]).optional(),
  busy: z.boolean().optional(),
  accepted: z.boolean().optional(),
});
type Response = z.infer<typeof response>;
type Dependencies = {
  hosts: HostRegistry;
  workers: WorkerManager;
  store: CoreBotEventStore;
  bot: BotSessionManager;
  decisions: DecisionRouter;
  links: MemoryLinks;
  settings: () => CoreBotSettingsValues;
};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

// A connected host is not an execution grant. The encrypted pair proves the
// caller. A separate exact project grant controls what that caller can do.
export class ExecutionRegistry {
  private deps: Dependencies;
  private locks = new Map<string, Promise<unknown>>();
  private cards = new Map<
    string,
    { at: number; request: Request; card: z.infer<typeof DecisionRecordSchema> }
  >();
  private resolved = new Map<string, number>();
  private paused = new Map<string, { at: number; request: Request; label: string }>();
  private self: string;
  private closed = false;
  private waits = new Map<string, string>();
  // One private inbox entry per accepted request. A manual recheck replaces
  // its metadata, so it never inherits another poll's delay.
  private pollFailures = new WeakMap<
    object,
    { stage: "read" | "receipt"; skip: number; until: number; online: boolean }
  >();
  waitReason(message: string) {
    return this.waits.get(message);
  }

  constructor(deps: Dependencies) {
    this.deps = deps;
    this.self = deps.hosts.getSelf().serverId;
    if (deps.decisions) deps.decisions.authorize = (t) => deps.workers.registered(t);
    deps.workers.canExecute = (t) =>
      !t.execution ||
      (deps.links.paired(t.execution.originServerId) &&
        this.allowed(t.execution.originServerId, t.projectId!, true));
    deps.workers.canPublish = (t, run) => {
      const peer = deliveryFor(t, run)?.originServerId;
      return (
        !!peer &&
        deps.workers.canExecute(t) &&
        (peer === this.self || (this.allowed(peer, t.projectId!, true) && deps.links.sharesChat(peer)))
      );
    };
  }

  private allowed(peer: string, project: string, control: boolean) {
    if (this.closed) return false;
    const grants = this.deps.settings().executionGrants?.split(/[,，\s]+/) ?? [];
    return (
      grants.includes(peer + "/" + project + "/control") ||
      (!control && grants.includes(peer + "/" + project + "/view"))
    );
  }

  handle(peer: string, data: unknown) {
    const q = request.parse(data);
    if (q.target !== this.self || !this.allowed(peer, q.project, false)) throw Error("未授权的目标");
    // Read/conditional cancel must reach an in-flight allocation. perform()
    // still checks the origin, control grant, source, run and attempt.
    if (
      (q.op === "read" || (q.op === "stop" && q.queued)) &&
      this.deps.store.getTask(q.task)?.workerStatus === "creating"
    )
      return this.perform(peer, q);
    const prev = this.locks.get(q.task) ?? Promise.resolve();
    const work = prev.catch(() => {}).then(() => this.perform(peer, q));
    this.locks.set(q.task, work);
    return work.finally(() => {
      if (this.locks.get(q.task) === work) this.locks.delete(q.task);
    });
  }

  private async perform(peer: string, q: Request): Promise<Response> {
    const { hosts, workers, store, bot, decisions, links, settings } = this.deps;
    if (bot.messages.readOnly || !this.allowed(peer, q.project, false)) throw Error("授权已变更");
    const control = this.allowed(peer, q.project, true);
    if (q.op !== "offer" && q.op !== "read" && !control) throw Error("只允许查看");
    await hosts.refreshLocalProjects();
    const project = hosts.getProjects().find((p) => p.serverId === this.self && p.projectId === q.project);
    if (!project) throw Error("项目不可用");
    const parent = bot.getState().agentId;
    if (q.op === "offer")
      return { supported: !!parent, control, projectName: project.projectName };
    let task = store.getTask(q.task);
    if (q.op === "start") {
      const input = q.source;
      const job = z.string().uuid().parse(q.task.slice(5));
      if (
        !parent ||
        q.task !== "task_" + job ||
        !input ||
        !input.provider.startsWith("codex/") ||
        input.path !== project.rootPath
      )
        throw Error("目标或授权已变更");
      const fingerprint = hash([peer, q.message, q.project, input]);
      if (task) {
        if (task.execution?.fingerprint !== fingerprint) throw Error("派发键冲突");
      } else {
        await bot.assertAction(parent,"corebot_dispatch_worker");
        const result = await workers.dispatchWorker({
          jobId: job,
          botAgentId: parent,
          sourceMessageId: q.message,
          modeCeiling: input.mode,
          provider: input.provider,
          autoSelectModel: false,
          projectId: q.project,
          hostQuery: this.self,
          projectPath: input.path,
          title: project.projectName + " · " + input.text.replace(/\s+/g, " ").slice(0, 44),
          mandate: input.text,
          execution: {
            originServerId: peer,
            originAgentId: input.agentId,
            publisher: input.share && links.sharesChat(peer) ? "executor" : "origin",
            sourceText: input.text.slice(0, 140),
            fingerprint,
            acceptedAt: Date.now(),
          },
        });
        task = store.getTask(q.task);
        if (!result.ok && !task) throw Error("派发未被接受");
      }
    }
    if (!task) return { supported: true, state: "unknown", accepted: false };
    if (
      !task.jobId ||
      (q.related && !ownsSource(task, q.related)) ||
      !(await workers.registered(task)) ||
      task.originServerId !== this.self ||
      task.targetServerId !== this.self ||
      task.projectId !== q.project ||
      task.projectPath !== project.rootPath ||
      task.botAgentId !== parent ||
      !parent ||
      task.controllerId
    )
      throw Error("无法核实任务归属");
    const result = task.results?.find((r) => r.sourceMessageId === q.message);
    const delivery = result ? deliveryFor(task, result.runId) : task.execution;
    const issuer = delivery?.originServerId === peer;
    const publisher = delivery?.publisher ?? "executor";
    if (!task.execution && !links.sharesChat(peer)) throw Error("原任务未开放接续");
    const answer: Response = {
      supported: true,
      state: task.status,
      waiting: task.status === "queued" ? workers.waitReason(task.id) : undefined,
      control,
      publisher,
      accepted: ownsSource(task, q.message),
    };
    if (control) {
      answer.pauseId = task.pause?.id;
      answer.stopTarget = stopTarget(task);
    }
    if (control && task.status === "queued" && !task.workerAgentId && !task.pause)
      answer.queued = queuedBinding.parse({
        server: this.self,
        parent,
        project: task.projectId,
        runId: task.runId,
        attempt: task.attempt,
        source: task.sourceMessageId,
      });
    if (task.workerAgentId && task.workspaceId && !task.workerArchivedAt) {
      // Read the verified live identity even if the worker changed mode. Only
      // stop and a validated deny option may act under permission drift.
      const { agent } = await workers.checkSource(
        task,
        ["read", "stop", "approve", "receipt"].includes(q.op) ? "stop_or_deny" : "live",
      );
      answer.binding = binding.parse({
        server: this.self,
        parent,
        worker: agent.id,
        workspace: agent.workspaceId,
        project: task.projectId,
        runId: task.runId,
        attempt: task.attempt,
        mode: agent.currentModeId || "unknown",
      });
      answer.link = WorkerLinkSchema.parse(task);
      answer.state = agent.activeTurn || agent.status === "running" ? "running" : task.status;
      if (control) {
        if (task.pause && !task.pause.pending) answer.resumeProvider = task.provider;
        answer.decisions = store
          .getProjection()
          .decisions.filter(
            (d) =>
              d.status === "pending" &&
              d.taskId === task!.id &&
              d.workerAgentId === agent.id &&
              d.targetServerId === this.self &&
              d.runId === task!.runId &&
              d.attempt === task!.attempt &&
              d.sourceType === "permission" &&
              agent.pendingPermissions?.some(
                (p) => p.id === d.permissionRequestId && requestFingerprint(p) === d.requestFingerprint,
              ),
          );
      }
    }
    if (!this.allowed(peer, q.project, control)) throw Error("授权已变更");
    if (result && (issuer || (control && publisher === "executor"))) {
      const key = reportId(task, result.runId);
      if (q.op === "receipt") {
        if (publisher !== "origin" || q.report !== key) throw Error("回执不匹配");
        await store.receipt(task.id, result.runId, "deliveredAt");
      }
      answer.result = { key, published: !!result.deliveredAt };
      if (issuer && publisher === "origin" && control) {
        answer.result.body = await independentBody(bot.messages, result, !!task.workerAgentId);
      }
    }
    if (q.op === "read" && control && answer.stopTarget)
      answer.stop = stopState(answer.stopTarget, store.getTask(task.id));
    if (q.op === "read" || q.op === "start" || q.op === "receipt") return answer;
    if (q.op === "stop" && q.queued) {
      const fresh = store.getTask(task.id);
      if (
        !answer.queued ||
        hash(answer.queued) !== hash(q.queued) ||
        fresh?.status !== "queued" ||
        fresh.runId !== task.runId ||
        fresh.attempt !== task.attempt ||
        fresh.workerAgentId
      )
        throw Error("等待中的任务已变化");
      const stopped = await workers.followupWorker({
        taskId: task.id,
        action: "cancel",
        queuedOnly: true,
        expectedStop: stopTarget(task),
      });
      if (stopped.stop === "busy") return { supported: true, stop: "busy" };
      if (!stopped.ok) throw Error("任务已变化，请重新确认");
      return { supported: true, state: stopped.pendingStop ? "stopping" : "canceled", stop: stopped.stop };
    }
    const card = answer.decisions?.find((d) => d.id === q.decisionId);
    const restrictive =
      q.op === "stop" ||
      (q.op === "approve" &&
        card &&
        (card.options.some((o) => o.id === q.optionId && o.behavior === "deny") ||
          (!q.optionId && q.customText?.trim() && card.allowCustomReply)));
    const fresh = store.getTask(q.task);
    if (
      !answer.binding ||
      !q.expected ||
      hash(answer.binding) !==
        hash(restrictive ? { ...q.expected, mode: answer.binding.mode } : q.expected) ||
      fresh?.runId !== task.runId ||
      fresh?.attempt !== task.attempt ||
      fresh?.workerAgentId !== task.workerAgentId ||
      fresh?.workspaceId !== task.workspaceId
    )
      throw Error("会话或轮次已变化");
    if (q.op === "approve") {
      if (!answer.decisions?.some((d) => d.id === q.decisionId)) throw Error("审批已失效");
      const receipt = await decisions.resolveDecision({
        decisionId: q.decisionId!,
        optionId: q.optionId,
        customText: q.customText,
      });
      if (!receipt.ok) throw Error("当前无法提交此项决定");
    } else if (q.op === "resume") {
      if (!q.pauseId || q.pauseId !== task.pause?.id || !q.provider || task.pause.pending)
        throw Error("需先核对暂停状态");
      await workers.recover({
        agentId: parent,
        taskId: task.id,
        action: "resume",
        provider: q.provider,
        pauseId: q.pauseId,
      });
    } else {
      if (q.op === "follow") {
        if (
          !q.source ||
          q.source.path !== task.projectPath ||
          q.source.mode !== task.modeCeiling ||
          (!issuer && (!q.source.share || !links.sharesChat(peer)))
        )
          throw Error("无法确认追问授权");
        if (task.runSourceMessageId === q.message || result) return answer;
        if (!terminal(task.status) || task.results?.some((r) => !r.deliveredAt && r.status !== "canceled"))
          return { ...answer, busy: true };
        await bot.assertAction(parent, "corebot_send_to_worker");
        if (task.status === "canceled") throw Error("该任务已取消");
      }
      if (q.op === "stop") {
        const key = "remote-stop-" + hash([peer, task.id, q.message]);
        const expected = stopTarget(task);
        // A duplicate command after a missing RPC reply may only observe.
        try {
          await bot.messages.claim(key, expected);
        } catch {
          const same = await bot.messages.hasClaim(key, expected);
          return {
            supported: true,
            stop: same ? (stopState(expected, store.getTask(task.id)) ?? "unknown") : "changed",
          };
        }
      }
      const done = await workers.followupWorker({
        taskId: task.id,
        action: q.op === "stop" ? "cancel" : "send",
        expectedStop: q.op === "stop" ? stopTarget(task) : undefined,
        sourceMessageId: q.message,
        fromServer: peer,
        message: q.source?.text,
      });
      if (q.op === "stop") return { supported: true, stop: done.stop ?? "denied" };
      if (!done.ok && (done.error === "等待项目可用" || done.error === "任务正在处理，请稍后重试"))
        return { ...answer, busy: true };
      if (!done.ok) throw Error("操作未确认");
    }
    return { supported: true };
  }

  private async call(q: Request) {
    if (
      this.closed ||
      !this.deps.hosts.getHosts().some((h) => h.serverId === q.target && h.status === "online")
    )
      throw Error("暂时无法确认目标进度");
    return response.parse(
      await this.deps.links.execution(q.target, q, (packet) =>
        invokePeer(this.self, q.target, method, packet),
      ),
    );
  }

  // Progress requested on another authorized device should surface the same
  // live approvals, even when that device never submitted the original job.
  private remember(q: Request, info: Response, label: string) {
    const { target, task } = q;
    const waiting = info.pauseId
      ? "等待恢复"
      : info.decisions?.length
        ? "等待决定"
        : (info.waiting ?? (info.state === "running" && !info.accepted ? "等待原轮结束" : undefined));
    if (waiting) this.waits.set(q.message, waiting);
    else this.waits.delete(q.message);
    const pauseKey = "resume:" + target + ":" + task;
    this.paused.delete(pauseKey);
    if (info.pauseId && !info.decisions?.length) {
      this.paused.set(pauseKey, {
        at: Date.now(),
        label,
        request: {
          ...q,
          op: "resume",
          pauseId: info.pauseId,
          provider: info.binding ? info.resumeProvider : undefined,
          expected: info.binding,
        },
      });
    }
    for (const [id, card] of this.cards)
      if (card.request.task === task && card.request.target === target) this.cards.delete(id);
    for (const card of info.decisions ?? []) {
      const id = "peer:" + target + ":" + card.id;
      if (
        !info.control ||
        !info.binding ||
        this.resolved.has(id) ||
        card.targetServerId !== target ||
        card.workerAgentId !== info.binding.worker ||
        card.taskId !== task ||
        card.runId !== info.binding.runId ||
        card.attempt !== info.binding.attempt ||
        card.status !== "pending" ||
        card.sourceType !== "permission" ||
        !card.permissionRequestId
      )
        continue;
      this.cards.set(id, {
        request: { ...q, expected: info.binding },
        card: { ...card, id },
        at: Date.now(),
      });
    }
  }

  async inspect(target: string, project: string, task: string, related: string) {
    const q: Request = {
      version: 3,
      op: "read",
      target,
      project,
      task,
      related,
      message: "progress",
    };
    const state = await this.call(q);
    this.remember(q, state, state.link?.title ?? "原会话");
    if (state.decisions?.length) return "等待决定";
    if (state.state === "queued") return "等待开始";
    if (!state.binding) return;
    return state.state === "running"
      ? "运行中"
      : state.state === "completed"
        ? "已完成"
        : state.state === "canceled"
          ? "已停止"
          : state.state === "waiting_decision"
            ? "等待决定"
            : undefined;
  }

  pending() {
    const online = this.deps.hosts.getHosts();
    for (const [id, at] of this.resolved) if (Date.now() - at > 60000) this.resolved.delete(id);
    for (const [id, row] of this.cards) {
      if (
        Date.now() - row.at > 15000 ||
        !online.some((h) => h.serverId === row.request.target && h.status === "online")
      )
        this.cards.delete(id);
    }
    const distinct = new Map<string, z.infer<typeof DecisionRecordSchema>>();
    for (const { card } of this.cards.values())
      distinct.set(JSON.stringify([card.targetServerId, card.workerAgentId, card.permissionRequestId]), card);
    return [...distinct.values()];
  }

  recoveries() {
    const online = this.deps.hosts.getHosts();
    for (const [id, row] of this.paused) {
      if (
        Date.now() - row.at > 15000 ||
        !online.some((h) => h.serverId === row.request.target && h.status === "online")
      )
        this.paused.delete(id);
    }
    return [...this.paused].map(([id, row]) => ({
      id,
      text: row.label,
      prompt: row.request.provider ? "原会话已暂停" : "请在执行机器核对原请求",
      choices: row.request.provider ? [{ taskId: row.request.task, label: "使用原模型继续" }] : [],
      remote: true,
    }));
  }

  async resume(id: string, taskId?: string) {
    this.recoveries();
    const item = this.paused.get(id);
    if (!item?.request.provider || !taskId || item.request.task !== taskId) throw Error("暂停状态已变化");
    await this.call(item.request);
    this.paused.delete(id);
    return { ok: true };
  }

  async decide(input: { decisionId: string; optionId?: string; customText?: string }) {
    this.pending();
    const row = this.cards.get(input.decisionId);
    if (!row) return { ok: false, error: "审批已过期，请刷新" };
    await this.call({
      ...row.request,
      op: "approve",
      decisionId: row.card.id.slice(row.card.id.lastIndexOf(":") + 1),
      optionId: input.optionId,
      customText: input.customText,
    });
    this.resolved.set(input.decisionId, Date.now());
    this.cards.delete(input.decisionId);
    return { ok: true };
  }

  route: RemoteRoute = async (job, agent) => {
    const { bot, hosts, links } = this.deps;
    const channel = bot.messages;
    const meta = job.inbox;
    const target = meta.remote!;
    const task = meta.bound || "task_" + job.jobId;
    const message = job.messageId ?? job.id;
    const project = job.scope?.projectId;
    const fail = async (text: string) => {
      await channel.independentReply(agent, "answer-" + job.jobId, message, text);
      return "done" as const;
    };
    if (!project || !job.scope?.projectPath) return fail("请确认原项目，未改派其他机器。");
    const q: Request = { version: 3, task, target, message, project, related: meta.related, op: "read" };
    const polling = job.delivery === "processing" && (meta.action === "start" || meta.action === "follow");
    const previous = polling && this.pollFailures.get(meta);
    const online = () => hosts.getHosts().some((h) => h.serverId === target && h.status === "online");
    if (previous && previous.skip > 0 && previous.online === online() && Date.now() < previous.until) {
      previous.skip--;
      return "pending";
    }
    let checking: "read" | "receipt" | undefined;
    const uncertain = async () => {
      this.pollFailures.delete(meta);
      await channel.updateJob(agent, job.id, "paused", task);
      return "pending" as const;
    };
    try {
      if (job.delivery === "queued" && !meta.bound) {
        const offer = await this.call({ ...q, op: "offer" });
        if (!offer.supported || !offer.control) return fail("目标机器未允许接续，请核对项目授权。");
      }
      const label = (job.target || "") + " · " + job.text.slice(0, 100);
      checking = polling ? "read" : undefined;
      let info = await this.call(q);
      checking = undefined;
      this.pollFailures.delete(meta);
      this.remember(q, info, label);
      if (job.delivery === "processing" && meta.action === "stop") {
        // Read only. Legacy peers and lost bindings cannot prove which run stopped.
        if (!meta.stopTarget || !info.stopTarget || !info.control) return fail(stopNotice.unknown);
        if (meta.stopTarget !== info.stopTarget) return fail(stopNotice.changed);
        return fail(stopNotice[info.stop ?? "unknown"]);
      }
      if (
        job.delivery === "processing" &&
        !info.result &&
        info.state !== "canceled" &&
        (info.accepted === false || !info.supported || info.control === false || meta.action === "stop") &&
        Date.now() - (meta.attemptedAt ?? meta.accepted) >= 20000
      )
        return uncertain();
      if (
        job.delivery === "processing" &&
        info.state === "canceled" &&
        !info.result &&
        meta.action !== "stop"
      )
        return uncertain();
      if (job.delivery === "queued") {
        if (meta.action === "status")
          return fail(
            info.decisions?.length
              ? "原会话正在等待决定。"
              : info.state === "running"
                ? "仍在运行。"
                : info.state === "completed"
                  ? "已完成。"
                  : info.state === "queued"
                    ? "等待开始。"
                    : info.state === "canceled"
                      ? "任务已停止。"
                      : "当前未确认运行中的步骤。",
          );
        if (meta.bound && !info.binding && !(meta.action === "stop" && info.queued)) {
          if (info.state === "queued" || Date.now() - meta.accepted < 5000) return "pending";
          return fail("原会话暂时无法核实，未执行操作。");
        }
        if (
          meta.link &&
          (info.binding?.server !== meta.link.targetServerId ||
            info.binding.parent !== meta.link.botAgentId ||
            info.binding.worker !== meta.link.workerAgentId ||
            info.binding.workspace !== meta.link.workspaceId ||
            info.binding.project !== project)
        )
          return fail("原会话已变化，未执行操作。");
        if (meta.action === "follow" && !info.control) return fail("该设备仅获准查看，未发送补充。");
        if (meta.action === "follow" && info.state === "canceled") return fail("任务已停止，未发送补充。");
        if (meta.action === "follow" && !["completed", "failed"].includes(info.state!)) return "pending";
        const live = (await bot.paseo.agents.ref(agent).refresh())?.agent;
        if (
          !live ||
          live.id !== agent ||
          live.archivedAt ||
          (meta.action !== "stop" &&
            (live.provider !== "codex" ||
              !["auto", "auto-review", "full-access"].includes(live.currentModeId ?? ""))) ||
          bot.getState().agentId !== agent ||
          (!info.control && meta.bound)
        )
          return fail("暂时无法核实操作权限。");
        const mode = live.currentModeId === "auto-review" ? "auto-review" : "auto";
        if (meta.mode && meta.action === "start" && meta.mode !== mode)
          return fail("发送时的权限已变化，未派发项目任务。");
        const source = {
          agentId: agent,
          provider: meta.provider,
          text: job.text,
          path: job.scope.projectPath,
          share: links.sharesChat(target),
          mode,
        } satisfies z.infer<typeof sourceSchema>;
        if (this.closed || !hosts.getHosts().some((h) => h.serverId === target && h.status === "online"))
          return "pending";
        if (meta.action !== "stop") {
          try {
            await bot.assertAction(agent, meta.bound ? "corebot_send_to_worker" : "corebot_dispatch_worker");
          } catch {
            return fail("无法核实发起端工具权限，未执行。");
          }
        }
        // Commit before crossing the network. An uncertain send is read back
        // by the same task and source only. Never create on a timeout.
        await channel.updateJob(agent, job.id, "processing", task,
          meta.action === "stop" ? info.stopTarget : undefined);
        info = await this.call({
          ...q,
          source: meta.action === "stop" ? undefined : source,
          expected: info.binding,
          queued: meta.action === "stop" ? info.queued : undefined,
          op: meta.action === "stop" ? "stop" : meta.bound ? "follow" : "start",
        });
        if (info.binding || info.pauseId) this.remember(q, info, label);
        if (meta.action === "stop")
          return fail(stopNotice[info.stop ?? (info.state === "stopping" ? "creating" : "unknown")]);
        if (info.busy) {
          await channel.updateJob(agent, job.id, "queued", task);
          return "pending";
        }
      }
      if (
        info.link &&
        info.binding &&
        info.link.id === task &&
        info.binding.server === target &&
        info.binding.project === project &&
        info.link.botAgentId === info.binding.parent &&
        info.link.workerAgentId === info.binding.worker &&
        info.link.workspaceId === info.binding.workspace
      ) {
        await channel.linkIndependent(agent, job.id, info.link);
      }
      if (info.result && info.publisher === "origin" && !info.result.body) {
        if (info.result.published && channel.hasMessage(agent, info.result.key)) {
          await channel.updateJob(agent, job.id, "answered", task);
          return "done";
        }
        if (Date.now() - (meta.attemptedAt ?? meta.accepted) >= 20000) return uncertain();
      }
      if (info.result?.body && info.publisher === "origin") {
        await channel.independentReply(
          agent,
          info.result.key,
          message,
          info.result.body,
          undefined,
          info.link,
          undefined,
          false,
        );
        checking = polling ? "receipt" : undefined;
        await this.call({ ...q, op: "receipt", report: info.result.key });
        checking = undefined;
        await channel.updateJob(agent, job.id, "answered", task);
        return "done";
      }
      if (info.result?.published && info.publisher === "executor") {
        await channel.updateJob(agent, job.id, "answered", task);
        return "done";
      }
      return "accepted";
    } catch {
      if (job.delivery === "queued" && channel.local(agent, job.id)?.delivery === "queued")
        return fail("暂时无法确认目标机器支持接续，未改派其他机器。");
      // Allow the first retry immediately, then skip at most two pumps
      // (six seconds). A connectivity transition bypasses the delay.
      if (checking)
        this.pollFailures.set(meta, {
          stage: checking,
          skip: previous && previous.stage === checking && previous.online === online() ? 2 : 0,
          until: Date.now() + 6000,
          online: online(),
        });
      // Preserve offline recovery. An online peer which keeps refusing
      // access must not leave an actionable job spinning forever.
      if (
        job.delivery === "processing" &&
        Date.now() - (meta.attemptedAt ?? meta.accepted) >= 60000 &&
        hosts.getHosts().some((h) => h.serverId === target && h.status === "online")
      )
        return uncertain();
      return "pending";
    }
  };

  dispose() {
    this.closed = true;
    this.waits.clear();
    this.cards.clear();
    this.resolved.clear();
    this.paused.clear();
    return Promise.allSettled([...this.locks.values()]);
  }
}
