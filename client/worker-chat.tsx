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
} from "../shared/contracts";
import { Recovery } from "./recovery";
import { ActionButton } from "./controls";
import { onEscape } from "./web";

export function WorkerChat({
  task,
  theme,
  close,
  readOnly,
  snapshot,
}: {
  snapshot?: MonitorSnapshot;
  readOnly?: boolean;
  task: WorkerLink;
  theme: PluginScreenProps["theme"];
  close: () => void;
}) {
  const destination = useHosts().find((host) => host.serverId === task.targetServerId);
  const { targetServerId, workerAgentId, workspaceId, id } = task;
  const archived = snapshot?.tasks.find(
    (item) =>
      item.id === id && item.workerAgentId === workerAgentId && item.targetServerId === targetServerId,
  )?.workerArchivedAt;
  const check = useQuery({
    queryKey: [
      "core-bot",
      targetServerId,
      "worker",
      workerAgentId,
      workspaceId,
      id,
      task.ownerGroup,
      task.botAgentId,
      task.originServerId,
      !!readOnly,
      archived,
    ],
    placeholderData: undefined,
    enabled: destination?.status === "online",
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!workerAgentId) throw new Error("尚未创建子会话");
      const ref = getPaseoClient(targetServerId).agents.ref(workerAgentId);
      const agent = (await ref.refresh())?.agent;
      if (!agent) throw new Error("在目标主机上找不到此会话");
      const parent = agent.labels?.["paseo.parent-agent-id"];
      const origin = agent.labels?.["paseo.parent-server-id"];
      // Old replicated links predate parent IDs. Only open the read-only timeline
      // after validating the native parent on the authenticated source host.
      if (!task.botAgentId && readOnly && parent && origin === task.originServerId) {
        const primary = (await getPaseoClient(origin).agents.ref(parent).refresh())?.agent;
        if (!primary?.background || primary.id !== parent || primary.metadata?.[CORE_BOT_ROLE_KEY] !== "main")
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
      if (!agent.archivedAt && !archived) return workerAgentId;
      if (!ref.timeline?.refetch) throw new Error("已归档 · 只读，当前客户端无法读取历史回复");
      try {
        const page = await ref.timeline.refetch({ direction: "tail", limit: 120, wholeTurns: true });
        const replies = page.entries.flatMap(({ item }) => {
          if (item.type !== "assistant_message") return [];
          const text = item.text.trim();
          return text && text !== "NO_REPLY" ? [text] : [];
        });
        return { replies };
      } catch {
        throw new Error("已归档 · 只读，历史回复读取失败，请返回后重试");
      }
    },
  });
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
          {task.projectName} · {task.title}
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
      ) : check.error ? (
        <Text style={{ padding: 20, color: c.statusDanger }}>打开会话失败，{check.error.message}</Text>
      ) : check.isFetching || check.isPlaceholderData ? (
        <Loading />
      ) : check.data && typeof check.data !== "string" ? (
        <ScrollView key={workerAgentId} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
          <Text style={{ color: c.foregroundMuted }}>已归档 · 只读 · 最近的助手回复</Text>
          {check.data.replies.length ? (
            check.data.replies.map((reply, index) => (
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
          <AgentChat composer={readOnly ? false : undefined} hostId={targetServerId} agentId={check.data} />
        </>
      ) : (
        <Loading />
      )}
    </View>
  );
}
