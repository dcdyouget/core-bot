import assert from "node:assert/strict";
import test from "node:test";
import { makeHarness, makeReadOnlySimulation } from "./orchestration-harness.mjs";

const node = { title: "review", mandate: "inspect", projectId: "proj-econtrol" };

test("N4 review overrides implementation and false", async (t) => {
  const h = await makeReadOnlySimulation(t);
  for (const extra of [
    { presetId: "review" },
    { orchestrationKind: "advisor" },
    { orchestrationKind: "committee_member" },
  ]) {
    const { task } = await h.workerManager.dispatchWorker({ ...node, ...extra, readOnly: false });
    assert.equal(task.readOnly, true);
  }
  const plan = await h.workerManager.orchestratePlan({
    name: "reviews",
    tasks: [{ ...node, key: "review", taskKind: "review", presetId: "implement", readOnly: false }],
  });
  const task = h.eventStore.getTask(plan.tasks[0].taskId);
  assert.equal(task.presetId, "review");
  assert.equal(task.readOnly, true);
});

test("N7 opened and busy transitions survive replay", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({ ...node, lifetime: "temporary" });
  await h.completeWorker(task.id, "ok");
  await h.eventStore.receipt(task.id, task.runId, "deliveredAt");
  const live = h.workerAgents.get(task.workerAgentId);
  live.updatedAt = new Date().toISOString();
  const original = h.paseo.agents.ref;
  let items = [];
  let held = false;
  h.paseo.agents.list = async () => ({ entries: [], pageInfo: {} });
  h.paseo.agents.ref = (id) => ({
    ...original(id),
    queue: { list: async () => ({ items, held }) },
    backgroundWork: { list: async () => [] },
  });
  const day = 25 * 3600000;
  let now = Date.now() + day;
  t.mock.method(Date, "now", () => now);
  await h.workerManager.recover({ agentId: "bot-main", taskId: task.id, action: "opened" });
  await h.eventStore.init();
  await h.workerManager.maintain();
  assert.deepEqual(h.workerManager.archiveCandidates(), []);
  for (const key of ["pendingPermissions", "queue", "held", "backgroundWork"]) {
    now += day;
    if (key === "queue") items = [{}];
    else if (key === "held") held = true;
    else live[key] = key === "backgroundWork" ? { runningCount: 1 } : [{}];
    await h.workerManager.maintain();
    await h.eventStore.init();
    assert.equal(h.eventStore.getTask(task.id).archiveIdleSince, "busy");
    items = [];
    held = false;
    delete live[key];
    await h.workerManager.maintain();
    assert.deepEqual(h.workerManager.archiveCandidates(), []);
  }
  now += day;
  const projection = h.eventStore.getProjection.bind(h.eventStore);
  const offline = { ...h.eventStore.getTask(task.id), id: "offline", targetServerId: "offline" };
  t.mock.method(h.eventStore, "getProjection", () => {
    const snapshot = projection();
    return { ...snapshot, tasks: [offline, ...snapshot.tasks] };
  });
  const registry = h.workerManager.hostRegistry;
  const hosts = registry.getHosts();
  t.mock.method(registry, "getHosts", () => [...hosts, { serverId: "offline", status: "offline" }]);
  const client = registry.getClient.bind(registry);
  const calls = t.mock.method(registry, "getClient", client);
  await h.workerManager.maintain();
  assert.ok(!calls.mock.calls.some((call) => call.arguments[0] === "offline"));
  assert.deepEqual(h.workerManager.archiveCandidates(), [task.id]);
  assert.deepEqual(h.archivedWorkers, []);
});
