import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, TextInput, ScrollView, Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, type TextInput as Input, type ScrollView as List } from "react-native";
import type { MonitorSnapshot } from "../shared/contracts";
import { shouldSubmit, type Target } from "./state";
import { buildTargetRows, type TargetPickerRow } from "./target-scope";

function isInteractiveRow(row: TargetPickerRow) {
  return row.kind !== "empty-host" && row.kind !== "unavailable-host";
}

function isSelectableRow(row: TargetPickerRow): row is Extract<TargetPickerRow, { target: Target }> {
  return row.kind === "auto" || row.kind === "host-all" || row.kind === "project";
}

export function TargetPicker({
  snapshot,
  theme,
  select,
  close,
  current,
}: {
  snapshot: MonitorSnapshot;
  theme: PluginTheme;
  select: (target: Target) => void;
  close: () => void;
  current?: Target;
}) {
  const [query, setQuery] = useState("");
  const [expandedHosts, setExpandedHosts] = useState<Set<string>>(() =>
    current?.serverId ? new Set([current.serverId]) : new Set(),
  );
  const [cursor, setCursor] = useState(0);
  const input = useRef<Input>(null),
    list = useRef<List>(null);
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const base = theme.fontSize?.base ?? 14;

  const rows = useMemo(
    () => buildTargetRows(snapshot, { query, expandedHosts }),
    [snapshot, query, expandedHosts],
  );
  const interactiveIndices = useMemo(
    () => rows.reduce<number[]>((acc, row, index) => (isInteractiveRow(row) ? [...acc, index] : acc), []),
    [rows],
  );
  const activeCursor = interactiveIndices.includes(cursor)
    ? cursor
    : (interactiveIndices[0] ?? 0);

  const searching = query.trim().length > 0;

  const choose = (t: Target) => {
    close();
    select(t);
  };

  const toggleHost = (serverId: string, force?: boolean) => {
    if (searching) return;
    setExpandedHosts((prev) => {
      const next = new Set(prev);
      const shouldOpen = force ?? !next.has(serverId);
      if (shouldOpen) next.add(serverId);
      else next.delete(serverId);
      return next;
    });
  };

  const moveCursor = (direction: 1 | -1) => {
    if (!interactiveIndices.length) return;
    const pos = interactiveIndices.indexOf(activeCursor);
    const nextPos = Math.max(0, Math.min(interactiveIndices.length - 1, (pos < 0 ? 0 : pos) + direction));
    const nextIndex = interactiveIndices[nextPos];
    setCursor(nextIndex);
    list.current?.scrollTo({ y: Math.max(0, (nextIndex - 3) * 40), animated: false });
  };

  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Modal
      title="选择目标主机或项目"
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            borderRadius: 8,
            backgroundColor: c.surface2,
            paddingHorizontal: 10,
            gap: 8,
          }}
        >
          <Icon name="Search" size={15} color={c.foregroundMuted} />
          <TextInput
            ref={input}
            autoFocus
            value={query}
            accessibilityLabel="搜索主机或项目"
            onChangeText={(v) => {
              setQuery(v);
              const nextRows = buildTargetRows(snapshot, { query: v, expandedHosts });
              const firstSelectable = v.trim()
                ? nextRows.findIndex(isSelectableRow)
                : nextRows.findIndex(isInteractiveRow);
              setCursor(firstSelectable >= 0 ? firstSelectable : 0);
              list.current?.scrollTo({ y: 0, animated: false });
            }}
            onKeyPress={(e) => {
              const k = e.nativeEvent as typeof e.nativeEvent & {
                isComposing?: boolean;
                keyCode?: number;
              };
              if (k.isComposing || k.keyCode === 229) return;
              const currentRow = rows[activeCursor];
              if (k.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
              } else if (k.key === "ArrowDown" || k.key === "ArrowUp") {
                e.preventDefault();
                moveCursor(k.key === "ArrowUp" ? -1 : 1);
              } else if (k.key === "ArrowRight" && currentRow?.kind === "host" && !currentRow.expanded) {
                e.preventDefault();
                toggleHost(currentRow.serverId, true);
              } else if (k.key === "ArrowLeft" && !searching && currentRow) {
                if (currentRow.kind === "host" && currentRow.expanded) {
                  e.preventDefault();
                  toggleHost(currentRow.serverId, false);
                } else if (currentRow.kind === "host-all" || currentRow.kind === "project") {
                  const hostIdx = rows.findIndex(
                    (r) => r.kind === "host" && r.serverId === currentRow.serverId,
                  );
                  if (hostIdx >= 0) {
                    e.preventDefault();
                    toggleHost(currentRow.serverId, false);
                    setCursor(hostIdx);
                  }
                }
              } else if (shouldSubmit(k)) {
                e.preventDefault();
                if (!currentRow) return;
                if (currentRow.kind === "host") toggleHost(currentRow.serverId);
                else if (isSelectableRow(currentRow)) choose(currentRow.target);
              }
            }}
            placeholder="搜索主机或项目"
            placeholderTextColor={c.foregroundMuted}
            style={{
              flex: 1,
              outlineWidth: 0,
              paddingVertical: 10,
              color: c.foreground,
              fontSize: base,
            }}
          />
          {!!query && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              onPress={() => {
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

        <ScrollView ref={list} style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
          {!rows.length && (
            <Text style={{ color: c.foregroundMuted, padding: 16, textAlign: "center" }}>
              没有匹配结果，请换个关键词
            </Text>
          )}
          {rows.map((row, i) => {
            if (row.kind === "empty-host" || row.kind === "unavailable-host") {
              return (
                <View
                  key={row.key}
                  style={{
                    marginLeft: 18,
                    borderLeftWidth: 1,
                    borderLeftColor: c.border,
                    paddingLeft: 16,
                    paddingVertical: 8,
                  }}
                >
                  <Text style={{ color: c.foregroundMuted, fontSize: sm }}>
                    {row.kind === "empty-host" ? "该主机暂无已注册项目" : row.reason}
                  </Text>
                </View>
              );
            }

            if (row.kind === "host") {
              const hasActiveSelection = current?.serverId === row.serverId;
              return (
                <Pressable
                  key={row.key}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: row.expanded }}
                  onPress={() => {
                    setCursor(i);
                    toggleHost(row.serverId);
                  }}
                  style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    height: 40,
                    borderRadius: 7,
                    paddingHorizontal: 10,
                    backgroundColor: pressed || hovered || activeCursor === i ? c.surface2 : undefined,
                  })}
                >
                  <Icon
                    name={row.expanded ? "ChevronDown" : "ChevronRight"}
                    color={c.foregroundMuted}
                    size={15}
                  />
                  <Icon
                    name="Monitor"
                    color={hasActiveSelection ? c.accent : c.foregroundMuted}
                    size={16}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: c.foreground,
                      fontSize: base,
                      fontWeight: "500",
                      flexShrink: 1,
                    }}
                  >
                    {row.label}
                  </Text>
                  {row.isLocal && (
                    <Text style={{ color: c.foregroundMuted, fontSize: sm }}>本机</Text>
                  )}
                  <View style={{ flex: 1 }} />
                  {hasActiveSelection && !row.expanded && (
                    <Text style={{ color: c.accent, fontSize: sm }}>已选</Text>
                  )}
                  <Text style={{ color: c.foregroundMuted, fontSize: sm }}>
                    {row.projectCount == null ? "读取失败" : row.projectCount + " 个项目"}
                  </Text>
                </Pressable>
              );
            }

            const target = row.target;
            const selected =
              Boolean(current) &&
              target.serverId === current?.serverId &&
              target.projectId === current?.projectId;
            const nested = row.kind === "host-all" || (row.kind === "project" && row.nested);

            const content = (
              <Pressable
                key={nested ? undefined : row.key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => choose(target)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  height: 38,
                  borderRadius: 7,
                  paddingHorizontal: 10,
                  backgroundColor: pressed || hovered || activeCursor === i ? c.surface2 : undefined,
                })}
              >
                <Icon
                  name={
                    row.kind === "auto"
                      ? "Compass"
                      : row.kind === "host-all"
                        ? "Layers"
                        : "Folder"
                  }
                  color={selected ? c.accent : c.foregroundMuted}
                  size={15}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color: row.kind === "host-all" ? c.foregroundMuted : c.foreground,
                    fontSize: base,
                    flex: 1,
                  }}
                >
                  {row.kind === "project" ? row.projectName : row.kind === "host-all" ? row.label : target.label}
                </Text>
                {selected && <Icon name="Check" color={c.accent} size={16} />}
              </Pressable>
            );

            if (!nested) return content;

            return (
              <View
                key={row.key}
                style={{
                  marginLeft: 18,
                  borderLeftWidth: 1,
                  borderLeftColor: c.border,
                  paddingLeft: 8,
                }}
              >
                {content}
              </View>
            );
          })}
        </ScrollView>
      </Modal.Content>
    </Modal>
  );
}
