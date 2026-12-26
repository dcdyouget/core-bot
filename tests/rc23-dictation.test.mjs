import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

const calls = [];
let block = false;
let currentHost;
let afterStart;
let afterFinish;
let connections = 0;
const cleanup = [];
let identity = "local";
export function createHostClient(address) {
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return {
    async connect() { connections++; },
    getLastServerInfoMessage: () => ({ serverId: identity }),
    async startDictationStream(id, format) {
      assert.equal(format, "audio/pcm;rate=16000;bits=16");
      calls.push(id);
      afterStart?.();
    },
    sendDictationStreamChunk(id, seq, audio) {
      assert.equal(calls[0], id);
      calls.push([seq, Buffer.from(audio, "base64").length]);
    },
    async finishDictationStream(dictationId, finalSeq) {
      calls.push(finalSeq);
      afterFinish?.();
      if (block) return new Promise(() => {});
      return { dictationId, text: " synthetic " };
    },
    cancelDictationStream(id) { cleanup.push(id); },
    async close() { cleanup.push("closed"); },
  };
}

test("local dictation identity, replay, concurrency and synthetic PCM framing", async t => {
  const hook = registerHooks({
    resolve(id, ctx, next) {
      if (id === "@getpaseo/client/node") return { shortCircuit: true, url: import.meta.url };
      if (id === "../shared/dictation") return next(id + ".ts", ctx);
      return next(id, ctx);
    },
  });
  t.after(() => hook.deregister());
  const { registerDictation } = await import("../server/dictation.ts");
  let invoke;
  const dispose = registerDictation({
    handle(contract, handler) {
      invoke = input => handler(contract.input.parse(input));
    },
  }, () => currentHost);
  const request = { hostId: "local", created: Date.now(), id: randomUUID(), audio: Buffer.alloc(8000).toString("base64") };
  await assert.rejects(invoke(request));
  currentHost = "local";
  await assert.rejects(invoke({ ...request, hostId: "peer" }));
  assert.equal(connections, 0);
  assert.throws(() => invoke({ ...request, audio: "A".repeat(640004) }));
  identity = "other";
  await assert.rejects(invoke({ ...request, id: randomUUID() }));
  assert.equal(calls.length, 0);
  identity = "local";
  const pending = invoke(request);
  await assert.rejects(invoke({ ...request, id: randomUUID() }));
  assert.deepEqual(await pending, { text: "synthetic" });
  assert.deepEqual(calls.slice(1), [[0, 6400], [1, 1600], 1]);
  await assert.rejects(invoke(request));
  const changed = invoke({ ...request, id: randomUUID() });
  currentHost = undefined;
  await assert.rejects(changed);
  assert.equal(connections, 2);
  for (const stage of ["runtime", "daemon", "result"]) {
    currentHost = identity = "local";
    calls.length = cleanup.length = 0;
    afterStart = () => {
      if (stage === "runtime") currentHost = "peer";
      if (stage === "daemon") identity = "peer";
    };
    afterFinish = () => { currentHost = undefined; };
    await assert.rejects(invoke({ ...request, id: randomUUID() }));
    assert.equal(calls.length, stage === "result" ? 4 : 1);
    assert.deepEqual(cleanup, [calls[0], "closed"]);
  }
  currentHost = identity = "local";
  afterStart = afterFinish = undefined;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  block = true;
  for (const action of ["timeout", "dispose"]) {
    calls.length = cleanup.length = 0;
    const running = invoke({ ...request, id: randomUUID() });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.at(-1), 1);
    if (action === "timeout") t.mock.timers.tick(20000);
    else dispose();
    await assert.rejects(running);
    assert.deepEqual(cleanup, [calls[0], "closed"]);
  }
  await assert.rejects(invoke({ ...request, id: randomUUID() }));
});
