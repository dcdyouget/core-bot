import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeHarness } from "./tests/orchestration-harness.mjs";
const { ExecutionRegistry } = await import("./server/execution-registry.ts");
const { MemoryLinks } = await import("./server/memory-sync.ts");
const { DecisionRouter } = await import("./server/decision-router.ts");
const { MessageIdentityLog } = await import("./server/message-identity.ts");

async function fixture(t, share) {
  const h = await makeHarness(t, { privateStore: true });
  const project = h.hostRegistry.getProjects()[0];
  const client = await makeHarness(t, { selfId: "pc" });
  for (const [host, id] of [
    [h, "mini"],
    [client, "pc"],
  ]) {
    host.messages.identity = await MessageIdentityLog.open(join(host.dir, "messages"), id);
    await host.messages.attachHistory("bot-main", []);
  }
  const peers = {};
  for (const [id, other] of [
    ["mini", "pc"],
    ["pc", "mini"],
  ]) {
    const file = join(h.dir, id + ".json");
    await writeFile(
      file,
      JSON.stringify({ serverId: id, peers: [{ serverId: other, secret: "d".repeat(64) }] }),
    );
    const link = new MemoryLinks(
      id,
      () => h.eventStore.memory,
      undefined,
      share ? { allows: () => true } : undefined,
    );
    await link.start(file);
    peers[id] = link;
    t.after(() => link.dispose());
  }
  h.settings.executionGrants =
    "pc/" +
    project.projectId +
    "/control air/" +
    project.projectId +
    "/control viewer/" +
    project.projectId +
    "/view";
  h.settings.parallelInput = true;
  const decisions = new DecisionRouter({
    localPaseo: h.paseo,
    hostRegistry: h.hostRegistry,
    eventStore: h.eventStore,
    botSession: h.botSession,
    notifications: { send: async () => ({ status: "sent" }) },
    getSettings: () => h.settings,
  });
  const registry = new ExecutionRegistry({
    workers: h.workerManager,
    bot: h.botSession,
    hosts: h.hostRegistry,
    store: h.eventStore,
    settings: () => h.settings,
    links: peers.mini,
    decisions,
  });
  t.after(() => registry.dispose());
  const call = (q) =>
    peers.pc.execution("mini", q, (packet) =>
      peers.mini.receiveExecution(packet, (p, b) => registry.handle(p, b)),
    );
  const q = {
    version: 3,
    target: "mini",
    project: project.projectId,
    task: "task_" + randomUUID(),
    message: "source",
    op: "start",
    source: {
      text: "inspect",
      agentId: "caller",
      mode: "auto",
      provider: "codex/gpt-5.4",
      share,
      path: project.rootPath,
    },
  };
  return { h, client, call, q, registry, decisions, peers };
}
test("V3-11 two callers race one real pending id, stale or elevated bindings fail", async (t) => {
  const { h, call, q, registry, decisions } = await fixture(t, true);
  const started = await call(q);
  const task = h.eventStore.getTask(q.task),
    agent = h.workerAgents.get(task.workerAgentId);
  let count = 0;
  const ref = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => ({
    ...ref(id),
    respondToPermission: async () => {
      count++;
      agent.pendingPermissions = [];
    },
    timeline: { ...ref(id).timeline, append: async () => {} },
  });
  const request = {
    id: "p",
    name: "sample",
    kind: "tool",
    provider: "codex",
    title: "批准测试",
    input: { text: "x".repeat(500) },
  };
  agent.pendingPermissions = [request];
  const card = await decisions.createFromPermissionRequest({
    taskId: q.task,
    targetServerId: "mini",
    targetHostLabel: "mini",
    workerAgentId: agent.id,
    projectName: task.projectName,
    request,
  });
  const approve = { ...q, op: "approve", expected: started.binding, decisionId: card.id, optionId: "allow" };
  for (const k of ["parent", "workspace", "server", "project", "worker", "runId", "mode", "attempt"]) {
    for(const op of ['approve','stop','follow']){
      const expected={ ...started.binding, [k]: k === "attempt" ? 9 : "other" }
      const packet=op==='approve'?{...approve,expected}:{...q,op,expected,source:op==='follow'?{...q.source,text:'next'}:undefined}
      await assert.rejects(call(packet),e=>{console.log('C03',JSON.stringify({k,op,reason:e.message,approved:count,sent:h.sentToWorkers.length}));return true})
      assert.equal(h.sentToWorkers.length,0);assert.equal(h.eventStore.getTask(q.task).status,'waiting_decision')
    }
  }
  await assert.rejects(registry.handle("viewer", approve));
  agent.pendingPermissions = [{ ...request, input: { text: request.input.text + "changed" } }];
  assert.deepEqual((await call({ ...q, op: "read" })).decisions, []);
  await assert.rejects(call(approve));
  agent.pendingPermissions = [request];
  agent.currentModeId = "full-access";
  await assert.rejects(call(approve));
  agent.currentModeId = "auto";
  assert.equal(count, 0);
  const attempts = await Promise.allSettled([call(approve), registry.handle("air", approve)]);
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  assert.equal(count, 1);
  await assert.rejects(call(approve));
  assert.equal(count, 1);
  agent.labels["paseo.parent-agent-id"] = "other";
  await assert.rejects(call({ ...q, op: "read" }));
});
