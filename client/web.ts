import { Platform, type TextInputProps } from "react-native";
import {
  maxImageBytes,
  maxSide,
  maxTextBytes,
  safeQuestionText,
  type LocalAttachment,
} from "../shared/attachments";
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

// Only user gestures on our own control. Never inspect the host composer,
// read the clipboard programmatically, or send a filename, path or URL.
type PickedFile = { name: string; type: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
type Bitmap = { width: number; height: number; close(): void };
type Picker = {
  type: string;
  accept: string;
  files?: ArrayLike<PickedFile>;
  click(): void;
  onchange?: () => void;
  oncancel?: () => void;
};
type Canvas = {
  width: number;
  height: number;
  toDataURL(type: string): string;
  getContext(type: string): { drawImage(bitmap: Bitmap, x: number, y: number): void } | null;
};
const browser =
  Platform.OS === "web"
    ? (globalThis as unknown as {
        document?: { createElement(name: "input"): Picker; createElement(name: "canvas"): Canvas };
        createImageBitmap?: (file: PickedFile) => Promise<Bitmap>;
      })
    : undefined;
export function canAttach() {
  return (
    Platform.OS === "web" &&
    !!browser?.document?.createElement &&
    !!globalThis.crypto?.randomUUID &&
    typeof TextDecoder === "function"
  );
}
export function pickFile(receive: (files: PickedFile[]) => void) {
  if (!canAttach() || !browser?.document) return false;
  try {
    const picker = browser.document.createElement("input");
    picker.type = "file";
    picker.accept = ".txt,.png,.jpg,.jpeg,text/plain,image/png,image/jpeg";
    picker.onchange = () => receive(Array.from(picker.files ?? []));
    picker.click();
    return true;
  } catch {
    return false;
  }
}
function smallRaster(bytes: Uint8Array, png: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const small = (x: number, y: number) => x > 0 && y > 0 && x <= maxSide && y <= maxSide;
  if (png) {
    if (
      view.getUint32(0) !== 0x89504e47 ||
      view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 ||
      view.getUint32(12) !== 0x49484452 ||
      !small(view.getUint32(16), view.getUint32(20))
    )
      return false;
    for (let pos = 33; pos + 12 <= bytes.length; ) {
      const length = view.getUint32(pos),
        kind = view.getUint32(pos + 4);
      if (kind === 0x6163544c) return false; // no animations
      pos += length + 12;
      if (kind === 0x49454e44) return !length && pos === bytes.length;
    }
    return false;
  }
  if (view.getUint16(0) !== 0xffd8 || view.getUint16(bytes.length - 2) !== 0xffd9) return false;
  for (let pos = 2; pos + 9 < bytes.length; ) {
    if (bytes[pos++] !== 255) return false;
    const marker = bytes[pos++],
      size = view.getUint16(pos);
    if (size < 2 || pos + size > bytes.length || marker === 0xda) return false;
    if (marker === 0xc0 || marker === 0xc2)
      return size >= 8 && small(view.getUint16(pos + 3), view.getUint16(pos + 5));
    pos += size;
  }
  return false;
}

export async function readAttachment(files: PickedFile[]): Promise<LocalAttachment | undefined> {
  if (!canAttach() || files.length !== 1) return;
  try {
    const f = files[0];
    const txt = f.type === "text/plain" && /\.txt$/i.test(f.name);
    const png = f.type === "image/png" && /\.png$/i.test(f.name);
    const jpg = f.type === "image/jpeg" && /\.jpe?g$/i.test(f.name);
    if (!(txt || png || jpg) || !(f.size > 0 && f.size <= (txt ? maxTextBytes : maxImageBytes))) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes.byteLength !== f.size) return;
    if (txt) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (safeQuestionText(text)) return { kind: "text", text };
      return;
    }
    if (!browser?.createImageBitmap || !browser.document || !smallRaster(bytes, png)) return;
    const image = await browser.createImageBitmap(f);
    try {
      if (!image.width || !image.height || image.width > maxSide || image.height > maxSide) return;
      const canvas = browser.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(image, 0, 0);
      const url = canvas.toDataURL("image/png");
      const prefix = "data:image/png;base64,";
      if (!url.startsWith(prefix) || url.length - prefix.length > 4 * Math.ceil(maxImageBytes / 3)) return;
      return { kind: "png", data: url.slice(prefix.length) };
    } finally {
      image.close();
    }
  } catch {
    return;
  }
}

// Keep plain text paste native, including IME and selection behavior.
export function protectPaste(field: unknown, receive: (files: PickedFile[]) => void) {
  if (Platform.OS !== "web") return;
  type Paste = {
    clipboardData?: {
      files?: ArrayLike<PickedFile>;
      items?: ArrayLike<{ kind: string; getAsFile?(): PickedFile | null }>;
    };
    preventDefault(): void;
    stopPropagation?(): void;
  };
  const input = field as {
    addEventListener?(name: string, cb: (event: Paste) => void): void;
    removeEventListener?(name: string, cb: (event: Paste) => void): void;
  } | null;
  const paste = (event: Paste) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    const items = Array.from(event.clipboardData?.items ?? []).filter((i) => i.kind === "file");
    if (!files.length && !items.length) return;
    event.preventDefault();
    event.stopPropagation?.();
    try {
      if (!files.length && items.length === 1) {
        const file = items[0].getAsFile?.();
        if (file) files.push(file);
      }
      receive(items.length > 1 ? [] : files);
    } catch {
      receive([]);
    }
  };
  input?.addEventListener?.("paste", paste);
  return () => input?.removeEventListener?.("paste", paste);
}

export function watchComposerPage(callbacks: { escape?: () => void; hidden?: () => void }) {
  if (Platform.OS !== "web") return;
  type Event = { key?: string; isComposing?: boolean; preventDefault(): void };
  type Handler = (event: Event) => void;
  const doc = (
    globalThis as {
      document?: {
        hidden: boolean;
        addEventListener(name: string, handler: Handler): void;
        removeEventListener(name: string, handler: Handler): void;
      };
    }
  ).document;
  if (!doc) return;
  const key = (event: Event) => {
    if (!event.isComposing && event.key === "Escape" && callbacks.escape) {
      event.preventDefault();
      callbacks.escape();
    }
  };
  const visibility = () => {
    if (doc.hidden) callbacks.hidden?.();
  };
  doc.addEventListener("keydown", key);
  doc.addEventListener("visibilitychange", visibility);
  return () => {
    doc.removeEventListener("keydown", key);
    doc.removeEventListener("visibilitychange", visibility);
  };
}

// Keep focus inside the active popup without changing the toolbar's normal Tab order.
export function focusComposerMenu(panel: unknown, toolbar: unknown) {
  if (Platform.OS !== "web") return;
  type FocusTarget = { focus(): void; contains(node: unknown): boolean };
  type Key = {
    key: string;
    isComposing?: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    preventDefault(): void;
  };
  type Container = FocusTarget & {
    querySelectorAll(selector: string): ArrayLike<FocusTarget>;
    ownerDocument: {
      activeElement: unknown;
      body: unknown;
      addEventListener(name: string, handler: (e: Key) => void): void;
      removeEventListener(name: string, handler: (e: Key) => void): void;
    };
  };
  const list = panel as Container | null;
  const bar = toolbar as Container | null;
  if (!list?.querySelectorAll || !bar?.querySelectorAll) return;
  const doc = list.ownerDocument;
  const enabled = '[role="button"]:not([aria-disabled="true"]):not(:disabled)';
  const triggers = Array.from(bar.querySelectorAll(enabled));
  const trigger =
    triggers.find((button) => button.contains(doc.activeElement)) ??
    bar.querySelectorAll(enabled + '[aria-expanded="true"]')[0];
  const items = () => Array.from(list.querySelectorAll(enabled));
  const move = (event: Key) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!list.contains(doc.activeElement) && !trigger?.contains(doc.activeElement)) return;
    const buttons = items();
    if (!buttons.length) return;
    let index = buttons.findIndex((button) => button.contains(doc.activeElement));
    switch (event.key) {
      case "Home":
        index = 0;
        break;
      case "End":
        index = buttons.length - 1;
        break;
      case "ArrowDown":
      case "ArrowUp":
      case "Tab":
        index += event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey) ? -1 : 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    buttons[(index + buttons.length) % buttons.length]?.focus();
  };
  items()[0]?.focus();
  doc.addEventListener("keydown", move);
  return () => {
    doc.removeEventListener("keydown", move);
    if (trigger && (list.contains(doc.activeElement) || doc.activeElement === doc.body)) trigger.focus();
  };
}
