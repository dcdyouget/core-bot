import { CORE_BOT_ROLE_KEY, CORE_BOT_TASK_ID_KEY, type TaskRecord } from "../shared/contracts";
import type { PaseoAgent, PaseoApi } from "./paseo-types";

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

export async function verifiedWorker(
  api: PaseoApi,
  task: TaskRecord,
  origin: string,
  purpose: "live" | "inspect_archive" = "live",
) {
  if (!task.workerAgentId || task.originServerId !== origin) throw new Error("该子会话不属于本机 Core Bot");
  if (origin !== task.targetServerId && (await api.hosts.list()).self.serverId !== task.targetServerId)
    throw new Error("目标主机身份不符");
  const ref = api.agents.ref(task.workerAgentId);
  const agent = (await ref.refresh())?.agent;
  if (!agent || !matchesWorker(task, agent, origin, task.targetServerId))
    throw new Error("无法确认子会话归属，已停止操作");
  if (agent.archivedAt && purpose === "live") throw new Error("子会话已归档");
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
