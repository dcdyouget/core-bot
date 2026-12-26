import assert from "node:assert/strict";
import test from "node:test";
import { makeHarness } from "./orchestration-harness.mjs";

test("P1-12 snapshot validates the local result before dispatch", async (t) => {
  const h = await makeHarness(t);
  const manager = h.workerManager;
  const { task } = await manager.dispatchWorker({
    title: "review",
    mandate: "inspect",
    projectId: "proj-econtrol",
  });
  await h.completeWorker(task.id, "verified summary");
  const get = h.eventStore.getTask.bind(h.eventStore);
  const source = get(task.id);
  const snapshot = () => manager.recover({ agentId: "bot-main", taskId: task.id, action: "snapshot" });
  const dispatch = t.mock.method(manager, "dispatchWorker");
  for (const key of [
    "botAgentId",
    "ownerGroup",
    "originServerId",
    "targetServerId",
    "projectId",
    "workspaceId",
    "workerAgentId",
    "runId",
    "summary",
  ]) {
    for (const value of [undefined, "conflict"]) {
      h.eventStore.getTask = (id) => (id === task.id ? { ...source, [key]: value } : get(id));
      await assert.rejects(snapshot(), /来源|本机|结果/);
    }
  }
  for (const results of [
    [],
    [...source.results, ...source.results],
    source.results.map((r) => ({ ...r, summary: "conflict" })),
  ]) {
    h.eventStore.getTask = (id) => (id === task.id ? { ...source, results } : get(id));
    await assert.rejects(snapshot(), /来源/);
  }
  assert.equal(dispatch.mock.calls.length, 0);
  h.eventStore.getTask = get;
  h.workerAgents.delete(task.workerAgentId);
  await snapshot();
  assert.equal(dispatch.mock.calls.length, 1);
  assert.equal(dispatch.mock.calls[0].arguments[0].readOnly, true);
  assert.deepEqual(get(task.id), source);
  const legacy = {
    ...source,
    id: "historical",
    botAgentId: "previous",
    ownerGroup: undefined,
    workerAgentId: "archived-worker",
    workerArchivedAt: source.updatedAt,
    runId: undefined,
    results: undefined,
  };
  await h.eventStore.createTask(legacy);
  await manager.recover({ agentId: "bot-main", taskId: legacy.id, action: "snapshot" });
  assert.equal(dispatch.mock.calls.length, 2);
  assert.ok(dispatch.mock.calls.every((call) => call.arguments[0].readOnly));
  assert.equal(get(legacy.id).controllerId, undefined);
});
