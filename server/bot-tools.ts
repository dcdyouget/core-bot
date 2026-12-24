import crypto from "node:crypto";
import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import { CORE_BOT_SCOPE_KEY, type TargetScope } from "../shared/contracts";
import { BUILTIN_WORKER_PRESETS } from "../shared/presets";
import type { DecisionRouter } from "./decision-router";
import type { CoreBotEventStore } from "./event-store";
import type { HostRegistry } from "./host-registry";
import type { WorkerManager } from "./worker-manager";

export function createCoreBotTools(deps: {
  hostRegistry: HostRegistry;
  eventStore: CoreBotEventStore;
  workerManager: WorkerManager;
  decisionRouter: DecisionRouter;
}): AgentToolDefinition[] {
  const { hostRegistry, eventStore, workerManager, decisionRouter } = deps;

  const listTargets = defineAgentTool({
    name: "corebot_list_targets",
    title: "列出跨主机项目与配置",
    description:
      "刷新并列出当前所有已连接主机、各主机下的项目、可用 Provider、Paseo Profiles 与内置 Worker 预设。",
    input: z.object({
      refresh: z.boolean().optional().describe("是否强制重新拉取所有主机项目列表"),
    }),
    async execute(input) {
      if (input.refresh) {
        await hostRegistry.refreshAll();
      }
      return {
        text: JSON.stringify(
          {
            self: hostRegistry.getSelf(),
            hosts: hostRegistry.getHosts(),
            projects: hostRegistry.getProjects(),
            profiles: hostRegistry.getAgentProfiles(),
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
      "在目标主机与目标项目下创建/复用 Workspace 并启动 Worker Session 执行任务，同时纳入 Core Bot 持续追踪。",
    input: z.object({
      title: z.string().describe("简短任务标题"),
      mandate: z.string().describe("清晰的任务目标、背景与约束边界（Mandate）"),
      hostQuery: z.string().optional().describe("目标主机名称或 serverId（可省略，支持自动解析）"),
      projectQuery: z.string().optional().describe("目标项目名称或关键词（可省略，支持自动解析）"),
      projectPath: z.string().optional().describe("目标项目绝对路径（可选，未注册项目时必填）"),
      presetId: z
        .enum(["implement", "bugfix", "investigate", "review"])
        .optional()
        .describe("内置 Worker 预设"),
      profileId: z.string().optional().describe("Paseo Agent Profile ID 或名称（可选）"),
      provider: z.string().optional().describe("显式指定 provider/model（可选）"),
      workspaceMode: z
        .enum(["directory", "worktree"])
        .optional()
        .describe("工作区模式：默认遵循用户设置（通常为 directory）"),
      branchName: z.string().optional().describe("仅在 worktree 模式下可选指定分支名"),
      initialSteps: z.array(z.string()).optional().describe("2-6 个清晰的任务阶段步骤"),
    }),
    async execute(input, context) {
      const scopeHint = (context.agent.metadata?.[CORE_BOT_SCOPE_KEY] ?? null) as TargetScope | null;
      const res = await workerManager.dispatchWorker({
        ...input,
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
            projectName: res.task.projectName,
            projectPath: res.task.projectPath,
            workspaceMode: res.task.workspaceMode,
            workspaceId: res.task.workspaceId,
            workerAgentId: res.task.workerAgentId,
            status: res.task.status,
            steps: res.task.steps,
          },
          null,
          2,
        ),
      };
    },
  });

  const listTasks = defineAgentTool({
    name: "corebot_list_tasks",
    title: "查看追踪中的任务",
    description: "查看 Core Bot 当前追踪的所有任务、步骤进度及待决策状态。",
    input: z.object({
      status: z
        .enum(["all", "active", "completed", "failed"])
        .optional()
        .describe("筛选任务状态，默认 all"),
    }),
    async execute(input) {
      const projection = eventStore.getProjection();
      let tasks = projection.tasks;
      if (input.status === "active") {
        tasks = tasks.filter(
          (t) => t.status === "running" || t.status === "waiting_decision" || t.status === "queued",
        );
      } else if (input.status === "completed") {
        tasks = tasks.filter((t) => t.status === "completed");
      } else if (input.status === "failed") {
        tasks = tasks.filter((t) => t.status === "failed");
      }
      return {
        text: JSON.stringify(
          {
            tasks: tasks.slice(0, 30),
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
      taskId: z.string(),
      stepId: z.string().optional().describe("单个步骤 ID（用于局部更新）"),
      stepTitle: z.string().optional().describe("步骤标题"),
      stepStatus: z.enum(["pending", "in_progress", "completed", "failed"]).optional(),
      stepDetail: z.string().optional(),
      summary: z.string().optional().describe("可选更新任务摘要"),
    }),
    async execute(input) {
      const existing = eventStore.getTask(input.taskId);
      if (!existing) {
        return { isError: true, text: `未找到任务 ${input.taskId}` };
      }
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
    description: "实时查询某个任务对应远端/本地 Worker 的运行状态、待审批数量与最新回复摘要。",
    input: z.object({
      taskId: z.string(),
    }),
    async execute(input) {
      const res = await workerManager.inspectWorker(input.taskId);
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
      action: z.enum(["send", "cancel", "archive"]).default("send"),
      message: z.string().optional().describe("action 为 send 时要发送的内容"),
    }),
    async execute(input) {
      const res = await workerManager.followupWorker(input);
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
    async execute(input) {
      const task = eventStore.getTask(input.taskId);
      if (!task || !task.workerAgentId) {
        return {
          isError: true,
          text: `未找到任务 ${input.taskId} 或其尚未绑定 Worker Session`,
        };
      }
      const decision = await decisionRouter.createQuestionDecision({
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
      });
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
    },
  });

  const saveMemory = defineAgentTool({
    name: "corebot_save_memory",
    title: "保存跨主机共享记忆",
    description: "将用户偏好、项目规范或长期约定写入按主机分片的同步事件日志，供所有主机共享。",
    input: z.object({
      scope: z.enum(["global", "project"]).default("global"),
      projectName: z.string().optional(),
      content: z.string().min(1),
    }),
    async execute(input) {
      const self = hostRegistry.getSelf();
      const entry = await eventStore.addMemory({
        id: `mem_${self.serverId}_${crypto.randomBytes(4).toString("hex")}`,
        originServerId: self.serverId,
        scope: input.scope,
        projectName: input.projectName,
        content: input.content.trim(),
        createdAt: new Date().toISOString(),
      });
      return { text: JSON.stringify({ ok: true, entry }, null, 2) };
    },
  });

  const saveDigest = defineAgentTool({
    name: "corebot_save_digest",
    title: "保存跨主机对话阶段摘要",
    description: "沉淀本阶段对话的关键结论，便于用户在其他主机打开 Core Bot 时无缝衔接上下文。",
    input: z.object({
      summary: z.string().min(1),
    }),
    async execute(input) {
      const self = hostRegistry.getSelf();
      const digest = await eventStore.addDigest({
        id: `dig_${self.serverId}_${crypto.randomBytes(4).toString("hex")}`,
        originServerId: self.serverId,
        hostLabel: self.label,
        summary: input.summary.trim(),
        createdAt: new Date().toISOString(),
      });
      return { text: JSON.stringify({ ok: true, digest }, null, 2) };
    },
  });

  return [
    listTargets,
    dispatchWorker,
    listTasks,
    updateTaskSteps,
    inspectWorker,
    sendToWorker,
    postDecision,
    saveMemory,
    saveDigest,
  ];
}
