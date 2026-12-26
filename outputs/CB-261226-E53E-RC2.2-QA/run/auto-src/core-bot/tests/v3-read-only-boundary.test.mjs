import test from "node:test";
import assert from "node:assert/strict";
import { makeHarness } from "./orchestration-harness.mjs";
const { createCoreBotTools } = await import("../server/bot-tools.ts");
const { DecisionRouter } = await import("../server/decision-router.ts");
const agentId = "bot-main";
const projectId = "proj-econtrol";
const job = { title: "sample", mandate: "核对样例", projectId };
const review = { ...job, taskKind: "review", presetId: "implement", readOnly: false };
const isolation = /只读.*(隔离|禁写)/;

for (const mode of ["full-access", "auto"]) {
  for (const workspaceMode of ["directory", "worktree"]) {
    test(
      "CB-03 A09 | " + mode + " " + workspaceMode + " labels a review but never starts an unverified writer",
      async (t) => {
        const h = await makeHarness(t, { mode });
        const create = t.mock.method(h.paseo.workspaces, "create");
        const result = await h.workerManager.dispatchWorker({ ...review, workspaceMode });
        const task = h.eventStore.getProjection().tasks[0];
        assert.equal(task.readOnly, true);
        assert.equal(task.presetId, "review");
        assert.deepEqual(
          h.sessions.map((s) => s.config.modeId),
          [],
        );
        assert.equal(create.mock.calls.length, 0);
        assert.equal(result.ok, false);
        assert.match(result.error, isolation);
        assert.equal(task.status, "blocked");
        assert.match(task.lastError, isolation);
      },
    );
  }
}

test("CB-03 A09 | native source promise survives a false flag and a substituted implement preset", async (t) => {
  const h = await makeHarness(t);
  const ch = h.messages;
  await ch.attachHistory(agentId, []);
  ch.begin(agentId, "r");
  await ch.write(agentId, () => ({
    role: "user",
    id: "source",
    turnId: "r",
    text: "请只读评审",
    createdAt: new Date().toISOString(),
    delivery: "processing",
  }));
  const tool = createCoreBotTools(h).find((x) => x.name === "corebot_dispatch_worker");
  const result = await tool.execute(
    tool.input.parse({ ...job, messageId: "source", presetId: "implement", readOnly: false }),
    { agent: { id: agentId } },
  );
  assert.equal(h.sessions.length, 0);
  assert.ok(result.isError);
  assert.match(result.text, isolation);
});

test("CB-03 | explicit commitments, advisor and committee stop even with a mode named read-only", async (t) => {
  const h = await makeHarness(t);
  const wm = h.workerManager;
  h.paseo.providers.listModes = async () => ({
    modes: [{ id: "full-access" }, { id: "read-only", permissionTier: "safe" }],
  });
  for (const extra of [
    { readOnly: true },
    { presetId: "investigate", readOnly: false },
    { mandate: "只读" },
    { taskKind: "advisor" },
    { taskKind: "committee" },
    { presetId: "review", provider: "antigravity/gemini-4-neon" },
  ]) {
    const result = await wm.dispatchWorker({ ...job, ...extra });
    assert.equal(result.ok, false);
    assert.match(result.error, isolation);
  }
  assert.match((await wm.consultAdvisor({ topic: "review", question: "核对", projectId })).error, isolation);
  assert.match(
    (await wm.startCommittee({ topic: "review", problemPrompt: "核对", projectId })).error,
    isolation,
  );
  assert.equal(h.sessions.length, 0);
});

test("CB-03 Q08 | verified snapshot makes a separate blocked task, original and authorized implementation survive", async (t) => {
  const h = await makeHarness(t, { mode: "full-access" });
  const { task } = await h.workerManager.dispatchWorker({ ...job, presetId: "implement" });
  assert.equal(h.sessions[0].config.modeId, "full-access");
  await h.completeWorker(task.id, "可信摘要 QA");
  const before = structuredClone(h.eventStore.getTask(task.id));
  const result = await h.workerManager.recover({ agentId, taskId: task.id, action: "snapshot" });
  const created = h.eventStore.getProjection().tasks.find((x) => x.id !== task.id);
  assert.ok(created?.readOnly);
  assert.equal(h.sessions.length, 1);
  assert.equal(created.status, "blocked");
  assert.match(result.notice, isolation);
  assert.ok(result.notice.includes(created.id));
  assert.deepEqual(h.eventStore.getTask(task.id), before);
});

// readOnly and presetId are immutable task creation fields in the journal.
async function seedLegacy(h, patch) {
  const { task } = await h.workerManager.dispatchWorker({ ...job, provider: "codex/gpt-5.4" });
  const id = "legacy-" + task.id;
  h.workerAgents.get(task.workerAgentId).metadata["coreBot.taskId"] = id;
  return h.eventStore.createTask({ ...task, id, ...patch });
}

test("CB-03 | prior read-only worker cannot be resumed on a new model or followed up as writable", async (t) => {
  const h = await makeHarness(t);
  const wm = h.workerManager;
  const task = await seedLegacy(h, { readOnly: true });
  await wm.handleWorkerFailed(task.id, "subscription expired", "old");
  h.workerAgents.get(task.workerAgentId).status = "error";
  const paused = h.eventStore.getTask(task.id);
  for (const provider of ["codex/gpt-5.4", "antigravity/gemini-4-neon"]) {
    await assert.rejects(
      wm.recover({ agentId, taskId: task.id, action: "resume", provider, pauseId: paused.pause.id }),
      isolation,
    );
  }
  assert.equal(h.sentToWorkers.length, 0);
  assert.deepEqual(h.eventStore.getTask(task.id), paused);
  const done = await seedLegacy(h, { presetId: "review", readOnly: false });
  await h.completeWorker(done.id, "summary");
  assert.match(
    (await wm.followupWorker({ taskId: done.id, action: "send", message: "continue" })).error,
    isolation,
  );
  assert.match(
    (
      await wm.handoffWorker({
        fromTaskId: done.id,
        taskDescription: "continue",
        context: "sample",
        currentState: "done",
        presetId: "implement",
        readOnly: false,
      })
    ).error,
    isolation,
  );
  assert.equal(h.sentToWorkers.length, 0);
  assert.equal(h.sessions.length, 2);
});

test("CB-03 | pending decisions cannot feed instructions back to a legacy read-only worker", async (t) => {
  const h = await makeHarness(t);
  const task = await seedLegacy(h, { readOnly: true });
  const ref = h.paseo.agents.ref;
  h.paseo.agents.ref = id => {
    const agent = ref(id);
    agent.timeline.append = async () => {};
    return agent;
  };
  const router = new DecisionRouter({
    ...h,
    localPaseo: h.paseo,
    getSettings: () => ({ autoNotifyOnDecision: false }),
  });
  const card = await router.createQuestionDecision({
    ...task,
    title: "choose",
    description: "test",
    taskId: task.id,
    options: [{ id: "yes", label: "go" }],
  });
  const answered = await router.resolveDecision({ decisionId: card.id, optionId: "yes" });
  assert.equal(h.sentToWorkers.length, 0);
  assert.match(answered.error, isolation);
});
