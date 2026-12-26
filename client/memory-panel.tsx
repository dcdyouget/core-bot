import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { MonitorSnapshot } from "../shared/contracts";
import { ActionButton } from "./controls";

type Section = "memories" | "digests" | "peers";

function timestamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "时间未知";
}

export function MemoryPanel({ snapshot, theme, compact }: {
  snapshot: MonitorSnapshot;
  theme: PluginTheme;
  compact: boolean;
}) {
  const [open, setOpen] = useState<Section>();
  const [pages, setPages] = useState(1);
  const c = theme.colors;
  const base = theme.fontSize?.base ?? 14;
  const sm = theme.fontSize?.sm ?? 12;
  const muted = { fontSize: sm, color: c.foregroundMuted, lineHeight: sm * 1.5 };
  const { memories, digests, hosts, syncInfo } = snapshot;
  const peers = syncInfo.memoryPeers ?? [];
  const limit = pages * (compact ? 3 : 5);
  const sections = [
    ["memories", "已存记忆", memories.length, "暂无记忆"],
    ["digests", "工作摘要", digests.length, "暂无工作摘要"],
    ["peers", "配对设备", peers.length, "暂无配对设备"],
  ] as const;
  const hostName = (id: string) => hosts.find((h) => h.serverId === id)?.label || id;
  const row = (id: string, title: string, detail: string) => (
    <View key={id} style={{ paddingHorizontal: 8, paddingVertical: 6, gap: 3, minWidth: 0 }}>
      <Text selectable style={{ fontSize: base, lineHeight: base * 1.45, color: c.foreground }}>
        {title}
      </Text>
      <Text style={muted}>{detail}</Text>
    </View>
  );

  return (
    <View style={{ gap: 2 }}>
      {sections.map(([key, label, count, empty]) => {
        const expanded = open === key;
        return (
          <View key={key}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => {
                setOpen(expanded ? undefined : key);
                setPages(1);
              }}
              style={{
                minHeight: compact ? 44 : 34, paddingHorizontal: 6, gap: 8,
                flexDirection: "row", alignItems: "center", borderRadius: 7,
                backgroundColor: expanded ? c.surface2 : undefined,
              }}
            >
              <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
              <Text style={{ flex: 1, color: c.foreground, fontSize: base }}>{label}</Text>
              {key === "peers" && syncInfo.memoryVersion != null && (
                <Text style={muted}>记忆版本 v{syncInfo.memoryVersion}</Text>
              )}
              <Text style={muted}>{count}</Text>
            </Pressable>
            {expanded && (
              <View style={{ gap: 4, paddingVertical: 4 }}>
                {!count && <Text style={{ ...muted, paddingHorizontal: 8 }}>{empty}</Text>}
                {key === "peers"
                  ? peers.slice(0, limit).map(({ serverId, lastExchange }) => {
                      const host = hosts.find((h) => h.serverId === serverId);
                      const status = !host ? "" : host.status === "online" ? " · 在线" : " · 未连接";
                      return row(serverId, hostName(serverId) + status,
                        lastExchange ? "最近交换 · " + timestamp(lastExchange) : "本次启动后尚未交换");
                    })
                  : snapshot[key].slice(0, limit).map((item) => {
                      const project = item.projectName || item.projectId;
                      const where = project
                        ? hostName(item.targetServerId || item.originServerId) + " / " + project
                        : "全局";
                      const detail = [where, "topic" in item && item.topic, timestamp(item.createdAt)];
                      return row(item.id, "summary" in item ? item.summary : item.content,
                        detail.filter(Boolean).join(" · "));
                    })}
                {count > limit && (
                  <ActionButton label={"查看更多" + label} theme={theme} showLabel onPress={() => setPages(pages + 1)} />
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
