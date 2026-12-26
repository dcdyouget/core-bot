import type { DecisionRecord, ChatMessage, MonitorSnapshot } from "../shared/contracts";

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
export type Quote = Required<Pick<ChatMessage, "replyToMessageId" | "quotedText" | "quotedRole">> & {
  quotedEditedAt?: string;
};
export type Outgoing = {
  message: ChatMessage;
  target: Target;
  status: "sending" | "failed" | "accepted";
  error?: string;
};
interface Draft {
  draft: string;
  target: Target;
  quote?: Quote;
  outbox: Outgoing[];
}
function createSession() {
  return {
    ...atom<Draft>({ draft: "", target: auto, outbox: [] }),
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
    store = createSession();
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
export function takeSubmission(store: Session, blocked: boolean, externalText?: string) {
  const current = store.get();
  const { draft, target, quote } =
    externalText === undefined ? current : { draft: externalText, target: auto, quote: undefined };
  if (blocked || !draft.trim()) return;
  const item: Outgoing = {
    message: {
      role: "user",
      id: messageId(),
      text: draft.trim(),
      createdAt: new Date().toISOString(),
      target: target.serverId ? target.label : undefined,
      ...quote,
    },
    target,
    status: "sending",
  };
  store.set({
    ...(externalText === undefined ? { draft: "", quote: undefined } : {}),
    outbox: [...current.outbox, item],
  });
  return item;
}
export function reconcile(store: Session, live: ChatMessage[]) {
  const current = store.get().outbox;
  if (!current.length) return;
  const outbox = current.filter((o) => !live.some((m) => m.id === o.message.id));
  if (current.length !== outbox.length) store.set({ outbox });
}
export async function deliver(
  store: Session,
  item: Outgoing,
  request: () => Promise<{ messageId: string; message?: ChatMessage }>,
) {
  const id = item.message.id;
  const update = (patch: Partial<Outgoing>) =>
    store.set({ outbox: store.get().outbox.map((o) => (o.message.id === id ? { ...o, ...patch } : o)) });
  if (item.status === "failed") {
    if (store.get().outbox.find((o) => o.message.id === id)?.status !== "failed") return;
    update({ status: "sending", error: undefined });
  }
  try {
    const ack = await request();
    if (ack.messageId !== id) throw new Error("回执编号不匹配");
    update({ status: "accepted", message: ack.message ?? { ...item.message, delivery: "sent" } });
  } catch (e) {
    update({ status: "failed", error: e instanceof Error ? e.message : "未收到回执" });
  }
}
export function mergedMessages(earlier: ChatMessage[], live: ChatMessage[], outbox: Outgoing[]) {
  const messages = new Map(earlier.map((m) => [m.id, m]));
  for (const m of live) messages.set(m.id, m);
  for (const { message } of outbox) if (!messages.has(message.id)) messages.set(message.id, message);
  return [...messages.values()];
}
export function visibleUnread(messages: ChatMessage[], at?: string) {
  return at ? messages.filter((m) => m.role === "bot" && m.createdAt > at).length : 0;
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
