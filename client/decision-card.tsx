import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { composerKeyPress } from "./web";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { decisionState, submitChoice } from "./state";
import { useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { resolveDecisionRpc, type DecisionTimelineData, type DecisionRecord } from "../shared/contracts";
import { ActionButton } from "./controls";

export function DecisionCard({ item, theme }: PluginTimelineItemProps<DecisionTimelineData>) {
  return <DecisionMessage data={item.data} theme={theme} />;
}

export function DecisionMessage({
  data,
  theme,
}: {
  data: DecisionTimelineData | DecisionRecord;
  theme: PluginTheme;
}) {
  const resolve = useRpc(resolveDecisionRpc);
  const id = "decisionId" in data ? data.decisionId : data.id;
  const state = decisionState(JSON.stringify([data.targetServerId, data.workerAgentId, id]));
  const { note, editing, busy, result, error } = useSyncExternalStore(state.subscribe, state.get);
  const pending = data.status === "pending" && !result;
  const resolution = result?.resolution ?? data.resolution;
  const permission = data.sourceType === "permission";
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const send = (optionId?: string) => {
    const draft = state.get().note.trim();
    if (!pending || (optionId ? draft : !draft)) return;
    void submitChoice(state, () =>
      resolve({ decisionId: id, ...(optionId ? { optionId } : { customText: draft }) }),
    );
  };
  return (
    <View
      style={{
        padding: 12,
        gap: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface0,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
        <Icon
          name={pending ? (permission ? "ShieldAlert" : "CircleHelp") : "CircleCheck"}
          size={15}
          color={pending ? c.statusWarning : c.foregroundMuted}
        />
        <Text
          style={{
            color: c.foreground,
            fontSize: theme.fontSize?.base ?? 14,
            fontWeight: "500",
            flex: 1,
          }}
        >
          {data.title}
        </Text>
      </View>
      <Text style={{ color: c.foregroundMuted, fontSize: sm }}>
        {data.targetHostLabel} · {data.projectName}
      </Text>
      {data.description && pending ? (
        <Text selectable style={{ color: c.foreground, fontSize: sm }}>
          {data.description}
        </Text>
      ) : null}
      {data.detailSummary && pending ? (
        <Text
          selectable
          style={{
            color: c.foregroundMuted,
            backgroundColor: c.surface1,
            padding: 8,
            borderRadius: 6,
            fontSize: theme.fontSize?.code ?? 12,
          }}
        >
          {data.detailSummary}
        </Text>
      ) : null}
      {pending ? (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {data.options.map((opt) => (
              <Pressable
                key={opt.id}
                accessibilityRole="button"
                onPress={() => send(opt.id)}
                disabled={busy || !!note.trim()}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 6,
                  backgroundColor: opt.variant === "primary" ? c.accent : c.surface2,
                  opacity: busy || !!note.trim() ? 0.5 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: sm,
                    color:
                      opt.variant === "primary"
                        ? c.accentForeground
                        : opt.variant === "danger"
                          ? c.statusDanger
                          : c.foreground,
                  }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
            {data.allowCustomReply && (
              <ActionButton
                theme={theme}
                showLabel
                label={editing ? "收起" : permission ? "拒绝并说明" : "其他回复"}
                disabled={busy}
                onPress={() => state.set({ editing: !editing })}
              />
            )}
          </View>
          {busy ? (
            <Text style={{ color: c.foregroundMuted, fontSize: sm }}>正在提交…</Text>
          ) : note.trim() ? (
            <View style={{ gap: 4, alignItems: "flex-start" }}>
              <Text style={{ color: c.foregroundMuted, fontSize: sm }}>
                已保留自定义回复，清空后可选择快捷选项。
              </Text>
              <ActionButton
                theme={theme}
                label="清空回复"
                showLabel
                onPress={() => state.set({ note: "" })}
              />
            </View>
          ) : null}
          {editing && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <TextInput
                value={note}
                multiline
                submitBehavior="newline"
                onKeyPress={
                  permission
                    ? undefined
                    : composerKeyPress(() => {
                        if (note.trim() && !busy) send();
                      })
                }
                editable={!busy}
                onChangeText={(note) => state.set({ note })}
                placeholder={permission ? "填写拒绝原因" : "输入回复"}
                placeholderTextColor={c.foregroundMuted}
                style={{
                  outlineWidth: 0,
                  flex: 1,
                  padding: 8,
                  maxHeight: 118,
                  borderRadius: 6,
                  backgroundColor: c.surface1,
                  color: c.foreground,
                  fontSize: sm,
                }}
              />
              <ActionButton
                theme={theme}
                label={permission ? "拒绝" : "发送"}
                showLabel
                disabled={!note.trim() || busy}
                onPress={() => send()}
              />
            </View>
          )}
        </>
      ) : (
        <Text style={{ fontSize: sm, color: c.foregroundMuted }}>
          {resolution?.optionLabel || "已处理"} {resolution?.customText}
        </Text>
      )}
      {error && (
        <Text selectable style={{ fontSize: sm, color: c.statusDanger }}>
          {error}
        </Text>
      )}
      {!pending && note.trim() && (
        <Text selectable style={{ fontSize: sm, color: c.foregroundMuted }}>
          未发送的草稿 · {note}
        </Text>
      )}
    </View>
  );
}
