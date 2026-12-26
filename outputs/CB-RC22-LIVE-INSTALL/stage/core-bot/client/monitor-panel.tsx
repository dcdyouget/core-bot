import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { LiveSession, MonitorSnapshot, WorkerLink } from "../shared/contracts";
import { useRpc } from "@getpaseo/plugin/client";
import { clarifyMessageRpc } from "../shared/contracts";
import { ActionButton } from "./controls";
import { DecisionMessage } from "./decision-card";
import { Recovery } from "./recovery";
import { activityCounts } from "./state";

export function MonitorPanel({
  snapshot,
  theme,
  openWorker,
  compact,
}: {
  compact: boolean;
  snapshot: MonitorSnapshot;
  theme: PluginTheme;
  openWorker: (t: WorkerLink | LiveSession) => void;
}) {
  const { pending, running } = activityCounts(snapshot);
  const [folded, fold] = useState<string[]>([]);
  const clarify = useRpc(clarifyMessageRpc);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const choose = async (id: string, taskId?: string) => {
    if (busy || !snapshot.botAgentId) return;
    setBusy(id);
    setError("");
    try {
      await clarify({ id, taskId, agentId: snapshot.botAgentId });
    } catch {
      setError(id);
    } finally {
      setBusy("");
    }
  };
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const muted = { color: c.foregroundMuted, fontSize: sm };
  const heading = (title: string, icon: string, count: number, color: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 10 }}>
      <Icon name={icon} size={16} color={color} />
      <Text style={{ color: c.foreground, fontSize: theme.fontSize?.base ?? 14, fontWeight: "600" }}>
        {title}
      </Text>
      <Text style={{ ...muted, color }}>{count}</Text>
    </View>
  );
  const groups = new Map<string, LiveSession[]>();
  for (const row of snapshot.activity?.sessions ?? []) {
    const key = JSON.stringify([row.targetServerId, row.projectId]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return (
    <View testID="core-bot-monitor" style={{ flex: 1, minHeight: 0, backgroundColor: c.surface1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 10 : 14, gap: 8 }}>
        {!!pending && (
          <View style={{ gap: 8, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: c.border }}>
            {heading("需要我关注", "CircleAlert", pending, c.statusWarning)}
            {snapshot.activity?.questions?.map((q) => (
              <View key={q.id} style={{ gap: 6 }}>
                <Text style={{ color: c.foreground }}>{q.prompt}</Text>
                <Text style={muted} numberOfLines={3}>
                  {q.text}
                </Text>
                {q.choices.map((choice) => (
                  <ActionButton
                    key={choice.taskId}
                    theme={theme}
                    showLabel
                    label={choice.label}
                    disabled={!!busy}
                    onPress={() => void choose(q.id, choice.taskId)}
                  />
                ))}
                {!q.remote && (
                  <ActionButton
                    theme={theme}
                    showLabel
                    label="关闭此提醒"
                    disabled={!!busy}
                    onPress={() => void choose(q.id)}
                  />
                )}
                {error === q.id && <Text style={muted}>暂时无法确认，请刷新。</Text>}
              </View>
            ))}
            {snapshot.activity?.primary && <Recovery theme={theme} snapshot={snapshot} />}
            {snapshot.decisions
              .filter((d) => snapshot.activity?.decisions.includes(d.id))
              .map((d) => (
                <DecisionMessage key={d.id} data={d} theme={theme} />
              ))}
            {snapshot.tasks
              .filter((t) => snapshot.activity?.recoveries.includes(t.id))
              .map((task) => (
                <View key={task.id} style={{ gap: 4 }}>
                  <Text style={muted}>
                    {task.targetHostLabel} · {task.projectName} · {task.title}
                  </Text>
                  <Recovery theme={theme} snapshot={snapshot} task={task} />
                </View>
              ))}
          </View>
        )}
        {heading("正在运行的会话", "Activity", running, c.accent)}
        {!running && <Text style={muted}>暂无正在运行的会话</Text>}
        {[...groups].map(([key, rows]) => {
          const open = !folded.includes(key);
          const first = rows[0];
          return (
            <View key={key} style={{ gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 6 }}
                onPress={() => fold(open ? [...folded, key] : folded.filter((k) => k !== key))}
              >
                <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
                <Text style={{ ...muted, flex: 1 }}>
                  {first.targetHostLabel} / {first.projectName} · {rows.length}
                </Text>
              </Pressable>
              {open &&
                rows.map((row) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={"打开会话 " + row.title}
                    key={row.workerAgentId}
                    onPress={() => openWorker(row)}
                    style={({ pressed }) => ({
                      padding: 9,
                      marginLeft: 10,
                      borderRadius: 8,
                      gap: 5,
                      backgroundColor: pressed ? c.surface2 : c.surface0,
                    })}
                  >
                    <Text
                      numberOfLines={2}
                      style={{ color: c.foreground, fontSize: theme.fontSize?.base ?? 14 }}
                    >
                      {row.title}
                    </Text>
                    <Text numberOfLines={2} style={muted}>
                      {row.step || "运行中"}
                    </Text>
                  </Pressable>
                ))}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
