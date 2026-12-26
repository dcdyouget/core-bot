import type {
  DecisionRecord,
  ChatMessage,
  ComposerOptions,
  MonitorSnapshot,
  NotDispatched,
  ProviderOption,
  UserTool,
  RemoteModelChoice,
} from "../shared/contracts";

import type { LocalAttachment, PrivateInput, PrivateResult } from "../shared/attachments";

// One synchronous store per resource. Both card copies see a lock before the
// RPC starts, even when two handlers run in the same React batch.
export function atom<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(patch: Partial<T>) {
      value = { ...value, ...patch };
      for (const notify of listeners) notify();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

interface Choice {
  note: string;
  editing: boolean;
  busy: boolean;
  result?: DecisionRecord;
  error?: string;
}
const choices = new Map<string, ReturnType<typeof atom<Choice>>>();
export function decisionState(key: string) {
  let store = choices.get(key);
  if (!store) {
    store = atom<Choice>({ note: "", editing: false, busy: false });
    choices.set(key, store);
  }
  return store;
}

export async function submitChoice(
  store: ReturnType<typeof decisionState>,
  request: () => Promise<{ ok: boolean; error?: string; decision?: DecisionRecord }>,
) {
  if (store.get().busy || store.get().result) return;
  store.set({ busy: true, error: undefined });
  try {
    const response = await request();
    const result = response.decision?.status !== "pending" ? response.decision : undefined;
    store.set({
      result,
      error: response.ok ? undefined : response.error || "回传失败，请重试",
      ...(response.ok ? { editing: false, note: "" } : {}),
    });
  } catch (err) {
    store.set({ error: err instanceof Error ? err.message : "未能送达，请重试" });
  } finally {
    store.set({ busy: false });
  }
}

export type Target = { serverId?: string; projectId?: string; label: string; rootPath?: string };
export const auto: Target = { label: "自动选择" };
// A primary session owns history, not the provider for every independent question.
// An explicitly selected model must never silently change underneath a draft.
export function selectChatModel(
  s: Pick<MonitorSnapshot, "availableProviders" | "botProvider">,
  provider?: string,
): ProviderOption | undefined {
  const models = s.availableProviders.filter(
    (m) => m.provider === "codex" && m.id === "codex/" + m.model && /^[a-zA-Z0-9._-]+$/.test(m.model),
  );
  if (provider) return models.find((m) => m.id === provider);
  return models.find((m) => m.id === s.botProvider) ?? models.find((m) => m.isDefault) ?? models[0];
}
export type Quote = Required<Pick<ChatMessage, "replyToMessageId" | "quotedText" | "quotedRole">> & {
  quotedEditedAt?: string;
};
export type Outgoing = {
  message: ChatMessage;
  composer?: ComposerOptions;
  provider?: string;
  mode?: "auto" | "auto-review" | "chat";
  tool?: UserTool;
  target: Target;
  models?: string[];
  original?: { draft: string; quote?: Quote };
  // The picker may be implicit even though the request has an exact model.
  selectionAtSend?: { provider?: string; composer?: ComposerOptions };
  projectConflict?: boolean;
  status: "sending" | "failed" | "accepted";
  error?: string;
};
export type PrivateCard = {
  id: string;
  composer?: ComposerOptions;
  provider: string;
  text: string;
  attachment?: LocalAttachment;
  status: PrivateResult["status"];
  notice?: string;
  answer?: string;
};
interface Draft {
  composer?: ComposerOptions;
  attachment?: LocalAttachment;
  reading?: boolean;
  attachmentIssue?: string;
  uncertainAttachment?: boolean;
  dictation?: string;
  privateCards: PrivateCard[];
  draft: string;
  provider?: string;
  forbidWrites?: boolean;
  tool?: UserTool;
  target: Target;
  quote?: Quote;
  outbox: Outgoing[];
}
function createSession(host: string, id: string) {
  return {
    ...atom<Draft>({ draft: "", target: auto, outbox: [], privateCards: [] }),
    snapshot: () => [...snapshots.values()].find((s) => s.selfServerId === host && s.botAgentId === id),
    scroll: { follow: true, y: 0, pages: 0, anchor: "", delta: 0 },
    read: atom<{ at?: string }>({}),
  };
}
export type Session = ReturnType<typeof createSession>;
const sessions = new Map<string, Session>();
export function conversationState(host: string, id: string) {
  const key = JSON.stringify([host, id]);
  let store = sessions.get(key);
  if (!store) {
    store = createSession(host, id);
    sessions.set(key, store);
  }
  return store;
}
export function isValidTarget(s: Pick<MonitorSnapshot, "hosts" | "projects">, t: Target) {
  return (
    (!t.serverId || s.hosts.some((h) => h.serverId === t.serverId && h.status === "online")) &&
    (!t.projectId ||
      s.projects.some(
        (p) =>
          p.serverId === t.serverId &&
          p.projectId === t.projectId &&
          (!t.rootPath || t.rootPath === p.rootPath),
      ))
  );
}
export type SendShortcut = "enter" | "mod-enter";

export function parseSendShortcut(raw: string | null | undefined): SendShortcut {
  // A fresh Paseo profile defaults to Enter. If access is blocked or the
  // format changes, prefer a deliberate chord to accidentally submitting.
  if (raw === null) return "enter";
  if (raw) {
    try {
      const value: unknown = JSON.parse(raw)?.sendShortcut;
      if (value === "enter" || value === "mod-enter") return value;
    } catch {}
  }
  return "mod-enter";
}

export interface InputKey {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  repeat?: boolean;
  defaultPrevented?: boolean;
}

export function shouldSubmit(key: InputKey, shortcut: SendShortcut = "enter") {
  return (
    key.key === "Enter" &&
    !key.shiftKey &&
    !key.altKey &&
    !key.isComposing &&
    key.keyCode !== 229 &&
    !key.repeat &&
    !key.defaultPrevented &&
    (shortcut === "enter" || !!key.ctrlKey || !!key.metaKey)
  );
}
export function quoteOf(message: ChatMessage, selection?: string): Quote {
  return {
    replyToMessageId: message.id,
    quotedRole: message.role === "user" ? "user" : "bot",
    quotedText: (selection?.trim() || message.text).slice(0, 32000),
    quotedEditedAt: message.editedAt,
  };
}
function messageId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16);
    return (c === "x" ? n : (n & 3) | 8).toString(16);
  });
}
// A slash command in another composer owns its own text. Never inherit
// or consume a draft, quote or selected project in the Core Bot screen.
export function takeSubmission(
  store: Session,
  blocked: boolean,
  externalText?: string,
  options?: Pick<Outgoing, "provider" | "mode" | "composer">,
) {
  const current = store.get();
  if (
    externalText === undefined &&
    (current.reading || current.attachmentIssue || current.attachment || current.dictation !== undefined)
  )
    return;
  const { draft, target, quote } =
    externalText === undefined ? current : { draft: externalText, target: auto, quote: undefined };
  if (blocked || !draft.trim() || draft.trim().length > 32000) return;
  const composer = options && "composer" in options
    ? options.composer : externalText === undefined ? current.composer : undefined;
  const item: Outgoing = {
    ...options,
    ...(composer && { composer: { ...composer } }),
    ...(externalText === undefined && current.tool && { tool: current.tool }),
    message: {
      role: "user",
      id: messageId(),
      text: draft.trim(),
      createdAt: new Date().toISOString(),
      target: target.serverId ? target.label : undefined,
      ...quote,
    },
    target: { ...target },
    ...(externalText === undefined && {
      original: { draft, quote },
      selectionAtSend: {
        provider: current.provider,
        composer: current.composer && { ...current.composer },
      },
    }),
    status: "sending",
  };
  store.set({
    ...(externalText === undefined ? { draft: "", quote: undefined, tool: undefined } : {}),
    outbox: [...current.outbox, item],
  });
  return item;
}
export function reconcile(store: Session, live: ChatMessage[]) {
  const current = store.get().outbox;
  if (!current.length) return;
  const outbox = current.filter(
    (o) => !live.some((m) => m.id === o.message.id || m.clientMessageId === o.message.id),
  );
  if (current.length !== outbox.length) store.set({ outbox });
}
export const quoteConflict = "引用与当前目标不一致，请切回原项目，核对后再发送。";
function selectionUnchanged(current: Draft, item: Outgoing) {
  const sent = item.selectionAtSend;
  return !!sent && current.provider === sent.provider &&
    current.composer?.thinkingOptionId === sent.composer?.thinkingOptionId &&
    current.composer?.fastMode === sent.composer?.fastMode &&
    current.composer?.includeContext === sent.composer?.includeContext;
}
export function recoverQuote(store: Session, item: Outgoing) {
  const s = store.get();
  if (
    !item.original ||
    !item.projectConflict ||
    !s.outbox.includes(item) ||
    s.draft ||
    s.quote ||
    s.tool ||
    s.attachment ||
    s.attachmentIssue ||
    s.reading ||
    s.dictation !== undefined ||
    s.uncertainAttachment
  )
    return false;
  store.set({
    ...item.original,
    // Pin even a model that has left the catalog. selectChatModel then
    // requires an explicit choice instead of applying options to a fallback.
    ...(item.provider && { provider: item.provider, composer: item.composer && { ...item.composer } }),
    ...(item.tool && (item.tool === "corebot_save_memory" || !s.forbidWrites) &&
      item.target.serverId === s.target.serverId && item.target.projectId === s.target.projectId &&
      item.target.rootPath === s.target.rootPath && { tool: item.tool }),
    outbox: s.outbox.filter((o) => o !== item),
  });
  return true;
}
export async function deliver(
  store: Session,
  item: Outgoing,
  request: () => Promise<{ messageId: string; message?: ChatMessage } | RemoteModelChoice | NotDispatched>,
  model?: string,
  notice?: (message: string) => void,
) {
  if (item.projectConflict) return;
  const id = item.message.id;
  const update = (patch: Partial<Outgoing>) =>
    store.set({ outbox: store.get().outbox.map((o) => (o.message.id === id ? { ...o, ...patch } : o)) });
  const refused = (reason: string) => {
    const pending = store.get().outbox.find((o) => o.message.id === id);
    if (!pending || pending.status !== "sending") return;
    const snapshot = store.snapshot();
    const unavailable = pending.provider && snapshot && !selectChatModel(snapshot, pending.provider);
    const warning = unavailable ? " 原模型已不可用，请重新选择。" : "";
    const hint = pending.provider && pending.original ? " 取回时恢复原模型，若已失效请重选。" : "";
    update({ status: "failed", projectConflict: !!pending.original, error: reason + " 原文已保留。" + (warning || hint) });
    const current = store.get();
    const row = current.outbox.find((o) => o.message.id === id);
    if (row && selectionUnchanged(current, row) && recoverQuote(store, row))
      notice?.(reason + " 草稿已保留。" + warning);
  };
  if (item.status === "failed") {
    if (store.get().outbox.find((o) => o.message.id === id) !== item) return;
    if (item.models ? !model || !item.models.includes(model) : model !== undefined) return;
    update({ status: "sending", error: undefined, provider: model ?? item.provider, models: undefined });
  }
  try {
    const ack = await request();
    if ("kind" in ack) {
      if (ack.kind === "not-dispatched") {
        if (id !== ack.clientMessageId || !ack.reason) throw Error("回执编号不匹配");
        refused(ack.reason);
        return;
      }
      if (
        ack.kind !== "remote-model" ||
        id !== ack.clientMessageId ||
        ack.serverId !== item.target.serverId ||
        ack.provider !== (model ?? item.provider) ||
        !ack.models.length
      )
        throw Error("回执编号不匹配");
      update({
        status: "failed",
        error:
          item.target.label +
          " 不提供 " +
          ack.provider +
          "，尚未派发。请选择下方模型发送这条原文，本机默认模型不变。",
        models: ack.models,
      });
      return;
    }
    if (ack.messageId !== id && !(ack.message?.clientMessageId === id && ack.message.id === ack.messageId))
      throw new Error("回执编号不匹配");
    update({ status: "accepted", message: ack.message ?? { ...item.message, delivery: "sent" } });
  } catch (e) {
    const error = e instanceof Error ? e.message : "";
    // Only explicit pre-acceptance refusals may return to a fresh draft.
    // Never retarget or resend a submission whose acceptance is unknown.
    if (item.original?.quote && /引用和当前(项目|目标)不一致|请确认原项目|请先选中原会话的目标项目/.test(error)) {
      refused(quoteConflict);
      return;
    }
    const wrapped = /requestType|handler_error|plugin\.rpc|Request failed|\bcode[=:]/i.test(error);
    update({
      status: "failed",
      error: !error || wrapped ? "未能确认发送结果，请核对原消息。原文已保留。" : error,
    });
  }
}
export function mergedMessages(earlier: ChatMessage[], live: ChatMessage[], outbox: Outgoing[]) {
  const messages = new Map(earlier.map((m) => [m.id, m]));
  for (const m of live) messages.set(m.id, m);
  const ids = new Set([...messages.values()].map((m) => m.clientMessageId));
  for (const { message } of outbox)
    if (!messages.has(message.id) && !ids.has(message.id)) messages.set(message.id, message);
  return [...messages.values()];
}
export function readAnchor(message?: ChatMessage) {
  const identity = message?.identity;
  if (!identity) return message?.createdAt;
  return ["v3", identity.timeId, identity.deviceId, String(identity.deviceSeq).padStart(16, "0")].join("\0");
}
export function visibleUnread(messages: ChatMessage[], at?: string) {
  if (!at) return 0;
  const ordered = at.startsWith("v3\0");
  return messages.filter((m) => m.role === "bot" && (ordered ? (readAnchor(m) ?? "") : m.createdAt) > at)
    .length;
}
export function shouldFollow(previous: boolean, last: number, y: number, remaining: number) {
  return remaining < 24 || (previous && y >= last - 1);
}
export function shouldAnimate(reduced: boolean, seen: boolean) {
  return !reduced && !seen;
}
export function openIfNeeded(screen: string | undefined, open: () => void) {
  if (screen !== "core-bot") open();
}

// A project ID is local to a host. Use the path only for older records.
export function groupWorkers(tasks: MonitorSnapshot["tasks"]) {
  const groups = new Map<string, MonitorSnapshot["tasks"]>();
  for (const task of tasks) {
    const key = JSON.stringify([
      task.originServerId,
      task.ownerGroup || task.botAgentId,
      task.targetServerId,
      task.projectId || task.projectPath,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(task);
  }
  return [...groups.entries()];
}

const snapshots = new Map<string, MonitorSnapshot>();
export function rememberSnapshot(hostId: string, snapshot: MonitorSnapshot) {
  snapshots.set(hostId, snapshot);
}
export function cachedSnapshot(hostId: string) {
  return snapshots.get(hostId);
}

export function activityCounts(snapshot?: MonitorSnapshot) {
  const a = snapshot?.activity;
  return {
    pending: a
      ? a.decisions.length + a.recoveries.length + (a.questions?.length ?? 0) + Number(a.primary)
      : 0,
    running: a?.sessions.length ?? 0,
  };
}

// Ephemeral, per-screen only. Never merge an attachment or its answer into
// the ordinary outbox. After the first attempt only poll by the opaque id.
export async function privateSend(
  store: Session,
  hostId: string,
  agentId: string,
  provider: string,
  rpc: (input: PrivateInput) => Promise<PrivateResult>,
  lookupId?: string,
) {
  const state = store.get();
  let request: PrivateInput;
  if (lookupId) {
    const card = state.privateCards.find((c) => c.id === lookupId);
    if (!card || card.status !== "unknown") return;
    request = { op: "read", clientMessageId: lookupId, agentId, hostId };
    store.set({
      privateCards: state.privateCards.map((c) =>
        c === card ? { ...card, status: "pending", notice: undefined } : c,
      ),
    });
  } else {
    if (
      state.uncertainAttachment ||
      !state.attachment ||
      !state.draft.trim() ||
      state.reading ||
      state.dictation !== undefined ||
      !provider ||
      state.quote ||
      state.tool ||
      state.target.projectId ||
      (state.target.serverId && state.target.serverId !== hostId) ||
      state.draft.trimStart().startsWith("/") ||
      !globalThis.crypto?.randomUUID
    )
      return;
    const id = globalThis.crypto.randomUUID();
    // Selecting a file must never import the ordinary draft's history preference.
    const composer = state.composer && { ...state.composer, includeContext: false };
    request = {
      op: "submit",
      ...(composer && { composer }),
      clientMessageId: id,
      agentId,
      hostId,
      text: state.draft,
      provider,
      attachment: state.attachment,
    };
    store.set({
      draft: "",
      attachment: undefined,
      privateCards: [
        { id, provider, composer, text: state.draft, attachment: state.attachment, status: "pending" },
        ...state.privateCards,
      ],
    });
  }
  const id = request.clientMessageId;
  const update = (patch: Partial<PrivateCard>) =>
    store.set({ privateCards: store.get().privateCards.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  try {
    let result = await rpc(request);
    for (let i = 0; result.clientMessageId === id && result.status === "pending" && i < 200; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!store.get().privateCards.some((c) => c.id === id)) return;
      result = await rpc({ op: "read", clientMessageId: id, hostId, agentId });
    }
    if (result.clientMessageId !== id || result.status === "pending") throw Error();
    if (result.status === "unknown") {
      update({
        status: "unknown",
        notice: (result.error || "未能确认本机结果。") + " 取回草稿不会重发，再次提交可能重复。",
      });
      return;
    }
    if (result.status === "done" && result.answer) {
      update({ status: "done", answer: result.answer, attachment: undefined });
      return;
    }
    update({ status: "rejected", notice: result.error || "未取得答复，草稿已保留。" });
  } catch {
    update({
      status: "unknown",
      notice: "上次可能已发送。可按原编号查回执，或取回草稿。取回不会重发，再次提交可能重复。",
    });
  }
}
