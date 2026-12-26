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
    return next(["./state","../shared/attachments"].includes(id) && ctx.parentURL?.endsWith("/client/web.ts") ? id+".ts" : id, ctx);
  },
});
const {
  protectPaste,
  readAttachment,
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

test("RC2 binary paste is intercepted on the custom field without eating text paste", () => {
  let paste,
    n = 0,
    rejected = 0;
  const cleanup = protectPaste(
    {
      addEventListener: (type, f) => {
        assert.equal(type, "paste");
        paste = f;
      },
      removeEventListener: (_, f) => {
        assert.equal(f, paste);
        paste = null;
      },
    },
    () => n++,
  );
  for (const kind of ["string", "file"])
    paste({ clipboardData: { items: [{ kind }] }, preventDefault: () => rejected++ });
  assert.equal(n, 1);
  assert.equal(rejected, 1);
  cleanup();
  assert.equal(paste, null);
});

test("RC2.1 missing suffix and oversized normalized PNG refuse without replacing the draft", async (t) => {
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X5XkAAAAASUVORK5CYII=",
    "base64",
  );
  const file = {
    type: "image/png",
    name: "small.png",
    size: bytes.length,
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
  };
  let disposed = 0;
  const prev = globalThis.createImageBitmap;
  t.after(() => {
    globalThis.createImageBitmap = prev;
    delete document.createElement;
  });
  globalThis.createImageBitmap = async () => ({
    width: 1,
    height: 1,
    close() {
      disposed++;
    },
  });
  document.createElement = () => ({
    getContext: () => ({ drawImage() {} }),
    toDataURL: () => "data:image/png;base64," + "A".repeat(262148),
  });
  assert.equal(await readAttachment([{ ...file, name: "clipboard" }]), undefined);
  assert.equal(disposed, 0);
  assert.equal(await readAttachment([file]), undefined);
  assert.equal(disposed, 1);
});
