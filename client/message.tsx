import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { ScrollView, Markdown, copyText, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { ChatMessage, WorkerLink } from "../shared/contracts";
import { ActionButton } from "./controls";
import { contextActions, trackSelection } from "./web";
import { quoteOf, type Quote, type Outgoing } from "./state";

export function Excerpt({
  quote,
  theme,
  locate,
  cancel,
}: {
  quote: Partial<Quote>;
  theme: PluginTheme;
  locate: (id: string) => void;
  cancel?: () => void;
}) {
  const c = theme.colors,
    sm = theme.fontSize?.sm ?? 12;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderLeftWidth: 2,
        borderLeftColor: c.foregroundMuted,
        paddingLeft: 9,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="定位原消息"
        style={{ flexShrink: 1, ...(cancel ? { flexGrow: 1 } : {}) }}
        onPress={() => locate(quote.replyToMessageId!)}
      >
        <Text
          numberOfLines={cancel ? 2 : 1}
          style={{ color: c.foregroundMuted, fontSize: sm, lineHeight: sm * 1.5 }}
        >
          <Text style={{ fontWeight: "600" }}>{quote.quotedRole === "user" ? "你" : "Core Bot"}</Text>　
          {quote.quotedText?.replace(/\s+/g, " ") || "查看原消息"}
        </Text>
      </Pressable>
      {cancel && <ActionButton theme={theme} icon="X" label="取消引用" onPress={cancel} />}
    </View>
  );
}

export function Message({
  message: m,
  theme,
  openWorker,
  task,
  local,
  retry,
  quote,
  locate,
  disabled,
  highlight,
  showLink,
}: Pick<PluginScreenProps, "theme"> & {
  openWorker: (task: WorkerLink) => void;
  message: ChatMessage;
  task?: WorkerLink;
  local?: Outgoing;
  retry: (model?: string) => void;
  quote: (q: Quote) => void;
  locate: (id: string) => void;
  disabled: boolean;
  highlight: boolean;
  showLink: boolean;
}) {
  const c = theme.colors,
    sm = theme.fontSize?.sm ?? 12,
    content = theme.fontSize?.content ?? 15;
  const [menu, setMenu] = useState(false),
    [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState("");
  const body = useRef<View>(null),
    toast = useToast();
  const native = Platform.OS !== "web";
  const [touch, setTouch] = useState(native);
  const press = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => clearTimeout(press.current);
  useEffect(() => stop, []);
  useEffect(() => contextActions(body.current, () => setMenu(true)), []);
  useEffect(() => {
    if (menu) return trackSelection(body.current, setSelection);
  }, [menu]);
  const user = m.role === "user";
  const failed = local?.status === "failed";
  const status = failed
    ? local?.error || "发送失败"
    : m.waitReason
      ? m.waitReason
      : local?.status === "sending"
      ? "发送中"
      : m.delivery === "queued"
        ? "已接收"
        : m.delivery === "processing"
          ? "处理中"
          : m.delivery === "sent"
            ? "已发送"
            : m.delivery === "paused"
              ? m.jobId ? "需要确认" : "等待模型恢复"
              : m.delivery === "stopped"
                ? "已停止"
                : "";
  const time = new Date(m.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const reply = (part?: string) => {
    quote(quoteOf(m, part));
    setSelecting(false);
    setMenu(false);
    setSelection("");
  };
  if (m.role === "notice")
    return (
      <Text selectable style={{ color: c.statusDanger, fontSize: sm }}>
        {m.text}
      </Text>
    );
  return (
    <View
      onPointerEnter={(e) => {
        if (e.nativeEvent.pointerType === "mouse") {
          setTouch(false);
          setMenu(true);
        }
      }}
      onPointerLeave={(e) => {
        if (e.nativeEvent.pointerType === "mouse") {
          setMenu(false);
          setSelection("");
        }
      }}
      onTouchStart={() => {
        setTouch(true);
        stop();
        press.current = setTimeout(() => setMenu(true), 450);
      }}
      onTouchMove={stop}
      onTouchEnd={stop}
      onTouchCancel={stop}
      style={{ alignItems: user ? "flex-end" : "flex-start", minWidth: 0 }}
    >
      <View
        testID={user ? "core-bot-user" : "core-bot-reply"}
        style={{
          maxWidth: user ? "87%" : "96%",
          minWidth: 0,
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: 16,
          ...(user ? { borderBottomRightRadius: 5 } : { borderBottomLeftRadius: 5 }),
          backgroundColor: user ? c.surface2 : c.surface1,
          borderWidth: highlight ? 1.5 : 1,
          borderColor: highlight ? c.accent : failed ? c.statusDanger : user ? c.surface2 : c.border,
          gap: 7,
        }}
      >
        {m.replyToMessageId && showLink && <Excerpt quote={m} theme={theme} locate={locate} />}
        <View
          ref={body}
          onPointerDown={() => setSelection("")}
          collapsable={false}
          style={{ minWidth: 0, maxWidth: "100%" }}
        >
          {user ? (
            <Text selectable style={{ color: c.foreground, fontSize: content, lineHeight: content * 1.52 }}>
              {m.text}
            </Text>
          ) : (
            <Markdown>{m.text}</Markdown>
          )}
        </View>
        {task?.workerAgentId && (
          <View style={{ alignSelf: "flex-start", maxWidth: "100%" }}>
            <ActionButton
              theme={theme}
              icon="ArrowUpRight"
              label={task.title}
              showLabel
              onPress={() => openWorker(task)}
            />
          </View>
        )}
      </View>
      <View
        style={{
          width: "100%",
          height: 30,
          flexDirection: user ? "row-reverse" : "row",
          gap: 5,
          alignItems: "center",
        }}
      >
        {(!menu || failed) && (
          <Text
            numberOfLines={1}
            style={{ fontSize: sm, color: failed ? c.statusDanger : c.foregroundMuted, flexShrink: 1 }}
          >
            {[m.originLabel, user ? m.target : undefined, time, m.editedAt ? "已编辑" : status]
              .filter(Boolean)
              .join("  ·  ")}
          </Text>
        )}
        {failed && !local.models && (
          <ActionButton
            theme={theme}
            icon="RefreshCw"
            label={local.projectConflict ? "取回原文" : "重试"}
            showLabel
            disabled={disabled}
            onPress={() => retry()}
          />
        )}
        {native && !menu && (
          <ActionButton theme={theme} label="消息操作" icon="Ellipsis" onPress={() => setMenu(true)} />
        )}
        {menu && !failed && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <ActionButton
              theme={theme}
              icon="Copy"
              label="复制消息"
              onPress={() =>
                void copyText(m.text).then(
                  () => toast.show("已复制"),
                  () => toast.error("复制失败，请选择文字复制"),
                )
              }
            />
            {local?.status !== "sending" && (
              <>
                <ActionButton theme={theme} icon="Reply" label="回复整条消息" onPress={() => reply()} />
                {(!!selection || touch) && (
                  <ActionButton
                    theme={theme}
                    icon="Quote"
                    label="引用选中文字"
                    showLabel
                    onPress={() => (selection ? reply(selection) : setSelecting(true))}
                  />
                )}
              </>
            )}
            {touch && <ActionButton theme={theme} label="关闭操作" icon="X" onPress={() => setMenu(false)} />}
          </View>
        )}
      </View>
      {failed && (
        <Text selectable style={{ color: c.statusDanger, fontSize: sm }}>
          {local.error}
        </Text>
      )}
      {failed && local.models && (
        <ScrollView style={{ maxHeight: 150 }}>
          {local.models.map((model) => (
            <View key={model} style={{ alignItems: "flex-start" }}>
              <ActionButton
                theme={theme}
                label={"用 " + model + " 发送原文"}
                showLabel
                disabled={disabled}
                onPress={() => retry(model)}
              />
            </View>
          ))}
        </ScrollView>
      )}
      {selecting && (
        <Modal open title="选择要引用的文字" onOpenChange={setSelecting}>
          <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }}>
            <TextInput
              multiline
              value={m.text}
              showSoftInputOnFocus={false}
              onSelectionChange={(e) => {
                const { start, end } = e.nativeEvent.selection;
                setSelection(m.text.slice(start, end).trim());
              }}
              style={{ maxHeight: 230, color: c.foreground, fontSize: content }}
            />
            <ActionButton
              theme={theme}
              label="引用选中文字"
              showLabel
              onPress={() => reply(selection)}
              disabled={!selection}
            />
          </Modal.Content>
        </Modal>
      )}
    </View>
  );
}
