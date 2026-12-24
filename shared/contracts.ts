import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const CORE_BOT_ROLE_KEY = "coreBot.role";
export const CORE_BOT_TASK_ID_KEY = "coreBot.taskId";
export const CORE_BOT_SCOPE_KEY = "coreBot.targetScope";
export const CORE_BOT_DECISION_TIMELINE_KIND = "core-bot-decision";
export const CORE_BOT_DECISION_TIMELINE_VERSION = 1;

export const HostInfoSchema = z.object({
  serverId: z.string(),
  label: z.string(),
  isLocal: z.boolean(),
  status: z.enum(["online", "offline", "connecting", "error", "disabled"]),
});
export type HostInfo = z.infer<typeof HostInfoSchema>;

export const HostProjectSchema = z.object({
  serverId: z.string(),
  hostLabel: z.string(),
  isLocal: z.boolean(),
  projectId: z.string(),
  projectName: z.string(),
  rootPath: z.string(),
  kind: z.enum(["git", "non_git", "directory"]),
});
export type HostProject = z.infer<typeof HostProjectSchema>;

export const ProviderOptionSchema = z.object({
  id: z.string(),
  provider: z.string(),
  model: z.string(),
  label: z.string(),
});
export type ProviderOption = z.infer<typeof ProviderOptionSchema>;

export const AgentProfileSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().optional(),
  notes: z.string().optional(),
});
export type AgentProfileSummary = z.infer<typeof AgentProfileSummarySchema>;

export const TaskStepStatusSchema = z.enum(["pending", "in_progress", "completed", "failed"]);
export type TaskStepStatus = z.infer<typeof TaskStepStatusSchema>;

export const TaskStepSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: TaskStepStatusSchema,
  detail: z.string().optional(),
  updatedAt: z.string(),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

export const TaskStatusSchema = z.enum([
  "queued",
  "running",
  "waiting_decision",
  "completed",
  "failed",
  "canceled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  mandate: z.string(),
  presetId: z.string(),
  profileId: z.string().optional(),
  /** Phase 2 extension hook: direct worker today, project-bot in future */
  executionTargetKind: z.enum(["worker", "project_bot"]).default("worker"),
  targetServerId: z.string(),
  targetHostLabel: z.string(),
  projectId: z.string().optional(),
  projectName: z.string(),
  projectPath: z.string(),
  workspaceId: z.string().optional(),
  workspaceMode: z.enum(["directory", "worktree"]),
  workerAgentId: z.string().optional(),
  workerStatus: z.string().optional(),
  status: TaskStatusSchema,
  steps: z.array(TaskStepSchema),
  summary: z.string().optional(),
  lastError: z.string().optional(),
  originServerId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

export const DecisionOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  behavior: z.enum(["allow", "deny"]).optional(),
  variant: z.enum(["primary", "secondary", "danger"]).optional(),
  payload: z.string().optional(),
});
export type DecisionOption = z.infer<typeof DecisionOptionSchema>;

export const DecisionResolutionSchema = z.object({
  optionId: z.string().optional(),
  optionLabel: z.string().optional(),
  customText: z.string().optional(),
  resolvedByServerId: z.string(),
  resolvedAt: z.string(),
});
export type DecisionResolution = z.infer<typeof DecisionResolutionSchema>;

export const DecisionRecordSchema = z.object({
  id: z.string(),
  taskId: z.string().optional(),
  sourceType: z.enum(["permission", "question", "review"]),
  targetServerId: z.string(),
  targetHostLabel: z.string(),
  projectName: z.string(),
  workerAgentId: z.string(),
  permissionRequestId: z.string().optional(),
  title: z.string(),
  description: z.string(),
  detailSummary: z.string().optional(),
  options: z.array(DecisionOptionSchema),
  allowCustomReply: z.boolean().default(true),
  status: z.enum(["pending", "resolved", "dismissed"]),
  resolution: DecisionResolutionSchema.optional(),
  originServerId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;

export const DecisionTimelineDataSchema = z.object({
  decisionId: z.string(),
  taskId: z.string().optional(),
  sourceType: z.enum(["permission", "question", "review"]),
  targetServerId: z.string(),
  targetHostLabel: z.string(),
  projectName: z.string(),
  workerAgentId: z.string(),
  title: z.string(),
  description: z.string(),
  detailSummary: z.string().optional(),
  options: z.array(DecisionOptionSchema),
  allowCustomReply: z.boolean(),
  status: z.enum(["pending", "resolved", "dismissed"]),
  resolution: DecisionResolutionSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DecisionTimelineData = z.infer<typeof DecisionTimelineDataSchema>;

export const MemoryEntrySchema = z.object({
  id: z.string(),
  originServerId: z.string(),
  scope: z.enum(["global", "project"]),
  projectName: z.string().optional(),
  content: z.string(),
  createdAt: z.string(),
});
export type MemoryEntry = z.infer<typeof MemoryEntrySchema>;

export const ConversationDigestSchema = z.object({
  id: z.string(),
  originServerId: z.string(),
  hostLabel: z.string(),
  summary: z.string(),
  createdAt: z.string(),
});
export type ConversationDigest = z.infer<typeof ConversationDigestSchema>;

export const SyncInfoSchema = z.object({
  dataDir: z.string(),
  botWorkspacePath: z.string(),
  eventFiles: z.array(z.string()),
  totalEvents: z.number(),
  lastMergedAt: z.string(),
});
export type SyncInfo = z.infer<typeof SyncInfoSchema>;

export const MonitorSnapshotSchema = z.object({
  selfServerId: z.string(),
  selfHostLabel: z.string(),
  botAgentId: z.string().nullable(),
  botWorkspaceId: z.string().nullable(),
  botProvider: z.string().nullable(),
  botStatus: z.string().nullable(),
  botInitError: z.string().nullable(),
  hosts: z.array(HostInfoSchema),
  projects: z.array(HostProjectSchema),
  availableProviders: z.array(ProviderOptionSchema),
  agentProfiles: z.array(AgentProfileSummarySchema),
  tasks: z.array(TaskRecordSchema),
  decisions: z.array(DecisionRecordSchema),
  memories: z.array(MemoryEntrySchema),
  digests: z.array(ConversationDigestSchema),
  syncInfo: SyncInfoSchema,
});
export type MonitorSnapshot = z.infer<typeof MonitorSnapshotSchema>;

export const TargetScopeSchema = z.object({
  serverId: z.string().optional(),
  hostLabel: z.string().optional(),
  projectId: z.string().optional(),
  projectName: z.string().optional(),
  projectPath: z.string().optional(),
});
export type TargetScope = z.infer<typeof TargetScopeSchema>;

// RPC contracts
export const getBootstrapRpc = defineRpc({
  name: "core-bot.bootstrap",
  input: z.object({
    ensureBot: z.boolean().optional(),
  }),
  output: MonitorSnapshotSchema,
});

export const resetBotSessionRpc = defineRpc({
  name: "core-bot.reset-session",
  input: z.object({
    provider: z.string().optional(),
  }),
  output: MonitorSnapshotSchema,
});

export const resolveDecisionRpc = defineRpc({
  name: "core-bot.resolve-decision",
  input: z.object({
    decisionId: z.string(),
    optionId: z.string().optional(),
    customText: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    decision: DecisionRecordSchema.optional(),
    error: z.string().optional(),
  }),
});

export const workerFollowupRpc = defineRpc({
  name: "core-bot.worker-followup",
  input: z.object({
    taskId: z.string(),
    message: z.string().optional(),
    action: z.enum(["send", "cancel", "archive"]).default("send"),
  }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().optional(),
  }),
});

export const refreshStateRpc = defineRpc({
  name: "core-bot.refresh",
  input: z.object({}),
  output: MonitorSnapshotSchema,
});

export const listTargetsRpc = defineRpc({
  name: "core-bot.list-targets",
  input: z.object({}),
  output: z.object({
    hosts: z.array(HostInfoSchema),
    projects: z.array(HostProjectSchema),
  }),
});

export const monitorSubscription = defineSubscription({
  name: "core-bot.monitor.stream",
  input: z.object({}),
  event: MonitorSnapshotSchema,
});
