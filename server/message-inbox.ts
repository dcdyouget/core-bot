import { createHash, randomUUID } from "node:crypto";
import type { HostRegistry } from "./host-registry";
import { checkText, savePreference } from "./memory-tools";
import type { ChatMessage, ComposerOptions, NotDispatched, TargetScope, UserTool, RemoteModelChoice } from "../shared/contracts";
import { modelProblem, normalizedComposer, primaryProblem, unavailableModel } from "./composer-options";
import { permittedMode } from "./restricted-mode";
import { scopeLabel } from "../shared/native-message";
import type { BotSessionManager } from "./bot-session";
import type { CoreBotEventStore } from "./event-store";
import type { LocalStart, WorkerManager } from "./worker-manager";
import type { Entry } from "./message-identity";
import { requestsReadOnly } from "./worker-ownership";
import { ChatUnavailable, type Answer } from "./restricted-chat";
import {
  privateQuestionRpc,
  safeQuestionText,
  type PrivateInput,
  type PrivateResult,
} from "../shared/attachments";
import { validAttachment } from "./attachment";
import { contextFor } from "./context-builder";
import { ownsSource, reportId, stopNotice, stopState, stopTarget, terminal } from "./execution";

export type Request = {
  clientMessageId: string;
  agentId: string;
  text: string;
  provider?: string;
  composer?: ComposerOptions;
  tool?: UserTool;
  mode?: "auto" | "auto-review" | "chat";
  replyToMessageId?: string;
  quotedText?: string;
  quotedEditedAt?: string;
};
type PrivateReceipt = { digest: string; result: PrivateResult; timer?: ReturnType<typeof setTimeout> };
type Job = Entry & { inbox: NonNullable<Entry["inbox"]>; jobId: string };
type Action = Job["inbox"]["action"];
export type RemoteRoute = (job: Job, agent: string) => Promise<"pending" | "accepted" | "done">;

function route(text: string, project: boolean, quoted: boolean, bound?: string): Action {
  if (bound) {
    if (/^(取消|停止|终止)(任务|执行)?[。.！! ]*$/.test(text)) return "stop";
    if (/^(进度|状态|进展|怎么样了)[？?。 ]*$/.test(text)) return "status";
    return "follow";
  }
  if (quoted) return "question"; // no verified binding, no project side effect
  if (/刚才那个|上一个|^继续修改|^再改一下|^(取消|停止|终止)/.test(text)) return "choose";
  // A target is a destination only. Match imperative phrases with an object,
  // never a greeting list or the mere presence of a project noun.
  // Conceptual questions, comparisons, recollections and discussion of a
  // command are not authorization to run that command on a selected project.
  if (
    /(?:做法|区别|差异|关系|比较|对比|思路|概念|原则|原理|建议|含义|作用|方法|技巧|经验|含义|定义|优缺点|优劣|利弊|教程|最佳实践|有哪些|有什么|怎么|为什么|上次|昨天|之前|以前|刚才说|说过|提过|记得|回顾|讨论|常见|一般|通常|是否|可能|吗[。！! ]*$|[？?])|\b(?:vs|versus|theory|theorem|definition|tips|best practices|difference|explain|guide|approaches|pros|cons)\b/i.test(
      text,
    )
  )
    return "question";
  if (project && requestsReadOnly(text)) return "start"; // refused before allocation
  if (
    /[?？]|怎么|如何|为什么|什么|是不是|能否|吗[。！! ]*$|(?:不要|禁止|不许|无需|别|不可|不准)|\b(?:not|never|don't|why|how|what|whether)\b/i.test(
      text,
    )
  )
    return "question";
  const instruction = text
    .trim()
    .replace(/^(?:请|麻烦)?(?:帮我|给我)?(?:仅?在(?:当前|这个|该)?(?:测试)?项目(?:中|里)?)?\s*/, "");
  const chinese =
    /^(?:实施|修复|修改|检查|排查|查找|确认|定位|验证|实现|开发|新增|添加|删除|编写|提交|部署|构建|安装|更新|优化|重构|运行|执行|启动|创建|调整|清理|替换|审查|评审)\s*(?!了|完|过|成功|失败|中|结果|记录|情况|时间|之前|之后|的|时|后|前|说明|建议|日志|流程|是否|需要|可以|应该)[^，。！？\s]/;
  const english =
    /^(?:please\s+)?(?:implement|fix|run|build|debug|change|update|check|test|inspect|edit|deploy|refactor|review)\s+(?!(?:was|is|has|failed|succeeded|results?|logs?|status|complete|finished)\b)\S/i;
  const explicitEnglish =
    english.test(instruction) &&
    /\b(?:repo(?:sitory)?|code|tests?|script|project|file|bug|issue|module|package|node|git|npm|python|pnpm|yarn|cargo|make|go|pytest)\b|[\/\\]|\.\w{1,8}\b/i.test(
      instruction,
    );
  if (chinese.test(instruction) || explicitEnglish) return project ? "start" : "choose";
  return "question";
}

// Only new, locally committed inbox records may drive this scheduler. Native
// turns, imported messages, old logs and quoted text are never work items.
export class MessageInbox {
  private active = new Set<string>();
  // A recovered queue is allowed to read a receipt, never to infer a new
  // cancellation target from a later projection.
  private localStops = new Map<string, LocalStart>();
  private starting = new Map<string, LocalStart>();
  private pending = new Set<Promise<unknown>>();
  private calls = new Map<string, AbortController>();
  private answer?: Answer;
  private receipts = new Map<string, PrivateReceipt>();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private bot: BotSessionManager;
  private store: CoreBotEventStore;
  private workers: WorkerManager;
  private self: string;
  hosts?: HostRegistry;
  remote?: RemoteRoute;
  resolveScope?: (server: string, project: string) => TargetScope | undefined;
  inspectRemote?: (
    target: string,
    project: string,
    task: string,
    related: string,
  ) => Promise<string | undefined>;
  constructor(
    bot: BotSessionManager,
    store: CoreBotEventStore,
    workers: WorkerManager,
    self: string,
    answer?: Answer,
  ) {
    this.answer = answer;
    this.bot = bot;
    this.store = store;
    this.workers = workers;
    this.self = self;
  }
  start() {
    this.pump();
    this.timer = setInterval(() => this.pump(), 2000);
    this.timer.unref();
  }
  dispose() {
    this.closed = true;
    clearInterval(this.timer);
    for (const row of this.receipts.values()) clearTimeout(row.timer);
    this.receipts.clear();
    for (const start of this.starting.values()) start.notify?.();
    this.localStops.clear();
    this.starting.clear();
    for (const controller of this.calls.values()) controller.abort();
    return Promise.allSettled([...this.pending]);
  }

  // Private attachments never enter the chat journal, history, shared context,
  // project router or a model retry queue. The only durable value is "accepted".
  async privateQuestion(input: PrivateInput): Promise<PrivateResult> {
    const { clientMessageId, agentId, hostId } = input;
    const reject = (error: string): PrivateResult => ({ clientMessageId, status: "rejected", error });
    const unknown: PrivateResult = {
      clientMessageId,
      status: "unknown",
      error: "未能核对本机回执，不会重发附件。",
    };
    const state = this.bot.getState(),
      channel = this.bot.messages;
    const parsed = privateQuestionRpc.input.safeParse(input);
    if (
      !parsed.success ||
      this.closed ||
      state.initError ||
      channel.readOnly ||
      agentId !== state.agentId ||
      hostId !== this.self
    )
      return reject("本机会话或附件范围不可用，请保留草稿。");
    const key = "private-" + agentId + "-" + clientMessageId;
    const current = this.receipts.get(key);
    const data = parsed.data;
    if (data.op === "read") return current?.result ?? unknown;
    const { text, attachment, provider } = data;
    if (data.composer?.includeContext === true)
      return reject("私密附件不能附带历史或记忆，请关闭上下文后发送。");
    const composer = normalizedComposer(data.composer);
    if (!safeQuestionText(text) || text.trimStart().startsWith("/") || !validAttachment(attachment))
      return reject("仅接受本机只读问题与合规附件，请检查类型、大小和敏感内容。");
    const digest = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    if (current) return current.digest === digest ? current.result : reject("请求编号与原问题不一致。");
    const answer = this.answer;
    if (composer?.thinkingOptionId || composer?.fastMode !== undefined) {
      const problem = await modelProblem(this.bot.paseo, provider, composer);
      // A concurrent retry may have claimed this key during the capability query.
      const prior = this.receipts.get(key);
      if (prior) return prior.digest === digest ? prior.result : reject("请求编号与原问题不一致。");
      if (problem) return reject(problem);
      if (this.closed || channel.readOnly || this.bot.getState().agentId !== agentId)
        return reject("本机会话已变化，附件未发送。");
    }
    if (!answer || this.calls.size >= 10 || this.receipts.size >= 64)
      return reject("本机问答暂时没有空位，请保留草稿。");
    const controller = new AbortController();
    const row: PrivateReceipt = {
      digest,
      result: { clientMessageId, status: "pending" },
    };
    this.receipts.set(key, row);
    this.calls.set(key, controller);
    const claimed = channel.claim(key, "accepted");
    const work = (async () => {
      try {
        await claimed;
      } catch {
        row.result = unknown;
        return;
      }
      try {
        if (this.closed || channel.readOnly || this.bot.getState().agentId !== agentId) throw Error();
        const body = await answer({
          text,
          attachment,
          provider,
          composer,
          signal: controller.signal,
          context: { quote: undefined, recent: [], notes: [], matches: [], older: [] },
        });
        if (!body.trim() || body.length > 128000 || controller.signal.aborted) throw Error();
        row.result = { clientMessageId, status: "done", answer: body };
      } catch (error) {
        row.result =
          error instanceof ChatUnavailable ? { ...reject(error.message), status: "unknown" } : unknown;
      }
    })().finally(() => {
      this.calls.delete(key);
      this.pending.delete(work);
      if (!this.closed) row.timer = setTimeout(() => this.receipts.delete(key), 5 * 60 * 1000).unref();
    });
    this.pending.add(work);
    await claimed.catch(() => {});
    return row.result;
  }

  async submit(
    request: Request,
    scope?: TargetScope,
  ): Promise<{ messageId: string; message: ChatMessage } | RemoteModelChoice | NotDispatched> {
    const { agentId, clientMessageId, text, replyToMessageId } = request;
    const composer = normalizedComposer(request.composer);
    const state = this.bot.getState();
    if (this.closed || state.agentId !== agentId || state.initError) throw Error("当前会话已切换");
    const channel = this.bot.messages;
    if (channel.readOnly) throw Error("本机身份待核对，已暂停派发");
    await channel.load(agentId);
    const id = "inbox-" + clientMessageId;
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          agentId,
          text,
          scope?.serverId,
          scope?.projectId,
          scope?.projectPath,
          request.provider,
          replyToMessageId,
          request.quotedText,
          request.quotedEditedAt,
          ...(request.mode ? [request.mode] : []),
          ...(request.tool ? [request.tool] : []),
          ...(composer ? [{ composer }] : []),
        ]),
      )
      .digest("hex");
    const prior = channel.local(agentId, id);
    if (prior) {
      if (!prior.inbox || prior.inbox.fingerprint !== fingerprint) throw Error("请求编号与原消息不一致");
      const message = await channel.acceptIndependent(agentId, prior);
      return { messageId: message.id, message };
    }
    if (request.tool) {
      if (replyToMessageId || (request.mode === "chat" && request.tool !== "corebot_save_memory"))
        throw Error("请取消引用并确认本次工具权限");
      await this.bot.assertAction(agentId, request.tool);
      if (request.tool === "corebot_save_memory") {
        checkText(text);
        if (text.length > 500) throw Error("记忆最多 500 字，请精简草稿");
      } else if (
        !scope?.projectId ||
        !scope.projectPath ||
        (request.tool !== "corebot_dispatch_worker" && scope.serverId !== this.self)
      )
        throw Error("请先选择目标项目，计划、顾问及委员会仅限本机");
    }
    const source = replyToMessageId ? channel.local(agentId, replyToMessageId) : undefined;
    const quote = replyToMessageId && channel.list(agentId, Infinity).find((m) => m.id === replyToMessageId);
    if (replyToMessageId && (!quote || quote.role === "notice" || source?.removed))
      throw Error("暂时无法确认原消息，请保留草稿");
    const link = quote && quote.workerLink;
    const imported =
      !source && quote && quote.role === "user" && quote.executionRef && quote.messageId === quote.id
        ? quote
        : undefined;
    if (imported) {
      if (
        !imported.targetServerId ||
        !imported.projectId ||
        (scope?.serverId && scope.serverId !== imported.targetServerId) ||
        (scope?.projectId && scope.projectId !== imported.projectId)
      )
        throw Error("请确认原项目");
      scope = this.resolveScope?.(imported.targetServerId, imported.projectId) ?? scope;
      if (!scope?.projectId || !scope.projectPath) throw Error("暂时无法确认原项目");
    }
    const related = source?.taskId && this.store.getTask(source.taskId);
    const report =
      related && related.jobId && related.results?.some((r) => reportId(related, r.runId) === source?.id);
    const taskId =
      source?.inbox?.action === "start"
        ? "task_" + source.jobId
        : (source?.inbox?.bound ??
          (imported
            ? "task_" + imported.executionRef
            : report
              ? source?.taskId
              : (link && link.id) || undefined));
    const bound = taskId && this.store.getTask(taskId);
    if (
      link &&
      !scope?.projectId &&
      quote &&
      quote.projectId &&
      quote.targetServerId === link.targetServerId &&
      (!scope?.serverId || scope.serverId === link.targetServerId)
    )
      scope = this.resolveScope?.(link.targetServerId, quote.projectId) ?? scope;
    if (
      bound &&
      bound.jobId &&
      !scope?.projectId &&
      (!scope?.serverId || scope.serverId === bound.targetServerId)
    )
      scope = {
        serverId: bound.targetServerId,
        hostLabel: bound.targetHostLabel,
        projectId: bound.projectId,
        projectPath: bound.projectPath,
        projectName: bound.projectName,
      };
    if (
      link &&
      (!link.workerAgentId ||
        !link.workspaceId ||
        !link.botAgentId ||
        link.targetServerId !== link.originServerId ||
        (bound &&
          (bound.workerAgentId !== link.workerAgentId ||
            bound.workspaceId !== link.workspaceId ||
            bound.botAgentId !== link.botAgentId)))
    )
      throw Error("无法核实原会话，请重新选择");
    if (
      bound &&
      scope?.projectId &&
      (scope.projectId !== bound.projectId ||
        scope.serverId !== bound.targetServerId ||
        (scope.projectPath && scope.projectPath !== bound.projectPath))
    )
      throw Error("引用和当前项目不一致，请确认目标");
    if (source?.scope && taskId) {
      if (
        scope?.projectId &&
        (scope.projectId !== source.scope.projectId ||
          scope.serverId !== source.scope.serverId ||
          (scope.projectPath && source.scope.projectPath && scope.projectPath !== source.scope.projectPath))
      )
        throw Error("引用和当前项目不一致，请确认目标");
      scope = source.scope;
    }
    if (
      link &&
      link.targetServerId !== this.self &&
      (scope?.serverId !== link.targetServerId ||
        !scope?.projectId ||
        (quote && quote.projectId && quote.projectId !== scope.projectId))
    )
      throw Error("请先选中原会话的目标项目");
    if (
      taskId &&
      scope?.serverId &&
      ((bound && scope.serverId !== bound.targetServerId) ||
        (source?.scope?.serverId && source.scope.serverId !== scope.serverId))
    )
      throw Error("引用和当前目标不一致，请确认目标");
    if (
      quote &&
      scope?.projectId &&
      quote.projectId &&
      (scope.projectId !== quote.projectId ||
        (quote.targetServerId && scope.serverId !== quote.targetServerId))
    )
      throw Error("引用和当前项目不一致，请确认目标");
    const questionId = source?.inbox?.action === "question" ? source.jobId : undefined;
    const plan =
      source?.inbox?.tool === "corebot_orchestrate_plan"
        ? source
        : source?.role === "bot" && !source.taskId && source.replyToMessageId
          ? channel.local(agentId, source.replyToMessageId)
          : undefined;
    const planSource =
      plan?.inbox?.tool === "corebot_orchestrate_plan" ? (plan.messageId ?? plan.id) : undefined;
    if (planSource && plan?.scope) {
      if (
        (scope?.serverId && scope.serverId !== plan.scope.serverId) ||
        (scope?.projectId && scope.projectId !== plan.scope.projectId) ||
        (scope?.projectPath && scope.projectPath !== plan.scope.projectPath)
      )
        throw Error("引用和当前项目不一致");
      scope = plan.scope;
    }
    const control = questionId || planSource;
    const command = control && route(text, false, true, control);
    if (planSource && command === "follow")
      throw Error("引用原计划可发送进度或停止。要补充请引用具体步骤的结果。");
    const action: Action = request.tool
      ? request.tool === "corebot_dispatch_worker"
        ? "start"
        : "tool"
      : command === "stop" || command === "status"
        ? command
        : route(text, !!scope?.projectId, !!quote, taskId);
    const refuse = (reason: string) => {
      // A second call can finish preflight while the first is committing.
      // Never tell the user to resubmit a request already in the inbox.
      if (channel.local(agentId, id)) return this.submit(request, scope);
      return { kind: "not-dispatched" as const, clientMessageId, reason };
    };
    const localStart = action === "start" && scope?.serverId === this.self;
    if (composer && action !== "question" && action !== "status" && action !== "stop") {
      if (!localStart)
        return refuse("自定义问答选项不适用于跨机派发、补充或其他操作，请恢复默认选项。未派发。");
      if (composer.includeContext !== undefined)
        return refuse("项目任务不使用问答历史和记忆，请将上下文开关恢复默认。未派发。");
    }
    if (request.mode === "chat" && (action === "start" || action === "follow" || action === "choose"))
      return refuse("当前只允许问答，未派发项目操作。请核对权限。");
    if (!request.tool && (action === "start" || action === "follow"))
      await this.bot.assertAction(
        agentId,
        action === "start" ? "corebot_dispatch_worker" : "corebot_send_to_worker",
      );
    let provider = request.provider ?? state.provider ?? "";
    // /corebot may carry the primary's provider. It is not an implicit
    // instruction to route a question to a non-Codex agent.
    if (action === "question" && (!request.provider || provider === "codex" ||
        (provider === state.provider && !provider.startsWith("codex/")))) {
      const models = this.hosts?.getAvailableProviders?.().filter(
        (m) => m.provider === "codex" && m.id === "codex/" + m.model && /^[a-zA-Z0-9._-]+$/.test(m.model),
      );
      if (models) {
        const selected = models.find((m) => m.id === state.provider) ?? models.find((m) => m.isDefault) ?? models[0];
        if (!selected) return refuse(unavailableModel);
        provider = selected.id;
      }
    }
    if ((action === "start" || action === "question") && provider === "codex") {
      const main = (await this.bot.paseo.agents.ref(agentId).refresh())?.agent;
      if (!main || main.id !== agentId || main.archivedAt || main.provider !== provider || !main.model)
        throw Error("请先选择可用的本机模型");
      provider += "/" + main.model;
    }
    const newProject = action === "start" || request.tool === "corebot_orchestrate_plan";
    if (newProject && !requestsReadOnly(text)) {
      const main = (await this.bot.paseo.agents.ref(agentId).refresh().catch(() => undefined))?.agent;
      if (!main || main.id !== agentId || main.archivedAt || this.bot.getState().agentId !== agentId)
        return refuse("当前主会话已变化或不可用，请刷新会话。任务未派发。");
      const problem = primaryProblem(main.provider, main.currentModeId);
      if (problem) return refuse(problem);
      if (state.provider?.split("/")[0] !== main.provider)
        return refuse("当前主会话提供方已变化，请刷新会话。任务未派发。");
      const ceiling = main.currentModeId === "full-access" ? "auto" : main.currentModeId;
      if (!ceiling || (request.mode && request.mode !== ceiling))
        return refuse("当前主会话权限与发送时不一致，请刷新后核对。任务未派发。");
      if (!provider.startsWith("codex/")) return refuse("项目需要可用的受限 Codex 模型。任务未派发。");
      if (scope?.serverId === this.self &&
          !(await permittedMode(this.bot.paseo, ceiling, scope.projectPath).catch(() => false)))
        return refuse("本机无法核验项目权限上限，请核对受限模式。任务未派发。");
    }
    if ((action === "question" || localStart) && (composer?.thinkingOptionId || composer?.fastMode !== undefined)) {
      const problem = await modelProblem(this.bot.paseo, provider, composer,
        localStart ? scope?.projectPath : undefined, localStart ? request.mode : undefined);
      if (problem) return refuse(problem);
    }
    // Only a fresh, authorized start can change model here. Accepted IDs
    // above, replies, local Q&A, and the execution/resume protocol never do.
    if (
      action === "start" &&
      !replyToMessageId &&
      scope?.serverId &&
      scope.projectId &&
      scope.projectPath &&
      scope.serverId !== this.self &&
      !requestsReadOnly(text) &&
      this.hosts
    ) {
      const catalog = await this.hosts.getProvidersForHost(scope.serverId).catch(() => []);
      const models = [
        ...new Set(
          catalog
            .filter(
              (p) =>
                p.provider === "codex" &&
                p.model &&
                p.id === "codex/" + p.model &&
                p.id.length <= 256 &&
                !/[\s\x00-\x1f\x7f]/.test(p.id),
            )
            .map((p) => p.id),
        ),
      ];
      // A simultaneous submission may have committed while we read the catalog.
      if (channel.local(agentId, id)) return this.submit(request, scope);
      if (!models.length) throw Error("未能核实目标机器的可用 Codex 模型，未派发。请核对连接和模型目录。");
      if (!models.includes(provider)) {
        return { kind: "remote-model" as const, clientMessageId, serverId: scope.serverId, provider, models };
      }
      if (this.closed || this.bot.getState().agentId !== agentId || channel.readOnly)
        throw Error("本机会话已变化，未派发");
    }
    if (this.closed || channel.readOnly || this.bot.getState().agentId !== agentId)
      throw Error("本机会话已变化，未派发");
    const jobId = randomUUID();
    if (action === "stop" && taskId && (!bound || bound.targetServerId === this.self)) {
      const original = source?.inbox?.action === "start" && source.messageId === replyToMessageId &&
        !!source.jobId && taskId === "task_" + source.jobId && source.scope?.serverId === this.self &&
        (!bound || (source.jobId === bound.jobId && source.messageId === bound.sourceMessageId));
      const active = original && source.jobId && this.starting.get(source.jobId);
      if (active && active.source === replyToMessageId && (!bound || (bound.status === "queued" && !bound.workspaceId &&
          !bound.workerAgentId && active.binding?.target === stopTarget(bound)))) {
        this.localStops.set(jobId, active);
      } else if (bound && (original || (bound.workerAgentId && source?.inbox?.action !== "start"))) {
        this.localStops.set(jobId, { binding: this.workers.captureStop(bound, original) });
      }
    }
    const message = await channel.acceptIndependent(agentId, {
      id,
      clientMessageId,
      role: "user",
      jobId,
      scope,
      target: scopeLabel(scope) || undefined,
      text,
      createdAt: new Date().toISOString(),
      delivery: "queued",
      ...(quote && {
        replyToMessageId,
        quotedRole: quote.role === "bot" ? "bot" : "user",
        quotedText: request.quotedText ?? quote.text,
        quotedEditedAt: request.quotedEditedAt,
      }),
      inbox: {
        provider,
        ...(composer && { composer }),
        mode: request.mode,
        tool: request.tool,
        questionId,
        planSource,
        fingerprint,
        accepted: Date.now(),
        action,
        bound: taskId,
        stopTarget: action === "stop" && bound ? stopTarget(bound) : undefined,
        related: imported?.id,
        link: link || undefined,
        remote:
          action === "question" || action === "tool" || questionId || planSource
            ? this.self
            : (bound && bound.targetServerId) || source?.inbox?.remote || scope?.serverId,
      },
    }).finally(() => {
      if (channel.local(agentId, id)?.jobId !== jobId) this.localStops.delete(jobId);
    });
    this.pump();
    return { messageId: message.id, message };
  }

  waitReason(agent: string, id: string) {
    const job = this.bot.messages.local(agent, id);
    if (!job?.inbox || (job.delivery !== "queued" && job.delivery !== "processing")) return;
    if (job.inbox.action === "question") {
      if (job.delivery === "queued" && job.jobId && !this.calls.has(job.jobId) && this.calls.size >= 10)
        return "等待本机问答空位";
      return;
    }
    const taskId = job.inbox.bound ?? job.taskId;
    const task = taskId && this.store.getTask(taskId);
    if (!task) return;
    if (task.pause) return "等待恢复";
    if (task.status === "waiting_decision") return "等待决定";
    if (job.inbox.action === "follow" && job.delivery === "queued") {
      if (!terminal(task.status)) return "等待原轮结束";
      if (task.results?.some((r) => !r.deliveredAt && r.status !== "canceled")) return "等待原轮交付";
      return this.workers.waitReason(task.id);
    }
    if (task.status === "queued") return this.workers.waitReason(task.id);
  }

  attention(agent: string | null) {
    if (!agent) return [];
    return this.bot.messages
      .jobs(agent)
      .filter((job) => job.delivery === "paused")
      .map((job) => {
        const choose = job.inbox?.action === "choose";
        const candidates = choose
          ? this.store
              .getProjection()
              .tasks.filter(
                (t) =>
                  t.jobId &&
                  t.botAgentId === agent &&
                  t.targetServerId === this.self &&
                  t.workerAgentId &&
                  !t.workerArchivedAt &&
                  !t.controllerId &&
                  t.status !== "canceled" &&
                  (!job.scope ||
                    (t.targetServerId === job.scope.serverId &&
                      (!job.scope.projectId || t.projectId === job.scope.projectId))),
              )
          : [];
        const retry = !choose && job.inbox?.attemptedAt && job.inbox.remote && job.inbox.remote !== this.self;
        return {
          id: job.messageId ?? job.id,
          text: job.text.slice(0, 140),
          prompt: candidates.length
            ? "请选择要补充或停止的会话"
            : choose
              ? "请先选择项目或引用原会话，确认后再发送。"
              : "操作结果待核对，请先查看原会话。",
          choices: retry
            ? [{ taskId: "check", label: "核对原请求" }]
            : candidates.slice(0, 8).map((t) => ({
                taskId: t.id,
                label: t.targetHostLabel + " · " + t.projectName + " · " + t.title,
              })),
        };
      });
  }

  async clarify(agent: string, id: string, taskId?: string) {
    if (this.closed || this.bot.getState().agentId !== agent) throw Error("会话已切换");
    const row = this.attention(agent).find((r) => r.id === id);
    if (taskId === "check" && row?.choices.some((c) => c.taskId === "check")) {
      await this.bot.messages.recheck(agent, id);
      this.pump();
      return { ok: true };
    }
    const task = taskId ? this.store.getTask(taskId) : undefined;
    if (
      !row ||
      (taskId &&
        (!task || !row.choices.some((c) => c.taskId === taskId) || !(await this.workers.registered(task))))
    )
      throw Error("该选项已过期");
    await this.bot.messages.clarify(agent, id, task);
    this.pump();
    return { ok: true };
  }

  pump() {
    const agent = this.bot.getState().agentId;
    if (this.closed || !agent) return;
    const waiting = new Set<string>();
    const jobs = this.bot.messages.jobs(agent) as Job[];
    // Stop must be able to interrupt the worker whose next turn is queued.
    // Keep ordinary follow-ups FIFO and let status checks pass independently.
    const cancelQuestions = new Set(
      jobs
        .filter((j) => j.delivery === "queued" && j.inbox.action === "stop")
        .map((j) => j.inbox.questionId)
        .filter(Boolean),
    );
    const stopping = new Set(
      jobs.filter((j) => j.delivery === "queued" && j.inbox.action === "stop").map((j) => j.inbox.bound),
    );
    for (const job of jobs) {
      if (job.inbox.action === "question" && cancelQuestions.has(job.jobId)) continue;
      if (job.delivery === "queued" && job.inbox.action === "follow" && stopping.has(job.inbox.bound))
        continue;
      if (
        job.delivery !== "queued" &&
        !(
          job.delivery === "processing" &&
          (job.inbox.action === "question" ||
            job.inbox.action === "tool" ||
            (job.inbox.action === "stop" && !!job.inbox.bound) ||
            job.inbox.remote !== this.self)
        )
      )
        continue;
      const key =
        job.delivery === "processing" || job.inbox.action === "status"
          ? (job.inbox.action === "stop" && job.inbox.bound) || job.jobId
          : job.inbox.bound || job.jobId;
      if (waiting.has(key)) continue;
      waiting.add(key);
      if (this.active.has(key)) continue;
      this.active.add(key);
      if (job.inbox.action === "start" && job.inbox.remote === this.self) {
        const start: LocalStart = { source: job.messageId };
        start.ready = new Promise<void>((resolve) => {
          start.notify = resolve;
        });
        this.starting.set(job.jobId, start);
      }
      const work = this.process(agent, job)
        .catch(async () => {
          // A missing receipt must never turn into another dispatch.
          if (!this.closed) await this.bot.messages.updateJob(agent, job.id, "paused").catch(() => {});
        })
        .finally(() => {
          if (job.inbox.action === "stop") this.localStops.delete(job.jobId);
          if (job.inbox.action === "start") {
            this.starting.get(job.jobId)?.notify?.();
            this.starting.delete(job.jobId);
          }
          this.active.delete(key);
          this.pending.delete(work);
        });
      this.pending.add(work);
    }
  }

  // Read progress on demand. Old task titles may be useful context but can
  // never select a worker to resume or authorize another operation.
  private async progress(history: ChatMessage[], scope?: TargetScope) {
    const seen = new Set<string>();
    const checks: Promise<string>[] = [];
    for (const m of history.slice().reverse()) {
      if (
        m.role !== "user" ||
        !m.messageId ||
        !m.targetServerId ||
        !m.projectId ||
        (scope?.serverId && scope.serverId !== m.targetServerId) ||
        (scope?.projectId && scope.projectId !== m.projectId)
      )
        continue;
      const task = m.executionRef ? "task_" + m.executionRef : m.jobId && m.taskId;
      const key = JSON.stringify([m.targetServerId, task]);
      if (!task || seen.has(key)) continue;
      seen.add(key);
      const { targetServerId, projectId, messageId } = m;
      const read = async () => {
        if (targetServerId !== this.self)
          return this.inspectRemote?.(targetServerId, projectId, task, messageId);
        const row = this.store.getTask(task);
        if (
          !row?.jobId ||
          row.projectId !== projectId ||
          !ownsSource(row, messageId) ||
          !(await this.workers.registered(row))
        )
          return;
        if (!row.workerAgentId) return row.status === "queued" ? "等待开始" : undefined;
        const { agent } = await this.workers.checkSource(row);
        return agent.activeTurn || agent.status === "running"
          ? "运行中"
          : row.status === "completed"
            ? "已完成"
            : row.status === "canceled"
              ? "已停止"
              : row.status === "waiting_decision"
                ? "等待决定"
                : "当前没有正在执行的步骤";
      };
      checks.push(
        read()
          .catch(() => undefined)
          .then((status) =>
            [m.target, m.text.slice(0, 48), status || "暂时无法确认进度"].filter(Boolean).join(" · "),
          ),
      );
      if (checks.length === 2) break;
    }
    return Promise.all(checks);
  }

  private planRows(agent: string, source: string, scope?: TargetScope) {
    return this.store
      .getProjection()
      .tasks.filter(
        (t) =>
          t.sourceMessageId === source &&
          t.jobId &&
          t.botAgentId === agent &&
          t.originServerId === this.self &&
          t.targetServerId === this.self &&
          t.projectId === scope?.projectId &&
          t.projectPath === scope?.projectPath &&
          t.orchestrationGroupId &&
          !t.controllerId,
      );
  }
  private async planFailure(agent: string, job: Job, source: string, stage: string, err?: unknown) {
    // Never log the SDK exception, project, prompt, or registration payload.
    const reason = err instanceof TypeError ? "TypeError" : err instanceof Error ? "Error" : "unknown";
    console.warn("[core-bot] plan", stage, reason);
    if (stage !== "登记" && stage !== "启动" && stage !== "回执")
      return "计划未开始，" + stage + "未通过。没有登记步骤。";
    try {
      await this.store.mergeAll();
      const rows = this.planRows(agent, source, job.scope);
      if (
        rows.length === job.text.split(/\r?\n/).filter((s) => s.trim()).length &&
        new Set(rows.map((r) => r.orchestrationGroupId)).size === 1 &&
        (await Promise.all(rows.map((r) => this.workers.registered(r)))).every(Boolean)
      )
        return "计划已登记，" + stage + "阶段发生异常。请引用原计划查询进度或停止，不要重复提交。";
    } catch {}
    return "计划在" + stage + "阶段中断，未确认登记结果。请核对原计划，不要重复提交。";
  }
  private async runUserTool(agent: string, job: Job, source: string, progress: (stage: string) => void) {
    const { tool, provider, mode } = job.inbox;
    const scope = job.scope;
    const hosts = this.hosts;
    if (
      !hosts ||
      !tool ||
      job.replyToMessageId ||
      (mode === "chat" && tool !== "corebot_save_memory") ||
      this.closed ||
      this.bot.getState().agentId !== agent ||
      this.bot.messages.readOnly
    )
      return "当前无法确认该操作，未执行。";
    await this.bot.assertAction(agent, tool);
    if (tool === "corebot_save_memory") {
      const saved = await savePreference(this.store, hosts, {
        content: job.text,
        ...(scope?.projectId
          ? { scope: "project" as const, projectId: scope.projectId, targetServerId: scope.serverId }
          : { scope: "global" as const }),
      });
      return saved.ok
        ? scope?.projectId
          ? "已保存项目约定。"
          : "已保存共同记忆。"
        : "存在相近记忆，未覆盖原记录。";
    }
    if (!scope?.projectId || scope.serverId !== this.self || !scope.projectPath) return "请选择本机项目。";
    progress("目标核验");
    await hosts.refreshLocalProjects();
    if (
      !hosts
        .getProjects()
        .some(
          (p) =>
            p.serverId === this.self && p.projectId === scope.projectId && p.rootPath === scope.projectPath,
        )
    )
      return "项目已变化，未执行。";
    const base = {
      botAgentId: agent,
      sourceMessageId: source,
      scopeHint: scope,
      hostQuery: this.self,
      projectId: scope.projectId,
      projectPath: scope.projectPath,
    };
    const topic = job.text.slice(0, 50);
    if (tool === "corebot_orchestrate_plan") {
      const parts = job.text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!parts.length || parts.length > 12 || !provider.startsWith("codex/") || !mode || mode === "chat")
        return "计划需要 1 至 12 行，且须使用受限模型。";
      const result = await this.workers.orchestratePlan(
        {
          ...base,
          name: topic,
          tasks: parts.map((mandate, i) => ({
            ...base,
            key: String(i + 1),
            title: mandate.slice(0, 50),
            mandate,
            dependsOnKeys: i ? [String(i)] : [],
            provider,
            autoSelectModel: false,
          })),
        },
        mode,
        progress,
      );
      return result.ok
        ? "已登记计划，共 " +
            result.tasks.length +
            " 步。引用本计划发「进度」或「停止」。每步单独核验权限和反馈结果。"
        : "计划未开始，步骤或目标未通过核验。没有登记步骤。";
    }
    if (tool !== "corebot_consult_advisor" && tool !== "corebot_start_committee") return "未知操作，未执行。";
    const result =
      tool === "corebot_consult_advisor"
        ? await this.workers.consultAdvisor({ ...base, topic, question: job.text, provider })
        : await this.workers.startCommittee({ ...base, topic, problemPrompt: job.text });
    return result.ok ? "已登记只读评审。" : "未能确认只读隔离或可用模型，未启动评审。";
  }

  private async process(agent: string, job: Job) {
    const channel = this.bot.messages;
    const { action, bound, remote, provider } = job.inbox;
    const source = job.messageId ?? job.id;
    const reply = (text: string) => channel.independentReply(agent, "answer-" + job.jobId, source, text);
    if (job.delivery === "queued" && Date.now() - job.inbox.accepted > 86400000) {
      await reply("请求已过期，请重新确认。");
      return;
    }
    if (action === "choose") {
      await channel.updateJob(agent, job.id, "paused");
      return;
    }
    if (job.inbox.planSource && (action === "status" || action === "stop")) {
      const id = job.inbox.planSource;
      const original = channel.local(agent, id);
      if (
        original?.inbox?.tool !== "corebot_orchestrate_plan" ||
        !original.scope?.projectId ||
        original.scope.serverId !== this.self
      )
        return reply("无法确认原计划。");
      const rows = this.planRows(agent, id, original.scope);
      if (!rows.length && ["queued", "processing"].includes(original.delivery ?? "")) return;
      if (
        !rows.length ||
        new Set(rows.map((r) => r.orchestrationGroupId)).size !== 1 ||
        !(await Promise.all(rows.map((r) => this.workers.registered(r)))).every(Boolean)
      )
        return reply("无法确认计划步骤，未执行操作。");
      const labels: Record<string, string> = {
        running: "运行中",
        queued: "等待开始",
        completed: "已完成",
        canceled: "已停止",
        failed: "失败",
        blocked: "待确认",
        paused_model: "模型已暂停",
        waiting_decision: "等待决定",
      };
      if (action === "status")
        return reply(rows.map((r) => r.title + " · " + (labels[r.status] ?? "待核对")).join("\n"));
      // Stop not-yet-started children first so completion cannot release them.
      let uncertain = false;
      for (const row of rows.sort((a, b) => Number(!!a.workerAgentId) - Number(!!b.workerAgentId))) {
        const live = this.store.getTask(row.id);
        if (!live || terminal(live.status)) continue;
        const res = await this.workers.followupWorker({ taskId: row.id, action: "cancel" });
        if (!res.ok || this.store.getTask(row.id)?.status !== "canceled") uncertain = true;
      }
      return reply(
        uncertain ? "已请求停止本计划，请核对仍在运行的步骤。" : "本计划没有仍在运行的步骤，已停止。",
      );
    }
    if (job.inbox.questionId && (action === "stop" || action === "status")) {
      const id = job.inbox.questionId;
      const original = job.replyToMessageId && channel.local(agent, job.replyToMessageId);
      if (!original || original.jobId !== id || original.inbox?.action !== "question")
        return reply("无法确认原问题。");
      const call = this.calls.get(id);
      if (action === "stop" && call) call.abort();
      if (!call && original.delivery === "queued") {
        if (action === "status") return reply("正在等待本机问答空位。");
        // pump() skips this question while its durable stop is outstanding.
        // The original delivery key is also the cancellation receipt.
        await channel.independentReply(agent, "answer-" + id, job.replyToMessageId!, "已停止本条问答。");
        return reply("已停止等待中的问答。");
      }
      return reply(
        call ? (action === "stop" ? "已请求停止本条问答。" : "该问题正在处理。") : "这条问答当前没有运行。",
      );
    }
    if (action === "tool") {
      const key = "user-tool-" + job.jobId;
      const plan = job.inbox.tool === "corebot_orchestrate_plan";
      if (job.inbox.attemptedAt)
        return reply(
          await channel
            .savedPrompt(key)
            .catch(() =>
              plan ? this.planFailure(agent, job, source, "回执") : "上次工具操作结果待核实，未重新执行。",
            ),
        );
      await channel.updateJob(agent, job.id, "processing");
      await channel.claim(key, source);
      let stage = "权限核验";
      const body = await this.runUserTool(agent, job, source, (value) => {
        stage = value;
      }).catch((err) =>
        plan ? this.planFailure(agent, job, source, stage, err) : "未能核实工具操作结果，请检查目标和权限。",
      );
      await channel.savePrompt(key, body);
      return reply(body);
    }
    if (action === "question") {
      // A crash after submission may lose an in-flight answer. Never run it
      // twice, even if the original ACK was lost or the answer is not on disk.
      const key = "chat-" + job.jobId;
      if (job.delivery === "processing" || job.inbox.attemptedAt) {
        const saved = await channel.savedPrompt(key).catch(() => undefined);
        return reply(saved || "上次问答已中断，未重新执行。请核对后重新提问。");
      }
      if (!this.answer || !/^codex\/[a-zA-Z0-9._-]+$/.test(provider))
        return reply("当前模型无法核验只读问答，请选择本机 Codex 模型。");
      if (this.calls.size >= 10) return; // waiting stays on this bubble
      const controller = new AbortController();
      this.calls.set(job.jobId, controller);
      try {
        await channel.updateJob(agent, job.id, "processing");
        await channel.claim(key, source);
        const all = channel.list(agent, Infinity);
        const index = all.findIndex((m) => m.id === source);
        const history = all
          .slice(0, index < 0 ? 0 : index)
          .filter(
            (m) =>
              m.id === job.replyToMessageId ||
              m.role !== "user" ||
              !m.delivery ||
              m.delivery === "answered" ||
              m.delivery === "sent",
          );
        const includeContext = job.inbox.composer?.includeContext !== false;
        const context = contextFor(this.store.memory, history, job.text, job.scope, job.replyToMessageId, includeContext);
        if (job.replyToMessageId && !context.quote) return reply("原消息已变化或不在当前范围，请重新引用。");
        if (context.quote && job.quotedText && context.quote.includes(job.quotedText))
          context.quote = job.quotedText;
        if (includeContext && /刚才.*(进度|怎么样|排查)/.test(job.text)) {
          const progress = await this.progress(history, job.scope);
          if (progress.length) return reply(progress.join("\n"));
        }
        context.recent = context.recent.map((m) => ({ ...m, text: m.text.slice(-1200) }));
        context.older = context.older.map((value) => value.slice(0, 1200));
        context.matches = context.matches.map((value) => value.slice(0, 1000));
        context.notes = context.notes.map((value) => value.slice(0, 800));
        let body = "";
        try {
          if (!controller.signal.aborted && !channel.readOnly && this.bot.getState().agentId === agent)
            body = await this.answer({ provider, composer: job.inbox.composer, text: job.text, context, signal: controller.signal });
        } catch (err) {
          body =
            err instanceof ChatUnavailable ? err.message : "本机受限问答暂不可用，请核对模型与登录后重试。";
        }
        if (controller.signal.aborted) body = this.closed ? "问答被中断，未自动重发。" : "已停止本条问答。";
        body = body.trim() || "未获得有效终答，请核对模型后重试。";
        await channel.savePrompt(key, body);
        return await reply(body);
      } finally {
        this.calls.delete(job.jobId);
      }
    }
    if (requestsReadOnly(job.text) && (action === "start" || action === "follow"))
      return reply("尚未确认能隔离写入，未启动任务。请使用可核验的只读环境。");
    if (job.delivery === "queued" && (action === "start" || action === "follow")) {
      try {
        await this.bot.assertAction(
          agent,
          action === "start" ? "corebot_dispatch_worker" : "corebot_send_to_worker",
        );
      } catch {
        return reply("宿主工具已停用或设置无法核验，未执行项目操作。");
      }
    }
    if (remote && remote !== this.self) {
      if (!this.remote) return reply("暂时无法确认目标机器是否支持接续，未改派其他机器。");
      await this.remote(job, agent);
      return;
    }
    if (bound) {
      let task = this.store.getTask(bound);
      const retryStop = "尚未核实原任务的启动登记，本次未提交停止。请查看进度，引用原任务重试停止。";
      if (!task && action === "stop" && job.delivery === "queued" && !job.inbox.stopTarget) {
        // Wait for this exact in-flight local registration only. Nothing in the
        // inbox pump or the message journal waits on this particular control.
        const start = this.localStops.get(job.jobId);
        if (start?.ready && start.source && start.source === job.replyToMessageId) {
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            const ready = await Promise.race([
              start.ready.then(() => true),
              new Promise<false>((resolve) => {
                timeout = setTimeout(() => resolve(false), 1500);
              }),
            ]);
            if (this.closed) return;
            if (!ready || !start.binding) return reply(retryStop);
            task = this.store.getTask(bound);
          } finally {
            clearTimeout(timeout);
          }
        }
      }
      if (!task && action === "stop")
        return reply(job.delivery === "queued" ? retryStop : stopNotice.unknown);
      if (!task && Date.now() - job.inbox.accepted < 5000) return;
      if (
        !task?.jobId ||
        (job.inbox.related && !ownsSource(task, job.inbox.related)) ||
        !(await this.workers.registered(task)) ||
        task.botAgentId !== agent ||
        task.targetServerId !== this.self ||
        task.workerArchivedAt ||
        (job.scope?.projectId && job.scope.projectId !== task.projectId)
      )
        return reply(
          action === "stop" && job.delivery === "queued" && !job.inbox.stopTarget
            ? retryStop
            : "请确认原会话和项目，未执行操作。",
        );
      if (
        job.inbox.link &&
        (job.inbox.link.botAgentId !== task.botAgentId ||
          job.inbox.link.workerAgentId !== task.workerAgentId ||
          job.inbox.link.workspaceId !== task.workspaceId)
      )
        return reply("原会话已变化，未发送请求。");
      if (action === "status") {
        if (!task.workerAgentId) return reply("任务尚未开始。");
        const { agent: live } = await this.workers.checkSource(task);
        return reply(
          live.activeTurn || live.status === "running"
            ? "仍在运行"
            : task.summary || "当前没有正在执行的步骤。",
        );
      }
      if (action === "stop") {
        const expected = job.inbox.stopTarget;
        if (job.delivery === "processing")
          return reply(stopNotice[(expected && stopState(expected, task)) || "unknown"]);
        const binding = this.localStops.get(job.jobId)?.binding;
        if (!binding) return reply(retryStop);
        const live = this.store.getTask(bound);
        if (!live || this.closed || (expected && expected !== binding.target))
          return reply(stopNotice.changed);
        if (
          !expected &&
          (live.sourceMessageId !== job.replyToMessageId ||
            live.runId !== live.id ||
            live.attempt !== 0 ||
            live.pause ||
            live.execution)
        )
          return reply(retryStop);
        const key = this.workers.stopBindingKey(binding, live);
        if (!key) return reply(stopNotice.changed);
        // Persist intent before cancel. Recovery can only re-read this run.
        await channel.updateJob(agent, job.id, "processing", task.id, key);
        if (this.closed || channel.local(agent, job.id)?.delivery !== "processing")
          return reply(stopNotice.unknown);
        const result = await this.workers.followupWorker({
          taskId: task.id,
          action: "cancel",
          expectedStop: key,
          localStop: binding,
        });
        return reply(stopNotice[result.stop ?? "denied"]);
      }
      if (task.runSourceMessageId === source || task.results?.some((r) => r.sourceMessageId === source))
        return channel.updateJob(agent, job.id, "processing", task.id);
      if (task.status === "canceled") return reply("任务已停止，未发送补充。");
      if (!terminal(task.status)) return;
      if (task.results?.some((r) => !r.deliveredAt && r.status !== "canceled")) return;
      const result = await this.workers.followupWorker({
        taskId: task.id,
        action: "send",
        sourceMessageId: source,
        message: job.text,
      });
      if (!result.ok && (result.error === "等待项目可用" || result.error === "任务正在处理，请稍后重试"))
        return;
      if (!result.ok && this.store.getTask(task.id)?.runSourceMessageId !== source)
        return reply("无法核实原会话的权限，未发送补充。");
      return channel.updateJob(agent, job.id, "processing", task.id);
    }
    const state = this.bot.getState();
    if (
      action !== "start" ||
      this.closed ||
      state.agentId !== agent ||
      !job.scope?.projectId ||
      !provider.startsWith("codex/")
    )
      return reply("当前模型未验证受限模式，请选择受支持的项目模型。");
    const main = (await this.bot.paseo.agents.ref(agent).refresh())?.agent;
    if (!main || main.id !== agent || main.provider !== "codex" || main.archivedAt)
      return reply("无法核实本机会话，未执行任务。");
    const mode = main.currentModeId === "full-access" ? "auto" : main.currentModeId;
    if (mode !== "auto" && mode !== "auto-review") return reply("请先选择受限权限模式。");
    if (job.inbox.mode && job.inbox.mode !== mode)
      return reply("当前权限与发送时不一致，未启动任务。请核对权限。");
    const result = await this.workers.dispatchWorker(
      {
        jobId: job.jobId,
        botAgentId: agent,
        modeCeiling: mode,
        composer: job.inbox.composer,
        provider,
        sourceMessageId: source,
        hostQuery: this.self,
        projectId: job.scope.projectId,
        projectPath: job.scope.projectPath,
        title: job.scope.projectName + " · " + job.text.replace(/\s+/g, " ").slice(0, 44),
        mandate: job.text,
        autoSelectModel: false,
      },
      undefined,
      this.starting.get(job.jobId),
    );
    if (!result.ok && !this.store.getTask("task_" + job.jobId))
      return reply("无法核实目标或模型，请确认后重试。");
    const task = this.store.getTask("task_" + job.jobId);
    if (task) await channel.updateJob(agent, job.id, "processing", task.id);
  }
}
