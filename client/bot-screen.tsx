import {
  useRpc,
  useSubscription,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { AgentChat, Icon, Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  getBootstrapRpc,
  monitorSubscription,
  refreshStateRpc,
  resetBotSessionRpc,
  type MonitorSnapshot,
} from "../shared/contracts";
import { MonitorPanel } from "./monitor-panel";

export function BotScreen({ theme, layout, navigation }: PluginScreenProps) {
  const bootstrap = useRpc(getBootstrapRpc);
  const refreshState = useRpc(refreshStateRpc);
  const resetSession = useRpc(resetBotSessionRpc);
  const toast = useToast();
  const queryClient = useQueryClient();

  const [liveSnapshot, setLiveSnapshot] = useState<MonitorSnapshot | null>(null);
  const [compactTab, setCompactTab] = useState<"chat" | "monitor">("chat");

  const bootstrapQuery = useQuery({
    queryKey: ["core-bot", "bootstrap"],
    queryFn: () => bootstrap({ ensureBot: true }),
    staleTime: 10_000,
  });

  useSubscription(monitorSubscription, {}, (event) => {
    setLiveSnapshot(event);
    queryClient.setQueryData(["core-bot", "bootstrap"], event);
  });

  const snapshot = liveSnapshot ?? bootstrapQuery.data ?? null;

  const refreshMutation = useMutation({
    mutationFn: () => refreshState({}),
    onSuccess(next) {
      setLiveSnapshot(next);
      queryClient.setQueryData(["core-bot", "bootstrap"], next);
      toast.show("已刷新主机、项目与同步事件日志", { variant: "info" });
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : "刷新失败");
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => resetSession({}),
    onSuccess(next) {
      setLiveSnapshot(next);
      queryClient.setQueryData(["core-bot", "bootstrap"], next);
      toast.show("已新建 Core Bot 会话（保留所有追踪任务与记忆）", { variant: "success" });
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : "新建会话失败");
    },
  });

  const handleRefresh = useCallback(() => {
    refreshMutation.mutate();
  }, [refreshMutation]);

  const fontSizeBase = theme.fontSize?.base ?? 14;
  const fontSizeSm = theme.fontSize?.sm ?? 12;

  if (!snapshot) {
    if (bootstrapQuery.isError) {
      return (
        <View
          style={{
            flex: 1,
            padding: 24,
            backgroundColor: theme.colors.surface0,
            justifyContent: "center",
            alignItems: "center",
            gap: 12,
          }}
        >
          <Icon name="AlertTriangle" size={28} color={theme.colors.statusDanger} />
          <Text style={{ color: theme.colors.foreground, fontSize: fontSizeBase, fontWeight: "600" }}>
            无法初始化 Core Bot
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
            {bootstrapQuery.error instanceof Error
              ? bootstrapQuery.error.message
              : "请检查 Paseo Daemon 状态与插件日志"}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void bootstrapQuery.refetch()}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 8,
              backgroundColor: theme.colors.accent,
            }}
          >
            <Text style={{ color: theme.colors.accentForeground, fontSize: fontSizeSm, fontWeight: "600" }}>
              重试
            </Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <Loading />
      </View>
    );
  }

  const pendingDecisionsCount = snapshot.decisions.filter((d) => d.status === "pending").length;
  const activeTasksCount = snapshot.tasks.filter(
    (t) => t.status === "running" || t.status === "waiting_decision" || t.status === "queued",
  ).length;

  const canRenderAgentChat = typeof AgentChat === "function" && Boolean(snapshot.botAgentId);

  const chatPane = (
    <View style={{ flex: 1, minWidth: 0, backgroundColor: theme.colors.surface0 }}>
      {/* Top toolbar */}
      <View
        style={{
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Icon name="Bot" size={16} color={theme.colors.accent} />
          <Text
            numberOfLines={1}
            style={{ color: theme.colors.foreground, fontSize: fontSizeBase, fontWeight: "600" }}
          >
            Core Bot · {snapshot.selfHostLabel}
          </Text>
          <Text
            numberOfLines={1}
            style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}
          >
            {snapshot.hosts.length} 主机 · {snapshot.projects.length} 项目
          </Text>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            disabled={resetMutation.isPending}
            onPress={() => resetMutation.mutate()}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: resetMutation.isPending ? 0.6 : 1,
            }}
          >
            <Icon name="Plus" size={12} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>新对话</Text>
          </Pressable>
        </View>
      </View>

      {/* Main chat body */}
      {canRenderAgentChat && snapshot.botAgentId ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <AgentChat agentId={snapshot.botAgentId} />
        </View>
      ) : (
        <View
          style={{
            flex: 1,
            padding: 24,
            justifyContent: "center",
            alignItems: "center",
            gap: 10,
          }}
        >
          <Icon name="Bot" size={28} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foreground, fontSize: fontSizeBase, fontWeight: "600" }}>
            {snapshot.botInitError ? "Core Bot 会话尚未就绪" : "正在准备 Core Bot 会话…"}
          </Text>
          {snapshot.botInitError ? (
            <Text
              style={{
                color: theme.colors.statusDanger,
                fontSize: fontSizeSm,
                textAlign: "center",
              }}
            >
              {snapshot.botInitError}
            </Text>
          ) : null}
          {snapshot.botAgentId && navigation?.openAgent ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                navigation.openAgent({
                  agentId: snapshot.botAgentId!,
                  serverId: snapshot.selfServerId,
                })
              }
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 8,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: fontSizeSm, fontWeight: "600" }}>
                打开 Core Bot 原生会话
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => void bootstrapQuery.refetch()}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 8,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: fontSizeSm, fontWeight: "600" }}>
                重新初始化
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );

  // Mobile / narrow window layout: segmented tab bar between Chat & Monitor
  if (layout.compact) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <View
          style={{
            flexDirection: "row",
            padding: 8,
            gap: 6,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => setCompactTab("chat")}
            style={{
              flex: 1,
              paddingVertical: 7,
              borderRadius: 7,
              alignItems: "center",
              backgroundColor: compactTab === "chat" ? theme.colors.accent : theme.colors.surface1,
            }}
          >
            <Text
              style={{
                color:
                  compactTab === "chat"
                    ? theme.colors.accentForeground
                    : theme.colors.foreground,
                fontSize: fontSizeSm,
                fontWeight: "600",
              }}
            >
              对话
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setCompactTab("monitor")}
            style={{
              flex: 1,
              paddingVertical: 7,
              borderRadius: 7,
              alignItems: "center",
              backgroundColor:
                compactTab === "monitor" ? theme.colors.accent : theme.colors.surface1,
            }}
          >
            <Text
              style={{
                color:
                  compactTab === "monitor"
                    ? theme.colors.accentForeground
                    : theme.colors.foreground,
                fontSize: fontSizeSm,
                fontWeight: "600",
              }}
            >
              监控 ({pendingDecisionsCount > 0 ? `${pendingDecisionsCount} 待决策` : activeTasksCount})
            </Text>
          </Pressable>
        </View>

        <View style={{ flex: 1, minHeight: 0 }}>
          {compactTab === "chat" ? (
            chatPane
          ) : (
            <MonitorPanel
              snapshot={snapshot}
              theme={theme}
              navigation={navigation}
              onRefresh={handleRefresh}
              refreshing={refreshMutation.isPending}
            />
          )}
        </View>
      </View>
    );
  }

  // Desktop / wide layout: Left Chat + Right Monitor split view
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: theme.colors.surface0 }}>
      {chatPane}
      <View style={{ width: 350, minHeight: 0 }}>
        <MonitorPanel
          snapshot={snapshot}
          theme={theme}
          navigation={navigation}
          onRefresh={handleRefresh}
          refreshing={refreshMutation.isPending}
        />
      </View>
    </View>
  );
}
