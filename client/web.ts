import { Platform, type TextInputProps } from "react-native";
import { parseSendShortcut, shouldSubmit } from "./state";

const preference = "core-bot.panel-width";
function storage() {
  if (Platform.OS !== "web") return;
  return (
    globalThis as unknown as {
      localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
    }
  ).localStorage;
}

// The plugin SDK exposes plugin settings only. Desktop and Web share the
// Paseo 0.22 app preference in AsyncStorage. Read just the key choice on
// Enter so a change in Settings applies without a remount. Never write it.
export function composerKeyPress(submit: () => void): TextInputProps["onKeyPress"] {
  if (Platform.OS !== "web") return;
  return (event) => {
    if (event.nativeEvent.key !== "Enter") return;
    let raw: string | null | undefined;
    try {
      raw = storage()?.getItem("@paseo:app-settings");
    } catch {}
    if (!shouldSubmit(event.nativeEvent, parseSendShortcut(raw))) return;
    event.preventDefault();
    event.stopPropagation();
    submit();
  };
}

const widths = new Map<string, number>();
export function readPanelWidth(host: string) {
  try {
    return (
      widths.get(host) ||
      Number(storage()?.getItem(preference + "." + host) ?? storage()?.getItem(preference)) ||
      320
    );
  } catch {
    return 320;
  }
}

export function savePanelWidth(host: string, width: number) {
  widths.set(host, width);
  try {
    storage()?.setItem(preference + "." + host, String(width));
  } catch {
    /* Some webviews disable storage. */
  }
}

interface WebKey {
  key: string;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
type TextRange = {
  intersectsNode(node: unknown): boolean;
  cloneRange(): TextRange;
  selectNodeContents(node: unknown): void;
  compareBoundaryPoints(how: number, other: TextRange): number;
  setStart(node: unknown, offset: number): void;
  setEnd(node: unknown, offset: number): void;
  startContainer: unknown;
  startOffset: number;
  endContainer: unknown;
  endOffset: number;
  toString(): string;
};
const web =
  Platform.OS === "web"
    ? (globalThis as unknown as {
        document?: {
          addEventListener(name: string, fn: (event: WebKey) => void, capture?: boolean): void;
          removeEventListener(name: string, fn: (event: WebKey) => void, capture?: boolean): void;
          querySelector(selector: string): unknown;
          getSelection?(): {
            rangeCount: number;
            isCollapsed: boolean;
            getRangeAt(index: number): TextRange;
          } | null;
        };
      })
    : undefined;

export function onEscape(close: () => void) {
  const doc = web?.document;
  const handler = (e: WebKey) => {
    if (
      e.key !== "Escape" ||
      e.defaultPrevented ||
      e.isComposing ||
      doc?.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[aria-modal=true]')
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  // React Native Web text inputs stop keydown during bubbling.
  doc?.addEventListener("keydown", handler, true);
  return () => doc?.removeEventListener("keydown", handler, true);
}
export function trackSelection(element: unknown, update: (text: string) => void) {
  const doc = web?.document;
  if (!element || !doc) return;
  const read = () => {
    const selection = doc?.getSelection?.();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    // Dragging from the bubble padding can put one endpoint outside its text.
    // Clip the range to this body so a selection never includes adjacent messages.
    const range = selection.getRangeAt(0).cloneRange();
    if (!range.intersectsNode(element)) return;
    const body = range.cloneRange();
    body.selectNodeContents(element);
    if (range.compareBoundaryPoints(0, body) < 0) range.setStart(body.startContainer, body.startOffset);
    if (range.compareBoundaryPoints(2, body) > 0) range.setEnd(body.endContainer, body.endOffset);
    const text = range.toString().trim();
    if (text) update(text);
  };
  read();
  doc.addEventListener("selectionchange", read);
  return () => doc?.removeEventListener("selectionchange", read);
}
const preferences = new Map<string, boolean>();
export function panelOpen(host: string) {
  try {
    return preferences.get(host) ?? storage()?.getItem("core-bot.panel." + host) === "open";
  } catch {
    return preferences.get(host) ?? false;
  }
}
export function rememberPanel(host: string, open: boolean) {
  preferences.set(host, open);
  try {
    storage()?.setItem("core-bot.panel." + host, open ? "open" : "closed");
  } catch {}
}

// Keep the system copy menu for selected text and Markdown links.
interface ContextEvent extends WebKey {
  target?: { closest?(selector: string): unknown };
}
interface ContextTarget {
  addEventListener?(name: string, callback: (e: ContextEvent) => void): void;
  removeEventListener?(name: string, callback: (e: ContextEvent) => void): void;
}
export function contextActions(element: unknown, show: () => void) {
  if (!web?.document) return;
  const target = element as ContextTarget | null;
  const open = (e: ContextEvent) => {
    if (e.target?.closest?.("a") || web.document?.getSelection?.()?.isCollapsed === false) return;
    e.preventDefault();
    show();
  };
  target?.addEventListener?.("contextmenu", open);
  return () => target?.removeEventListener?.("contextmenu", open);
}

// AgentChat owns its editor, keyboard shortcuts, menus and queue. On Web the
// host lays out two adjacent regions. Measure their shared edge inside this
// embed only. Never move the editor, read its value, or intercept input events.
interface Region {
  parentElement: Region | null;
  previousElementSibling: Region | null;
  inert?: boolean;
  getBoundingClientRect(): { top: number; bottom: number; height: number; width: number };
  querySelector(selector: string): Region | null;
  contains(node: Region): boolean;
}
interface Observer {
  observe(target: Region, options?: { childList: boolean; subtree: boolean }): void;
  disconnect(): void;
}

// PluginComposer.focus() opens the standalone agent workspace in Paseo
// 0.22.4. Only focus the editor in this embed, never another tab or a modal.
export function focusEmbeddedComposer(view: unknown) {
  const root = view as Region | null;
  if (Platform.OS !== "web" || !root?.querySelector) return;
  const editor = root.querySelector('[data-testid="message-input-root"]') ?? root;
  const field =
    editor.querySelector('textarea, [contenteditable="true"], [role="textbox"]') ??
    root.querySelector('textarea, [contenteditable="true"]');
  (field as { focus?: (options: { preventScroll: boolean }) => void } | null)?.focus?.({
    preventScroll: true,
  });
}

function composerRegions(root: Region) {
  const frame = root.getBoundingClientRect();
  if (frame.height < 1 || frame.width < 1) return;
  const editor =
    root.querySelector('[data-testid="message-input-root"]') ?? root.querySelector("textarea");
  for (let node = editor; node && node !== root; node = node.parentElement) {
    const stream = node.previousElementSibling;
    if (!stream) continue;
    const body = stream.getBoundingClientRect();
    const dock = node.getBoundingClientRect();
    if (
      dock.height > 0 &&
      Math.abs(body.top - frame.top) < 2 &&
      Math.abs(body.bottom - dock.top) < 2 &&
      Math.abs(dock.bottom - frame.bottom) < 2 &&
      Math.abs(frame.width - dock.width) < 2
    ) {
      return { stream, dock: node };
    }
  }
}

function composerColumnWidth(root: Region, dock: Region, frame: { width: number }) {
  const editor = root.querySelector('[data-testid="message-input-root"]');
  const field =
    editor?.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]') ??
    dock.querySelector?.('textarea, [contenteditable="true"], [role="textbox"]') ??
    editor;
  let widest: number | undefined;
  for (let node = field; node && node !== dock && node !== root; node = node.parentElement) {
    if (typeof node.getBoundingClientRect !== "function") continue;
    const rect = node.getBoundingClientRect();
    if (rect.width >= 120 && rect.width <= frame.width - 4 && rect.width > (widest ?? 0)) {
      widest = Math.round(rect.width);
    }
  }
  return widest;
}

// If a different host version presents a different layout, show its complete
// AgentChat. The message view remains available independently of this adapter.
export function observeComposer(
  view: unknown,
  onHeight: (height: number | null) => void,
  onWidth?: (width: number | null) => void,
) {
  const root = view as Region | null;
  const api = globalThis as unknown as {
    ResizeObserver?: new (fn: () => void) => Observer;
    MutationObserver?: new (fn: () => void) => Observer;
    requestAnimationFrame?: (fn: () => void) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  if (Platform.OS !== "web" || !root?.querySelector || !api.ResizeObserver || !api.MutationObserver) {
    onHeight(null);
    onWidth?.(null);
    return;
  }
  let match: ReturnType<typeof composerRegions>;
  let wasInert = false;
  let disposed = false;
  let last: number | null | undefined;
  let lastWidth: number | null | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  let frameTimer: number | undefined;
  const cancelFrame = () => {
    if (frameTimer !== undefined) {
      api.cancelAnimationFrame?.(frameTimer);
      frameTimer = undefined;
    }
  };
  const reset = () => {
    if (match) match.stream.inert = wasInert;
    match = undefined;
    resize.disconnect();
  };
  function measure() {
    if (disposed || !root) return;
    const frame = root.getBoundingClientRect();
    if (!frame.height) return;
    const next = composerRegions(root);
    if (match?.dock !== next?.dock || match?.stream !== next?.stream) {
      reset();
      match = next;
      resize.observe(root);
      if (match) {
        wasInert = !!match.stream.inert;
        // The same messages must not appear twice to keyboard or screen reader users.
        match.stream.inert = true;
        resize.observe(match.dock);
      }
    }
    // Wait for the async host editor to mount. Do not flash the underlying
    // session log during a cold start or a provider switch.
    if (match) {
      clearTimeout(fallback);
      fallback = undefined;
      cancelFrame();
      const height = Math.ceil(match.dock.getBoundingClientRect().height);
      if (height !== last) onHeight((last = height));
      const width = composerColumnWidth(root, match.dock, frame) ?? null;
      if (width !== lastWidth) onWidth?.((lastWidth = width));
    } else {
      if (frameTimer === undefined && api.requestAnimationFrame) {
        frameTimer = api.requestAnimationFrame(() => {
          frameTimer = undefined;
          measure();
        });
      }
      if (last !== null && !fallback) {
        fallback = setTimeout(() => {
          fallback = undefined;
          if (!disposed && !match) {
            onHeight((last = null));
            onWidth?.((lastWidth = null));
          }
        }, 1000);
      }
    }
  }
  const resize = new api.ResizeObserver(measure);
  const changes = new api.MutationObserver(() => {
    if (!match || !root.contains(match.dock) || !root.contains(match.stream)) measure();
  });
  resize.observe(root);
  changes.observe(root, { childList: true, subtree: true });
  measure();
  return () => {
    disposed = true;
    clearTimeout(fallback);
    cancelFrame();
    changes.disconnect();
    reset();
  };
}
