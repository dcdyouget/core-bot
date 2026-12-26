import { messagePreview } from "./shared/preview";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useState, useEffect, useSyncExternalStore } from "react";
import { Text } from "react-native";
import { useSubscription } from "@getpaseo/plugin/client";
import { cachedSnapshot, conversationState, openIfNeeded, rememberSnapshot, visibleUnread } from "./client/state";
import { monitorSubscription, type MonitorSnapshot } from "./shared/contracts";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import {
  CORE_BOT_DECISION_TIMELINE_KIND,
  CORE_BOT_DECISION_TIMELINE_VERSION,
  DecisionTimelineDataSchema,
} from "./shared/contracts";
import { BotScreen } from "./client/bot-screen";
import { DecisionCard } from "./client/decision-card";
import { nativeCommand, sendFromPaseo } from "./client/native-command";
import { CoreBotSettingsScreen } from "./client/settings-screen";

function CoreBotSidebarItem({ currentScreen, openScreen, theme, host }: PluginSidebarItemProps) {
  const [live, setLive] = useState<{ hostId: string; snapshot: MonitorSnapshot }>();
  const snapshot = live?.hostId === host.id ? live.snapshot : cachedSnapshot(host.id);
  useSubscription(monitorSubscription, { passive: true }, (next) => {
    rememberSnapshot(host.id, next);
    setLive({ hostId: host.id, snapshot: next });
  });
  const store = conversationState(snapshot?.selfServerId ?? host.id, snapshot?.botAgentId ?? "");
  const { at } = useSyncExternalStore(store.read.subscribe, store.read.get);
  const latest = snapshot?.messages.at(-1);
  useEffect(() => {
    if (!at && latest) store.read.set({ at: latest.createdAt });
  }, [store, at, latest]);
  const pending = snapshot?.decisions.filter((d) => d.status === "pending").length ?? 0;
  const unread = visibleUnread(snapshot?.messages ?? [], at);
  // A passive subscription can briefly restart during a host or plugin reload.
  // Only a confirmed local session failure needs action in the sidebar.
  const error = snapshot?.botInitError;
  const working = snapshot?.botWorking || snapshot?.tasks.some((t) => t.status === "running");
  const status = [
    error ? "检查本机会话" : working ? "工作中" : "",
    pending ? pending + " 待决策" : "",
    unread ? unread + " 未读" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const summary = status || (latest && messagePreview(latest.text, 40));
  const c = theme.colors;
  return (
    <SidebarRow
      icon="Bot"
      label="Core Bot"
      active={currentScreen?.screenId === "core-bot"}
      trailing={
        summary ? (
          <Text
            numberOfLines={1}
            style={{
              maxWidth: 108,
              fontSize: theme.fontSize?.sm ?? 12,
              color: error
                ? c.statusDanger
                : pending
                  ? c.statusWarning
                  : unread
                    ? c.accent
                    : c.foregroundMuted,
            }}
          >
            {summary}
          </Text>
        ) : undefined
      }
      onPress={() => openIfNeeded(currentScreen?.screenId, () => openScreen({ screenId: "core-bot" }))}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addScreen({
      id: "core-bot",
      title: "Core Bot",
      Component: BotScreen,
    }),
    client.addSidebarHeaderItem({
      id: "core-bot",
      title: "Core Bot",
      Component: CoreBotSidebarItem,
    }),
    client.addTimelineRenderer({
      kind: CORE_BOT_DECISION_TIMELINE_KIND,
      version: CORE_BOT_DECISION_TIMELINE_VERSION,
      schema: DecisionTimelineDataSchema,
      Component: DecisionCard,
    }),
    client.addSlashCommand({
      name: nativeCommand,
      context: "agent",
      description: "发给本机 Core Bot，可使用 Paseo 听写",
      argumentHint: "[消息]",
      onSubmit: sendFromPaseo,
    }),
    client.addSettingsScreen({
      id: "core-bot-settings",
      title: "Core Bot",
      icon: "Bot",
      Component: CoreBotSettingsScreen,
    }),
    client.addCommandCenterItem({
      id: "open-core-bot",
      title: "打开 Core Bot",
      icon: "Bot",
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "core-bot" });
      },
    }),
  ];

  return () => {
    for (const stop of cleanups) {
      stop();
    }
  };
}
