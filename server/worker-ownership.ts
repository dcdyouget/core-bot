import { requestsReadOnly } from "../shared/intent";
export { requestsReadOnly };
import { CORE_BOT_ROLE_KEY, CORE_BOT_TASK_ID_KEY, type TaskRecord } from "../shared/contracts";
import type { PaseoAgent, PaseoApi } from "./paseo-types";
import { permittedMode } from "./restricted-mode";

export const readOnlyUnavailable = "未能核实只读工具的写入隔离，已停止自动启动。请在可核验的只读环境中处理。";

export function requiresReadOnly(task: TaskRecord) {
  const spec = task.pendingDispatch;
  return !!(task.readOnly || spec?.readOnly ||
    task.orchestrationKind === "advisor" || task.orchestrationKind === "committee_member" ||
    ["review", "investigate"].includes(task.presetId) ||
    ["review", "investigate"].includes(spec?.presetId ?? "") ||
    ["review", "advisor", "committee"].includes(spec?.taskKind ?? "") ||
    requestsReadOnly(task.mandate));
}

type Identity = Pick<PaseoAgent, "id" | "metadata"> & {
  workspaceId?: string | null;
  labels?: Readonly<Record<string, string>> | null;
  parentAgentId?: string | null;
};

// A synchronized journal entry, a project, a title or a parent alone is never
// authority to control an agent. Older Core Bot workers already have both tags.
export function matchesWorker(task: TaskRecord, agent: Identity, origin: string, target: string) {
  const parent = agent.parentAgentId ?? agent.labels?.["paseo.parent-agent-id"];
  const parentServer = agent.labels?.["paseo.parent-server-id"];
  return (
    task.originServerId === origin &&
    task.targetServerId === target &&
    !!task.workerAgentId &&
    agent.id === task.workerAgentId &&
    !!task.workspaceId &&
    task.workspaceId === agent.workspaceId &&
    agent.metadata?.[CORE_BOT_ROLE_KEY] === "worker" &&
    agent.metadata?.[CORE_BOT_TASK_ID_KEY] === task.id &&
    !!task.botAgentId &&
    parent === task.botAgentId &&
    (!agent.labels?.["paseo.parent-agent-id"] || agent.labels["paseo.parent-agent-id"] === parent) &&
    (parentServer === origin || (!parentServer && origin === target && !!agent.parentAgentId)) &&
    (!task.ownerGroup ||
      (!agent.labels && !!agent.parentAgentId && origin === target) ||
      (agent.labels?.["core-bot.owner"] === task.ownerGroup &&
        task.ownerGroup === "core-bot-" + task.botAgentId &&
        parentServer === origin))
  );
}

export class RestrictedModeError extends Error {
  constructor() {
    super("无法核验受限权限，请核对目标机器的权限模式");
  }
}
// A provider can redefine or remove a named mode. Verify the advertised
// permission tier at creation and again before controlling an existing job.
export async function restrictedWorkerMode(api: PaseoApi, task: TaskRecord, provider: string) {
  const mode = task.modeCeiling;
  if (provider !== "codex" || (mode !== "auto" && mode !== "auto-review"))
    throw new RestrictedModeError();
  if (!await permittedMode(api, mode, task.projectPath))
    throw new RestrictedModeError();
  return mode;
}

export async function verifiedWorker(
  api: PaseoApi,
  task: TaskRecord,
  origin: string,
  purpose: "live" | "inspect_archive" | "stop_or_deny" = "live",
) {
  if (!task.workerAgentId || task.originServerId !== origin) throw new Error("该子会话不属于本机 Core Bot");
  if (origin !== task.targetServerId && (await api.hosts.list()).self.serverId !== task.targetServerId)
    throw new Error("目标主机身份不符");
  const ref = api.agents.ref(task.workerAgentId);
  const agent = (await ref.refresh())?.agent;
  if (!agent || !matchesWorker(task, agent, origin, task.targetServerId))
    throw new Error("无法确认子会话归属，已停止操作");
  if (agent.archivedAt && purpose !== "inspect_archive") throw new Error("子会话已归档");
  if (task.jobId) {
    // Stopping or refusing a pending request cannot grant a new capability.
    // Keep the agent, workspace, project and parent bindings below intact.
    if (purpose !== "stop_or_deny") {
      if (!task.modeCeiling || agent.currentModeId !== task.modeCeiling ||
          agent.provider !== task.provider?.split("/")[0]) throw Error("执行权限已变化");
      await restrictedWorkerMode(api, task, agent.provider);
    }
    const { projects } = await api.projects.list();
    if (!projects.some(p => p.projectId === task.projectId && p.projectRootPath === task.projectPath))
      throw Error("项目授权已变化");
    let cursor: string | undefined;
    let found = false;
    do {
      const page = await api.workspaces.list({ filter: { projectId: task.projectId }, page: { limit: 100, cursor } });
      found = page.entries.some(w => w.id === task.workspaceId && w.projectId === task.projectId &&
        !w.internal && !w.background && !w.archivingAt &&
        (!task.workspaceDirectory || task.workspaceDirectory === w.workspaceDirectory) &&
        (task.workspaceMode === "worktree"
          ? w.workspaceKind === "worktree" : w.workspaceDirectory === task.projectPath) &&
        (!agent.cwd || agent.cwd === w.workspaceDirectory));
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (!found && cursor);
    if (!found) throw Error("执行工作区已变化");
  }
  return { ref, agent };
}

// Resolve on the machine that will run the first prompt. A profile can point
// at a different provider and its mode may require interactive approvals.
export async function resolveWorkerMode(
  api: PaseoApi,
  providerSpec: string,
  cwd: string,
  main: Pick<PaseoAgent, "provider" | "currentModeId">,
) {
  const [provider] = providerSpec.split("/", 1);
  const { modes, error } = await api.providers.listModes(provider, { cwd });
  if (error || !modes) throw new Error(error || `无法读取 ${provider} 的权限模式`);
  if (!main.currentModeId) throw new Error("无法确认权限模式，请先检查 Bot 设置");
  if (main.currentModeId !== "full-access") {
    if (main.provider?.split("/")[0] === provider && modes.some((m) => m.id === main.currentModeId))
      return main.currentModeId;
    throw new Error("无法验证权限模式与受限 Bot 等价，请选择同提供方模型");
  }
  if (provider === "pi" && modes.length === 0) return undefined;

  const fullAccess =
    modes.find((mode) => mode.id === "full-access") ??
    modes.find(
      (mode) => mode.isUnattended && "permissionTier" in mode && mode.permissionTier === "dangerous",
    );
  if (!fullAccess) throw new Error(`${provider} 未提供完全访问模式，请选择支持该模式的子会话模型。`);
  return fullAccess.id;
}
