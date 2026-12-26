import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { makeHarness } from "./orchestration-harness.mjs";

const main = "bot-main";

async function setup(t) {
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const original = h.botSession.getState().pause;
  const file = join(h.dir, "messages", main + ".jsonl.pause");
  const resume = () =>
    h.workerManager.recover({
      agentId: main,
      action: "resume",
      provider: "codex/gpt-5.4",
      pauseId: original.id,
    });
  const clean = async () => {
    const names = await fs.readdir(join(h.dir, "messages"));
    assert.deepEqual(
      names.filter((name) => name.startsWith(main + ".jsonl.pause.")),
      [],
    );
  };
  return { ...h, original, file, resume, clean };
}

// Intercept only the first temporary pause file in this isolated harness.
// Run the competing write after the bytes exist but before writeFile resolves.
function duringWrite(t, file, intervene, failRename = false) {
  const write = fs.writeFile;
  const rename = fs.rename;
  let intercepted;
  let published = false;
  const writer = t.mock.method(fs, "writeFile", async (name, ...args) => {
    await write(name, ...args);
    if (!intercepted && typeof name === "string" && name.startsWith(file + ".")) {
      intercepted = name;
      await intervene();
    }
  });
  const publisher = t.mock.method(fs, "rename", (...args) => {
    if (args[0] === intercepted) {
      if (failRename) throw Error("mock rename failure");
      published = true;
    }
    return rename(...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    writer.mock.restore();
    publisher.mock.restore();
    syncBuiltinESMExports();
  });
  return () => {
    assert.ok(intercepted);
    assert.equal(published, false);
  };
}

for (const source of ["disk", "memory", "cleared"]) {
  test(`BUG01 rejects a stale dispatch when ${source} changes during the temporary write`, async (t) => {
    const h = await setup(t);
    const next = source === "cleared" ? null : { ...h.original, turnId: "replacement" };
    let saving;
    const verify = duringWrite(t, h.file, async () => {
      // setPause publishes synchronously and queues its disk write behind the old receipt.
      if (source === "memory") saving = h.botSession.setPause(next);
      else await h.messages.savePause(main, next);
    });
    await assert.rejects(h.resume(), /暂停记录已变更/);
    await saving;
    verify();
    assert.equal(h.sentToBot.length, 0);
    assert.equal(h.botSession.getState().pause?.turnId, next?.turnId);
    assert.deepEqual(await h.messages.loadPause(main), JSON.parse(JSON.stringify(next)));
    await h.clean();
  });
}

test("BUG01 a late timeline receipt cannot clear a newer disk pause during the temporary write", async (t) => {
  const h = await setup(t);
  const pending = { ...h.original, pending: true, resumeDelivery: "sending", resumeStarted: 100 };
  await h.botSession.setPause(pending);
  const next = { ...pending, resumeStarted: 200 };
  h.timelineEntries.set(main, [
    { item: { type: "user_message", clientMessageId: "resume-" + pending.id }, turnId: "ack" },
  ]);
  const verify = duringWrite(t, h.file, () => h.messages.savePause(main, next));
  await h.workerManager.reconcileResume();
  verify();
  assert.equal(h.botSession.getState().pause.resumeStarted, 200);
  assert.equal((await h.messages.loadPause(main)).resumeStarted, 200);
  assert.equal(h.sentToBot.length, 0);
  await h.clean();
});

test("BUG01 rename failure cleans the temporary file and leaves the save queue usable", async (t) => {
  const h = await setup(t);
  const verify = duringWrite(t, h.file, async () => {}, true);
  await assert.rejects(h.resume(), /mock rename failure/);
  verify();
  assert.equal(h.sentToBot.length, 0);
  assert.equal((await h.messages.loadPause(main)).id, h.original.id);
  await h.clean();
  await h.resume();
  assert.equal(h.sentToBot.length, 1);
  assert.equal((await h.messages.loadPause(main)).resumeDelivery, "accepted");
  assert.equal((await fs.stat(h.file)).mode & 0o777, 0o600);
  await h.clean();
});

test("BUG01 a corrupt competing write is preserved and blocks dispatch", async (t) => {
  const h = await setup(t);
  const verify = duringWrite(t, h.file, () => fs.writeFile(h.file, "{"));
  await assert.rejects(h.resume(), SyntaxError);
  verify();
  assert.equal(h.sentToBot.length, 0);
  assert.equal(await fs.readFile(h.file, "utf8"), "{");
  assert.equal(h.botSession.getState().pause.id, h.original.id);
  await h.clean();
});

test("BUG01 existing two-argument saves preserve null and legacy JSON contents", async (t) => {
  const h = await setup(t);
  assert.equal(await h.messages.savePause(main, null), undefined);
  assert.equal(await fs.readFile(h.file, "utf8"), "null");
  assert.equal(await h.messages.loadPause(main), null);
  assert.equal(await h.messages.savePause(main, h.original), undefined);
  assert.equal(await fs.readFile(h.file, "utf8"), JSON.stringify(h.original));
  await h.clean();
});

async function coldPrimary(t, overrides = {}) {
  const h = await makeHarness(t);
  const workspace = {
    id: "ws-bot",
    background: true,
    projectId: null,
    workspaceDirectory: join(h.dir, "bot"),
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": main, "coreBot.managed": true },
  };
  const agent = {
    id: main,
    workspaceId: workspace.id,
    background: true,
    status: "error",
    lastError: "subscription expired",
    provider: "codex",
    model: "gpt-5.4",
    currentModeId: "full-access",
    metadata: { "coreBot.role": "main" },
    ...overrides,
  };
  const noCreate = () => assert.fail("an existing primary must not be recreated");
  h.paseo.workspaces.list = async () => ({ entries: [workspace], pageInfo: {} });
  h.paseo.workspaces.ref = () => ({ id: workspace.id, projectId: null, agents: { create: noCreate } });
  h.paseo.workspaces.create = noCreate;
  h.paseo.agents.list = async () => ({ entries: [{ agent }], pageInfo: {} });
  h.workerAgents.set(main, agent);
  const fresh = () => {
    const manager = new h.botSession.constructor({
      messages: h.messages,
      paseo: h.paseo,
      hostRegistry: h.hostRegistry,
      eventStore: h.eventStore,
    });
    t.after(() => manager.dispose());
    return manager;
  };
  const session = fresh();
  h.workerManager.botSession = session;
  return { ...h, session, fresh, agent, file: join(h.dir, "messages", main + ".jsonl.pause") };
}

for (const method of ["restoreExisting", "ensureMainSession"]) {
  test(`BUG01 ${method} persists the native model pause and the first recovery sends once`, async (t) => {
    const h = await coldPrimary(t);
    assert.equal(await h.messages.loadPause(main), null);
    await h.session[method]({});
    const pause = h.session.getState().pause;
    assert.equal(pause.reason, "subscription expired");
    assert.equal((await h.messages.loadPause(main)).id, pause.id);
    const beforeRetry = h.fresh();
    await beforeRetry.restoreExisting();
    assert.equal(beforeRetry.getState().pause.id, pause.id);
    assert.equal(h.sentToBot.length, 0);
    const input = { agentId: main, action: "resume", provider: "codex/gpt-5.4", pauseId: pause.id };
    await h.workerManager.recover(input);
    assert.equal(h.sentToBot.length, 1);
    assert.equal(h.sentToBot[0].sendOpts.messageId, "resume-" + pause.id);
    const stored = await h.messages.loadPause(main);
    assert.equal(stored.id, pause.id);
    assert.equal(stored.resumeDelivery, "accepted");
    const reloaded = h.fresh();
    await reloaded.restoreExisting();
    assert.deepEqual(reloaded.getState().pause, stored);
    h.workerManager.botSession = reloaded;
    await h.workerManager.recover({ ...input, confirmRetry: true });
    assert.equal(h.sentToBot.length, 1);
    assert.equal(h.sessions.length, 0);
  });
}

test("BUG01 competing disk pause wins while attach is staging the native error", async (t) => {
  const h = await coldPrimary(t);
  const newer = {
    id: "new-pause",
    at: new Date().toISOString(),
    reason: "subscription expired",
    provider: "codex",
    stage: "turn",
    turnId: "new",
    pending: true,
    resumeDelivery: "queued",
    resumeStarted: 456,
  };
  const verify = duringWrite(t, h.file, () => h.messages.savePause(main, newer));
  await h.session.restoreExisting();
  verify();
  assert.deepEqual(h.session.getState().pause, newer);
  assert.deepEqual(await h.messages.loadPause(main), newer);
  assert.equal(h.sentToBot.length, 0);
  assert.deepEqual(await fs.readdir(join(h.dir, "messages")), [main + ".jsonl.pause"]);
});

test("BUG01 a queued primary failure takes priority over a synthesized native pause", async (t) => {
  const h = await coldPrimary(t);
  let newer;
  const verify = duringWrite(t, h.file, () => {
    newer = h.botSession.failure("subscription expired", "newer-turn");
  });
  await h.botSession.restoreExisting();
  await newer;
  verify();
  const stored = await h.messages.loadPause(main);
  assert.equal(stored.turnId, "newer-turn");
  assert.equal(h.botSession.getState().pause.id, stored.id);
  assert.equal(h.sentToBot.length, 0);
});

test("BUG01 switching the active primary during attach cancels the obsolete write and binding", async (t) => {
  const h = await coldPrimary(t);
  const verify = duringWrite(t, h.file, () => {
    h.session.state = { ...h.session.getState(), agentId: "other", workspaceId: "other-workspace" };
  });
  await h.session.ensureMainSession({});
  verify();
  assert.equal(h.session.getState().agentId, "other");
  assert.equal(h.session.getState().workspaceId, "other-workspace");
  assert.equal(await h.messages.loadPause(main), null);
  assert.equal(h.sentToBot.length, 0);
  assert.deepEqual(await fs.readdir(join(h.dir, "messages")), []);
});

for (const [status, lastError] of [
  ["closed", "subscription expired"],
  ["idle", "subscription expired"],
  ["error", "network timeout"],
  ["error", "business API 401 unauthorized"],
  ["error", "worker subscription failed: subscription expired"],
]) {
  test(`BUG01 attach leaves ${status} / ${lastError} without a synthesized pause`, async (t) => {
    const h = await coldPrimary(t, { status, lastError });
    await h.session.restoreExisting();
    assert.equal(h.session.getState().agentId, main);
    assert.equal(h.session.getState().status, status);
    assert.equal(h.session.getState().pause, null);
    await assert.rejects(fs.stat(h.file), { code: "ENOENT" });
    assert.equal(h.sentToBot.length, 0);
  });
}

test("BUG01 an explicit clear while reattaching wins even when the old pause was null", async (t) => {
  const h = await coldPrimary(t);
  await h.botSession.setPause(null);
  let cleared;
  const verify = duringWrite(t, h.file, () => {
    cleared = h.botSession.setPause(null);
  });
  await h.botSession.restoreExisting();
  await cleared;
  verify();
  assert.equal(h.botSession.getState().pause, null);
  assert.equal(await h.messages.loadPause(main), null);
  assert.equal(h.sentToBot.length, 0);
});

test("BUG01 failed native pause persistence does not publish an unusable ID or poison the queue", async (t) => {
  const h = await coldPrimary(t);
  const verify = duringWrite(t, h.file, async () => {}, true);
  await assert.rejects(h.session.restoreExisting(), /mock rename failure/);
  verify();
  assert.ok(!h.session.getState().pause);
  assert.equal(await h.messages.loadPause(main), null);
  assert.deepEqual(await fs.readdir(join(h.dir, "messages")), []);
  await h.session.restoreExisting();
  const persisted = await h.messages.loadPause(main);
  assert.equal(h.session.getState().pause.id, persisted.id);
  assert.equal(h.sentToBot.length, 0);
});
