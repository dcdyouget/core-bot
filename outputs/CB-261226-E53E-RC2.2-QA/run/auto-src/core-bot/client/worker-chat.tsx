import { getPaseoClient, useRpc, useHosts, type PluginScreenProps } from "@getpaseo/plugin/client";
import { AgentChat, Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Text, View } from "react-native";
import {
  CORE_BOT_ROLE_KEY,
  CORE_BOT_TASK_ID_KEY,
  recoveryRpc,
  type MonitorSnapshot,
  type WorkerLink,
  type LiveSession,
} from "../shared/contracts";
import { conflictingWorkerLink, sameProjectPath } from "../shared/project-binding";
import { Recovery } from "./recovery";
import { ActionButton } from "./controls";
import { onEscape } from "./web";

// A display name can change or be shared by several projects. Resolve the
// target workspace on its own host, including old links without a project ID.
async function archiveProject(
  api: ReturnType<typeof getPaseoClient>,
  link: WorkerLink,
  record: MonitorSnapshot["tasks"][number] | undefined,
  cwd?: string | null,
) {
  const [host, catalog] = await Promise.all([api.hosts.list(), api.projects.list()]);
  if (host.self.serverId !== link.targetServerId) throw Error("无法核实目标主机");
  const seen = new Set<string>();
  let cursor: string | undefined;
  let projectId: string | undefined;
  let directory: string | undefined;
  do {
    const page = await api.workspaces.list({ page: { limit: 100, cursor } });
    for (const workspace of page.entries) {
      if (workspace.id !== link.workspaceId) continue;
      if (
        projectId ||
        !workspace.projectId ||
        workspace.background ||
        workspace.internal ||
        workspace.archivingAt ||
        (link.projectId !== undefined && link.projectId !== workspace.projectId) ||
        (record?.projectId !== undefined && record.projectId !== workspace.projectId) ||
        (record?.workspaceDirectory &&
          !sameProjectPath(record.workspaceDirectory, workspace.workspaceDirectory)) ||
        (cwd && !sameProjectPath(cwd, workspace.workspaceDirectory))
      )
        throw Error("无法核实工作区的项目归属");
      projectId = workspace.projectId;
      directory = workspace.workspaceDirectory;
    }
    cursor = page.pageInfo.nextCursor ?? undefined;
    if (cursor && seen.has(cursor)) throw Error("无法核实工作区的项目归属");
    if (cursor) seen.add(cursor);
  } while (cursor);
  const matches = catalog.projects.filter((p) => p.projectId === projectId);
  const project = matches[0];
  const name = project?.projectCustomName?.trim() || project?.projectDisplayName?.trim();
  if (
    !projectId ||
    !directory ||
    matches.length !== 1 ||
    !name ||
    (record?.projectPath && !sameProjectPath(record.projectPath, project.projectRootPath))
  )
    throw Error("无法确认项目归属，请返回后重新核实");
  return { projectId, directory, name };
}

export function WorkerChat({
  task,
  theme,
  close,
  readOnly,
  snapshot,
}: {
  snapshot?: MonitorSnapshot;
  readOnly?: boolean;
  task: WorkerLink | LiveSession;
  theme: PluginScreenProps["theme"];
  close: () => void;
}) {
  const destination = useHosts().find((host) => host.serverId === task.targetServerId);
  const { targetServerId, workerAgentId, workspaceId, id } = task;
  const native = "native" in task && task.native;
  const record = native ? undefined : snapshot?.tasks.find((t) => t.id === id);
  const archived = record?.workerArchivedAt;
  const conflict = record && (record.workerStatus === "unverified" || conflictingWorkerLink(record, task));
  const binding = JSON.stringify([
    snapshot?.selfServerId,
    snapshot?.botAgentId,
    targetServerId,
    workerAgentId,
    workspaceId,
    id,
    task.ownerGroup,
    task.botAgentId,
    task.originServerId,
    task.projectId,
    task.projectName,
    !!readOnly,
    archived,
    !!conflict,
    record?.projectId,
    record?.projectName,
    record?.projectPath,
    record?.workspaceDirectory,
    record?.workerAgentId,
    record?.targetServerId,
    record?.workspaceId,
    record?.originServerId,
    record?.botAgentId,
    record?.ownerGroup,
    record?.workerStatus,
  ]);
  const check = useQuery({
    queryKey: ["core-bot", targetServerId, native ? "native" : "worker", binding],
    placeholderData: undefined,
    enabled: destination?.status === "online",
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async (context) => {
      if (conflict) throw Error("子会话或项目归属已变化");
      if (!workerAgentId) throw new Error("尚未创建子会话");
      const api = getPaseoClient(targetServerId);
      const ref = api.agents.ref(workerAgentId);
      const agent = (await ref.refresh())?.agent;
      if (!agent) throw new Error("在目标主机上找不到此会话");
      if (native) {
        if (
          !workspaceId ||
          agent.workspaceId !== workspaceId ||
          agent.id !== workerAgentId ||
          agent.internal ||
          agent.background ||
          agent.archivedAt ||
          !snapshot?.activity?.sessions.some(
            (s) =>
              s.native &&
              s.targetServerId === targetServerId &&
              s.workspaceId === workspaceId &&
              s.workerAgentId === workerAgentId,
          )
        )
          throw new Error("暂时无法确认此会话");
        return workerAgentId;
      }
      type Child = typeof agent;
      const verifyChild = async (agent: Child) => {
        const parent = agent.labels?.["paseo.parent-agent-id"];
        const origin = agent.labels?.["paseo.parent-server-id"];
        // Old replicated links predate parent IDs. Only open the read-only timeline
        // after validating the native parent on the authenticated source host.
        if (!task.botAgentId && readOnly && parent && origin === task.originServerId) {
          const primary = (await getPaseoClient(origin).agents.ref(parent).refresh())?.agent;
          if (
            !primary?.background ||
            primary.id !== parent ||
            primary.metadata?.[CORE_BOT_ROLE_KEY] !== "main"
          )
            throw new Error("无法核实原主会话，保留历史摘要");
        }
        if (
          !workspaceId ||
          agent.id !== workerAgentId ||
          workspaceId !== agent.workspaceId ||
          !parent ||
          !task.originServerId ||
          origin !== task.originServerId ||
          (task.botAgentId ? parent !== task.botAgentId : !readOnly) ||
          ("parentAgentId" in agent && agent.parentAgentId && agent.parentAgentId !== parent) ||
          (task.ownerGroup !== undefined &&
            (task.ownerGroup !== "core-bot-" + parent ||
              agent.labels?.["core-bot.owner"] !== task.ownerGroup)) ||
          agent.metadata?.[CORE_BOT_ROLE_KEY] !== "worker" ||
          agent.metadata?.[CORE_BOT_TASK_ID_KEY] !== id
        )
          throw new Error("无法确认子会话归属");
      };
      await verifyChild(agent);
      if (!agent.archivedAt && !archived) return workerAgentId;
      if (!ref.timeline?.refetch) throw new Error("已归档 · 只读，当前客户端无法读取历史回复");
      const project = await archiveProject(api, task, record, agent.cwd);
      if (context?.signal?.aborted) throw Error("归档查询已取消");
      const page = await ref.timeline
        .refetch({ direction: "tail", limit: 120, wholeTurns: true })
        .catch(() => {
          throw new Error("已归档 · 只读，历史回复读取失败，请返回后重试");
        });
      // The workspace can be reassigned while the history request is in flight.
      const current = (await ref.refresh())?.agent;
      if (!current) throw Error("无法核实子会话归属");
      await verifyChild(current);
      const verified = await archiveProject(api, task, record, current.cwd);
      if (verified.projectId !== project.projectId || !sameProjectPath(verified.directory, project.directory))
        throw Error("工作区项目归属已变化");
      if (context?.signal?.aborted) throw Error("归档查询已取消");
      const replies = page.entries.flatMap(({ item }) => {
        if (item.type !== "assistant_message") return [];
        const text = item.text.trim();
        return text && text !== "NO_REPLY" ? [text] : [];
      });
      return { replies, binding, projectName: verified.name };
    },
  });
  const history =
    destination?.status === "online" &&
    !conflict &&
    !check.isFetching &&
    !check.error &&
    !check.isPlaceholderData &&
    typeof check.data !== "string" &&
    check.data?.binding === binding
      ? check.data
      : undefined;
  const track = useRpc(recoveryRpc);
  const agentId = snapshot?.botAgentId;
  const current = snapshot?.tasks.find(
    (item) =>
      item.id === id &&
      item.workerAgentId === workerAgentId &&
      item.workspaceId === workspaceId &&
      item.targetServerId === targetServerId &&
      item.ownerGroup &&
      item.ownerGroup === task.ownerGroup &&
      item.botAgentId === task.botAgentId &&
      item.originServerId === task.originServerId &&
      item.originServerId === snapshot.selfServerId &&
      (item.controllerId || item.botAgentId) === agentId &&
      !item.workerArchivedAt &&
      !item.pause &&
      !item.legacyRecovery &&
      ["completed", "failed", "canceled"].includes(item.status),
  );
  const temporary =
    current?.lifetime === "temporary" &&
    !readOnly &&
    !conflict &&
    destination?.status === "online" &&
    typeof check.data === "string" &&
    check.data === workerAgentId &&
    !check.isFetching &&
    !check.error;
  useEffect(() => {
    if (!temporary || !agentId) return;
    const signal = () => void track({ agentId, action: "opened", taskId: id }).catch(() => {});
    signal();
    const timer = setInterval(signal, 60000);
    return () => clearInterval(timer);
  }, [temporary, agentId, id, workerAgentId]);
  const c = theme.colors;
  useEffect(() => onEscape(close), [close]);
  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: c.surface0 }}>
      <View
        style={{
          flexDirection: "row",
          gap: 10,
          alignItems: "center",
          padding: 8,
          borderBottomWidth: 1,
          borderBottomColor: c.border,
        }}
      >
        <ActionButton theme={theme} label="返回 Core Bot" icon="ArrowLeft" showLabel onPress={close} />
        <Text numberOfLines={1} style={{ flex: 1, color: c.foreground }}>
          {history?.projectName ??
            (typeof check.data === "string" && !archived ? task.projectName : "归属待核实")}{" "}
          · {task.title}
        </Text>
        <Text numberOfLines={1} style={{ color: c.foregroundMuted, maxWidth: "30%" }}>
          {task.targetHostLabel}
        </Text>
      </View>
      {destination?.status !== "online" ? (
        <Text style={{ padding: 20, color: c.foregroundMuted }}>
          {destination
            ? "目标主机尚未连接，连接后将自动打开会话。"
            : "请在当前 Paseo 客户端连接 " + task.targetHostLabel + " 后打开此会话。"}
        </Text>
      ) : conflict ? (
        <Text style={{ padding: 20, color: c.statusDanger }}>子会话或项目归属已变化，请重新打开。</Text>
      ) : check.error ? (
        <Text style={{ padding: 20, color: c.statusDanger }}>打开会话失败，{check.error.message}</Text>
      ) : check.isFetching || check.isPlaceholderData ? (
        <Loading />
      ) : history ? (
        <ScrollView key={workerAgentId} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
          <Text style={{ color: c.foregroundMuted }}>已归档 · 只读 · 最近的助手回复</Text>
          {history.replies.length ? (
            history.replies.map((reply, index) => (
              <Text key={index} selectable style={{ color: c.foreground }}>
                {reply}
              </Text>
            ))
          ) : (
            <Text style={{ color: c.foregroundMuted }}>最近的记录中没有可显示的助手回复。</Text>
          )}
        </ScrollView>
      ) : check.data && check.data === workerAgentId && !archived ? (
        <>
          {snapshot && current && !readOnly && current.lifetime !== "persistent" && (
            <View style={{ paddingHorizontal: 8, flexShrink: 1 }}>
              <Recovery lifecycleOnly theme={theme} task={current} snapshot={snapshot} />
            </View>
          )}
          <AgentChat
            composer={readOnly || native ? false : undefined}
            hostId={targetServerId}
            agentId={check.data}
          />
        </>
      ) : (
        <Loading />
      )}
    </View>
  );
}
