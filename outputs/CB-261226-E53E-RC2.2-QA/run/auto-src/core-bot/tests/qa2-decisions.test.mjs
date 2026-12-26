import assert from "node:assert/strict";
import test from "node:test";
import { makeHarness } from "./orchestration-harness.mjs";

const { DecisionRouter } = await import("../server/decision-router.ts");
const node = (title) => ({ title, mandate: title, projectId: "proj-econtrol" });

async function setup(t) {
  const h = await makeHarness(t);
  const originalRef = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => {
    const ref = originalRef(id);
    ref.timeline.append = async () => {};
    return ref;
  };
  const router = new DecisionRouter({
    ...h,
    localPaseo: h.paseo,
    getSettings: () => ({ autoNotifyOnDecision: false }),
    followupWorker: (input) => h.workerManager.followupWorker(input),
  });
  h.workerManager.decisionRouter = router;
  await h.messages.attachHistory("bot-main", []);
  await h.messages.write("bot-main", () => ({
    role: "user",
    id: "original",
    text: "original",
    createdAt: new Date().toISOString(),
    turnId: "original",
  }));
  const { task } = await h.workerManager.dispatchWorker({ ...node("a"), sourceMessageId: "original" });
  const { task: b } = await h.workerManager.dispatchWorker(node("b"));
  await h.workerManager.dispatchWorker({ ...node("c"), dependsOn: [task.id, b.id] });
  await h.completeWorker(task.id, "frozen");
  const card = (sourceType) =>
    router.createQuestionDecision({
      taskId: task.id,
      targetServerId: task.targetServerId,
      workerAgentId: task.workerAgentId,
      sourceType,
      title: "继续吗",
      description: "选择",
      options: [],
      projectName: "test",
      targetHostLabel: "mock",
    });
  const question = await card("question");
  const review = await card("review");
  const submit = () => router.resolveDecision({ decisionId: review.id, customText: "继续" });
  return { ...h, task, b, question, review, submit };
}

test("completed review double click starts one same-worker run and preserves dependency and quote", async (t) => {
  const h = await setup(t);
  const count = h.sentToWorkers.length;
  const [a, b] = await Promise.all([h.submit(), h.submit()]);
  assert.ok(a.ok && b.ok, a.error);
  assert.equal(h.sentToWorkers.length, count + 1);
  assert.equal(h.sentToWorkers.at(-1).agentId, h.task.workerAgentId);
  const next = h.eventStore.getTask(h.task.id);
  assert.notEqual(next.runId, h.task.runId);
  assert.equal(next.runSourceMessageId, "original");
  assert.equal(h.eventStore.getDecision(h.question.id).status, "dismissed");
  await h.completeWorker(h.b.id, "second");
  assert.match(h.sessions[2].prompt, /frozen/);
  await h.completeWorker(h.task.id, "new");
  assert.equal(h.eventStore.getTask(h.task.id).status, "completed");
  const old = await h.messages.publish("bot-main", "old", h.task.id, undefined, h.task.runId, "final");
  assert.equal(old.replyToMessageId, "original");
});

test("unconfirmed delivery blocks replay", async (t) => {
  const h = await setup(t);
  const agent = h.workerAgents.get(h.task.workerAgentId);
  const ref = h.paseo.agents.ref;
  let sends = 0;
  h.paseo.agents.ref = (id) => {
    const worker = ref(id);
    if (id === agent.id)
      worker.send = async () => {
        sends++;
        throw new Error("transport timeout");
      };
    return worker;
  };
  assert.equal((await h.submit()).ok, false);
  assert.equal((await h.submit()).ok, false);
  assert.equal(sends, 1);
  assert.equal(h.eventStore.getTask(h.task.id).pause.pending, true);
  assert.equal(h.eventStore.getDecision(h.review.id).status, "dismissed");
});

test("a new run wins while the router is checking ownership", async (t) => {
  const h = await setup(t);
  const original = h.workerManager.followupWorker.bind(h.workerManager);
  const count = h.sentToWorkers.length;
  h.workerManager.followupWorker = async (input) => {
    const other = await original({ taskId: h.task.id, action: "send", message: "other" });
    assert.ok(other.ok, other.error);
    return original(input);
  };
  assert.equal((await h.submit()).ok, false);
  assert.equal(h.sentToWorkers.length, count + 1);
  assert.equal(h.sentToWorkers.at(-1).text, "other");
  assert.equal(h.eventStore.getDecision(h.review.id).status, "dismissed");
  await h.completeWorker(h.task.id, "other result");
  assert.equal(h.eventStore.getTask(h.task.id).status, "completed");
});

test("follow-up settles before send acknowledges the pending review", async (t) => {
  const h = await setup(t);
  const ref = h.paseo.agents.ref;
  let sends = 0;
  h.paseo.agents.ref = (id) => {
    const worker = ref(id);
    if (id === h.task.workerAgentId) {
      worker.send = async () => {
        sends++;
        await h.completeWorker(h.task.id, "early result");
        assert.equal(h.eventStore.getDecision(h.review.id).status, "pending");
        assert.equal(h.eventStore.getTask(h.task.id).status, "completed");
      };
    }
    return worker;
  };
  const result = await h.submit();
  assert.ok(result.ok, result.error);
  assert.equal(h.eventStore.getDecision(h.review.id).status, "resolved");
  const task = h.eventStore.getTask(h.task.id);
  assert.notEqual(task.runId, h.task.runId);
  assert.equal(task.status, "completed");
  assert.equal(task.results.find((r) => r.runId === h.task.runId)?.summary, "frozen");
  assert.equal(task.results.find((r) => r.runId === task.runId)?.summary, "early result");
  await h.completeWorker(h.b.id, "second");
  assert.match(h.sessions[2].prompt, /frozen/);
  assert.equal(sends, 1);
});
