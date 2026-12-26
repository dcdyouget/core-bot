import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { ComposerOptionsSchema } from "./attachments";

export const BOT_WORKSPACE_TITLE = "Core Bot Workspace";
export const CORE_BOT_ROLE_KEY = "coreBot.role";
export const CORE_BOT_TASK_ID_KEY = "coreBot.taskId";
export const CORE_BOT_SCOPE_KEY = "coreBot.targetScope";
export const CORE_BOT_DECISION_TIMELINE_KIND = "core-bot-decision";
export const CORE_BOT_DECISION_TIMELINE_VERSION = 1;

// A saved host may not have a routing ID until its first successful handshake.
// Keep such registrations out of the selectable target list.
export const HostCoverageSchema = z.object({
  searched: z.array(z.string()),
  unavailable: z.array(z.object({ label: z.string(), serverId: z.string().optional(), reason: z.string() })),
  note: z.string().optional(),
});
export type HostCoverage = z.infer<typeof HostCoverageSchema>;

export const HostInfoSchema = z.object({
  serverId: z.string(),
  label: z.string(),
  platform: z.string().optional(),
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

export { ComposerOptionsSchema };
export type ComposerOptions = z.infer<typeof ComposerOptionsSchema>;

export const ProviderOptionSchema = z.object({
  isDefault: z.boolean().optional(),
  id: z.string(),
  provider: z.string(),
  model: z.string(),
  label: z.string(),
  thinkingOptions: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  defaultThinkingOptionId: z.string().optional(),
  fastModeSupported: z.boolean().optional(),
  contextWindowMaxTokens: z.number().int().positive().optional(),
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

export const TaskStepStatusSchema = z.enum([
  "pending",
  "in_progress",
  "completed",
  "failed",
  "skipped",
  "unverified",
]);
export type TaskStepStatus = z.infer<typeof TaskStepStatusSchema>;

export const TaskStepSchema = z.object({
  id: z.string(),
  title: z.string(),
  source: z.enum(["template", "todo", "requested"]).optional(),
  status: TaskStepStatusSchema,
  detail: z.string().optional(),
  updatedAt: z.string(),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

export const TaskStatusSchema = z.enum([
  "queued",
  "running",
  "waiting_decision",
  "paused_model",
  "blocked",
  "completed",
  "failed",
  "canceled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskOrchestrationKindSchema = z.enum(["standard", "handoff", "committee_member", "advisor"]);
export type TaskOrchestrationKind = z.infer<typeof TaskOrchestrationKindSchema>;

export const TaskKindSchema = z.enum([
  "code",
  "bugfix",
  "deep_analysis",
  "review",
  "docs",
  "fast",
  "committee",
  "advisor",
]);
export type TaskKind = z.infer<typeof TaskKindSchema>;

export const PendingDispatchSpecSchema = z.object({
  composer: ComposerOptionsSchema.optional(),
  hostQuery: z.string().optional(),
  projectId: z.string().optional(),
  projectQuery: z.string().optional(),
  projectPath: z.string().optional(),
  presetId: z.string().optional(),
  profileId: z.string().optional(),
  provider: z.string().optional(),
  taskKind: TaskKindSchema.optional(),
  autoSelectModel: z.boolean().optional(),
  avoidProviderFamilies: z.array(z.string()).optional(),
  avoidModels: z.array(z.string()).optional(),
  workspaceMode: z.enum(["directory", "worktree"]).optional(),
  branchName: z.string().optional(),
  initialSteps: z.array(z.string()).optional(),
  includeUpstreamSummaries: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  titlePrefix: z.string().optional(),
  promptOverride: z.string().optional(),
  privatePrompt: z.boolean().optional(),
});
export type PendingDispatchSpec = z.infer<typeof PendingDispatchSpecSchema>;

export const PauseSchema = z.object({
  id: z.string(),
  reason: z.string(),
  provider: z.string(),
  at: z.string(),
  stage: z.enum(["launch", "turn", "send", "resume", "permission", "connection"]),
  messageId: z.string().optional(),
  turnId: z.string().optional(),
  pending: z.boolean().optional(),
  resumeDelivery: z.enum(["sending", "accepted", "queued"]).optional(),
  resumeStarted: z.number().optional(),
  launchReceiptAgentId: z.string().optional(),
  resumeReceiptRequired: z.boolean().optional(),
  resumeFirstStarted: z.number().optional(),
  resumeProvider: z.string().optional(),
});
export type ModelPause = z.infer<typeof PauseSchema>;

const RunResultSchema = z.object({
  runId: z.string(),
  sourceMessageId: z.string().optional(),
  status: z.enum(["completed", "failed", "canceled"]),
  at: z.string(),
  provider: z.string().optional(),
  summary: z.string().optional(),
  lastError: z.string().optional(),
  turnId: z.string().optional(),
  wakeSentAt: z.string().optional(),
  deliveredAt: z.string().optional(),
});
export type RunResult = z.infer<typeof RunResultSchema>;
export const TaskRecordSchema = z.object({
  jobId: z.string().optional(),
  modeCeiling: z.string().optional(),
  runOrigins: z.record(z.string(), z.object({
    originServerId: z.string(), publisher: z.enum(["origin", "executor"]), sourceText: z.string(),
  })).optional(),
  execution: z.object({
    originServerId: z.string(), originAgentId: z.string(), publisher: z.enum(["origin", "executor"]),
    sourceText: z.string(), fingerprint: z.string(), acceptedAt: z.number(),
  }).optional(),
  legacyRecovery: z.boolean().optional(),
  runId: z.string().optional(),
  runSourceMessageId: z.string().optional(),
  attempt: z.number().optional(),
  turnId: z.string().optional(),
  requestId: z.string().optional(),
  ignoredTurns: z.array(z.string()).optional(),
  results: z.array(RunResultSchema).optional(),
  dependencyRuns: z.record(z.string(), z.string()).optional(),
  parentRunId: z.string().optional(),
  pause: PauseSchema.nullish(),
  lifetime: z.enum(["standard", "temporary", "persistent"]).optional(),
  ownerGroup: z.string().optional(),
  controllerId: z.string().optional(),
  workerArchivedAt: z.string().optional(),
  autoArchived: z.boolean().optional(),
  quotaQueryError: z.string().optional(),
  notificationError: z.string().optional(),
  subscriptionSeq: z.number().optional(),
  launchKey: z.string().optional(),
  promptKey: z.string().optional(),
  id: z.string(),
  title: z.string(),
  mandate: z.string(),
  botAgentId: z.string().optional(),
  /** Local user message that initiated this task, independent of its completion turn. */
  sourceMessageId: z.string().optional(),
  presetId: z.string(),
  profileId: z.string().optional(),
  provider: z.string().optional(),
  modelSelectionReason: z.string().optional(),
  notificationMode: z.enum(["native_subscription", "plugin_watcher"]).optional(),
  nativeSubscribed: z.boolean().optional(),
  dependsOn: z.array(z.string()).optional(),
  dependencyFailurePolicy: z.enum(["fail_fast", "continue"]).optional(),
  orchestrationKind: TaskOrchestrationKindSchema.optional(),
  orchestrationGroupId: z.string().optional(),
  parentTaskId: z.string().optional(),
  readOnly: z.boolean().optional(),
  pendingDispatch: PendingDispatchSpecSchema.optional(),
  /** Phase 2 extension hook: direct worker today, project-bot in future */
  executionTargetKind: z.enum(["worker", "project_bot"]).default("worker"),
  targetServerId: z.string(),
  targetHostLabel: z.string(),
  projectId: z.string().optional(),
  projectName: z.string(),
  projectPath: z.string(),
  workspaceId: z.string().optional(),
  workspaceDirectory: z.string().optional(),
  workspaceMode: z.enum(["directory", "worktree"]),
  workerAgentId: z.string().optional(),
  workerStatus: z.string().optional(),
  status: TaskStatusSchema,
  steps: z.array(TaskStepSchema),
  summary: z.string().optional(),
  lastError: z.string().optional(),
  originServerId: z.string(),
  createdAt: z.string(),
  archiveIdleSince: z.union([z.literal("busy"), z.string().datetime()]).optional(),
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
  runId: z.string().optional(),
  attempt: z.number().optional(),
  id: z.string(),
  taskId: z.string().optional(),
  botAgentId: z.string().optional(),
  sourceType: z.enum(["permission", "question", "review"]),
  targetServerId: z.string(),
  targetHostLabel: z.string(),
  projectName: z.string(),
  workerAgentId: z.string(),
  permissionRequestId: z.string().optional(),
  requestFingerprint: z.string().optional(),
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

const memoryProject = {
  targetServerId: z.string().optional(),
  projectId: z.string().optional(),
};
export const MemoryEntrySchema = z.object({
  ...memoryProject,
  topic: z.string().optional(),
  revision: z.string().optional(),
  id: z.string(),
  originServerId: z.string(),
  scope: z.enum(["global", "project"]),
  projectName: z.string().optional(),
  content: z.string(),
  createdAt: z.string(),
});
export type MemoryEntry = z.infer<typeof MemoryEntrySchema>;

export const ConversationDigestSchema = z.object({
  ...memoryProject,
  projectName: z.string().optional(),
  id: z.string(),
  originServerId: z.string(),
  hostLabel: z.string(),
  summary: z.string(),
  createdAt: z.string(),
});
export type ConversationDigest = z.infer<typeof ConversationDigestSchema>;

export const SyncInfoSchema = z.object({
  memoryVersion: z.number().optional(),
  memoryPeers: z.array(z.object({ serverId: z.string(), lastExchange: z.string().nullable() })).optional(),
  dataDir: z.string(),
  botWorkspacePath: z.string(),
  eventFiles: z.array(z.string()),
  totalEvents: z.number(),
  lastMergedAt: z.string(),
});
export type SyncInfo = z.infer<typeof SyncInfoSchema>;

// A message can link to a worker without exporting its mandate, path or decisions.
export const WorkerLinkSchema = TaskRecordSchema.pick({
  projectId: true,
  botAgentId: true,
  ownerGroup: true,
  id: true,
  title: true,
  projectName: true,
  targetHostLabel: true,
  targetServerId: true,
  workspaceId: true,
  workerAgentId: true,
}).extend({ originServerId: z.string().optional() });
export type WorkerLink = z.infer<typeof WorkerLinkSchema>;

export const IdentitySchema = z.object({
  deviceId: z.string().regex(/^[\w-]{1,128}$/),
  timeId: z.string().regex(/^\d{8}T\d{6}\.\d{3}Z\+\d{4}$/),
  deviceSeq: z.number().int().positive().safe(),
});
export type MessageIdentity = z.infer<typeof IdentitySchema>;
export const ChatMessageSchema = z.object({
  identity: IdentitySchema.optional(),
  messageId: z.string().optional(),
  changeSeq: z.number().int().positive().safe().optional(),
  clientMessageId: z.string().optional(),
  projectId: z.string().optional(),
  targetServerId: z.string().optional(),
  executionRef: z.string().uuid().optional(),
  workerLink: WorkerLinkSchema.optional(),
  originLabel: z.string().optional(),
  id: z.string(),
  role: z.enum(["user", "bot", "notice"]),
  text: z.string(),
  createdAt: z.string(),
  editedAt: z.string().optional(),
  resultFallback: z.boolean().optional(),
  consensusRuns: z.array(z.object({ taskId: z.string(), runId: z.string() })).optional(),
  taskId: z.string().optional(),
  target: z.string().optional(),
  replyToMessageId: z.string().optional(),
  quotedText: z.string().optional(),
  quotedRole: z.enum(["user", "bot"]).optional(),
  quotedEditedAt: z.string().optional(),
  jobId: z.string().optional(),
  waitReason: z.string().optional(),
  delivery: z.enum(["sent", "queued", "processing", "answered", "paused", "stopped"]).optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const LiveSessionSchema = WorkerLinkSchema.extend({
  projectId: z.string(),
  workspaceId: z.string(),
  workerAgentId: z.string(),
  native: z.boolean(),
  step: z.string().optional(),
});
export type LiveSession = z.infer<typeof LiveSessionSchema>;
export const LastChatUsageSchema = z.object({
  provider: z.string().min(1),
  tokens: z.number().int().nonnegative(),
  maxTokens: z.number().int().positive(),
});
export const MonitorSnapshotSchema = z.object({
  selfServerId: z.string(),
  selfHostLabel: z.string(),
  botAgentId: z.string().nullable(),
  botWorkspaceId: z.string().nullable(),
  botProvider: z.string().nullable(),
  botStatus: z.string().nullable(),
  projectMode: z.enum(["auto","auto-review"]).optional(),
  projectBlockedReason: z.string().optional(),
  lastChatUsage: LastChatUsageSchema.optional(),
  historyReadOnly: z.boolean().optional(),
  botWorking: z.boolean(),
  activity: z.object({
    sessions: z.array(LiveSessionSchema),
    decisions: z.array(z.string()),
    recoveries: z.array(z.string()),
    primary: z.boolean(),
    questions: z.array(z.object({
      id: z.string(), text: z.string(), prompt: z.string(), remote: z.boolean().optional(),
      choices: z.array(z.object({ taskId: z.string(), label: z.string() })),
    })).optional(),
  }).optional(),
  botPause: PauseSchema.nullish(),
  archiveCandidates: z.array(z.string()).optional(),
  botInitError: z.string().nullable(),
  messageRevision: z.string(),
  messages: z.array(ChatMessageSchema),
  hasEarlierMessages: z.boolean(),
  hosts: z.array(HostInfoSchema),
  coverage: HostCoverageSchema.optional(),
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

export const recoveryRpc = defineRpc({
  name: "core-bot.recovery",
  input: z.object({
    agentId: z.string().min(1),
    taskId: z.string().optional(),
    pauseId: z.string().optional(),
    receiptToken: z.string().optional(),
    confirmRetry: z.boolean().optional(),
    confirmArchivedAt: z.string().min(1).optional(),
    action: z.enum([
      "list",
      "receipt",
      "resume",
      "adopt",
      "temporary",
      "keep",
      "snapshot",
      "opened",
      "legacy",
    ]),
    provider: z.string().optional(),
  }),
  output: z.object({
    retryReceipt: z
      .object({
        token: z.string(),
        pauseId: z.string(),
        requestId: z.string(),
        provider: z.string(),
        started: z.number(),
      })
      .optional(),
    models: z.array(ProviderOptionSchema).optional(),
    notice: z.string().optional(),
    archivedAt: z.string().optional(),
  }),
});

export const searchMessagesRpc = defineRpc({
  name: "core-bot.search-messages",
  input: z.object({ agentId: z.string().min(1), query: z.string().max(256) }),
  output: z.array(
    ChatMessageSchema.pick({ id: true, role: true, createdAt: true, target: true }).extend({
      preview: z.string(),
    }),
  ),
});

export const previousMessagesRpc = defineRpc({
  name: "core-bot.previous-messages",
  input: z.object({ agentId: z.string().min(1), before: z.string().min(1) }),
  output: z.object({ messages: z.array(ChatMessageSchema), hasEarlierMessages: z.boolean() }),
});

// Check the existing binding before mounting the host's own sender. This
// must never create or switch a workspace as a side effect of dictation.

export const clarifyMessageRpc = defineRpc({
  name: "core-bot.clarify-message",
  input: z.object({ agentId: z.string().min(1), id: z.string().min(1), taskId: z.string().optional() }),
  output: z.object({ ok: z.boolean() }),
});

const preferenceRef = { id: z.string().min(1), revision: z.string().min(1), confirm: z.literal(true) };
export const ManageMemorySchema = z
  .object({
    agentId: z.string().min(1),
    serverId: z.string().min(1).optional(),
    projectId: z.string().min(1).optional(),
  })
  .and(
    z.discriminatedUnion("op", [
      z.object({ op: z.literal("search"), query: z.string().max(256) }),
      z.object({ op: z.literal("edit"), ...preferenceRef, content: z.string().trim().min(1).max(500) }),
      z.object({ op: z.literal("forget"), ...preferenceRef }),
    ]),
  );
export type ManageMemoryInput = z.infer<typeof ManageMemorySchema>;
export const manageMemoryRpc = defineRpc({
  name: "core-bot.manage-memory",
  input: ManageMemorySchema,
  output: z.array(MemoryEntrySchema),
});

export const UserToolSchema = z.enum([
  "corebot_save_memory",
  "corebot_dispatch_worker",
  "corebot_orchestrate_plan",
  "corebot_consult_advisor",
  "corebot_start_committee",
]);
export type UserTool = z.infer<typeof UserToolSchema>;
const RemoteModelChoiceSchema = z.object({
  kind: z.literal("remote-model"),
  clientMessageId: z.string().uuid(),
  serverId: z.string().min(1),
  provider: z.string().max(256),
  models: z.array(z.string().max(256)).min(1),
});
export type RemoteModelChoice = z.infer<typeof RemoteModelChoiceSchema>;
const NotDispatchedSchema = z.strictObject({
  kind: z.literal("not-dispatched"),
  clientMessageId: z.string().uuid(),
  reason: z.string().min(1).max(240),
});
export type NotDispatched = z.infer<typeof NotDispatchedSchema>;
export const sendMessageRpc = defineRpc({
  name: "core-bot.send-message",
  input: z.strictObject({
    agentId: z.string().min(1),
    text: z.string().trim().min(1).max(32000),
    clientMessageId: z.string().uuid(),
    provider: z.string().min(1).max(256).optional(),
    composer: ComposerOptionsSchema.optional(),
    mode: z.enum(["chat", "auto", "auto-review"]).optional(),
    tool: UserToolSchema.optional(),
    expectedRoot: z.string().min(1).optional(),
    replyToMessageId: z.string().min(1).optional(),
    quotedText: z.string().min(1).max(32000).optional(),
    quotedEditedAt: z.string().optional(),
    serverId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  output: z.union([
    z.object({ messageId: z.string(), message: ChatMessageSchema.optional() }),
    RemoteModelChoiceSchema,
    NotDispatchedSchema,
  ]),
});

export const listSessionsRpc = defineRpc({
  name: "core-bot.sessions",
  input: z.object({}),
  output: z.array(
    z.object({
      id: z.string(),
      provider: z.string(),
      updatedAt: z.string(),
      preview: z.string(),
      projectName: z.string().optional(),
      lastBotAt: z.string().optional(),
    }),
  ),
});

export const selectSessionRpc = defineRpc({
  name: "core-bot.select-session",
  input: z.object({ agentId: z.string().min(1) }),
  output: MonitorSnapshotSchema,
});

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
  input: z.object({ localOnly: z.boolean().optional() }),
  output: z.object({
    hosts: z.array(HostInfoSchema),
    coverage: HostCoverageSchema.optional(),
    projects: z.array(HostProjectSchema),
  }),
});

export const monitorSubscription = defineSubscription({
  name: "core-bot.monitor.stream",
  input: z.object({ passive: z.boolean().optional() }),
  event: MonitorSnapshotSchema,
});
