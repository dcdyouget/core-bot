import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const CoreBotSettingsSchema = z.object({
  /** 共享事件日志与记忆同步目录；留空时默认使用 ~/.paseo/core-bot/data */
  dataDir: z.string().default(""),
  executionGrants: z.string().default(""),
  archivePolicy: z.enum(["off", "preview", "auto"]).default("preview"),
  archiveHours: z.number().int().min(24).max(8760).default(24),
  /** 兼容旧版主会话路径。新会话自动使用本机独立的后台工作区。 */
  botWorkspacePath: z.string().default(""),
  /** Core Bot 主对话默认 provider/model（例如 codex/gpt-5.4 或 antigravity/gemini-4-neon）；留空自动选择 */
  defaultBotProvider: z.string().default(""),
  /** Worker 子会话默认 provider/model；留空则优先跟随 Profile 或自动选择 */
  defaultWorkerProvider: z.string().default(""),
  /** 子任务默认工作区模式：默认直接在目标项目目录操作，也可切换为 worktree */
  workspaceMode: z.enum(["directory", "worktree"]).default("directory"),
  /** 未指定预设时的默认 Worker 预设 */
  defaultPresetId: z.string().default("implement"),
  /** Worker 完成或失败时发送 Paseo 系统通知 */
  autoNotifyOnFinish: z.boolean().default(true),
  /** 产生需要人工决策/审批的卡片时发送 Paseo 系统通知 */
  autoNotifyOnDecision: z.boolean().default(true),
});

export type CoreBotSettingsValues = z.infer<typeof CoreBotSettingsSchema>;

export const DEFAULT_CORE_BOT_SETTINGS: CoreBotSettingsValues = CoreBotSettingsSchema.parse({});

export const coreBotSettings = defineSettings({
  id: "core-bot",
  scope: "host",
  version: 1,
  schema: CoreBotSettingsSchema,
});
