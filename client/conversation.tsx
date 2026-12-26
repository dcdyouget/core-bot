import { ComposerBar } from "./composer-bar";
import { useCoreDictation } from "./dictation";
import { selectChatModel } from "./state";
import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Image, Platform, Text, TextInput, View, type ScrollView as NativeScrollView } from "react-native";
import {
  refreshStateRpc,
  previousMessagesRpc,
  sendMessageRpc,
  type MonitorSnapshot,
  type UserTool,
  type ChatMessage,
  type WorkerLink,
} from "../shared/contracts";
import { conflictingWorkerLink } from "../shared/project-binding";
import { messageOrder } from "../shared/message-order";
import { Arrival, useReducedMotion } from "./chat-motion";
import { MemoryActions } from "./memory-actions";
import { requestsReadOnly } from "../shared/intent";
import { ActionButton } from "./controls";
import { DecisionMessage } from "./decision-card";
import {
  privateSend,
  takeSubmission,
  quoteConflict,
  recoverQuote,
  conversationState,
  deliver,
  isValidTarget,
  mergedMessages,
  reconcile,
  shouldAnimate,
  shouldFollow,
  readAnchor,
  visibleUnread,
  type Outgoing,
  type Quote,
} from "./state";
import { Excerpt, Message } from "./message";
import { MessageSearch } from "./message-search";
import {
  watchComposerPage,
  composerKeyPress,
  protectPaste,
  canAttach,
  pickFile,
  readAttachment,
} from "./web";
import { privateQuestionRpc, safeQuestionText } from "../shared/attachments";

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

const unsupported = "此设备暂不支持附件。请在支持文件选择的桌面 Web 使用，草稿已保留。";
const limits =
  "每次一个文件。粘贴须带对应文件后缀。UTF-8 TXT ≤16 KiB，PNG / JPEG ≤192 KiB，边长 ≤1024，转为 PNG 预览后也须符合上限。";

export function Conversation(props: Props) {
  const { snapshot: s, theme, compact, hidden, disabled, updatingTarget } = props;
  const agentId = s.botAgentId!;
  const store = conversationState(s.selfServerId, agentId);
  const { draft, outbox, quote, target, provider, forbidWrites } = useSyncExternalStore(
    store.subscribe,
    store.get,
  );
  const field = useRef<TextInput>(null);
  const send = useRpc(sendMessageRpc);
  const localQuestion = useRpc(privateQuestionRpc);
  const { attachment, attachmentIssue, reading, dictation, privateCards } = store.get();
  const dictating = dictation !== undefined;
  const localOnly =
    !quote &&
    !store.get().tool &&
    !target.projectId &&
    (!target.serverId || target.serverId === s.selfServerId);
  const refresh = useRpc(refreshStateRpc);
  const toast = useToast();
  const [locating, locate] = useState("");
  const [options, showOptions] = useState<"model" | "thinking" | "permission" | "fast" | "context">();
  const [actions, showActions] = useState(false);
  const [memory, setMemory] = useState<"edit" | null>(null);
  const tool = store.get().tool;
  const labels: Record<UserTool, string> = {
    corebot_save_memory: target.projectId ? "保存项目约定" : "保存共同记忆",
    corebot_dispatch_worker: "执行项目任务",
    corebot_orchestrate_plan: "分步计划",
    corebot_consult_advisor: "顾问",
    corebot_start_committee: "委员会",
  };
  const reduced = useReducedMotion();
  const c = theme.colors;
  const chatPadding = compact ? 12 : 16;
  const valid = isValidTarget(s, target);
  const ready = !s.historyReadOnly && !s.botInitError && !disabled && !updatingTarget;
  const models = s.availableProviders.filter(
    (p) => p.provider === "codex" && p.model && p.id === "codex/" + p.model,
  );
  const available = selectChatModel(s, provider);
  const choice = store.get().composer;
  const dispatch = tool === "corebot_dispatch_worker";
  const localStart =
    dispatch && !!target.projectId && (!target.serverId || target.serverId === s.selfServerId);
  const newProject = dispatch || tool === "corebot_orchestrate_plan";
  const blocked = newProject ? s.projectBlockedReason : undefined;
  const recording = useRef<ReturnType<typeof store.get> | undefined>(undefined);
  const matches = (initial: typeof recording.current) => {
    const current = store.get();
    return (
      !!initial &&
      current.draft === initial.draft &&
      current.target === initial.target &&
      current.quote === initial.quote &&
      current.tool === initial.tool &&
      current.provider === initial.provider
    );
  };
  const readJob = useRef<symbol | undefined>(undefined);
  useEffect(
    () => () => {
      if (readJob.current) {
        readJob.current = undefined;
        store.set({ reading: false, attachmentIssue: "会话已切换，请重新选择附件或取消。" });
      }
    },
    [store],
  );
  const voice = useCoreDictation({
    hostId: s.selfServerId,
    onText: (text: string) => {
      if (!matches(recording.current)) return;
      recording.current = undefined;
      const state = store.get();
      if (!state.reading && !state.attachment && state.dictation === undefined && text)
        store.set({ draft: state.draft + text });
    },
    onError: (message: string) => {
      if (!matches(recording.current)) return;
      recording.current = undefined;
      toast.error(message);
    },
  });
  const cancelVoice = () => {
    recording.current = undefined;
    voice.cancel();
  };
  useEffect(
    () => () => {
      if (recording.current) cancelVoice();
    },
    [store],
  );
  useEffect(() => {
    if ((hidden || updatingTarget) && recording.current) cancelVoice();
  }, [hidden, updatingTarget]);
  useEffect(() => {
    const check = () => {
      if (recording.current && !matches(recording.current)) cancelVoice();
    };
    const stopWatching = watchComposerPage({
      hidden: () => {
        if (recording.current) cancelVoice();
      },
    });
    const unsubscribe = store.subscribe(check);
    return () => {
      unsubscribe();
      stopWatching?.();
    };
  }, [store]);
  const recordingNow = voice.active || voice.busy || !!recording.current;
  const focus = () => field.current?.focus();
  useEffect(() => reconcile(store, s.messages), [s.messages, store]);
  const receive: Parameters<typeof protectPaste>[1] = async (files) => {
    const current = store.get();
    if (!localOnly) return toast.show("附件仅支持本机普通问答，请先取消项目、引用和工具。");
    if (
      hidden ||
      updatingTarget ||
      recording.current ||
      current.attachment ||
      current.reading ||
      current.dictation !== undefined
    )
      return toast.show("请先处理当前附件或听写，原草稿已保留。");
    const ticket = Symbol();
    readJob.current = ticket;
    let stale = false;
    const unsubscribe = store.subscribe(() => {
      if (!matches(current)) stale = true;
    });
    store.set({ reading: true, attachmentIssue: undefined });
    const file = await readAttachment(files).catch(() => undefined);
    unsubscribe();
    if (readJob.current !== ticket) return;
    readJob.current = undefined;
    if (stale || !matches(current)) {
      store.set({ reading: false, attachmentIssue: "草稿或目标已变化，附件未添加，请重新选择或取消。" });
      return;
    }
    const problem = file ? undefined : "未添加附件，请检查格式、大小或敏感信息。" + limits;
    store.set({
      attachment: file,
      reading: false,
      attachmentIssue: problem,
    });
  };
  useEffect(() => protectPaste(field.current, receive), [toast, store, localOnly, hidden, updatingTarget]);
  const lastTarget = useRef(target);
  useEffect(() => {
    if (!hidden && !updatingTarget && lastTarget.current !== target) {
      lastTarget.current = target;
      focus();
    }
  }, [target, hidden, updatingTarget]);
  const setQuote = (next?: Quote) => {
    store.set({ quote: next, tool: undefined });
    focus();
  };
  const retry = (o: Outgoing, model?: string) => {
    if (o.projectConflict) {
      if (!recoverQuote(store, o)) return toast.show("请先处理当前草稿，再取回原文。");
      focus();
      return toast.show(o.error || quoteConflict);
    }
    if (model && store.get().forbidWrites) return toast.error("当前禁止项目写入，未派发");
    if (!ready || !isValidTarget(s, o.target)) return toast.error("原发送目标不可用，请核对后重试");
    const { message: m, target } = o;
    void deliver(
      store,
      o,
      () =>
        send({
          agentId,
          text: m.text,
          clientMessageId: m.id,
          provider: model ?? o.provider,
          mode: o.mode,
          composer: o.composer,
          tool: o.tool,
          serverId: target.serverId,
          projectId: target.projectId,
          expectedRoot: target.rootPath,
          replyToMessageId: m.replyToMessageId,
          quotedText: m.quotedText,
          quotedEditedAt: m.quotedEditedAt,
        }),
      model,
      (text) => toast.show(text),
    );
  };
  const submit = () => {
    const latest = store.get();
    if (recording.current || recordingNow || latest.dictation !== undefined || latest.reading) return;
    if (latest.attachmentIssue) return toast.show("附件未能添加，请重选或明确取消。");
    if (!latest.draft.trim() || !ready) return;
    if (!valid || latest.target !== target) return toast.error("目标已变化，请确认后重发。草稿已保留");
    if (latest.draft.trim().length > 32000) return toast.show("消息超过 32000 字，请分段发送。草稿已保留");
    if (latest.uncertainAttachment) return toast.show("上次可能已发送，请先核对原回执。");
    if (provider && !available && !latest.quote && !latest.tool) {
      showOptions("model");
      return toast.show("原模型已不可用，请重新选择");
    }
    if (latest.attachment) {
      if (Platform.OS !== "web" || !canAttach()) return toast.show(unsupported);
      if (!localOnly || latest.quote || latest.tool || latest.draft.trimStart().startsWith("/"))
        return toast.show("附件仅限本机问答，请取消项目、远程目标、引用或操作。草稿已保留。");
      if (!safeQuestionText(latest.draft)) return toast.show("请检查问题中的敏感信息，草稿已保留。");
      if (!available || latest.provider !== provider) {
        showOptions("model");
        return toast.show("请选择可用的本机 Codex 模型，草稿已保留。");
      }
      if (latest.privateCards.length >= 10) return toast.show("请先关闭已完成的临时答复。草稿已保留。");
      void privateSend(store, s.selfServerId, agentId, available.id, localQuestion);
      focus();
      return;
    }
    const source = latest.quote && s.messages.find((m) => m.id === latest.quote!.replyToMessageId);
    if (
      source &&
      ((source.projectId && target.projectId && source.projectId !== target.projectId) ||
        (source.targetServerId && target.serverId && source.targetServerId !== target.serverId))
    )
      return toast.error(quoteConflict + " 草稿已保留。");
    const control =
      !!latest.quote &&
      /^(进度|状态|停止|取消|终止|进展|怎么样了)(任务|执行)?[。！!？? ]*$/.test(latest.draft.trim());
    if (blocked) return toast.show(blocked);
    if (
      !control &&
      latest.composer &&
      ((tool && !localStart) || (localStart && latest.composer.includeContext !== undefined))
    ) {
      showOptions("context");
      return toast.show("请先恢复默认设置，项目任务不使用问答历史，跨机和计划不支持定制");
    }
    if (latest.tool !== tool) return toast.show("操作已变化，请核对后发送");
    if (
      tool === "corebot_consult_advisor" ||
      tool === "corebot_start_committee" ||
      (tool !== "corebot_save_memory" &&
        (target.projectId || latest.quote) &&
        requestsReadOnly(latest.draft.trim()))
    )
      return toast.show("当前无法核实只读审查的写入隔离，未发送。草稿已保留");
    if (tool && (latest.quote || (latest.forbidWrites && tool !== "corebot_save_memory")))
      return toast.show("请取消引用并核对权限，草稿已保留");
    if (tool === "corebot_save_memory" && latest.draft.trim().length > 500)
      return toast.show("记忆最多 500 字，草稿已保留");
    if (
      tool &&
      tool !== "corebot_save_memory" &&
      (!target.projectId || (tool !== "corebot_dispatch_worker" && target.serverId !== s.selfServerId))
    )
      return toast.show("请选择项目。计划、顾问和委员会须在本机项目中使用。草稿已保留");
    if (!available && !control && tool !== "corebot_save_memory") {
      showOptions("model");
      return toast.show("请选择可用的本机 Codex 模型，草稿已保留");
    }
    const item = takeSubmission(store, false, undefined, {
      provider: available?.id,
      composer: control ? undefined : latest.composer,
      mode: latest.forbidWrites ? "chat" : s.projectMode,
    });
    if (!item) return;
    field.current?.clear?.();
    focus();
    retry(item);
  };
  const transcript = useMemo(
    () => (
      <Transcript
        {...props}
        disabled={!ready}
        reduced={reduced}
        locate={locate}
        locating={locating}
        outbox={outbox}
        retry={retry}
        chatMaxWidth={800}
        chatPadding={chatPadding}
        onQuote={setQuote}
        fill={(text) => {
          if (store.get().draft) return toast.show("请先处理当前草稿");
          store.set({ draft: text });
          focus();
        }}
      />
    ),
    [s, compact, hidden, ready, reduced, locating, outbox, theme, props.openWorker, store],
  );
  const small = { fontSize: theme.fontSize?.sm ?? 12, color: c.foregroundMuted };
  const policy = forbidWrites
    ? "禁止项目写入"
    : s.projectMode === "auto-review"
      ? "项目 · 自动审查"
      : "项目 · 受限审批";
  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: c.surface0 }}>
      {transcript}
      <View
        style={{
          width: "100%",
          maxWidth: 800,
          alignSelf: "center",
          paddingHorizontal: chatPadding,
          paddingVertical: 8,
          gap: 6,
        }}
      >
        {!!privateCards.length && (
          <ScrollView style={{ maxHeight: compact ? 128 : 210 }} keyboardShouldPersistTaps="handled">
            {privateCards.map((card) => (
              <View key={card.id} style={{ padding: 8, gap: 6, backgroundColor: c.surface1 }}>
                <Text style={small}>
                  仅本机 · {card.provider} ·{" "}
                  {card.status === "pending" ? "正在处理" : card.answer ? "已回答" : "草稿保留"}
                </Text>
                <Text selectable style={{ color: c.foreground }}>
                  {card.text}
                </Text>
                {card.answer && (
                  <Text selectable style={{ color: c.foreground }}>
                    {card.answer}
                  </Text>
                )}
                {card.notice && <Text style={small}>{card.notice}</Text>}
                <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                  {card.status === "unknown" && (
                    <ActionButton
                      theme={theme}
                      label="只查回执"
                      showLabel
                      onPress={() =>
                        void privateSend(
                          store,
                          s.selfServerId,
                          agentId,
                          card.provider,
                          localQuestion,
                          card.id,
                        )
                      }
                    />
                  )}
                  {(card.status === "rejected" || card.status === "unknown") && (
                    <ActionButton
                      theme={theme}
                      label={card.status === "unknown" ? "取回草稿（上次可能已发送）" : "取回草稿"}
                      showLabel
                      onPress={() => {
                        const st = store.get();
                        if (
                          st.draft ||
                          st.quote ||
                          st.tool ||
                          st.attachment ||
                          st.attachmentIssue ||
                          st.reading ||
                          recording.current ||
                          st.dictation !== undefined ||
                          !st.privateCards.includes(card)
                        )
                          return toast.show("请先处理当前草稿");
                        store.set({
                          privateCards: st.privateCards.filter((c) => c !== card),
                          draft: card.text,
                          provider: card.provider,
                          composer: card.composer,
                          attachment: card.attachment,
                          attachmentIssue: undefined,
                          uncertainAttachment: card.status === "unknown",
                        });
                        focus();
                        const original = selectChatModel(s, card.provider);
                        if (!original) {
                          showOptions("model");
                          toast.show("原模型已不可用，附件和草稿已保留，请重新选择模型。");
                        } else if (original.id !== available?.id) {
                          toast.show("已恢复草稿原模型 " + original.label);
                        }
                      }}
                    />
                  )}
                  {card.status !== "pending" && (
                    <ActionButton
                      theme={theme}
                      showLabel
                      label={card.answer ? "关闭临时答复" : "丢弃此草稿"}
                      onPress={() =>
                        store.set({ privateCards: store.get().privateCards.filter((c) => c !== card) })
                      }
                    />
                  )}
                </View>
              </View>
            ))}
          </ScrollView>
        )}
        {(reading || attachment || attachmentIssue) && (
          <ScrollView style={{ maxHeight: compact ? 124 : 194 }} keyboardShouldPersistTaps="handled">
            <Text style={small}>
              {reading
                ? "正在检查附件…"
                : attachmentIssue ||
                  (localOnly
                    ? "随问题发给当前主机 " +
                      (s.hosts.find((h) => h.serverId === s.selfServerId)?.label || s.selfServerId) +
                      " 的只读模型服务。仅临时显示，请勿发送敏感内容。"
                    : "附件仅限本机问答，请取消项目、远程目标、引用和工具。")}
            </Text>
            {attachment?.kind === "text" && (
              <Text selectable style={{ color: c.foreground }}>
                {attachment.text}
              </Text>
            )}
            {attachment?.kind === "png" && (
              <Image
                accessibilityLabel="实际发送的 PNG 预览"
                resizeMode="contain"
                style={{ width: "100%", height: 82 }}
                source={{ uri: "data:image/png;base64," + attachment.data }}
              />
            )}
            {store.get().uncertainAttachment && (
              <View>
                <Text style={{ ...small, color: c.statusDanger }}>
                  上次可能已发送，重新提交可能重复。请先核对。
                </Text>
                <ActionButton
                  theme={theme}
                  showLabel
                  label="已核对，允许再次提交"
                  onPress={() => store.set({ uncertainAttachment: false })}
                />
              </View>
            )}
            {!reading && (
              <ActionButton
                theme={theme}
                showLabel
                icon="X"
                label={attachment ? "移除附件" : "取消附件"}
                onPress={() =>
                  store.set({
                    attachment: undefined,
                    attachmentIssue: undefined,
                    uncertainAttachment: false,
                  })
                }
              />
            )}
          </ScrollView>
        )}
        {dictating && (
          <View style={{ gap: 3 }}>
            <Text style={small}>请使用系统键盘听写，可继续编辑。确认仅写入草稿，发送需另按发送键。</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              <ActionButton
                theme={theme}
                label="取消听写"
                showLabel
                onPress={() => store.set({ dictation: undefined })}
              />
              <ActionButton
                theme={theme}
                label="确认写入草稿"
                showLabel
                onPress={() => {
                  const next = store.get().dictation;
                  if (next !== undefined) store.set({ dictation: undefined, draft: next });
                  focus();
                }}
              />
            </View>
          </View>
        )}
        {quote && <Excerpt quote={quote} theme={theme} locate={locate} cancel={() => setQuote()} />}
        {s.historyReadOnly && <Text style={small}>本机身份待核对，暂时只能查看历史</Text>}
        {!valid && <Text style={small}>目标不可用，请重新选择。草稿已保留</Text>}
        {!!blocked && <Text style={small}>{blocked}</Text>}
        {actions && (
          <View style={{ maxHeight: compact ? 128 : 216, flexShrink: 1, minHeight: 0 }}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {memory ? (
                <MemoryActions
                  key={JSON.stringify([agentId, target.serverId, target.projectId])}
                  theme={theme}
                  target={target}
                  agentId={agentId}
                  close={() => setMemory(null)}
                />
              ) : (
                <>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                    <ActionButton
                      theme={theme}
                      showLabel
                      label="查询、更正或遗忘记忆"
                      onPress={() => {
                        store.set({ tool: undefined });
                        setMemory("edit");
                      }}
                    />
                    {(
                      ["corebot_save_memory", "corebot_dispatch_worker", "corebot_orchestrate_plan"] as const
                    ).map((key) => (
                      <ActionButton
                        key={key}
                        theme={theme}
                        showLabel
                        active={tool === key}
                        label={labels[key]}
                        onPress={() => {
                          if (key !== "corebot_save_memory" && s.projectBlockedReason)
                            return toast.show(s.projectBlockedReason);
                          if (quote || (forbidWrites && key !== "corebot_save_memory"))
                            return toast.show("请先取消引用并核对权限");
                          store.set({ tool: key });
                          showActions(false);
                          focus();
                        }}
                      />
                    ))}
                  </View>
                  <Text style={small}>
                    操作只用于下一条。计划每行一步，引用原计划发「进度」或「停止」。顾问、委员会和只读审查暂不可用，尚无法核实禁写。
                  </Text>
                </>
              )}
            </ScrollView>
          </View>
        )}
        {tool && (
          <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
            <Text style={{ ...small, flex: 1, color: c.foreground }}>
              本次 · {labels[tool]} ·{" "}
              {tool === "corebot_save_memory"
                ? target.projectId
                  ? "写入所选项目记忆"
                  : "写入全局共同记忆"
                : tool === "corebot_orchestrate_plan"
                  ? "每行一步，可写入所选项目"
                  : tool === "corebot_dispatch_worker"
                    ? "可写入所选项目"
                    : "仅限只读"}
            </Text>
            <ActionButton
              theme={theme}
              label="取消操作"
              showLabel
              icon="X"
              onPress={() => store.set({ tool: undefined })}
            />
          </View>
        )}
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <ActionButton
            theme={theme}
            label="工具"
            showLabel
            active={actions}
            icon="Plus"
            onPress={() => {
              showOptions(undefined);
              showActions(!actions);
            }}
          />
          <Text style={small}>
            {tool ? labels[tool] : target.projectId || quote ? policy : "普通问答 · 只读"}
          </Text>
        </View>
        {voice.supported && !recordingNow && (
          <Text style={small}>
            听写结束后，语音将发往{" "}
            {s.hosts.find((h) => h.serverId === s.selfServerId)?.label || s.selfServerId} 转写
          </Text>
        )}
        {recordingNow && (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ ...small, flex: 1 }}>
              {voice.atLimit ? "已达时长上限，采集已停止" : voice.busy ? "正在处理听写…" : "正在听写"}
            </Text>
            <ActionButton
              theme={theme}
              label={voice.atLimit ? "确认转写" : "结束听写"}
              icon="Square"
              showLabel
              disabled={!voice.active || voice.busy}
              onPress={voice.finish}
            />
            <ActionButton theme={theme} label="取消录音" icon="X" showLabel onPress={cancelVoice} />
          </View>
        )}
        <View
          style={{
            borderRadius: compact ? 26 : 16,
            backgroundColor: c.surface1,
            paddingHorizontal: compact ? 9 : 11,
            paddingVertical: compact ? 9 : 11,
            gap: 4,
          }}
        >
          <TextInput
            testID="core-bot-input"
            accessibilityLabel="给 Core Bot 发消息"
            ref={field}
            multiline
            onFocus={() => showOptions(undefined)}
            value={dictation ?? draft}
            onChangeText={(text) => {
              if (dictating !== (store.get().dictation !== undefined)) return;
              store.set(dictating ? { dictation: text } : { draft: text });
            }}
            onKeyPress={dictating || recordingNow ? undefined : composerKeyPress(submit)}
            submitBehavior="newline"
            placeholder={
              quote
                ? "补充或询问原消息…"
                : target.projectId
                  ? "提问，或输入项目命令…"
                  : "发消息，或选择项目开始任务…"
            }
            placeholderTextColor={c.foregroundMuted}
            selectionColor={c.accent}
            style={{
              ...(Platform.OS === "web" ? { outlineWidth: 0 } : {}),
              color: c.foreground,
              minHeight: 62,
              maxHeight: compact ? (actions || options ? 62 : 110) : 180,
              textAlignVertical: "top",
              fontSize: theme.fontSize?.base ?? 14,
              paddingHorizontal: 8,
              paddingVertical: 8,
            }}
          />
          <ComposerBar
            theme={theme}
            models={models}
            model={available}
            usage={!attachment && !tool ? s.lastChatUsage : undefined}
            compact={compact}
            menu={options}
            open={(key) => {
              showActions(false);
              showOptions(key);
            }}
            choice={choice}
            change={(composer) => store.set({ composer })}
            select={(id) => {
              if (id === available?.id) return;
              if (choice?.thinkingOptionId || choice?.fastMode !== undefined)
                toast.show("已切换模型，思考与加速恢复默认");
              store.set({
                provider: id,
                composer: choice?.includeContext === false ? { includeContext: false } : undefined,
              });
              focus();
            }}
            refresh={() => void refresh({}).catch(() => toast.error("模型目录暂不可用，草稿已保留"))}
            policy={
              s.projectMode === "auto-review"
                ? "项目 · 自动审查"
                : s.projectMode === "auto"
                  ? "项目 · 受限审批"
                  : "项目权限不可用"
            }
            forbid={!!forbidWrites}
            permission={(value) => store.set({ forbidWrites: value, tool: undefined })}
            privateMode={!!attachment}
            canPick={localOnly && Platform.OS === "web" && canAttach() && !attachment}
            attach={() => {
              const initial = store.get();
              if (
                !pickFile((files) => {
                  if (!matches(initial)) return toast.show("目标或草稿已变化，请重选附件。");
                  void receive(files);
                })
              )
                toast.show(unsupported);
            }}
            customizedDisabled={!!tool && !localStart}
            projectTask={newProject}
            blockedReason={s.projectBlockedReason ?? (!s.projectMode ? "未取得项目权限上限" : undefined)}
            locked={
              updatingTarget ||
              hidden ||
              reading ||
              dictating ||
              recordingNow ||
              !!attachment ||
              !!attachmentIssue
            }
            supported={voice.supported}
            mic={() => {
              const current = store.get();
              if (
                recording.current ||
                current.reading ||
                current.attachment ||
                current.dictation !== undefined
              )
                return;
              if (recordingNow) return;
              if (voice.supported) {
                recording.current = current;
                voice.start();
              } else {
                store.set({ dictation: current.draft });
                focus();
              }
            }}
            disabled={
              !!blocked ||
              !ready ||
              !draft.trim() ||
              dictating ||
              recordingNow ||
              reading ||
              !!attachmentIssue ||
              !!store.get().uncertainAttachment
            }
            send={submit}
          />
        </View>
        {(Platform.OS !== "web" || draft.length > 31000 || !!attachment) && (
          <Text style={small}>
            {draft.length > 31000
              ? draft.length + " / 32000"
              : Platform.OS === "web"
                ? "附件仅限本机问答 · 支持系统键盘听写"
                : "回车换行 · 支持系统键盘听写 · 此设备暂不支持附件"}
          </Text>
        )}
      </View>
      {props.searching && (
        <MessageSearch theme={theme} snapshot={s} close={props.closeSearch} locate={locate} />
      )}
    </View>
  );
}

function workerForMessage(message: ChatMessage, snapshot: MonitorSnapshot): WorkerLink | undefined {
  const link = message.workerLink;
  const task = message.taskId && snapshot.tasks.find((t) => t.id === message.taskId);
  if (link && message.taskId && link.id !== message.taskId) return;
  if (task && (task.workerStatus === "unverified" || (link && conflictingWorkerLink(task, link)))) return;
  const selected = task || link;
  if (!selected || (message.targetServerId && message.targetServerId !== selected.targetServerId)) return;
  const projectId = selected.projectId ?? link?.projectId ?? message.projectId;
  if (message.projectId && projectId !== message.projectId) return;
  return projectId === selected.projectId ? selected : { ...selected, projectId };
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
  retry: (o: Outgoing, model?: string) => void;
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
  const latest = readAnchor(snapshot.messages.at(-1));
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
  const decisions = snapshot.decisions.filter((d) => d.sourceType !== "permission" && d.status !== "pending");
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
      : messageOrder(a, b),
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
      toast.show(history.isError ? "原消息加载失败" : "暂时找不到原消息，已保留引用内容");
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
                        task={workerForMessage(item, snapshot)}
                        local={local}
                        retry={(model) => local && retry(local, model)}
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
