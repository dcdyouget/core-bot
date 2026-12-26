import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, type ScrollView as List, type TextInput as Input } from "react-native";
import { searchMessagesRpc, type MonitorSnapshot } from "../shared/contracts";
import { shouldSubmit } from "./state";

type RoleFilter = "all" | "user" | "bot";

function HighlightedPreview({
  text,
  query,
  color,
  highlightColor,
  fontSize,
}: {
  text: string;
  query: string;
  color: string;
  highlightColor: string;
  fontSize: number;
}) {
  const term = query.trim();
  if (!term) {
    return (
      <Text numberOfLines={2} style={{ fontSize, color }}>
        {text}
      </Text>
    );
  }
  const lower = text.toLowerCase();
  const needle = term.toLowerCase();
  const parts: { value: string; match: boolean }[] = [];
  let index = 0;
  while (index < text.length) {
    const found = lower.indexOf(needle, index);
    if (found < 0) {
      parts.push({ value: text.slice(index), match: false });
      break;
    }
    if (found > index) parts.push({ value: text.slice(index, found), match: false });
    parts.push({ value: text.slice(found, found + term.length), match: true });
    index = found + term.length;
  }
  return (
    <Text numberOfLines={2} style={{ fontSize, color }}>
      {parts.map((part, idx) =>
        part.match ? (
          <Text key={idx} style={{ color: highlightColor, fontWeight: "600" }}>
            {part.value}
          </Text>
        ) : (
          part.value
        ),
      )}
    </Text>
  );
}

export function MessageSearch({
  theme,
  snapshot,
  close,
  locate,
}: {
  theme: PluginTheme;
  snapshot: MonitorSnapshot;
  close(): void;
  locate(id: string): void;
}) {
  const search = useRpc(searchMessagesRpc);
  const input = useRef<Input>(null);
  const list = useRef<List>(null);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [cursor, setCursor] = useState(0);
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const base = theme.fontSize?.base ?? 14;

  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 150);
    return () => clearTimeout(timer);
  }, [text]);

  const results = useQuery({
    queryKey: [
      "core-bot",
      snapshot.selfServerId,
      snapshot.botAgentId,
      "search",
      query,
      snapshot.messageRevision,
      snapshot.messages.at(-1)?.id,
    ],
    queryFn: () => search({ agentId: snapshot.botAgentId!, query }),
    placeholderData: (prev) => prev,
    gcTime: 0,
  });

  const items = useMemo(() => {
    const rows = results.data ?? [];
    if (role === "all") return rows;
    return rows.filter((m) => m.role === role);
  }, [results.data, role]);

  const activeCursor = items.length ? Math.min(cursor, items.length - 1) : 0;
  const initialLoading = results.isLoading && !results.data;
  const refreshing = results.isFetching || text.trim() !== query;

  const hint = initialLoading
    ? "正在查找…"
    : results.error?.message ||
      (!items.length
        ? query || role !== "all"
          ? "没有匹配的消息"
          : "暂无消息"
        : query
          ? `找到 ${items.length} 条匹配${(results.data?.length ?? 0) >= 50 ? "（最多显示最近 50 条）" : ""}`
          : `最近 ${items.length} 条消息`);

  const selectResult = (id: string) => {
    close();
    locate(id);
  };

  return (
    <Modal
      open
      title="搜索消息"
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: c.surface2,
            borderRadius: 8,
            paddingHorizontal: 10,
            gap: 8,
          }}
        >
          <Icon name="Search" size={15} color={c.foregroundMuted} />
          <TextInput
            ref={input}
            autoFocus
            value={text}
            maxLength={256}
            onChangeText={(next) => {
              setText(next);
              setCursor(0);
              list.current?.scrollTo({ y: 0, animated: false });
            }}
            onKeyPress={(e) => {
              const k = e.nativeEvent as typeof e.nativeEvent & {
                isComposing?: boolean;
                keyCode?: number;
              };
              if (k.isComposing || k.keyCode === 229) return;
              if (k.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
              } else if (k.key === "ArrowDown" || k.key === "ArrowUp") {
                if (!items.length) return;
                e.preventDefault();
                const next = Math.max(
                  0,
                  Math.min(items.length - 1, activeCursor + (k.key === "ArrowUp" ? -1 : 1)),
                );
                setCursor(next);
                list.current?.scrollTo({ y: Math.max(0, (next - 2) * 64), animated: false });
              } else if (shouldSubmit(k)) {
                e.preventDefault();
                const picked = items[activeCursor];
                if (picked) selectResult(picked.id);
              }
            }}
            accessibilityLabel="搜索聊天记录"
            placeholder="输入消息内容或项目名"
            placeholderTextColor={c.foregroundMuted}
            style={{
              flex: 1,
              color: c.foreground,
              paddingVertical: 10,
              outlineWidth: 0,
              fontSize: base,
            }}
          />
          {!!text && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              onPress={() => {
                setText("");
                setQuery("");
                setCursor(0);
                input.current?.focus();
              }}
              hitSlop={6}
            >
              <Icon name="X" size={14} color={c.foregroundMuted} />
            </Pressable>
          )}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {(
            [
              ["all", "全部"],
              ["user", "我"],
              ["bot", "Core Bot"],
            ] as const
          ).map(([value, label]) => {
            const active = role === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setRole(value);
                  setCursor(0);
                  list.current?.scrollTo({ y: 0, animated: false });
                }}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: active ? c.surface2 : pressed || hovered ? c.surface1 : undefined,
                  borderWidth: 1,
                  borderColor: active ? c.border : "transparent",
                })}
              >
                <Text
                  style={{
                    fontSize: sm,
                    color: active ? c.foreground : c.foregroundMuted,
                    fontWeight: active ? "500" : "400",
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
          <View style={{ flex: 1 }} />
          <Text
            numberOfLines={1}
            style={{
              color: results.error ? c.statusDanger : c.foregroundMuted,
              fontSize: sm,
              flexShrink: 1,
            }}
          >
            {refreshing && !initialLoading ? "更新中…" : hint}
          </Text>
        </View>

        <ScrollView ref={list} style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
          {!initialLoading && !items.length && (
            <Text style={{ color: c.foregroundMuted, padding: 16, textAlign: "center", fontSize: sm }}>
              {results.error ? results.error.message : hint}
            </Text>
          )}
          {!initialLoading &&
            items.map((m, i) => (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                onPress={() => selectResult(m.id)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  gap: 4,
                  padding: 10,
                  borderRadius: 7,
                  backgroundColor: pressed || hovered || activeCursor === i ? c.surface2 : undefined,
                })}
              >
                <Text numberOfLines={1} style={{ fontSize: sm, color: c.foregroundMuted }}>
                  {m.role === "user" ? "我" : m.role === "bot" ? "Core Bot" : "提示"} ·{" "}
                  {new Date(m.createdAt).toLocaleString()}
                  {m.target ? " · " + m.target : ""}
                </Text>
                <HighlightedPreview
                  text={m.preview}
                  query={query}
                  color={c.foreground}
                  highlightColor={c.accent}
                  fontSize={base}
                />
              </Pressable>
            ))}
        </ScrollView>
      </Modal.Content>
    </Modal>
  );
}
