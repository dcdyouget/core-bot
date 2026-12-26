import { useComposers, useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { AgentChat, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { memo, useMemo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, StyleSheet, Text, View, type ScrollView as NativeScrollView } from "react-native";
import {
  CORE_BOT_SCOPE_KEY,
  nativeComposerRpc,
  previousMessagesRpc,
  sendMessageRpc,
  type MonitorSnapshot,
  type ChatMessage,
  type WorkerLink,
} from "../shared/contracts";
import { quotedDraft, quotedPrompt } from "../shared/native-message";
import { Arrival, useReducedMotion, WorkingIndicator } from "./chat-motion";
import { ActionButton } from "./controls";
import { DecisionMessage } from "./decision-card";
import {
  conversationState,
  deliver,
  isValidTarget,
  mergedMessages,
  reconcile,
  shouldAnimate,
  shouldFollow,
  visibleUnread,
  type Outgoing,
  type Quote,
} from "./state";
import { Message } from "./message";
import { MessageSearch } from "./message-search";
import { observeComposer, focusEmbeddedComposer } from "./web";
import { currentTarget } from "./target-scope";

type Props = Pick<PluginScreenProps, "theme"> & {
  openWorker: (task: WorkerLink) => void;
  snapshot: MonitorSnapshot;
  compact: boolean;
  hidden: boolean;
  disabled: boolean;
  searching: boolean;
  closeSearch: () => void;
  updatingTarget: boolean;
};

const controls = { controls: "all", placeholder: "给 Core Bot 发消息…" } as const;

// Mount one native sender for the lifetime of this primary agent. Changing
// model, provider, draft, queue, width or panel never replaces the sender.
const MainChat = memo(function MainChat({
  agentId,
  report,
  reportWidth,
}: {
  agentId: string;
  report: (n: number | null) => void;
  reportWidth: (n: number | null) => void;
}) {
  const root = useRef<View>(null);
  useLayoutEffect(() => observeComposer(root.current, report, reportWidth), [report, reportWidth]);
  return (
    <View ref={root} collapsable={false} style={StyleSheet.absoluteFill}>
      <AgentChat agentId={agentId} composer={controls} />
    </View>
  );
});

export function Conversation(props: Props) {
  const { snapshot: s, theme, compact, hidden, disabled, updatingTarget } = props;
  const agentId = s.botAgentId!;
  const store = conversationState(s.selfServerId, agentId);
  const [composer] = useComposers({ agentId });
  const send = useRpc(sendMessageRpc);
  const check = useRpc(nativeComposerRpc);
  const ready = useQuery({
    queryKey: ["core-bot", s.selfServerId, "native-composer", agentId],
    queryFn: () => check({ agentId }),
    staleTime: 30000,
    retry: 1,
    refetchOnWindowFocus: false,
    enabled: !disabled,
  });
  const toast = useToast();
  const [locating, locate] = useState("");
  const reduced = useReducedMotion();
  const [dock, setDock] = useState<number | null | undefined>();
  const [columnWidth, setColumnWidth] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const { outbox, quote: savedQuote } = useSyncExternalStore(store.subscribe, store.get);
  // setPrompt and the composer subscription may update in separate renders.
  // Derive the actions from the actual draft, including after a screen remount.
  const prompt = composer?.prompt ?? "";
  const savedPrefix = useMemo(() => savedQuote && quotedPrompt(savedQuote), [savedQuote]);
  const quote =
    savedPrefix && prompt.startsWith(savedPrefix) ? savedQuote : quotedDraft(prompt, s.messages)?.quote;
  const c = theme.colors;
  const target = currentTarget(composer?.agent.metadata[CORE_BOT_SCOPE_KEY]);
  const valid = isValidTarget(s, target);
  const mounted = !s.botInitError && !ready.isError && !disabled;
  const showComposer = mounted && valid && !disabled && !s.botPause;
  const canSend = showComposer && !updatingTarget;
  const fallback = showComposer && dock === null;
  const showMessages = !fallback || reading;
  const chatMaxWidth = columnWidth ?? 800;
  const chatPadding = compact ? 12 : 16;
  const embed = useRef<View>(null);
  const focus = () => {
    setReading(false);
    requestAnimationFrame(() => focusEmbeddedComposer(embed.current));
  };
  const destination = JSON.stringify([target.serverId, target.projectId]);
  const previousTarget = useRef(destination);
  useEffect(() => {
    if (updatingTarget || !composer) return;
    const changed = previousTarget.current !== destination;
    previousTarget.current = destination;
    if (changed && canSend && !hidden) focus();
  }, [destination, updatingTarget, canSend, hidden, !!composer]);
  useEffect(() => reconcile(store, s.messages), [s.messages, store]);
  useEffect(() => {
    if (props.searching) setReading(true);
  }, [props.searching]);
  const setQuote = (next?: Quote) => {
    if (!composer || !canSend) return;
    const previous = quote && quotedPrompt(quote);
    const draft =
      previous && composer.prompt.startsWith(previous)
        ? composer.prompt.slice(previous.length)
        : composer.prompt;
    const text = (next ? quotedPrompt(next) : "") + draft;
    composer.setPrompt(text);
    store.set({ quote: next });
    focus();
  };
  const retry = (o: Outgoing) => {
    const { message: m, target } = o;
    if (!canSend || !isValidTarget(s, target)) {
      toast.error("发送目标不可用，请重新选择");
      return;
    }
    void deliver(store, o, () =>
      send({
        agentId,
        text: m.text,
        clientMessageId: m.id,
        serverId: target.serverId,
        projectId: target.projectId,
        replyToMessageId: m.replyToMessageId,
        quotedText: m.quotedText,
        quotedEditedAt: m.quotedEditedAt,
      }),
    );
  };
  const invokeQuote = useRef(setQuote);
  invokeQuote.current = setQuote;
  const composing = useRef(composer);
  composing.current = composer;
  const transcript = useMemo(
    () => (
      <Transcript
        {...props}
        hidden={hidden || !showMessages}
        disabled={!canSend}
        reduced={reduced}
        locate={locate}
        locating={locating}
        outbox={outbox}
        retry={retry}
        chatMaxWidth={chatMaxWidth}
        chatPadding={chatPadding}
        onQuote={(q) => invokeQuote.current(q)}
        fill={(text) => {
          const input = composing.current;
          if (!input || !canSend) return;
          if (input.prompt) return toast.show("请先处理当前草稿");
          input.setPrompt(text);
          focus();
        }}
      />
    ),
    [
      s,
      compact,
      hidden,
      showMessages,
      canSend,
      reduced,
      locating,
      outbox,
      chatMaxWidth,
      chatPadding,
      theme,
      props.openWorker,
    ],
  );
  const processing = s.messages.find((m) => m.delivery === "processing");
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {fallback && (
        <View style={{ alignItems: "flex-end", paddingHorizontal: 8 }}>
          <ActionButton
            theme={theme}
            icon={reading ? "Keyboard" : "MessagesSquare"}
            showLabel
            label={reading ? "返回输入" : "查看消息"}
            onPress={() => setReading(!reading)}
          />
        </View>
      )}
      <View style={{ flex: 1, minHeight: 0 }}>
        {mounted && (
          <View
            ref={embed}
            collapsable={false}
            pointerEvents={updatingTarget ? "none" : "auto"}
            style={{
              ...StyleSheet.absoluteFillObject,
              display: showComposer && !(fallback && reading) ? "flex" : "none",
            }}
          >
            <MainChat agentId={agentId} report={setDock} reportWidth={setColumnWidth} />
          </View>
        )}
        <View
          style={{
            ...StyleSheet.absoluteFillObject,
            bottom: showComposer && dock ? dock : 0,
            display: showMessages ? "flex" : "none",
            backgroundColor: c.surface0,
          }}
        >
          {transcript}
          <View
            style={{
              width: "100%",
              alignItems: "center",
              paddingHorizontal: chatPadding,
              paddingVertical: 4,
            }}
          >
            <View style={{ width: "100%", maxWidth: chatMaxWidth }}>
              {ready.isError && !s.botInitError ? (
                <ActionButton
                  theme={theme}
                  icon="RefreshCw"
                  label="重新连接输入框"
                  showLabel
                  onPress={() => void ready.refetch()}
                />
              ) : s.botWorking && !disabled ? (
                <WorkingIndicator theme={theme} reduced={reduced} subject={processing?.text.slice(0, 36)} />
              ) : null}
              {quote && canSend && (
                <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
                  <ActionButton
                    theme={theme}
                    icon="Reply"
                    label="定位原消息"
                    showLabel
                    onPress={() => locate(quote.replyToMessageId)}
                  />
                  <ActionButton
                    theme={theme}
                    icon="X"
                    label="取消引用"
                    showLabel
                    onPress={() => setQuote()}
                  />
                </View>
              )}
            </View>
          </View>
        </View>
      </View>
      {props.searching && (
        <MessageSearch theme={theme} snapshot={s} close={props.closeSearch} locate={locate} />
      )}
    </View>
  );
}

function Transcript({
  snapshot,
  theme,
  compact,
  hidden,
  disabled,
  openWorker,
  outbox,
  reduced,
  locate,
  locating,
  retry,
  chatMaxWidth,
  chatPadding,
  onQuote,
  fill,
}: Props & {
  outbox: Outgoing[];
  reduced: boolean;
  locate: (id: string) => void;
  locating: string;
  retry: (o: Outgoing) => void;
  chatMaxWidth: number;
  chatPadding: number;
  onQuote: (q: Quote) => void;
  fill: (draft: string) => void;
}) {
  const store = conversationState(snapshot.selfServerId, snapshot.botAgentId!);
  const scroll = store.scroll;
  const c = theme.colors;
  const list = useRef<NativeScrollView>(null);
  const previous = useRpc(previousMessagesRpc);
  const toast = useToast();
  const [pageCount, setPageCount] = useState(scroll.pages);
  const [away, setAway] = useState(!scroll.follow);
  const [highlight, highlightId] = useState("");
  const positions = useRef(new Map<string, number>());
  const seen = useRef(new Set([...snapshot.messages.map((m) => m.id), ...outbox.map((o) => o.message.id)]));
  const { at } = useSyncExternalStore(store.read.subscribe, store.read.get);
  const unread = visibleUnread(snapshot.messages, at);
  const latest = snapshot.messages.at(-1)?.createdAt;
  useEffect(() => {
    if (!hidden && !away && latest && at !== latest) store.read.set({ at: latest });
  }, [hidden, away, latest, store, at]);
  const boundary = snapshot.messages[0]?.id;
  // Use the first live message as the cursor so incoming replies do not leave gaps.
  const history = useQuery<{ messages: ChatMessage[]; hasEarlierMessages: boolean }>({
    queryKey: [
      "core-bot",
      snapshot.selfServerId,
      snapshot.botAgentId,
      "history",
      boundary,
      snapshot.messageRevision,
      pageCount,
    ],
    enabled: pageCount > 0 && snapshot.hasEarlierMessages && Boolean(boundary),
    placeholderData: (prev) => prev,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const messages: ChatMessage[] = [];
      let before = boundary;
      let hasEarlierMessages = true;
      for (let i = 0; i < pageCount && hasEarlierMessages && before && !signal.aborted; i++) {
        const page = await previous({ agentId: snapshot.botAgentId!, before });
        messages.unshift(...page.messages);
        before = page.messages[0]?.id;
        hasEarlierMessages = page.hasEarlierMessages;
      }
      return { messages, hasEarlierMessages };
    },
  });
  const earlier = snapshot.hasEarlierMessages ? history.data : undefined;
  const more = earlier?.hasEarlierMessages ?? snapshot.hasEarlierMessages;
  const decisions = snapshot.decisions.filter((d) => d.sourceType !== "permission" || d.status === "pending");
  const items = [...mergedMessages(earlier?.messages ?? [], snapshot.messages, outbox), ...decisions];
  // Client and host clocks can differ. Keep unacknowledged messages in local
  // submission order after the confirmed transcript.
  const pendingIds = new Set(
    outbox
      .filter((o) => o.status === "sending" && !snapshot.messages.some((m) => m.id === o.message.id))
      .map((o) => o.message.id),
  );
  items.sort((a, b) =>
    pendingIds.has(a.id) || pendingIds.has(b.id)
      ? Number(pendingIds.has(a.id)) - Number(pendingIds.has(b.id))
      : a.createdAt.localeCompare(b.createdAt),
  );
  const restore = () => {
    if (hidden) return;
    if (scroll.follow) list.current?.scrollToEnd({ animated: false });
    else {
      const anchor = positions.current.get(scroll.anchor);
      list.current?.scrollTo({
        y: anchor === undefined ? scroll.y : Math.max(0, anchor + scroll.delta),
        animated: false,
      });
    }
  };
  const loadMore = () => {
    scroll.follow = false;
    setAway(true);
    if (history.isError) void history.refetch();
    else setPageCount(++scroll.pages);
  };
  const jump = (id: string) => {
    const y = positions.current.get(id);
    if (y === undefined) return;
    scroll.follow = false;
    scroll.anchor = id;
    scroll.delta = 8;
    scroll.y = Math.max(0, y + 8);
    setAway(true);
    list.current?.scrollTo({ y: scroll.y, animated: false });
    highlightId(id);
    locate("");
  };
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => highlightId(""), 2200);
    return () => clearTimeout(timer);
  }, [highlight]);
  useEffect(() => {
    if (!locating) return;
    if (items.some((item) => item.id === locating)) {
      jump(locating);
      return;
    }
    if (history.isFetching) return;
    if (more && !history.isError) loadMore();
    else {
      toast.show(history.isError ? "原消息加载失败" : "原消息已撤回或不可用，已保留引用快照");
      locate("");
    }
  }, [locating, earlier, history.isFetching, history.isError, snapshot.messages]);
  useEffect(() => {
    for (const item of items) seen.current.add(item.id);
  });
  useEffect(() => {
    if (!hidden) {
      const timer = setTimeout(restore, 40);
      return () => clearTimeout(timer);
    }
  }, [hidden, compact]);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView
        ref={list}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: "center",
          paddingHorizontal: chatPadding,
          paddingTop: 18,
          paddingBottom: 2,
        }}
        scrollEventThrottle={16}
        onScroll={({ nativeEvent: e }) => {
          if (hidden || !e.layoutMeasurement.height || !e.contentSize.height) return;
          const y = Math.max(0, e.contentOffset.y);
          scroll.follow = shouldFollow(
            scroll.follow,
            scroll.y,
            y,
            e.contentSize.height - e.layoutMeasurement.height - y,
          );
          scroll.y = y;
          const anchor = items.findLast((i) => (positions.current.get(i.id) ?? Infinity) <= y);
          scroll.anchor = anchor?.id ?? "";
          scroll.delta = y - (positions.current.get(scroll.anchor) ?? 0);
          setAway(!scroll.follow);
        }}
        onLayout={restore}
        onContentSizeChange={restore}
      >
        {items.length ? (
          <View style={{ width: "100%", maxWidth: chatMaxWidth, gap: 8 }}>
            {more && (
              <ActionButton
                label={history.isError ? "读取失败，重试" : "加载更早的消息"}
                showLabel
                theme={theme}
                disabled={history.isFetching}
                onPress={loadMore}
              />
            )}
            {items.map((item, i) => {
              const local = outbox.find((o) => o.message.id === item.id);
              const animate =
                shouldAnimate(reduced, seen.current.has(item.id)) &&
                (!!local || snapshot.messages.some((m) => m.id === item.id));
              return (
                <View
                  key={item.id}
                  onLayout={(e) => {
                    positions.current.set(item.id, e.nativeEvent.layout.y);
                    if (locating === item.id) jump(item.id);
                    else if (!scroll.follow && scroll.anchor === item.id) restore();
                  }}
                >
                  {"sourceType" in item ? (
                    <DecisionMessage data={item} theme={theme} />
                  ) : (
                    <Arrival animate={animate} reduced={reduced} bot={item.role === "bot"}>
                      <Message
                        message={item}
                        theme={theme}
                        openWorker={openWorker}
                        task={
                          item.taskId
                            ? snapshot.tasks.find(
                                (t) => t.id === item.taskId && t.workerStatus !== "unverified",
                              )
                            : item.workerLink
                        }
                        local={local}
                        retry={() => local && retry(local)}
                        disabled={disabled}
                        quote={onQuote}
                        locate={locate}
                        highlight={item.id === highlight}
                        showLink={item.role === "user" || items[i - 1]?.id !== item.replyToMessageId}
                      />
                    </Arrival>
                  )}
                </View>
              );
            })}
          </View>
        ) : (
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              paddingVertical: 18,
            }}
          >
            <Icon name="Bot" size={30} color={c.foregroundMuted} />
            <Text style={{ color: c.foreground, fontSize: theme.fontSize?.xl ?? 20, fontWeight: "500" }}>
              今天想聊点什么？
            </Text>
            <Text
              style={{
                color: c.foregroundMuted,
                fontSize: theme.fontSize?.base ?? 14,
                textAlign: "center",
              }}
            >
              直接提问，或先选一个项目。
            </Text>
            {["你可以帮我做什么？", "如何把一个需求拆成小步骤？"].map((label) => (
              <ActionButton
                key={label}
                theme={theme}
                label={label}
                icon="ArrowUpLeft"
                showLabel
                disabled={disabled}
                onPress={() => fill(label)}
              />
            ))}
          </View>
        )}
      </ScrollView>
      {away && (
        <View
          style={{
            position: "absolute",
            bottom: 4,
            zIndex: 3,
            alignSelf: "center",
            borderRadius: 8,
            backgroundColor: c.surface1,
          }}
        >
          <ActionButton
            theme={theme}
            label={unread ? unread + " 条新消息" : "跳到最新消息"}
            icon="ArrowDown"
            showLabel={!!unread}
            active
            onPress={() => {
              scroll.follow = true;
              setAway(false);
              list.current?.scrollToEnd({ animated: !reduced });
            }}
          />
        </View>
      )}
    </View>
  );
}
