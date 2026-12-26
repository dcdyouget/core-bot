import { useRpc, useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { Recovery } from "./recovery";
import {
  getBootstrapRpc,
  monitorSubscription,
  type MonitorSnapshot,
  type WorkerLink,
} from "../shared/contracts";
import { ScopeHeaderItem } from "./scope-composer-item";
import { WorkerChat } from "./worker-chat";
import { Conversation } from "./conversation";
import { MonitorPanel } from "./monitor-panel";
import { ActionButton } from "./controls";
import { Divider, panelWidth } from "./divider";
import { readPanelWidth, panelOpen, rememberPanel, onEscape } from "./web";
import { cachedSnapshot, rememberSnapshot } from "./state";

export function BotScreen(props: PluginScreenProps) {
  return <HostScreen key={props.host.id} {...props} />;
}

function HostScreen({ theme, layout, host }: PluginScreenProps) {
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const base = theme.fontSize?.base ?? 14;
  const bootstrap = useRpc(getBootstrapRpc);
  const queryClient = useQueryClient();
  const [available, setAvailable] = useState(0);
  const [preferred, setPreferred] = useState(() => readPanelWidth(host.id));
  const [collapsed, setCollapsed] = useState(() => !panelOpen(host.id));
  const [worker, openWorker] = useState<WorkerLink>();
  const [choosing, setChoosing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [mobilePanel, setMobilePanel] = useState(false);
  const [searching, setSearching] = useState(false);
  const compact = layout.compact || (available > 0 && available < 680);
  const width = panelWidth(preferred, available || 1000);
  const showPanel = compact ? mobilePanel : !collapsed;
  const key = ["core-bot", host.id, "bootstrap"];
  const apply = (next: MonitorSnapshot) => {
    rememberSnapshot(host.id, next);
    queryClient.setQueryData(key, next);
  };
  const stream = useSubscription(monitorSubscription, {}, apply);
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const next = await bootstrap({ ensureBot: true });
      rememberSnapshot(host.id, next);
      return next;
    },
    initialData: () => {
      const cached = cachedSnapshot(host.id);
      return cached?.botAgentId ? cached : undefined;
    },
    initialDataUpdatedAt: 0,
    staleTime: 10000,
    refetchInterval: stream.status === "error" || stream.status === "closed" ? 5000 : false,
  });
  const snapshot = query.data;
  const toggle = () => {
    if (compact) setMobilePanel(!mobilePanel);
    else {
      rememberPanel(host.id, collapsed);
      setCollapsed(!collapsed);
    }
  };
  useEffect(() => {
    if (showPanel && !choosing && !worker && !searching) return onEscape(toggle);
  }, [showPanel, choosing, worker, searching, compact, collapsed]);
  useEffect(() => setChoosing(false), [snapshot?.botAgentId]);
  const error = snapshot?.botInitError || query.error?.message;
  const recovery = error && (
    <View
      style={{
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 10,
        alignItems: "center",
        backgroundColor: c.surface1,
        borderRadius: 10,
        maxWidth: 560,
      }}
    >
      <Text style={{ color: c.foreground, fontSize: base, fontWeight: "500" }}>
        {snapshot?.botAgentId ? "对话暂时只读" : "暂时无法连接本机 Core Bot"}
      </Text>
      <Text style={{ color: c.foregroundMuted, fontSize: sm, textAlign: "center" }}>{error}</Text>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <ActionButton
          theme={theme}
          label="重试"
          icon="RefreshCw"
          showLabel
          disabled={query.isFetching}
          onPress={() => void query.refetch()}
        />
      </View>
    </View>
  );
  if (!snapshot?.botAgentId)
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: c.surface0,
          padding: 20,
          gap: 16,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {recovery ? (
          <>
            <Icon name="Bot" size={32} color={c.foregroundMuted} />
            {recovery}
          </>
        ) : (
          <Loading />
        )}
      </View>
    );
  const running = snapshot.tasks.filter((t) => t.status === "running").length;
  const paused = snapshot.tasks.filter((t) => t.pause);
  const pending = snapshot.decisions.filter((d) => d.status === "pending").length + paused.length;
  return (
    <View
      key="loaded"
      testID="core-bot-screen"
      onLayout={(e) => setAvailable(e.nativeEvent.layout.width)}
      style={{
        flex: 1,
        flexDirection: compact ? "column" : "row",
        backgroundColor: c.surface0,
        minHeight: 0,
      }}
    >
      <View
        style={{
          display: worker ? "none" : "flex",
          flex: compact && showPanel ? 0 : 1,
          minWidth: 0,
          minHeight: compact && showPanel ? 45 : 0,
        }}
      >
        <View
          style={{
            height: 45,
            paddingHorizontal: compact ? 10 : 16,
            borderBottomWidth: 1,
            borderBottomColor: c.border,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Icon name="MessagesSquare" size={16} color={c.foregroundMuted} />
          <Text numberOfLines={1} style={{ fontSize: base, fontWeight: "500", color: c.foreground }}>
            消息
          </Text>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: sm, color: c.foregroundMuted }}>
            {[snapshot.selfHostLabel, error ? "只读" : running ? running + " 个子会话执行中" : ""]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {!(compact && showPanel) && (
            <ScopeHeaderItem
              key={snapshot.botAgentId}
              snapshot={snapshot}
              theme={theme}
              compact={compact}
              disabled={!!error}
              open={choosing}
              setOpen={setChoosing}
              updating={updating}
              setUpdating={setUpdating}
            />
          )}
          <ActionButton
            theme={theme}
            icon="Search"
            label="搜索消息"
            onPress={() => {
              setMobilePanel(false);
              setSearching(true);
            }}
          />
          {pending > 0 && !showPanel && (
            <Text style={{ fontSize: sm, color: c.statusWarning }}>{pending}</Text>
          )}
          <ActionButton
            theme={theme}
            icon={compact && showPanel ? "MessageCircle" : "PanelRight"}
            label={showPanel ? (compact ? "返回对话" : "收起任务栏") : "显示任务栏"}
            onPress={toggle}
          />
        </View>
        <View style={{ flex: 1, minHeight: 0, display: compact && showPanel ? "none" : "flex" }}>
          {recovery && <View style={{ alignItems: "center", padding: 8 }}>{recovery}</View>}
          {snapshot.botPause && <Recovery key={snapshot.botPause.id} theme={theme} snapshot={snapshot} />}
          {!showPanel && !!paused.length && (
            <ActionButton
              theme={theme}
              label={paused.length + " 个任务已暂停，查看原因"}
              showLabel
              onPress={toggle}
            />
          )}
          <Conversation
            key={snapshot.botAgentId}
            hidden={!!worker || (compact && showPanel)}
            disabled={!!error}
            searching={searching}
            closeSearch={() => setSearching(false)}
            updatingTarget={updating}
            snapshot={snapshot}
            compact={compact}
            theme={theme}
            openWorker={openWorker}
          />
        </View>
      </View>
      {!worker && !compact && showPanel && (
        <Divider
          host={host.id}
          theme={theme}
          width={width}
          available={available || 1000}
          resize={setPreferred}
        />
      )}
      <View
        style={{
          display: !worker && showPanel ? "flex" : "none",
          minHeight: 0,
          ...(compact ? { flex: 1 } : { width }),
        }}
      >
        <MonitorPanel snapshot={snapshot} theme={theme} openWorker={openWorker} compact={compact} />
      </View>
      {/* Keep the primary draft, scroll position and expanded tasks mounted behind the worker. */}
      {worker && (
        <WorkerChat
          task={worker}
          snapshot={snapshot}
          readOnly={
            worker.originServerId !== snapshot.selfServerId ||
            !snapshot.tasks.some(
              (t) =>
                t.id === worker.id &&
                t.workerAgentId === worker.workerAgentId &&
                (t.controllerId || t.botAgentId) === snapshot.botAgentId &&
                !t.pause,
            )
          }
          theme={theme}
          close={() => openWorker(undefined)}
        />
      )}
    </View>
  );
}
