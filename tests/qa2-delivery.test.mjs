import test from "node:test";
import assert from "node:assert/strict";
import { makeHarness, makeReadOnlySimulation } from "./orchestration-harness.mjs";
const { createCoreBotTools } = await import("../server/bot-tools.ts");

test("QA2 committee keeps reviews private and settles both rounds", async (t) => {
  const h = await makeReadOnlySimulation(t);
  const {
    members: [a, b],
    groupId,
  } = await h.workerManager.startCommittee({
    sourceMessageId: "qa2",
    topic: "QA2",
    problemPrompt: "review",
    projectId: "proj-econtrol",
  });
  await h.completeWorker(a.id, "A_ONLY_FIXTURE");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
  const retry = () => h.workerManager.deliver(h.eventStore.getTask(a.id), a.runId);
  await retry();
  assert.equal(h.sentToBot.length, 0);
  await h.completeWorker(b.id, "B_ONLY_FIXTURE");
  assert.equal(h.sentToBot.length, 1);
  assert.ok((await h.workerManager.exchangeCommitteeRound({ groupId })).ok);
  await retry();
  await h.completeWorker(a.id, "review A");
  await h.completeWorker(b.id, "review B");
  const runId = h.eventStore.getTask(a.id).runId;
  const tool = createCoreBotTools(h).find((t) => t.name === "corebot_send_message");
  const send = () =>
    tool.execute({ taskId: a.id, runId, phase: "final", text: "consensus" }, { agent: { id: "bot-main" } });
  const receipt = t.mock.method(h.eventStore, "receipt", async () => {
    throw Error("power loss");
  });
  await assert.rejects(send, /power loss/);
  receipt.mock.restore();
  for (const m of [a, b])
    for (const r of h.eventStore.getTask(m.id).results)
      await h.workerManager.deliver(h.eventStore.getTask(m.id), r.runId);
  await send();
  for (const m of [a, b]) {
    const results = h.eventStore.getTask(m.id).results;
    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.deliveredAt));
  }
  assert.deepEqual(
    h.messages
      .list("bot-main")
      .filter((m) => m.taskId)
      .map((m) => m.text),
    ["consensus"],
  );
});

test("QA2 fallback upgrades once", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({
    title: "qa",
    mandate: "qa",
    projectId: "proj-econtrol",
  });
  await h.completeWorker(task.id, "raw");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
  await h.workerManager.deliver(h.eventStore.getTask(task.id), task.runId);
  const publish = (text) => h.messages.publish("bot-main", text, task.id, undefined, task.runId, "final");
  assert.ok(h.messages.list("bot-main").some((m) => m.resultFallback));
  const formal = await publish("formal");
  assert.equal(formal.text, "formal");
  await h.messages.manage("bot-main", formal.id, "edited");
  assert.equal((await publish("again")).text, "edited");
  await h.messages.manage("bot-main", formal.id);
  assert.equal((await publish("again")).text, "");
});

test("QA2 concurrent member finals share a durable message and cannot replay a previous review", async (t) => {
  const h = await makeReadOnlySimulation(t);
  const {
    members: [a, b],
    groupId,
  } = await h.workerManager.startCommittee({
    sourceMessageId: "qa2",
    topic: "QA2",
    problemPrompt: "review",
    projectId: "proj-econtrol",
  });
  const tool = createCoreBotTools(h).find((t) => t.name === "corebot_send_message");
  const send = (task, runId, text) =>
    tool.execute({ taskId: task.id, runId, phase: "final", text }, { agent: { id: "bot-main" } });
  await h.completeWorker(a.id, "A");
  await h.completeWorker(b.id, "B");
  assert.match(h.sentToBot[0].text, /^\[Worker 汇报\] corebot-result:/);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
  for (const m of [a, b]) await h.workerManager.deliver(h.eventStore.getTask(m.id), m.runId);
  assert.equal(h.sentToBot.length, 1);
  assert.ok((await h.workerManager.exchangeCommitteeRound({ groupId })).ok);
  await h.completeWorker(a.id, "A2");
  const ra = h.eventStore.getTask(a.id).runId;
  const rb = h.eventStore.getTask(b.id).runId;
  assert.ok((await send(a, ra, "early")).isError);
  assert.equal(h.sentToBot.length, 1);
  await h.eventStore.updateTask(b.id, { nativeSubscribed: true });
  await h.completeWorker(b.id, "B2");
  const [first, second] = await Promise.all([send(a, ra, "consensus"), send(b, rb, "duplicate")]);
  assert.equal(first.text, second.text);
  t.mock.timers.tick(600000);
  for (const m of [a, b]) {
    const task = h.eventStore.getTask(m.id);
    for (const result of task.results) await h.workerManager.deliver(task, result.runId);
  }
  assert.equal(h.sentToBot.length, 1);
  assert.equal((await send(b, rb, "late B")).text, first.text);
  assert.ok((await send(b, b.runId, "old")).isError);
  assert.ok((await send(a, undefined, "implicit")).isError);
  assert.deepEqual(
    h.messages
      .list("bot-main")
      .filter((m) => m.taskId)
      .map((m) => m.text),
    ["consensus"],
  );
});

for (const mode of ["failed review", "different source", "different group"]) {
  test("QA2 committee suppresses plugin wake for " + mode, async (t) => {
    const h = await makeReadOnlySimulation(t);
    const {
      members: [a, b],
      groupId,
    } = await h.workerManager.startCommittee({
      sourceMessageId: "qa2",
      topic: "QA2",
      problemPrompt: "review",
      projectId: "proj-econtrol",
    });
    await h.completeWorker(a.id, "A");
    await h.completeWorker(b.id, "B");
    {
      assert.ok((await h.workerManager.exchangeCommitteeRound({ groupId })).ok);
      if (mode === "different source") await h.eventStore.updateTask(b.id, { runSourceMessageId: "other" });
      if (mode === "different group") {
        const project = h.eventStore.getProjection.bind(h.eventStore);
        t.mock.method(h.eventStore, "getProjection", () => ({
          ...project(),
          tasks: project().tasks.map((m) => (m.id === b.id ? { ...m, orchestrationGroupId: "other" } : m)),
        }));
      }
      await h.completeWorker(a.id, "A2");
      if (mode === "failed review") await h.failWorker(b.id, "failed review");
      else await h.completeWorker(b.id, "B2");
      const tool = createCoreBotTools(h).find((t) => t.name === "corebot_send_message");
      const response = await tool.execute(
        { taskId: a.id, runId: h.eventStore.getTask(a.id).runId, phase: "final", text: "early" },
        { agent: { id: "bot-main" } },
      );
      assert.ok(response.isError);
    }
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
    for (const m of [a, b]) {
      const task = h.eventStore.getTask(m.id);
      for (const result of task.results) await h.workerManager.deliver(task, result.runId);
    }
    assert.equal(h.sentToBot.length, 1);
    assert.equal(h.messages.list("bot-main").filter((m) => m.taskId).length, 0);
  });
}

for (const subscriptions of ["A", "B", "AB", ""]) {
  test(
    "QA2 ten-minute synthesis reminder with native subscriptions " + (subscriptions || "none"),
    async (t) => {
      const h = await makeReadOnlySimulation(t);
      const { members } = await h.workerManager.startCommittee({
        sourceMessageId: "qa2",
        topic: "QA2",
        problemPrompt: "review",
        projectId: "proj-econtrol",
      });
      const [a, b] = members;
      for (const [label, member] of [
        ["A", a],
        ["B", b],
      ]) {
        if (subscriptions.includes(label))
          await h.eventStore.updateTask(member.id, { nativeSubscribed: true });
      }
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
      const retry = () =>
        Promise.all(
          Array.from({ length: 8 }, (_, i) => {
            const m = members[i % 2];
            return h.workerManager.deliver(h.eventStore.getTask(m.id), m.runId);
          }),
        );
      await h.completeWorker(a.id, "private A");
      t.mock.timers.tick(600000);
      await retry();
      assert.equal(h.sentToBot.length, 0);
      await h.completeWorker(b.id, "private B");
      t.mock.timers.tick(59000);
      await retry();
      assert.equal(h.sentToBot.length, subscriptions ? 0 : 1);
      t.mock.timers.tick(541000);
      await retry();
      t.mock.timers.tick(600000);
      await retry();
      assert.equal(h.sentToBot.length, 1);
      assert.match(h.sentToBot[0].text, /^\[Worker 汇报\] corebot-result:/);
      assert.equal(h.messages.list("bot-main").filter((m) => m.taskId).length, 0);
    },
  );
}

for (const mode of ["native", "plugin", "muted"]) {
  test("QA2 committee failure is local and terminal: " + mode, async (t) => {
    const h = await makeReadOnlySimulation(t);
    const notices = [];
    h.settings.autoNotifyOnFinish = mode !== "muted";
    t.mock.method(h.workerManager.notifications, "send", async (notice) => {
      notices.push(notice);
      return { status: "sent" };
    });
    const {
      members: [a, b],
      groupId,
    } = await h.workerManager.startCommittee({
      sourceMessageId: "qa2",
      topic: "QA2",
      problemPrompt: "review",
      projectId: "proj-econtrol",
    });
    const status = () => h.workerManager.getCommitteeStatus(groupId);
    if (mode === "native") await h.eventStore.updateTask(b.id, { nativeSubscribed: true });
    await h.completeWorker(a.id, "private A");
    await h.completeWorker(b.id, "private B");
    assert.equal(status().readyForSynthesis, true);
    const wakes = h.sentToBot.length;
    const follow = h.workerManager.followupWorker.bind(h.workerManager);
    t.mock.method(h.workerManager, "followupWorker", async (input) => {
      const response = await follow(input);
      if (input.taskId === a.id) await h.completeWorker(a.id, "private A2");
      else await h.failWorker(b.id, "private error");
      assert.equal(status().readyForSynthesis, false);
      return response;
    });
    await h.workerManager.exchangeCommitteeRound({ groupId });
    assert.equal(status().failedCount, 1);
    assert.equal(status().completedCount, 1);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
    for (const m of [a, b]) {
      const task = h.eventStore.getTask(m.id);
      for (const r of task.results) await h.workerManager.deliver(task, r.runId);
    }
    assert.equal(h.sentToBot.length, wakes);
    assert.equal(notices.length, mode === "muted" ? 0 : 1);
    if (notices.length) {
      assert.match(notices[0].title, /失败/);
      assert.doesNotMatch(JSON.stringify(notices[0]), /private/);
    }
    assert.equal(h.messages.list("bot-main").filter((m) => m.taskId).length, 0);
  });
}

test("QA2 formal upgrade clears the working indicator and repairs an interrupted replica on reload", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({
    title: "qa",
    mandate: "qa",
    projectId: "proj-econtrol",
  });
  await h.completeWorker(task.id, "raw");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
  await h.workerManager.deliver(h.eventStore.getTask(task.id), task.runId);
  const agent = "bot-main";
  const fallback = h.messages.list(agent).find((m) => m.resultFallback);
  assert.ok(fallback);
  let replica = fallback;
  const reload = () =>
    new h.messages.constructor(
      h.dir + "/messages",
      () => {},
      {
        localHistory: () => [replica],
        localRow: (id) => (id === replica.id ? replica : undefined),
        fillWorkerLinks: async (candidates) => {
          const link = candidates.get(replica.id)?.();
          if (link === undefined) return new Set();
          replica = { ...replica, workerLink: link ?? undefined };
          return new Set([replica.id]);
        },
        remote: () => [],
        key: (id) => id,
        publish: async (rows) => {
          for (const row of rows) if (row.id === fallback.id) replica = row;
        },
      },
      (id) => h.eventStore.getTask(id),
    );
  h.messages.begin(agent, "formal-turn");
  assert.equal(h.messages.awaitingReply(agent), true);
  const formal = await h.messages.publish(agent, "formal", task.id, undefined, task.runId, "final");
  assert.equal(h.messages.awaitingReply(agent), false);
  assert.equal(formal.id, fallback.id);
  assert.equal(formal.createdAt, fallback.createdAt);
  assert.equal(formal.replyToMessageId, fallback.replyToMessageId);
  assert.ok(formal.editedAt);
  assert.equal(replica.text, fallback.text);
  const disk = reload();
  await disk.attachHistory(agent, []);
  disk.restoreTurn(agent, "formal-turn");
  assert.equal(disk.awaitingReply(agent), false);
  assert.equal(replica.text, "formal");
  assert.equal(replica.resultFallback, false);
  assert.equal(replica.editedAt, formal.editedAt);
  assert.equal(disk.list(agent).filter((m) => m.id === fallback.id).length, 1);
});

test("QA2 canceled synthesis stays quiet until explicit consensus", async (t) => {
  const h = await makeReadOnlySimulation(t);
  const {
    members: [a, b],
  } = await h.workerManager.startCommittee({
    sourceMessageId: "qa2",
    topic: "QA2",
    problemPrompt: "review",
    projectId: "proj-econtrol",
  });
  await h.completeWorker(a.id, "private A");
  await h.completeWorker(b.id, "private B");
  assert.equal(h.sentToBot.length, 1);
  const agent = "bot-main";
  h.messages.begin(agent, "canceled-review");
  h.timelineEntries.set(agent, []);
  await h.messages.finish(h.paseo, agent, "canceled-review", { kind: "canceled" });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(600000);
    for (const member of [a, b]) await h.workerManager.deliver(h.eventStore.getTask(member.id), member.runId);
  }
  assert.equal(h.sentToBot.length, 1);
  assert.equal(h.messages.list(agent).filter((m) => m.taskId).length, 0);
  h.messages.begin(agent, "explicit-synthesis");
  const tool = createCoreBotTools(h).find((t) => t.name === "corebot_send_message");
  const send = (member) =>
    tool.execute(
      { taskId: member.id, runId: member.runId, phase: "final", text: "requested synthesis" },
      { agent: { id: agent } },
    );
  const final = await send(a);
  assert.ok(!final.isError);
  assert.equal((await send(b)).text, final.text);
  assert.deepEqual(
    h.messages
      .list(agent)
      .filter((m) => m.taskId)
      .map((m) => m.text),
    ["requested synthesis"],
  );
});

for (const edit of ["manual edit", undefined]) {
  test("QA2 fallback respects prior " + (edit ?? "recall"), async (t) => {
    const h = await makeHarness(t);
    const { task } = await h.workerManager.dispatchWorker({
      title: "qa",
      mandate: "qa",
      projectId: "proj-econtrol",
    });
    await h.completeWorker(task.id, "raw");
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 600000 });
    await h.workerManager.deliver(h.eventStore.getTask(task.id), task.runId);
    const fallback = h.messages.list("bot-main").find((m) => m.resultFallback);
    await h.messages.manage("bot-main", fallback.id, edit);
    const retry = await h.messages.publish("bot-main", "formal", task.id, undefined, task.runId, "final");
    assert.equal(retry.id, fallback.id);
    assert.equal(retry.text, edit ?? "");
    assert.equal(
      h.messages.list("bot-main").some((m) => m.id === fallback.id),
      !!edit,
    );
  });
}
