import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { getEventListeners } from "node:events";

export const Platform = { OS: "web" };
let cleanup;

let phase;
let slot = 0;
const refs = [];
const requests = [];
export function useRef(value) {
  return refs[slot++] ??= { current: value };
}
export function useLayoutEffect(effect, deps) { if (!deps) effect(); else if (phase === undefined) cleanup = effect(); }
export function useState(initial) {
  return [phase ?? initial, value => { phase = value; }];
}
export function useRpc() {
  return input => {
    const pending = Promise.withResolvers();
    requests.push({ input, ...pending });
    return pending.promise;
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
test("permission races, explicit finish, held audio and stale responses", async t => {
  const hook = registerHooks({
    resolve(id, ctx, next) {
      if (/\/client\/(web-)?dictation\.ts$/.test(ctx.parentURL)) {
        if (id === "react-native" || id === "react" || id === "@getpaseo/plugin/client")
          return { shortCircuit: true, url: import.meta.url };
        if (id === "../shared/dictation" || id === "./web-dictation") return next(id + ".ts", ctx);
      }
      return next(id, ctx);
    },
  });
  t.after(() => hook.deregister());
  const { useCoreDictation } = await import("../client/dictation.ts");
  const texts = [], errors = [];
  function render(hostId = "local") {
    slot = 0;
    return useCoreDictation({ hostId, onText: x => texts.push(x), onError: x => errors.push(x) });
  }
  assert.equal(render().supported, false);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const permissions = [];
  let processor;
  let stops = 0;
  const media = { getTracks: () => [{ stop() { stops++; } }] };
  const globals = {
    window: Object.assign(new EventTarget(), { isSecureContext: true, crypto: { randomUUID: () => "mock" }, setTimeout, clearTimeout }),
    document: new EventTarget(),
    navigator: {
      userActivation: { isActive: true },
      mediaDevices: { getUserMedia() {
        const pending = Promise.withResolvers();
        permissions.push(pending);
        return pending.promise;
      } },
    },
    AudioContext: class {
      sampleRate = 16000;
      state = "running";
      async resume() {}
      async close() {}
      createMediaStreamSource() { return { connect() {} }; }
      createScriptProcessor() {
        processor = { connect() {}, disconnect() {} };
        return processor;
      }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else delete globalThis[key];
    });
  }
  const controls = render();
  controls.start();
  controls.finish();
  controls.cancel();
  controls.start();
  permissions[0].resolve(media);
  await flush();
  assert.equal(stops, 1);
  assert.equal(phase, "busy");
  permissions[1].resolve(media);
  await flush();
  function feed(count) {
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(count).fill(0.5) } });
  }
  feed(3200);
  t.mock.timers.tick(15000);
  assert.equal(stops, 2);
  assert.equal(render().atLimit, true);
  assert.equal(render().active, true);
  assert.equal(requests.length, 0);
  controls.finish();
  controls.finish();
  assert.equal(phase, "busy");
  assert.equal(requests.length, 1);
  assert.equal(Buffer.from(requests[0].input.audio, "base64").readInt16LE(), 16384);
  controls.cancel();
  controls.start();
  permissions[2].resolve(media);
  await flush();
  requests[0].resolve({ text: "late" });
  await flush();
  assert.deepEqual(texts, []);
  feed(240001);
  assert.equal(render().atLimit, true);
  assert.equal(requests.length, 1);
  controls.cancel();
  assert.equal(phase, "idle");
  controls.start();
  permissions[3].resolve(media);
  await flush();
  feed(240000);
  controls.finish();
  assert.equal(requests[1].input.audio.length, 640000);
  requests[1].resolve({ text: "synthetic" });
  await flush();
  assert.deepEqual(texts, ["synthetic"]);
  assert.deepEqual(errors, []);
  function detached() {
    assert.equal(getEventListeners(document, "visibilitychange").length, 0);
    assert.equal(getEventListeners(window, "pagehide").length, 0);
    assert.ok(["idle", "unsupported"].includes(phase));
  }
  detached();
  controls.start();
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  detached();
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  permissions[4].resolve(media);
  await flush();
  detached();
  controls.start();
  permissions[5].resolve(media);
  await flush();
  assert.equal(phase, "active");
  window.dispatchEvent(new Event("pagehide"));
  detached();
  controls.start();
  cleanup();
  permissions[6].resolve(media);
  await flush();
  detached();
  const previous = AudioContext;
  const originalTexts = [...texts];
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true, value: class extends previous { sampleRate = 48000; },
  });
  controls.start();
  await flush();
  detached();
  assert.equal(permissions.length, 7);
  assert.equal(requests.length, 2);
  assert.match(errors[0], /系统听写/);
  assert.equal(render().supported, false);
  assert.equal(render("peer").supported, true);
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true, value: class extends previous {
      constructor() { super(); throw new Error("unsupported sample rate"); }
    },
  });
  render("peer").start();
  await flush();
  detached();
  assert.equal(render("peer").supported, false);
  assert.equal(render().supported, false);
  assert.equal(permissions.length, 7);
  assert.deepEqual(texts, originalTexts);
  assert.equal(errors.length, 2);
  assert.match(errors[1], /系统听写/);
});
