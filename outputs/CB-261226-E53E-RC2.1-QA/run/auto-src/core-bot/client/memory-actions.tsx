import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { manageMemoryRpc, type MemoryEntry } from "../shared/contracts";
import { ActionButton } from "./controls";
import type { Target } from "./state";

export function MemoryActions({
  agentId,
  theme,
  target,
  close,
}: Pick<PluginScreenProps, "theme"> & {
  agentId: string;
  target: Target;
  close: () => void;
}) {
  const rpc = useRpc(manageMemoryRpc);
  const [query, setQuery] = useState("");
  const [rows, show] = useState<MemoryEntry[]>([]);
  const [editing, setEditing] = useState<{ record: MemoryEntry; forget: boolean }>();
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("留空可查询最近 50 条约定");
  const [busy, setBusy] = useState(false);
  const scope = {
    agentId,
    ...(target.projectId && { serverId: target.serverId, projectId: target.projectId }),
  };
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!editing) {
        const list = await rpc({ ...scope, op: "search", query });
        show(list);
        setFeedback(list.length ? "核对要操作的条目" : "未找到约定");
      } else {
        const { record, forget } = editing;
        if (!record.revision) throw Error("请重新查询");
        await rpc({
          ...scope,
          id: record.id,
          revision: record.revision,
          confirm: true,
          ...(forget ? { op: "forget" as const } : { op: "edit" as const, content: draft }),
        });
        setEditing(undefined);
        setDraft("");
        show([]);
        setFeedback(forget ? "已遗忘" : "已更正");
      }
    } catch {
      show([]);
      setFeedback("未能确认更改。记忆可能已变化，请返回重新查询，并检查权限和内容。");
    } finally {
      setBusy(false);
    }
  };
  const text = { color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 13 };
  const field = {
    ...text,
    minHeight: 40,
    padding: 6,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: 8,
  };
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ ...text, flex: 1 }}>
          {target.projectId ? "项目约定 · " + target.label : "共同记忆"}
        </Text>
        <ActionButton
          label="返回"
          showLabel
          theme={theme}
          disabled={busy}
          onPress={() => (editing ? setEditing(undefined) : close())}
        />
      </View>
      <Text style={text}>{feedback}</Text>
      {editing ? (
        <View style={{ gap: 6 }}>
          <Text selectable style={text}>
            原文 · {editing.record.content}
          </Text>
          {editing.forget ? (
            <Text style={text}>确认遗忘这条约定？此操作无法撤销。</Text>
          ) : (
            <TextInput
              accessibilityLabel="更正后的约定"
              multiline
              style={field}
              value={draft}
              editable={!busy}
              onChangeText={setDraft}
            />
          )}
          <ActionButton
            label={editing.forget ? "确认遗忘" : "确认更正"}
            showLabel
            primary
            theme={theme}
            disabled={
              busy ||
              (!editing.forget &&
                (!draft.trim() || draft.trim().length > 500 || draft.trim() === editing.record.content))
            }
            onPress={() => void run()}
          />
        </View>
      ) : (
        <>
          <TextInput
            style={field}
            maxLength={256}
            editable={!busy}
            accessibilityLabel="记忆关键词"
            placeholder="搜索约定"
            value={query}
            onChangeText={setQuery}
          />
          <ActionButton theme={theme} label="查询" showLabel disabled={busy} onPress={() => void run()} />
          {rows.map((record) => (
            <View key={record.id} style={{ gap: 4 }}>
              <Text selectable style={text}>
                {record.content}
              </Text>
              <View style={{ flexDirection: "row", gap: 4 }}>
                {[false, true].map((forget) => (
                  <ActionButton
                    key={String(forget)}
                    theme={theme}
                    showLabel
                    label={forget ? "遗忘" : "更正"}
                    disabled={busy || !record.revision}
                    onPress={() => {
                      setEditing({ record, forget });
                      setDraft(record.content);
                      setFeedback("请核对下面的内容");
                    }}
                  />
                ))}
              </View>
            </View>
          ))}
        </>
      )}
    </View>
  );
}
