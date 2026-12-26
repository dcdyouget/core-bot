import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Isolate optional browser affordances from the native plugin runtime.
const listeners = new Map();
let modal = false;
const saved = new Map();
globalThis.localStorage = { getItem: (k) => saved.get(k), setItem: (k, v) => saved.set(k, v) };
globalThis.document = {
  addEventListener: (name, fn, capture) => listeners.set(name, { fn, capture }),
  removeEventListener: (name, fn, capture) => {
    if (listeners.get(name)?.fn === fn && listeners.get(name)?.capture === capture)
      listeners.delete(name);
  },
  querySelector: () => (modal ? {} : null),
};
const hook = registerHooks({
  resolve(id, ctx, next) {
    if (id === "react-native")
      return { shortCircuit: true, url: "data:text/javascript,export const Platform={OS:'web'}" };
    return next(id === "./state" && ctx.parentURL?.endsWith("/client/web.ts") ? "./state.ts" : id, ctx);
  },
});
const {
  observeComposer,
  focusEmbeddedComposer,
  composerKeyPress,
  onEscape,
  panelOpen,
  rememberPanel,
  readPanelWidth,
  savePanelWidth,
} = await import("../client/web.ts");
hook.deregister();

test("Escape reaches a focused input in capture phase but leaves modal and composition keys alone", () => {
  let closed = 0;
  const stop = onEscape(() => closed++);
  const { fn, capture } = listeners.get("keydown");
  assert.equal(capture, true);
  const event = { key: "Escape", preventDefault() {}, stopPropagation() {} };
  modal = true;
  fn(event);
  modal = false;
  fn({ ...event, isComposing: true });
  fn({ ...event, defaultPrevented: true });
  assert.equal(closed, 0);
  fn(event);
  assert.equal(closed, 1);
  stop();
  assert.equal(listeners.size, 0);
});
test("panel is opt-in, remembers width and expansion per host, and resets independently", () => {
  assert.equal(panelOpen("mac"), false);
  assert.equal(readPanelWidth("mac"), 320);
  rememberPanel("mac", true);
  savePanelWidth("mac", 395);
  assert.equal(readPanelWidth("mac"), 395);
  assert.equal(panelOpen("mac"), true);
  assert.equal(readPanelWidth("windows"), 320);
  assert.equal(panelOpen("windows"), false);
  rememberPanel("mac", false);
  assert.equal(readPanelWidth("mac"), 395);
  savePanelWidth("mac", 320);
  assert.equal(readPanelWidth("mac"), 320);
});

test("composer reads Paseo's current shortcut for every Enter and leaves IME and newlines alone", () => {
  const key = "@paseo:app-settings";
  let sends = 0;
  const handle = composerKeyPress(() => sends++);
  function press(flags, expected) {
    const before = sends;
    let prevented = false,
      stopped = false;
    handle({
      nativeEvent: { key: "Enter", ...flags },
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(sends - before, Number(expected));
    assert.equal(prevented, expected);
    assert.equal(stopped, expected);
  }
  saved.set(key, JSON.stringify({ sendShortcut: "mod-enter" }));
  press({}, false);
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    press(modifier, true);
    for (const flags of [
      { shiftKey: true },
      { repeat: true },
      { keyCode: 229 },
      { isComposing: true },
      { defaultPrevented: true },
      { altKey: true },
      { key: "a" },
    ])
      press({ ...modifier, ...flags }, false);
  }
  saved.set(key, JSON.stringify({ sendShortcut: "enter" }));
  press({}, true);
  press({ shiftKey: true }, false);
  press({ isComposing: true }, false);
  saved.set(key, "{");
  press({}, false);
  press({ ctrlKey: true }, true);
  saved.delete(key);
});

test("native composer layout follows multiline prompts, queue and CLI switch banners without replacing the editor", (t) => {
  let resize, mutate;
  const observed = new Set();
  t.after(() => {
    delete globalThis.ResizeObserver;
    delete globalThis.MutationObserver;
  });
  globalThis.ResizeObserver = class {
    constructor(fn) {
      resize = fn;
    }
    observe(node) {
      observed.add(node);
    }
    disconnect() {
      observed.clear();
    }
  };
  globalThis.MutationObserver = class {
    constructor(fn) {
      mutate = fn;
    }
    observe() {}
    disconnect() {
      mutate = undefined;
    }
  };
  const box = (top, bottom) => ({ top, bottom, height: bottom - top, width: 455 });
  let height = 96;
  const stream = { inert: false, getBoundingClientRect: () => box(0, 700 - height) };
  const root = {
    getBoundingClientRect: () => box(0, 700),
    querySelector: () => editor,
    contains: (node) => node === stream || node === dock,
  };
  const dock = {
    parentElement: root,
    previousElementSibling: stream,
    getBoundingClientRect: () => box(700 - height, 700),
  };
  const editor = { parentElement: dock };
  const heights = [];
  const stop = observeComposer(root, (h) => heights.push(h));
  assert.deepEqual(heights, [96]);
  assert.ok(observed.has(dock));
  assert.equal(stream.inert, true);
  mutate();
  resize();
  height = 148.5;
  resize();
  height = 195;
  resize();
  assert.deepEqual(heights, [96, 149, 195]);
  stop();
  assert.equal(observed.size, 0);
  assert.equal(mutate, undefined);
  assert.equal(stream.inert, false);
  resize();
  assert.deepEqual(heights, [96, 149, 195]);
});

test("non-web or unsupported hosts keep the complete native chat", () => {
  const heights = [];
  const widths = [];
  observeComposer(
    {},
    (h) => heights.push(h),
    (w) => widths.push(w),
  );
  assert.deepEqual(heights, [null]);
  assert.deepEqual(widths, [null]);
});

test("observeComposer reports the embedded composer column width on wide screens and resizes", (t) => {
  let resize;
  t.after(() => {
    delete globalThis.ResizeObserver;
    delete globalThis.MutationObserver;
  });
  globalThis.ResizeObserver = class {
    constructor(fn) {
      resize = fn;
    }
    observe() {}
    disconnect() {}
  };
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  let frameWidth = 1600;
  let cardWidth = 920;
  const box = (top, bottom, width = frameWidth) => ({ top, bottom, height: bottom - top, width });
  const stream = { inert: false, getBoundingClientRect: () => box(0, 600) };
  const root = {
    getBoundingClientRect: () => box(0, 700),
    querySelector: (s) => (s.includes("message-input-root") ? editor : field),
    contains: (node) => node === stream || node === dock,
  };
  const dock = {
    parentElement: root,
    previousElementSibling: stream,
    getBoundingClientRect: () => box(600, 700),
    querySelector: () => field,
  };
  const editor = {
    parentElement: dock,
    getBoundingClientRect: () => box(610, 690, cardWidth),
    querySelector: () => field,
  };
  const field = {
    parentElement: editor,
    getBoundingClientRect: () => box(620, 670, cardWidth - 32),
  };
  const widths = [];
  const stop = observeComposer(
    root,
    () => {},
    (w) => widths.push(w),
  );
  assert.deepEqual(widths, [920]);
  cardWidth = 1568;
  resize();
  assert.deepEqual(widths, [920, 1568]);
  stop();
});

test("target changes focus only the embedded native editor and never navigate to an agent", () => {
  const calls = [];
  const field = { focus: (options) => calls.push(options) };
  const wrapper = { querySelector: () => field };
  const root = { querySelector: (s) => (s.includes("message-input-root") ? wrapper : null) };
  focusEmbeddedComposer(null);
  focusEmbeddedComposer({ querySelector: () => null });
  focusEmbeddedComposer(root);
  assert.deepEqual(calls, [{ preventScroll: true }]);
});
