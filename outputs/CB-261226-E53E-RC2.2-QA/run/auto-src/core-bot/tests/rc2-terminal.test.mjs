import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makeHarness } from "./orchestration-harness.mjs";
const { MessageInbox } = await import("../server/message-inbox.ts");
const { independentBody } = await import("../server/result-delivery.ts");

async function running(t) {
  const h = await makeHarness(t);
  const inbox = new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini");
  const agentId = "bot-main";
  const { messageId } = await inbox.submit(
    { agentId, text: "执行 qa-hold", clientMessageId: randomUUID() },
    { serverId: "mini", projectId: "proj-econtrol", projectName: "qa-shop" },
  );
  const [job] = h.messages.jobs(agentId);
  const id = "task_" + job.jobId;
  const task = () => h.eventStore.getTask(id);
  for (
    let i = 0;
    i < 500 &&
    (task()?.status !== "running" || h.messages.local(agentId, messageId)?.delivery !== "processing");
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 5));
  await inbox.dispose();
  assert.equal(task().status, "running");
  const w = task().workerAgentId;
  h.workerAgents.get(w).status = "idle";
  await h.eventStore.updateTask(id, { turnId: "now", ignoredTurns: ["old"] });
  const watcher = { notifiedTerminal: false, stop: () => h.workerManager.watchers.delete(id) };
  h.workerManager.watchers.set(id, watcher);
  const replies = () => h.messages.list(agentId).filter((m) => m.replyToMessageId === messageId);
  return {
    h,
    id,
    task,
    w,
    replies,
    wm: h.workerManager,
    settle: (api = h.paseo) => h.workerManager.handleWorkerTurnSettled(id, api, w, "now"),
  };
}
const answer = { type: "assistant_message", text: "START END 42" };
for (const kind of ["cancel", "failed", "stale", "next"])
  test("RC1-01 during timeline.refetch " + kind, async (t) => {
    const { h, id, task, w, replies, wm, settle } = await running(t);
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const api = {
      agents: {
        ref: () => ({
          ...h.paseo.agents.ref(w),
          timeline: {
            refetch: async () => {
              entered.resolve();
              return resume.promise;
            },
          },
        }),
      },
    };
    const first = settle(api);
    await entered.promise;
    const steps = task().steps;
    const pending =
      kind === "cancel"
        ? wm.handleWorkerCanceled(id, "now")
        : kind === "failed"
          ? wm.handleWorkerFailed(id, "QA failure", "now")
          : kind === "next"
            ? h.eventStore.updateTask(id, { runId: "second", turnId: "new", attempt: task().attempt + 1 })
            : Promise.all([wm.handleWorkerCanceled(id, "old"), wm.handleWorkerFailed(id, "stale", "old")]);
    if (kind === "next") await pending;
    resume.resolve({ entries: [{ turnId: "now", item: answer }] });
    await Promise.all([first, pending]);
    await wm.maintain();
    if (kind === "next") {
      assert.equal(task().runId, "second");
      assert.equal(task().status, "running");
      assert.equal(replies().length, 0);
      return;
    }
    assert.equal(task().status, kind === "cancel" ? "canceled" : kind === "failed" ? "failed" : "completed");
    assert.equal(task().results.length, 1);
    assert.equal(replies().length, 1);
    if (kind === "stale") assert.equal(replies()[0].text, answer.text);
    else {
      assert.deepEqual(task().steps, steps);
      assert.doesNotMatch(replies()[0].text, /START|已完成/);
    }
  });
for (const [label, item] of [
  ["empty", null],
  ["instructions only", { type: "agent_message", text: "qa-hold" }],
  ["commentary", { type: "assistant_message", phase: "commentary", text: "准备执行" }],
  ["answer", answer],
])
  test("RC1-01 " + label, async (t) => {
    const { h, id, task, w, replies, wm, settle } = await running(t);
    h.timelineEntries.set(w, item ? [{ item, turnId: "now" }] : []);
    await Promise.all([settle(), settle()]);
    await wm.handleWorkerCanceled(id, "old");
    await settle();
    await wm.maintain();
    assert.equal(task().status, item === answer ? "completed" : "failed");
    assert.equal(task().results.length, 1);
    assert.equal(replies().length, 1);
    if (item === answer) assert.equal(replies()[0].text, answer.text);
    else assert.match(replies()[0].text, /未.*(结果|终答)/);
  });
test("RC1-02 model catalog must be ready, complete and selectable", async (t) => {
  const h = await makeHarness(t);
  const pick = (p) => h.botSession.pickBotProvider(p);
  const name = { id: "codex", provider: "codex", model: "" };
  const full = { id: "codex/gpt-test", provider: "codex", model: "gpt-test" };
  let list = [name],
    calls = 0;
  h.hostRegistry.fetchProvidersForHost = h.hostRegistry.getProvidersForHost = async () => list;
  assert.equal(await pick(), null);
  list = [];
  assert.equal(await pick(), null);
  h.hostRegistry.fetchProvidersForHost = h.hostRegistry.getProvidersForHost = async () =>
    ++calls > 1 ? [name, full] : [name];
  assert.equal(await pick(), full.id);
  assert.equal(await pick("unknown/model"), null);
  assert.equal(await pick("codex"), null);
  assert.equal(await pick(full.id), full.id);
});
test("RC1-03 reject without a worker does not reveal internals or suggest opening it", async () => {
  const body = await independentBody(
    {},
    { status: "failed", lastError: "无法核验受限权限 secret/path" },
    false,
  );
  assert.match(body, /权限/);
  assert.doesNotMatch(body, /原会话|secret/);
  assert.match(await independentBody({}, { status: "failed", lastError: "secret/path" }, true), /原会话/);
});
