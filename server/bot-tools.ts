import { committee, includedRuns } from "./committee-delivery";
import { reportId } from "./execution";
import { createMemoryTools } from "./memory-tools";
import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import { CORE_BOT_SCOPE_KEY, TaskKindSchema, type TargetScope } from "../shared/contracts";
import { BUILTIN_WORKER_PRESETS } from "../shared/presets";
import type { DecisionRouter } from "./decision-router";
import type { CoreBotEventStore } from "./event-store";
import type { HostRegistry } from "./host-registry";
import type { MessageChannel } from "./message-channel";
import type { WorkerManager } from "./worker-manager";

export function createCoreBotTools(deps: {
  messages: MessageChannel;
  hostRegistry: HostRegistry;
  eventStore: CoreBotEventStore;
  workerManager: WorkerManager;
  decisionRouter: DecisionRouter;
}): AgentToolDefinition[] {
  const { messages, hostRegistry, eventStore, workerManager, decisionRouter } = deps;

  const invalidSource = { isError: true, text: "请指定当前轮有效的用户消息 ID" };

  const sendMessage = defineAgentTool({
    name: "corebot_send_message",
    title: "发送消息",
    description:
      "在本次 Core Bot 对话中向用户发送一条可见消息。每次回答都要使用此工具。返回消息 ID，可用它编辑或撤回。委员会单方摘要仅内部使用。双方就绪后综合共识，用成员 A 当前 taskId、runId、phase=final 一次结算双方，groupId 自动推导。发送后不要重复回答。",
    input: z.object({
      text: z.string().trim().min(1).max(32000).describe("发给用户的正文，支持 Markdown"),
      replyToMessageId: z
        .string()
        .optional()
        .describe("本轮正在回复的 Core Bot 用户消息 ID。多条消息各自按顺序单独回答。"),
      runId: z.string().optional().describe("按 inspect 返回的待汇报轮次填写"),
      phase: z.enum(["progress", "final"]).optional(),
      taskId: z
        .string()
        .optional()
        .describe("任务确认、进度和汇报请填写对应的任务 ID。系统会引用原始请求并显示打开子会话入口。"),
    }),
    async execute(input, { agent }) {
      const task = input.taskId ? eventStore.getTask(input.taskId) : undefined;
      if (input.taskId && (!task || task.jobId || (task.controllerId || task.botAgentId) !== agent.id)) {
        return { isError: true, text: "任务不存在，请检查 taskId 或省略它" };
      }
      const members = task ? committee(eventStore, task) : [];
      const consensus = task?.orchestrationKind === "committee_member" && input.phase !== "progress";
      const runs = consensus ? includedRuns(members) : undefined;
      if (consensus && (!runs || input.phase !== "final" || input.runId !== task.runId))
        return { isError: true, text: "请等待双方同轮完成，再指定当前 taskId、runId 和 phase=final 综合" };
      const message = await messages.publish(
        agent.id,
        input.text,
        input.taskId,
        input.replyToMessageId,
        input.runId,
        input.phase,
        runs ? { consensusRuns: runs } : undefined,
        runs && task ? () => includedRuns(committee(eventStore, task)) : undefined,
      );
      for (const run of message.consensusRuns ?? [])
        await eventStore.receipt(run.taskId, run.runId, "deliveredAt");
      if (input.taskId) {
        const task = eventStore.getTask(input.taskId);
        const result = task?.results?.find((r) => message.id === reportId(task, r.runId));
        if (result) await eventStore.receipt(input.taskId, result.runId, "deliveredAt");
      }
      return { text: JSON.stringify({ messageId: message.id, sent: true }) };
    },
  });

  const listMessages = defineAgentTool({
    name: "corebot_list_messages",
    title: "查看消息",
    description: "按时间顺序查看当前对话最近的可见消息和 ID，不含执行日志。",
    input: z.object({ limit: z.number().int().min(1).max(100).default(20) }),
    async execute({ limit }, { agent }) {
      await messages.load(agent.id);
      return { text: JSON.stringify(messages.list(agent.id, limit)) };
    },
  });

  const manageMessage = defineAgentTool({
    name: "corebot_manage_message",
    title: "管理已发消息",
    description: "编辑本对话中自己已发送的消息，或从界面撤回。不能修改用户消息。编辑进度时复用原消息 ID。",
    input: z.object({
      action: z.enum(["edit", "recall"]),
      messageId: z.string(),
      text: z.string().trim().min(1).max(32000).optional(),
    }),
    async execute({ action, messageId, text }, { agent }) {
      if (action === "edit" && !text) return { isError: true, text: "编辑时请填写消息正文" };
      await messages.manage(agent.id, messageId, action === "edit" ? text : undefined);
      return { text: JSON.stringify({ ok: true, messageId }) };
    },
  });

  const listTargets = defineAgentTool({
    name: "corebot_list_targets",
    title: "列出跨主机项目与配置",
    description:
      "跨所有已连接的在线主机查询已注册的项目、可用模型、Profiles 与编排能力状态。可直接传项目名。coverage 标明已查询和未能查询的主机。不要扫描磁盘或注册新项目。",
    input: z.object({
      projectQuery: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("用户提到的项目名或目录名，不指定则列出全部项目"),
      hostQuery: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("可选，指定主机 serverId 或名称以顺便读取该主机的可用模型列表"),
      refresh: z.boolean().optional().describe("按名称查找始终刷新，不指定名称时传 false 可查看缓存"),
    }),
    async execute(input) {
      if (input.projectQuery || input.refresh !== false) {
        await hostRegistry.refreshAll();
      }
      const match = input.projectQuery
        ? hostRegistry.resolveTarget({ projectQuery: input.projectQuery, hostQuery: input.hostQuery })
        : undefined;
      const projects = !match
        ? hostRegistry.getProjects()
        : match.kind === "matched"
          ? [match.project]
          : match.kind === "ambiguous"
            ? match.candidates
            : [];
      const targetServerId =
        match?.kind === "matched"
          ? match.project.serverId
          : input.hostQuery
            ? hostRegistry
                .getHosts()
                .find(
                  (h) =>
                    h.serverId === input.hostQuery ||
                    h.label.toLowerCase().includes(input.hostQuery!.toLowerCase()),
                )?.serverId
            : undefined;
      const targetHostProviders =
        targetServerId && targetServerId !== hostRegistry.getSelf().serverId
          ? await hostRegistry.getProvidersForHost(targetServerId).catch(() => [])
          : undefined;
      return {
        text: JSON.stringify(
          {
            self: hostRegistry.getSelf(),
            orchestrationEnabled: hostRegistry.isOrchestrationEnabled(),
            coverage: hostRegistry.getCoverage(),
            match: match?.kind,
            hosts: hostRegistry.getHosts(),
            projects,
            availableProviders: hostRegistry.getAvailableProviders(),
            ...(targetHostProviders ? { targetHostProviders } : {}),
            profiles: targetServerId
              ? await hostRegistry
                  .profilesFor(targetServerId)
                  .then((list) =>
                    list.map(({ id, name, model, provider, notes }) => ({
                      id,
                      name,
                      model,
                      provider,
                      notes,
                    })),
                  )
                  .catch(() => [])
              : hostRegistry.getAgentProfiles(),
            presets: BUILTIN_WORKER_PRESETS.map((p) => ({
              id: p.id,
              name: p.name,
              description: p.description,
            })),
          },
          null,
          2,
        ),
      };
    },
  });

  const dispatchWorker = defineAgentTool({
    name: "corebot_dispatch_worker",
    title: "派发跨主机 Worker 任务",
    description:
      "由 Core Bot 主会话向已注册项目派发 Worker 子会话。支持显式指定模型/Profile 或按任务类型自动选择模型，支持通过 dependsOn 声明前置任务依赖（串行/并行组合）。若返回 subscription.recommended=true，请随即调用 Paseo 原生 subscribe_agent 订阅该子会话。",
    input: z.strictObject({
      lifetime: z.enum(["standard", "temporary", "persistent"]).optional(),
      messageId: z
        .string()
        .optional()
        .describe(
          "触发本任务的用户消息 ID，用于匹配目标并关联后续汇报。同一轮有多个请求时请从 corebot_list_messages 获取对应 ID。",
        ),
      title: z.string().describe("简短任务标题"),
      mandate: z.string().describe("清晰的任务目标、背景与约束边界（Mandate）"),
      hostQuery: z.string().optional().describe("目标主机名称或 serverId（可省略，支持自动解析）"),
      projectId: z.string().trim().min(1).optional().describe("优先使用 corebot_list_targets 返回的项目 ID"),
      projectQuery: z.string().optional().describe("已注册项目的名称或关键词"),
      projectPath: z.string().optional().describe("可选，仅用于核对已注册项目的根目录"),
      presetId: z
        .enum(["implement", "bugfix", "investigate", "review"])
        .optional()
        .describe("内置 Worker 预设"),
      profileId: z.string().optional().describe("Paseo Agent Profile ID 或名称（可选）"),
      provider: z.string().optional().describe("显式指定 provider/model（可选）"),
      taskKind: TaskKindSchema.optional().describe(
        "任务类型（code/bugfix/deep_analysis/review/docs/fast），未显式指定模型时用于自动选型",
      ),
      autoSelectModel: z
        .boolean()
        .optional()
        .describe("未显式指定 provider/profileId 时是否按任务类型自动选择模型，默认 true"),
      workspaceMode: z
        .enum(["directory", "worktree"])
        .optional()
        .describe("工作区模式：默认遵循用户设置（通常为 directory）"),
      branchName: z.string().optional().describe("仅在 worktree 模式下可选指定分支名"),
      initialSteps: z.array(z.string()).optional().describe("2-6 个清晰的任务阶段步骤"),
      dependsOn: z
        .array(z.string().min(1))
        .optional()
        .describe("前置依赖 taskId 列表；所有依赖完成后系统会自动注入上游摘要并启动本 Worker"),
      dependencyFailurePolicy: z
        .enum(["fail_fast", "continue"])
        .optional()
        .describe("前置失败策略：fail_fast（默认，自动取消本任务）或 continue（带失败信息继续）"),
      includeUpstreamSummaries: z
        .boolean()
        .optional()
        .describe("启动依赖任务时是否自动注入上游任务结果摘要，默认 true"),
      readOnly: z.boolean().optional().describe("是否强制只读分析（禁止修改文件）"),
    }),
    async execute(input, context) {
      const sourceMessageId = await messages.dispatchSource(context.agent.id, input.messageId);
      if (!sourceMessageId) return invalidSource;
      const scopeHint =
        messages.scopeFor(context.agent.id, sourceMessageId) ??
        (context.agent.metadata?.[CORE_BOT_SCOPE_KEY] as TargetScope | undefined);
      const res = await workerManager.dispatchWorker({
        ...input,
        botAgentId: context.agent.id,
        sourceMessageId,
        scopeHint,
      });
      if (!res.ok) {
        return {
          isError: true,
          text: JSON.stringify(res, null, 2),
        };
      }
      return {
        text: JSON.stringify(
          {
            ok: true,
            taskId: res.task.id,
            title: res.task.title,
            targetHost: res.task.targetHostLabel,
            targetServerId: res.task.targetServerId,
            projectId: res.task.projectId,
            projectName: res.task.projectName,
            projectPath: res.task.projectPath,
            workspaceMode: res.task.workspaceMode,
            workspaceId: res.task.workspaceId,
            workerAgentId: res.task.workerAgentId,
            provider: res.task.provider,
            modelSelectionReason: res.task.modelSelectionReason,
            dependsOn: res.task.dependsOn,
            queuedForDependencies: Boolean(res.queuedForDependencies),
            status: res.task.status,
            steps: res.task.steps,
            ...(res.subscription ? { subscription: res.subscription } : {}),
          },
          null,
          2,
        ),
      };
    },
  });

  const orchestratePlan = defineAgentTool({
    name: "corebot_orchestrate_plan",
    title: "编排串行/并行子任务计划（DAG）",
    description:
      "由 Core Bot 主会话一次性编排多阶段子会话工作流（支持同阶段并行、跨阶段串行依赖、自动模型选型与上下文传递）。无依赖的根节点立即并行启动，后续节点在前置完成后自动启动。启动后请对返回的 subscriptions 逐个调用 subscribe_agent。",
    input: z.strictObject({
      messageId: z.string().optional().describe("触发本计划的用户消息 ID"),
      name: z.string().min(1).describe("编排计划名称"),
      tasks: z
        .array(
          z
            .strictObject({
              lifetime: z.enum(["standard", "temporary", "persistent"]).optional(),
              dependsOn: z.array(z.string().trim().min(1)).optional(),
              key: z.string().min(1).describe("计划内唯一节点标识（如 analyze_issues, fix_bug, review）"),
              title: z.string().min(1).describe("子任务标题"),
              mandate: z.string().min(1).describe("子任务目标与约束"),
              dependsOnKeys: z
                .array(z.string().min(1))
                .optional()
                .describe("依赖的上游节点 key 列表（留空则立即并行启动）"),
              dependencyFailurePolicy: z.enum(["fail_fast", "continue"]).optional(),
              hostQuery: z.string().optional(),
              projectId: z.string().trim().min(1).optional(),
              projectQuery: z.string().optional(),
              projectPath: z.string().optional(),
              presetId: z.enum(["implement", "bugfix", "investigate", "review"]).optional(),
              profileId: z.string().optional(),
              provider: z.string().optional(),
              taskKind: TaskKindSchema.optional(),
              autoSelectModel: z.boolean().optional(),
              workspaceMode: z.enum(["directory", "worktree"]).optional(),
              branchName: z.string().optional(),
              initialSteps: z.array(z.string()).optional(),
              includeUpstreamSummaries: z.boolean().optional(),
              readOnly: z.boolean().optional(),
            })
            .refine((n) => !(n.dependsOn && n.dependsOnKeys), {
              message: "不能同时提供 dependsOn 和 dependsOnKeys",
              path: ["dependsOn"],
            }),
        )
        .min(1)
        .max(12),
    }),
    async execute(input, context) {
      const sourceMessageId = await messages.dispatchSource(context.agent.id, input.messageId);
      if (!sourceMessageId) return invalidSource;
      const scopeHint =
        messages.scopeFor(context.agent.id, sourceMessageId) ??
        (context.agent.metadata?.[CORE_BOT_SCOPE_KEY] as TargetScope | undefined);
      const res = await workerManager.orchestratePlan({
        ...input,
        botAgentId: context.agent.id,
        sourceMessageId,
        scopeHint,
      });
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const handoffWorker = defineAgentTool({
    name: "corebot_handoff_worker",
    title: "子会话任务交接（Handoff）",
    description:
      "由 Core Bot 主会话将一个已有 Worker 子会话的任务与完整上下文交接给新的 Worker 子会话（例如切换更强模型、从排查转入开发、切到独立 worktree 或清理过长上下文）。主会话保持总控，不交接主会话自身。",
    input: z.object({
      messageId: z.string().optional(),
      fromTaskId: z.string().min(1).describe("要交接的原 Core Bot 任务 ID"),
      title: z.string().optional().describe("新子任务标题（默认 [Handoff] 原标题）"),
      taskDescription: z.string().min(1).describe("清晰、祈使式的下一步任务描述"),
      context: z.string().min(1).describe("任务背景与交接原因"),
      relevantFiles: z
        .array(z.union([z.string(), z.object({ path: z.string(), note: z.string().optional() })]))
        .optional()
        .describe("关键文件路径及说明"),
      currentState: z.string().min(1).describe("当前已完成、正常与未解决的状态"),
      whatWasTried: z.array(z.string()).optional().describe("已尝试但失败或放弃的方案"),
      decisions: z.array(z.string()).optional().describe("已确定的关键决策及理由"),
      acceptanceCriteria: z.array(z.string()).optional().describe("验收标准清单"),
      constraints: z.array(z.string()).optional().describe("约束与禁止事项"),
      hostQuery: z.string().optional(),
      projectId: z.string().trim().min(1).optional(),
      projectQuery: z.string().optional(),
      projectPath: z.string().optional(),
      presetId: z.enum(["implement", "bugfix", "investigate", "review"]).optional(),
      profileId: z.string().optional(),
      provider: z.string().optional().describe("新 Worker 使用的 provider/model（可选）"),
      taskKind: TaskKindSchema.optional(),
      autoSelectModel: z.boolean().optional(),
      workspaceMode: z.enum(["directory", "worktree"]).optional(),
      branchName: z.string().optional(),
      readOnly: z.boolean().optional(),
      archiveSource: z.boolean().optional().describe("交接成功后是否归档原 Worker 子会话，默认 false"),
    }),
    async execute(input, context) {
      const sourceMessageId = await messages.dispatchSource(context.agent.id, input.messageId);
      if (!sourceMessageId) return invalidSource;
      const task = eventStore.getTask(input.fromTaskId);
      if (!task || task.jobId || (task.controllerId || task.botAgentId) !== context.agent.id)
        return { isError: true, text: "交接任务不属于当前会话" };
      const res = await workerManager.handoffWorker({
        sourceMessageId,
        ...input,
        botAgentId: context.agent.id,
      });
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const startCommittee = defineAgentTool({
    name: "corebot_start_committee",
    title: "组建双模型子会话委员会（Committee）",
    description:
      "由 Core Bot 主会话并行拉起两个独立只读分析子会话（自动优先选用不同模型家族形成对照），针对复杂根因排查或方案设计独立分析。严禁修改代码。两位成员完成后可用 corebot_committee_exchange 交叉辩论收敛。",
    input: z.object({
      messageId: z.string().optional().describe("触发本委员会的用户消息 ID"),
      topic: z.string().min(1).describe("委员会讨论主题"),
      problemPrompt: z.string().min(1).describe("完整自包含的问题级描述与约束"),
      hostQuery: z.string().optional(),
      projectId: z.string().trim().min(1).optional(),
      projectQuery: z.string().optional(),
      projectPath: z.string().optional(),
      memberA: z
        .object({
          profileId: z.string().optional(),
          provider: z.string().optional(),
          label: z.string().optional(),
        })
        .optional()
        .describe("可选，显式指定成员 A 的 Profile 或模型"),
      memberB: z
        .object({
          profileId: z.string().optional(),
          provider: z.string().optional(),
          label: z.string().optional(),
        })
        .optional()
        .describe("可选，显式指定成员 B 的 Profile 或模型（留空则自动挑选异构模型家族）"),
    }),
    async execute(input, context) {
      const sourceMessageId = await messages.dispatchSource(context.agent.id, input.messageId);
      if (!sourceMessageId) return invalidSource;
      const scopeHint =
        messages.scopeFor(context.agent.id, sourceMessageId) ??
        (context.agent.metadata?.[CORE_BOT_SCOPE_KEY] as TargetScope | undefined);
      const res = await workerManager.startCommittee({
        ...input,
        botAgentId: context.agent.id,
        sourceMessageId,
        scopeHint,
      });
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const committeeExchange = defineAgentTool({
    name: "corebot_committee_exchange",
    title: "委员会交叉审查收敛",
    description:
      "当 Committee 两位子会话成员都完成首轮分析但存在分歧时，旧轮仅内部使用，等待新轮双方完成后用成员 A 的新 runId 综合。将双方结论互传给对方进行交叉审查与收敛（仍保持只读分析，不改代码）。",
    input: z.object({
      messageId: z.string().optional(),
      groupId: z.string().min(1).describe("corebot_start_committee 返回的 groupId"),
      focus: z.string().optional().describe("可选，要求双方重点聚焦的分歧点"),
    }),
    async execute(input, { agent }) {
      const members = eventStore
        .getProjection()
        .tasks.filter(
          (task) =>
            task.orchestrationGroupId === input.groupId && task.orchestrationKind === "committee_member",
        );
      if (
        members.length !== 2 ||
        members.some(
          (task) => (task.controllerId || task.botAgentId) !== agent.id || task.status !== "completed",
        ) ||
        !(await messages.permitsTask(agent.id, members, input.messageId))
      )
        return invalidSource;
      const res = await workerManager.exchangeCommitteeRound(input);
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const consultAdvisor = defineAgentTool({
    name: "corebot_consult_advisor",
    title: "拉起独立顾问子会话（Advisor）",
    description:
      "由 Core Bot 主会话拉起一个独立的只读顾问子会话（自动优先选用与原 Worker 或主会话不同的模型家族），对当前方案或某个子任务的产出做第二意见检查、发现遗漏和风险。严禁修改代码。",
    input: z.object({
      messageId: z.string().optional().describe("触发本顾问审查的用户消息 ID"),
      topic: z.string().min(1).describe("审查主题"),
      question: z.string().min(1).describe("希望顾问判断的核心问题"),
      considered: z.string().optional().describe("已经考虑过或排除的思路"),
      relevantFiles: z.array(z.string()).optional().describe("相关文件路径列表（让顾问自行读取）"),
      sourceTaskId: z
        .string()
        .optional()
        .describe("可选，若要审查某个已有子任务的方案/产出，传入其 taskId，自动继承项目并选用异构模型"),
      hostQuery: z.string().optional(),
      projectId: z.string().trim().min(1).optional(),
      projectQuery: z.string().optional(),
      projectPath: z.string().optional(),
      profileId: z.string().optional(),
      provider: z.string().optional(),
      forwardedSkill: z
        .object({
          name: z.string().min(1).describe("要转发给顾问执行的 Skill 名称，如 unslop / diagnose"),
          args: z.string().optional(),
        })
        .optional()
        .describe("可选，要求顾问加载并执行特定 Skill"),
      persistent: z
        .boolean()
        .optional()
        .describe("是否作为常驻顾问保留以便后续通过 corebot_send_to_worker 持续追问"),
    }),
    async execute(input, context) {
      const sourceMessageId = await messages.dispatchSource(context.agent.id, input.messageId);
      if (!sourceMessageId) return invalidSource;
      const scopeHint =
        messages.scopeFor(context.agent.id, sourceMessageId) ??
        (context.agent.metadata?.[CORE_BOT_SCOPE_KEY] as TargetScope | undefined);
      const res = await workerManager.consultAdvisor({
        ...input,
        botAgentId: context.agent.id,
        sourceMessageId,
        scopeHint,
      });
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const listTasks = defineAgentTool({
    name: "corebot_list_tasks",
    title: "查看追踪中的任务",
    description: "查看 Core Bot 当前追踪的所有任务、步骤进度及待决策状态。",
    input: z.object({
      status: z
        .enum(["all", "active", "completed", "failed", "paused_model", "blocked", "canceled"])
        .optional()
        .describe("筛选任务状态，默认 all"),
    }),
    async execute(input) {
      const projection = eventStore.getProjection();
      let tasks = projection.tasks;
      if (input.status === "active") {
        tasks = tasks.filter((t) => !["completed", "failed", "canceled"].includes(t.status));
      } else if (input.status && input.status !== "all") {
        tasks = tasks.filter((t) => t.status === input.status);
      }
      return {
        text: JSON.stringify(
          {
            tasks: tasks.slice(0, 30).map(({ pendingDispatch, ...rest }) => rest),
            pendingDecisions: projection.decisions.filter((d) => d.status === "pending"),
          },
          null,
          2,
        ),
      };
    },
  });

  const updateTaskSteps = defineAgentTool({
    name: "corebot_update_task_steps",
    title: "更新任务步骤与摘要",
    description: "更新某个被追踪任务的执行步骤清单、状态或摘要。",
    input: z.object({
      messageId: z.string().optional(),
      taskId: z.string(),
      stepId: z.string().optional().describe("单个步骤 ID（用于局部更新）"),
      stepTitle: z.string().optional().describe("步骤标题"),
      stepStatus: z.enum(["pending", "in_progress", "completed", "failed"]).optional(),
      stepDetail: z.string().optional(),
      summary: z.string().optional().describe("可选更新任务摘要"),
    }),
    async execute(input, { agent }) {
      const existing = eventStore.getTask(input.taskId);
      if (
        !existing || existing.jobId ||
        (existing.controllerId || existing.botAgentId) !== agent.id ||
        !["running", "waiting_decision"].includes(existing.status)
      ) {
        return { isError: true, text: `未找到任务 ${input.taskId}` };
      }
      if (!(await messages.permitsTask(agent.id, [existing], input.messageId))) return invalidSource;
      await workerManager.checkSource(existing);
      if (input.stepId && input.stepTitle && input.stepStatus) {
        await eventStore.upsertTaskStep(input.taskId, {
          id: input.stepId,
          title: input.stepTitle,
          status: input.stepStatus,
          detail: input.stepDetail,
          updatedAt: new Date().toISOString(),
        });
      }
      if (input.summary) {
        await eventStore.updateTask(input.taskId, { summary: input.summary });
      }
      return { text: JSON.stringify(eventStore.getTask(input.taskId), null, 2) };
    },
  });

  const inspectWorker = defineAgentTool({
    name: "corebot_inspect_worker",
    title: "检查子 Worker 最新状态",
    description:
      "实时查询某个任务对应远端/本地 Worker 的运行状态、待审批数量、最新回复摘要、关联下游任务与委员会状态。支持传 taskId 或 workerAgentId（收到 Paseo 原生持久订阅通知时可直接传 workerAgentId）。",
    input: z
      .object({
        serverId: z.string().optional(),
        taskId: z.string().optional().describe("Core Bot 任务 ID"),
        workerAgentId: z.string().optional().describe("Worker 子会话 Agent ID"),
      })
      .refine((v) => Boolean(v.taskId || v.workerAgentId), {
        message: "请提供 taskId 或 workerAgentId",
      }),
    async execute(input) {
      const res = await workerManager.inspectWorker(input);
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const sendToWorker = defineAgentTool({
    name: "corebot_send_to_worker",
    title: "向已有 Worker 发送追问或停止",
    description: "将用户的补充需求、Review 修改意见或停止指令直接透传给原任务对应的 Worker Session。",
    input: z.object({
      taskId: z.string(),
      messageId: z.string().optional(),
      action: z.enum(["send", "cancel", "archive"]).default("send"),
      message: z.string().optional().describe("action 为 send 时要发送的内容"),
    }),
    async execute(input, { agent }) {
      const sourceMessageId = await messages.dispatchSource(agent.id, input.messageId);
      if (!sourceMessageId) return invalidSource;
      const task = eventStore.getTask(input.taskId);
      if (!task || task.jobId || (task.controllerId || task.botAgentId) !== agent.id)
        return { isError: true, text: "任务不属于当前会话" };
      const res = await workerManager.followupWorker({ ...input, sourceMessageId });
      return {
        isError: !res.ok,
        text: JSON.stringify(res, null, 2),
      };
    },
  });

  const postDecision = defineAgentTool({
    name: "corebot_post_decision",
    title: "发送非阻塞交互式决策卡片",
    description:
      "当某个 Worker 需要用户做方案选择、确认或 Review 决策时，向 Core Bot 对话流插入可点击的决策卡片（不阻塞后续对话），用户点击选项后自动回传给原 Worker。",
    input: z.object({
      messageId: z.string().optional(),
      taskId: z.string().describe("关联的 Core Bot 任务 ID"),
      sourceType: z.enum(["question", "review"]).default("question"),
      title: z.string().describe("决策卡片标题"),
      description: z.string().describe("需要用户决策的背景说明"),
      detailSummary: z.string().optional().describe("可选的关键代码/差异/报错摘录"),
      options: z
        .array(
          z.object({
            id: z.string(),
            label: z.string(),
            variant: z.enum(["primary", "secondary", "danger"]).optional(),
            payload: z.string().optional().describe("选中后回传给原 Worker 的具体指令文本"),
          }),
        )
        .min(1)
        .describe("可点击选项列表"),
      allowCustomReply: z.boolean().optional().describe("是否允许用户输入自定义回复，默认 true"),
    }),
    async execute(input, { agent }) {
      return messages.trackDecision(agent.id, async published => {
        const task = eventStore.getTask(input.taskId);
        if (!task || task.jobId || (task.controllerId || task.botAgentId) !== agent.id || !task.workerAgentId) {
          return {
            isError: true,
            text: `未找到任务 ${input.taskId} 或其尚未绑定 Worker Session`,
          };
        }
        if (!(await messages.permitsTask(agent.id, [task], input.messageId))) return invalidSource;
        await workerManager.checkSource(task);
        const decision = await decisionRouter.createQuestionDecision({
          botAgentId: agent.id,
          taskId: task.id,
          targetServerId: task.targetServerId,
          targetHostLabel: task.targetHostLabel,
          projectName: task.projectName,
          workerAgentId: task.workerAgentId,
          sourceType: input.sourceType,
          title: input.title,
          description: input.description,
          detailSummary: input.detailSummary,
          options: input.options,
          allowCustomReply: input.allowCustomReply ?? true,
        }, agent.id);
        await published();
        return {
          text: JSON.stringify(
            {
              ok: true,
              decisionId: decision.id,
              message: "已向对话流与右侧监控面板发送非阻塞决策卡片。",
            },
            null,
            2,
          ),
        };
      }).catch(error => ({isError:true, text:String(error.message ?? error)}));
    },
  });

  return [
    sendMessage,
    listMessages,
    manageMessage,
    listTargets,
    dispatchWorker,
    orchestratePlan,
    handoffWorker,
    startCommittee,
    committeeExchange,
    consultAdvisor,
    listTasks,
    updateTaskSteps,
    inspectWorker,
    sendToWorker,
    postDecision,
    ...createMemoryTools(eventStore, hostRegistry),
  ];
}
