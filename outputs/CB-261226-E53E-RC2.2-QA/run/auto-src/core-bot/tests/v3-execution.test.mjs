import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeHarness } from "./orchestration-harness.mjs";
const { ExecutionRegistry } = await import("../server/execution-registry.ts");
const { MemoryLinks } = await import("../server/memory-sync.ts");
const { DecisionRouter } = await import("../server/decision-router.ts");
const { MessageIdentityLog } = await import("../server/message-identity.ts");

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

for (const share of [true, false])
  for (const offline of [true, false]) {
    test(
      "V3-01/10 authenticated execution and one publisher, share=" + share + " offline=" + offline,
      async (t) => {
        const { h, client, call, q } = await fixture(t, share);
        assert.equal((await call({ ...q, op: "offer" })).control, true);
        const [a, b] = await Promise.all([call(q), call(q)]);
        assert.deepEqual(a.binding, b.binding);
        assert.equal(a.publisher, share ? "executor" : "origin");
        assert.equal(h.sessions.length, 1);
        assert.equal(client.sessions.length, 0);
        await assert.rejects(call({ ...q, source: { ...q.source, text: "not a retry" } }), /冲突/);
        const read = () => call({ ...q, op: "read" });
        if (!offline) assert.equal((await read()).state, "running");
        const text = "result".repeat(550);
        await h.completeWorker(q.task, text);
        const visible = (host) => host.messages.list("bot-main").filter((m) => m.role === "bot");
        assert.equal(visible(h).length, Number(share));
        const result = (await read()).result;
        if (!share) {
          assert.equal(result.published, false);
          const publish = () =>
            client.messages.independentReply(
              "bot-main",
              result.key,
              "source",
              result.body,
              undefined,
              a.link,
              "inspect",
            );
          await Promise.all([publish(), publish()]);
          await call({ ...q, op: "receipt", report: result.key });
        }
        assert.equal((await read()).result.published, true);
        const all = [...visible(h), ...visible(client)];
        assert.equal(all.length, 1);
        assert.equal(all[0].text, text);
        assert.equal(all[0].replyToMessageId, "source");
        const publisher = share ? h : client;
        await publisher.messages.manage("bot-main", all[0].id);
        await h.workerManager.maintain();
        assert.equal(visible(publisher).length, 0);
        assert.equal(h.sentToBot.length, 0);
      },
    );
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
  for (const k of ["parent", "workspace", "worker", "runId", "mode", "attempt"]) {
    await assert.rejects(
      call({ ...approve, expected: { ...started.binding, [k]: k === "attempt" ? 9 : "other" } }),
    );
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

test("V3-10 revoke publish permission while executor finishes", async (t) => {
  const { h, call, q } = await fixture(t, true);
  await call(q);
  h.settings.executionGrants = "";
  await h.completeWorker(q.task, "retained");
  assert.equal(h.messages.list("bot-main").length, 0);
  assert.equal(h.eventStore.getTask(q.task).results[0].summary, "retained");
  await assert.rejects(call({ ...q, op: "read" }));
});

test("V3-01/10 end-to-end inbox reconciles dropped start and receipt ACKs, with no new dispatch", async (t) => {
  const { h, client, call, q, peers } = await fixture(t, false);
  const { MessageInbox } = await import("../server/message-inbox.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  const origin = new ExecutionRegistry({
    workers: client.workerManager,
    bot: client.botSession,
    hosts: client.hostRegistry,
    store: client.eventStore,
    settings: () => client.settings,
    links: peers.pc,
  });
  const api = client.track(new MessageInbox(client.botSession, client.eventStore, client.workerManager, "pc", async ({context}) => context.matches[0] || "model answer"));
  const scope = { serverId: "mini", projectId: q.project, projectPath: q.source.path, projectName: "sample" };
  let starts = 0,
    receipts = 0,
    connected = true;
  client.hostRegistry.getHosts = () => [{ serverId: "mini", status: connected ? "online" : "offline" }];
  origin.call = async (packet) => {
    if (!connected) throw Error("offline");
    const response = await call(packet);
    if (packet.op === "start" && ++starts === 1) throw Error("lost");
    if (packet.op === "receipt" && ++receipts === 1) throw Error("lost");
    return response;
  };
  api.remote = origin.route;
  t.after(() => {
    api.dispose();
    origin.dispose();
  });
  const agentId = "bot-main";
  const first = await api.submit({ agentId, text: "run test", clientMessageId: randomUUID() }, scope);
  const wait = async () => {
    for (let i = 0; i < 200; i++) {
      if (!api.active.size) return;
      await delay(10);
    }
    assert.fail("pending");
  };
  await wait();
  assert.equal(h.sessions.length, 1);
  assert.equal(client.sessions.length, 0);
  connected = false;
  const task = h.eventStore.getProjection().tasks[0];
  await h.completeWorker(task.id, "body".repeat(600));
  api.pump();
  await wait();
  assert.equal(client.messages.list(agentId).length, 1);
  connected = true;
  api.pump();
  await wait();
  const job = () => client.messages.local(agentId, first.messageId);
  assert.equal(job().delivery, "processing");
  assert.equal(client.messages.list(agentId).length, 2);
  api.pump();
  await wait();
  assert.equal(job().delivery, "answered");
  assert.equal(starts, 1);
  assert.equal(receipts, 2);
  assert.equal(client.messages.list(agentId).length, 2);
  assert.equal(h.messages.list(agentId).length, 0);
  assert.equal(client.messages.list(agentId)[1].text.length, 2400);
  assert.equal(client.messages.list(agentId)[0].workerLink.workerAgentId, task.workerAgentId);
  assert.equal(client.messages.list(agentId)[0].workerLink.workspaceId, task.workspaceId);
  // A failed follow RPC must not mistake the original, completed run for acceptance.
  let follows = 0;
  origin.call = async (packet) => {
    if (packet.op === "follow") {
      follows++;
      throw Error("not accepted");
    }
    return call(packet);
  };
  const next = await api.submit({
    agentId,
    text: "also check another case",
    clientMessageId: randomUUID(),
    replyToMessageId: first.messageId,
  });
  await wait();
  const now = Date.now();
  const mocked = t.mock.method(Date, "now", () => now + 25000);
  api.pump();
  await wait();
  assert.equal(client.messages.local(agentId, next.messageId).delivery, "paused");
  assert.equal(follows, 1);
  assert.equal(h.sentToWorkers.length, 0);
  mocked.mock.restore();
  origin.call = async () => ({ supported: false });
  await api.submit({ agentId, text: "执行 old", clientMessageId: randomUUID() }, scope);
  await wait();
  assert.match(client.messages.list(agentId).at(-1).text, /未允许接续/);
  assert.equal(h.sessions.length, 1);
});

test("V3-05/11 shared task edits never authorize a private execution and registrations survive reopen", async (t) => {
  const { h, call, q } = await fixture(t, true);
  const { appendFile, readFile, readdir } = await import("node:fs/promises");
  const { CoreBotEventStore } = await import("../server/event-store.ts");
  await call(q);
  const task = h.eventStore.getTask(q.task);
  const shared = join(h.dir, "data", "events");
  for (const name of await readdir(shared))
    assert.equal((await readFile(join(shared, name), "utf8")).includes(q.task), false);
  const event = {
    originServerId: "mini",
    seq: 999,
    id: "mini:00000999",
    ts: new Date().toISOString(),
    kind: "task.updated",
    payload: { taskId: q.task, patch: { status: "canceled", workerAgentId: "forged" } },
  };
  await writeFile(join(shared, "mini.jsonl"), JSON.stringify(event) + "\n");
  await appendFile(join(h.dir, "messages", "execution-v3.log"), '{"torn":');
  const reopened = new CoreBotEventStore({
    serverId: "mini",
    dataDir: join(h.dir, "data"),
    botWorkspacePath: join(h.dir, "bot"),
    privateDir: join(h.dir, "messages"),
  });
  t.after(() => reopened.dispose());
  await reopened.init();
  assert.equal(reopened.getTask(q.task).workerAgentId, task.workerAgentId);
  assert.equal(reopened.getTask(q.task).status, "running");
  assert.equal(await h.workerManager.registered(reopened.getTask(q.task)), true);
  await h.messages.claim("approval", "once");
  await assert.rejects(h.messages.claim("approval", "once"));
});

test("V3-01/06/10 an authorized second device reads progress from a shared source and follows the original worker", async (t) => {
  const { h, client, call, q, peers } = await fixture(t, true);
  const { MessageInbox } = await import("../server/message-inbox.ts");
  const { ChatReplica } = await import("../server/chat-replica.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  const drain = async (api) => {
    for (let i = 0; i < 200; i++) {
      if (!api.active.size) return;
      await delay(10);
    }
    assert.fail("pending");
  };
  for (const [host, id] of [
    [h, "mini"],
    [client, "pc"],
  ]) {
    host.messages.replica = new ChatReplica(
      id,
      id,
      ["mini", "pc"],
      join(host.dir, "replica-v3.log"),
      () => {},
    );
  }
  const sourceApi = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  const reader = client.track(new MessageInbox(client.botSession, client.eventStore, client.workerManager, "pc", async ({context}) => context.matches[0] || "model answer"));
  const peer = new ExecutionRegistry({
    workers: client.workerManager,
    bot: client.botSession,
    hosts: client.hostRegistry,
    store: client.eventStore,
    settings: () => client.settings,
    links: peers.pc,
  });
  t.after(() => {
    sourceApi.dispose();
    reader.dispose();
    peer.dispose();
  });
  const scope = { serverId: "mini", projectId: q.project, projectPath: q.source.path, projectName: "Sample" };
  const agentId = "bot-main";
  const send = (text) => ({ agentId, text, clientMessageId: randomUUID() });
  const a = await sourceApi.submit(send("排查重复消息"), scope);
  await drain(sourceApi);
  const task = h.eventStore.getProjection().tasks[0];
  await client.messages.replica.receive(h.messages.replica.localChanges());
  assert.equal(client.messages.jobs(agentId).length, 0);
  assert.equal(client.messages.list(agentId)[0].executionRef, task.jobId);
  client.hostRegistry.getHosts = () => [{ serverId: "mini", status: "online" }];
  peer.call = call;
  reader.remote = peer.route;
  reader.resolveScope = () => scope;
  reader.inspectRemote = (...args) => peer.inspect(...args);
  await assert.rejects(peer.inspect("mini", q.project, task.id, "foreign"));
  await reader.submit(send("刚才两项排查怎么样了"));
  await drain(reader);
  assert.match(client.messages.list(agentId).at(-1).text, /运行中/);
  const b = await reader.submit({ ...send("也查丢失"), replyToMessageId: a.messageId });
  await drain(reader);
  assert.equal(h.sentToWorkers.length, 0);
  await h.completeWorker(task.id, "first");
  reader.pump();
  await drain(reader);
  assert.equal(h.sentToWorkers.length, 1);
  assert.equal(h.sentToWorkers[0].agentId, task.workerAgentId);
  assert.equal(h.sessions.length, 1);
  await h.completeWorker(task.id, "second");
  reader.pump();
  await drain(reader);
  await client.messages.replica.receive(h.messages.replica.localChanges());
  const second = client.messages.list(agentId).find((m) => m.text === "second");
  assert.equal(second.targetServerId, "mini");
  assert.equal(second.projectId, q.project);
  assert.equal(
    client.messages.list(agentId).filter((m) => m.replyToMessageId === b.messageId && m.text === "second")
      .length,
    1,
  );
});

test("V3-11/13 native orchestration cannot reparent, inject a decision, modify or reuse a V3 worker", async (t) => {
  const { h, call, q, decisions } = await fixture(t, true);
  await call(q);
  const task = h.eventStore.getTask(q.task);
  const { createCoreBotTools } = await import("../server/bot-tools.ts");
  const tools = createCoreBotTools({ ...h, decisionRouter: decisions });
  h.messages.dispatchSource = async () => "native-msg";
  for (const name of [
    "corebot_handoff_worker",
    "corebot_post_decision",
    "corebot_send_to_worker",
    "corebot_update_task_steps",
    "corebot_send_message",
    "corebot_consult_advisor",
  ]) {
    const tool = tools.find((tool) => tool.name === name);
    const result = await tool.execute(
      {
        taskId: q.task,
        sourceTaskId: q.task,
        fromTaskId: q.task,
        archiveSource: true,
        title: "new",
        text: "new",
        question: "advise",
        steps: [],
      },
      { agent: { id: task.botAgentId } },
    );
    assert.equal(result.isError, true, name);
  }
  const wm = h.workerManager;
  assert.equal((await wm.handoffWorker({ fromTaskId: q.task })).ok, false);
  assert.equal((await wm.consultAdvisor({ sourceTaskId: q.task })).ok, false);
  for (const edge of [{ dependsOn: [q.task] }, { parentTaskId: q.task }, { reuse: task }]) {
    const res = await wm.dispatchWorker({
      title: "test",
      mandate: "native",
      projectId: q.project,
      hostQuery: "mini",
      ...edge,
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /引用/);
  }
  assert.equal(h.eventStore.getProjection().decisions.length, 0);
  assert.equal(h.sessions.length, 1);
  assert.equal(h.sentToWorkers.length, 0);
  assert.equal(h.archivedWorkers.length, 0);
});
test("V3-11 only deny and stop remain available on mode drift with the same live bindings", async (t) => {
  const { h, call, q, decisions } = await fixture(t, true);
  const started = await call(q);
  const task = h.eventStore.getTask(q.task),
    agent = h.workerAgents.get(task.workerAgentId);
  const request = { id: "pending", name: "test", kind: "tool", provider: "codex", title: "test" };
  agent.pendingPermissions = [request];
  const card = await decisions.createFromPermissionRequest({
    taskId: q.task,
    targetServerId: "mini",
    targetHostLabel: "mini",
    workerAgentId: agent.id,
    projectName: task.projectName,
    request,
  });
  const responses = [];
  const ref = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => ({
    ...ref(id),
    refresh: async () =>
      id === "bot-main" ? { agent: { id, provider: "other", currentModeId: "other" } } : ref(id).refresh(),
    respondToPermission: async (args) => {
      responses.push(args.response.behavior);
      agent.pendingPermissions = [];
    },
    timeline: { ...ref(id).timeline, append: async () => {} },
  });
  agent.currentModeId = "full-access";
  const approve = { ...q, op: "approve", expected: started.binding, decisionId: card.id, optionId: "allow" };
  const deny = { ...approve, optionId: card.options.find((o) => o.behavior === "deny").id };
  await assert.rejects(call(approve));
  await assert.rejects(call({ ...approve, expected: { ...started.binding, mode: "full-access" } }));
  await assert.rejects(call({ ...deny, expected: { ...started.binding, workspace: "other" } }));
  assert.deepEqual(responses, []);
  await call(deny);
  assert.deepEqual(responses, ["deny"]);
  agent.status = "idle";
  agent.activeTurn = null;
  agent.nextTurnPending = false;
  const stop = { ...q, op: "stop", expected: started.binding };
  await assert.rejects(call({ ...stop, expected: { ...started.binding, runId: "wrong" } }));
  await call(stop);
  assert.equal(h.eventStore.getTask(task.id).status, "canceled");
});
test("V3-10 lost request before acceptance pauses with a read-only recheck", async (t) => {
  const { h, client, q, call, peers } = await fixture(t, false);
  const { MessageInbox } = await import("../server/message-inbox.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  const peer = new ExecutionRegistry({
    workers: client.workerManager,
    bot: client.botSession,
    hosts: client.hostRegistry,
    store: client.eventStore,
    settings: () => client.settings,
    links: peers.pc,
  });
  const api = client.track(new MessageInbox(client.botSession, client.eventStore, client.workerManager, "pc", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => {
    peer.dispose();
    api.dispose();
  });
  const ops = [];
  client.hostRegistry.getHosts = () => [{ serverId: "mini", status: "online" }];
  peer.call = async (packet) => {
    ops.push(packet.op);
    if (packet.op === "start") throw Error("not received");
    return call(packet);
  };
  api.remote = peer.route;
  const agentId = "bot-main";
  const first = await api.submit(
    { agentId, clientMessageId: randomUUID(), text: "执行 work" },
    { serverId: "mini", projectId: q.project, projectPath: q.source.path, projectName: "project" },
  );
  const wait = async () => {
    for (let i = 0; i < 250; i++) {
      if (!api.active.size) return;
      await delay(5);
    }
    assert.fail("timeout");
  };
  await wait();
  const job = () => client.messages.local(agentId, first.messageId);
  assert.equal(job().delivery, "processing");
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 25000);
  api.pump();
  await wait();
  assert.equal(job().delivery, "paused");
  assert.equal(api.attention(agentId)[0].choices[0].taskId, "check");
  await api.clarify(agentId, first.messageId, "check");
  await wait();
  assert.equal(ops.at(-1), "read");
  assert.equal(ops.filter((op) => op === "start").length, 1);
  assert.equal(h.sessions.length, 0);
  assert.equal(client.sessions.length, 0);
});

test("V3-01/10 unavailable shared event directory preserves local registration and settlement", async (t) => {
  const { rename, unlink } = await import("node:fs/promises");
  const { h, call, q } = await fixture(t, true);
  const dir = join(h.dir, "data", "events");
  await h.eventStore.appendEvent("task.created", {
    task: {
      id: "legacy",
      title: "legacy",
      steps: [],
      updatedAt: "2026-12-01",
      originServerId: "mini",
      status: "completed",
    },
  });
  await rename(dir, dir + ".save");
  await writeFile(dir, "unmounted");
  const started = await call(q);
  assert.ok(started.binding.worker);
  assert.equal(h.eventStore.getTask("legacy").title, "legacy");
  await h.completeWorker(q.task, "offline answer");
  assert.equal((await call({ ...q, op: "read" })).result.published, true);
  await unlink(dir);
  await rename(dir + ".save", dir);
  await h.eventStore.mergeAll();
  assert.equal(h.eventStore.getTask(q.task).status, "completed");
  assert.equal(h.eventStore.getTask("legacy").title, "legacy");
  assert.equal(h.messages.list("bot-main").filter((m) => m.text === "offline answer").length, 1);
});

test("V3-09/11 an independent caller queues on the same directory and can stop only its pending run", async (t) => {
  const { mkdir } = await import("node:fs/promises");
  const { ParallelScheduler } = await import("../server/parallel-scheduler.ts");
  const { MessageInbox } = await import("../server/message-inbox.ts");
  const { h, call, q } = await fixture(t, true);
  await mkdir(q.source.path, { recursive: true });
  h.workerManager.scheduler = new ParallelScheduler("mini", () => h.eventStore.getProjection().tasks);
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  const first = await api.submit(
    { agentId: "bot-main", text: "执行 local", clientMessageId: randomUUID() },
    { serverId: "mini", projectId: q.project, projectPath: q.source.path, projectName: "example" },
  );
  const { setTimeout: delay } = await import("node:timers/promises");
  for (let i = 0; i < 300 && api.active.size; i++) await delay(5);
  const local = h.eventStore.getProjection().tasks.find((r) => r.sourceMessageId === first.messageId);
  assert.equal(local.status, "running");
  const second = await call(q);
  assert.equal(second.state, "queued");
  assert.equal(second.binding, undefined);
  assert.equal(h.sessions.length, 1);
  const stop = { ...q, op: "stop", message: "cancel", queued: second.queued };
  await assert.rejects(call({ ...stop, queued: { ...second.queued, attempt: 2 } }));
  await call(stop);
  await h.completeWorker(local.id, "done");
  await h.workerManager.maintain();
  assert.equal(h.sessions.length, 1);
  assert.equal(h.eventStore.getTask(q.task).status, "canceled");
  await assert.rejects(call(stop));
});

test("V3-08/10 an unreadable long answer keeps the delivery pending and recovers in full", async (t) => {
  const { h, q, call } = await fixture(t, true);
  await call(q);
  const read = h.messages.savedPrompt.bind(h.messages);
  const body = "完整正文".repeat(960);
  h.messages.savedPrompt = async (id) => {
    if (id.startsWith("result-")) throw Error("unavailable");
    return read(id);
  };
  await h.completeWorker(q.task, body);
  assert.equal(h.messages.list("bot-main").length, 0);
  assert.equal((await call({ ...q, op: "read" })).result.published, false);
  h.messages.savedPrompt = read;
  await h.workerManager.maintain();
  await h.workerManager.maintain();
  assert.deepEqual(
    h.messages.list("bot-main").map((m) => m.text),
    [body],
  );
  assert.equal((await call({ ...q, op: "read" })).result.published, true);
});

test("V3-11 an authorized device without a local job sees live approvals and ignores a stale read after denial", async (t) => {
  const { h, client, peers, call, q, decisions } = await fixture(t, true);
  const peer = new ExecutionRegistry({
    workers: client.workerManager,
    bot: client.botSession,
    hosts: client.hostRegistry,
    store: client.eventStore,
    settings: () => client.settings,
    links: peers.pc,
  });
  t.after(() => peer.dispose());
  client.hostRegistry.getHosts = () => [{ serverId: "mini", status: "online" }];
  const started = await call(q);
  const worker = h.workerAgents.get(started.binding.worker);
  const ref = h.paseo.agents.ref;
  const received = [];
  h.paseo.agents.ref = (id) => ({
    ...ref(id),
    respondToPermission: async (input) => {
      received.push(input.response.behavior);
      worker.pendingPermissions = [];
    },
    timeline: { ...ref(id).timeline, append: async () => {} },
  });
  const request = { id: "p1", title: "需要操作", kind: "tool", name: "sample", provider: "codex" };
  worker.pendingPermissions = [request];
  await decisions.createFromPermissionRequest({
    taskId: q.task,
    targetServerId: "mini",
    targetHostLabel: "mini",
    workerAgentId: worker.id,
    projectName: "Sample",
    request,
  });
  peer.call = call;
  const inspect = () => peer.inspect("mini", q.project, q.task, q.message);
  assert.equal(await inspect(), "等待决定");
  assert.equal(client.messages.jobs("bot-main").length, 0);
  assert.equal(peer.pending().length, 1);
  const stale = await call({ ...q, op: "read" });
  assert.equal((await peer.decide({ decisionId: peer.pending()[0].id, optionId: "deny" })).ok, true);
  peer.call = async () => stale;
  await inspect();
  assert.equal(peer.pending().length, 0);
  assert.deepEqual(received, ["deny"]);
});

test("RC1-03 remote mode unknown never opens a worker or directs the user to a missing session",async t=>{
  const {h,call,q}=await fixture(t,false);
  h.paseo.providers.listModes=async()=>({modes:[]});
  await call(q);
  await h.workerManager.maintain();
  const info=await call({...q,op:"read"});
  assert.equal(h.sessions.length,0);
  assert.match(info.result.body,/权限|受限/);
  assert.doesNotMatch(info.result.body,/查看原会话/);
});

test("RC2 executor checks cold named policy on start and follow, keeping read and stop", async (t) => {
  const { h, call, q } = await fixture(t, false);
  let disabled = ["corebot_dispatch_worker"];
  h.paseo.config.get = async () => ({
    config: {
      mcp: { injectIntoAgents: true },
      providers: { codex: { paseoTools: { disabledTools: disabled } } },
    },
  });
  await assert.rejects(call(q));
  assert.equal(h.sessions.length, 0);
  disabled = [];
  await call(q);
  await h.completeWorker(q.task, "done");
  const read = () => call({ ...q, op: "read" });
  const info = await read();
  await call({ ...q, op: "receipt", report: info.result.key });
  disabled = ["corebot_send_to_worker"];
  await assert.rejects(
    call({
      ...q,
      op: "follow",
      expected: info.binding,
      message: "another",
      source: { ...q.source, text: "follow" },
    }),
  );
  assert.equal(h.sentToWorkers.length, 0);
  assert.equal((await read()).state, "completed");
});
test("RC2 remote authenticated stop can reach creating before a worker is allocated", async (t) => {
  const { h, call, q } = await fixture(t, false);
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  const old = h.workerManager.workerMode.bind(h.workerManager);
  let n = 0;
  h.workerManager.workerMode = async (...args) => {
    if (++n === 2) {
      entered.resolve();
      await gate.promise;
    }
    return old(...args);
  };
  const start = call(q);
  try {
    await entered.promise;
    const info = await call({ ...q, op: "read" });
    assert.ok(info.queued);
    const stop = { ...q, op: "stop", message: "stop", queued: info.queued };
    await assert.rejects(call({ ...stop, queued: { ...info.queued, attempt: 9 } }));
    assert.equal((await call(stop)).state, "stopping");
  } finally {
    gate.resolve();
    await start;
  }
  const info = await call({ ...q, op: "read" });
  assert.equal(info.state, "canceled");
  assert.match(info.result.body, /停止/);
  assert.equal(h.sessions.length, 0);
});

import { interceptStop } from "./stop-transport.mjs";
test("RC2.1 cross-host stop honors a committed cancellation without duplicate delivery", async (t) => {
  const { h, q, call } = await fixture(t, false);
  const first = await call(q);
  let sends = 0;
  interceptStop(t, async (id) => {
    sends++;
    assert.equal(id, first.binding.worker);
    h.workerAgents.get(id).status = "idle";
    await h.workerManager.handleWorkerCanceled(q.task);
  });
  const stop = { ...q, op: "stop", message: "control", expected: first.binding };
  await assert.rejects(call({ ...stop, expected: { ...first.binding, attempt: first.binding.attempt + 1 } }));
  assert.equal(sends, 0);
  for (let i = 0; i < 2; i++) assert.equal((await call(stop)).stop, "canceled");
  assert.equal(sends, 1);
  assert.equal((await call({ ...q, op: "read" })).result.body, "任务已停止。");
  assert.equal(h.eventStore.getTask(q.task).results.length, 1);
});

test("RC2.1 cross-host lost stop receipt does not repeat the operation or dismiss a live approval", async (t) => {
  const { h, q, call, decisions } = await fixture(t, false);
  const started = await call(q);
  const task = h.eventStore.getTask(q.task);
  const agent = h.workerAgents.get(task.workerAgentId);
  const permission = { id: "p", name: "test", kind: "tool", provider: "codex", title: "测试", input: {} };
  agent.pendingPermissions = [permission];
  const card = await decisions.createFromPermissionRequest({
    taskId: q.task,
    targetServerId: "mini",
    targetHostLabel: "mini",
    workerAgentId: agent.id,
    projectName: task.projectName,
    request: permission,
  });
  let count = 0;
  interceptStop(t, async () => {
    count++;
  });
  const cancel = { ...q, op: "stop", message: "control", expected: started.binding };
  assert.equal((await call(cancel)).stop, "pending");
  assert.equal((await call(cancel)).stop, "unknown");
  assert.equal(count, 1);
  assert.equal(h.eventStore.getDecision(card.id).status, "pending");
  assert.equal((await call({ ...q, op: "read" })).decisions[0].id, card.id);
});
for (const drift of [true, false])
  test("RC2.1 origin only confirms a dropped stop ACK against matching execution " + drift, async (t) => {
    const { h, client, call, q, peers } = await fixture(t, false);
    const { MessageInbox } = await import("../server/message-inbox.ts");
    const origin = new ExecutionRegistry({
      workers: client.workerManager,
      bot: client.botSession,
      hosts: client.hostRegistry,
      store: client.eventStore,
      settings: () => client.settings,
      links: peers.pc,
    });
    t.after(() => origin.dispose());
    const api = client.track(
      new MessageInbox(client.botSession, client.eventStore, client.workerManager, "pc"),
    );
    const scope = {
      serverId: "mini",
      projectId: q.project,
      projectPath: q.source.path,
      projectName: "sample",
    };
    const agentId = "bot-main";
    const settle = async () => {
      for (let i = 0; i < 48; i++) {
        if (!api.active.size) return;
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.fail("timeout");
    };
    let cancels = 0;
    client.hostRegistry.getHosts = () => [{ serverId: "mini", status: "online" }];
    origin.call = async (packet) => {
      const response = await call(packet);
      if (packet.op === "stop") {
        cancels++;
        throw Error("ACK lost");
      }
      return response;
    };
    api.remote = origin.route;
    const first = await api.submit({ agentId, text: "运行脚本", clientMessageId: randomUUID() }, scope);
    await settle();
    const task = h.eventStore.getProjection().tasks[0];
    interceptStop(t, async (id) => {
      h.workerAgents.get(id).status = "idle";
      await h.workerManager.handleWorkerCanceled(task.id);
    });
    const ack = await api.submit({
      agentId,
      text: "停止",
      replyToMessageId: first.messageId,
      clientMessageId: randomUUID(),
    });
    await settle();
    assert.equal(client.messages.local(agentId, ack.messageId).delivery, "processing");
    if (drift) await h.eventStore.updateTask(task.id, { attempt: task.attempt + 1 });
    for (let i = 0; i < 3; i++) {
      api.pump();
      await settle();
    }
    const responses = client.messages
      .list(agentId)
      .filter((m) => m.role === "bot" && m.replyToMessageId === ack.messageId);
    assert.equal(cancels, 1);
    assert.equal(responses.length, 1);
    assert.match(responses[0].text, drift ? /轮次.*变化/ : /本轮已停止/);
  });

test("RC2.1 peer busy before stop is distinct from an unknown ACK", async (t) => {
  const { h, q, call } = await fixture(t, false);
  const a = await call(q);
  let count = 0;
  interceptStop(t, async () => {
    count++;
  });
  h.workerManager.operating.add(q.task);
  const ack = await call({ ...q, op: "stop", message: "control", expected: a.binding });
  h.workerManager.operating.delete(q.task);
  assert.equal(count, 0);
  assert.equal(ack.stop, "busy");
});

for (const fault of ["read-offline", "receipt-lost", "receipt-offline", "reconnect"]) {
  test("UX02 per-request retry bound, independent delivery and recovery " + fault, async (t) => {
    const { h, client, call, q, peers } = await fixture(t, false);
    const { MessageInbox } = await import("../server/message-inbox.ts");
    const origin = client.track(
      new ExecutionRegistry({
        workers: client.workerManager,
        bot: client.botSession,
        hosts: client.hostRegistry,
        store: client.eventStore,
        settings: () => client.settings,
        links: peers.pc,
      }),
    );
    const inbox = client.track(
      new MessageInbox(client.botSession, client.eventStore, client.workerManager, "pc"),
    );
    const scope = { serverId: "mini", projectId: q.project, projectPath: q.source.path, projectName: "test" };
    const agentId = "bot-main";
    const settled = async () => {
      await Promise.all([...inbox.pending]);
      assert.equal(inbox.active.size, 0);
    };
    const pump = async () => {
      inbox.pump();
      await settled();
    };
    let failedTask,
      broken = false,
      starts = 0,
      reads = 0,
      receipts = 0;
    let clock = Date.now();
    t.mock.method(Date, "now", () => clock);
    client.hostRegistry.getHosts = () => [
      { serverId: "mini", status: broken && fault === "reconnect" ? "offline" : "online" },
    ];
    origin.call = async (packet) => {
      if (packet.op === "start") starts++;
      if (broken && packet.task === failedTask) {
        if (packet.op === "read") {
          reads++;
          if (fault === "read-offline" || fault === "reconnect") throw Error("offline");
        }
        if (packet.op === "receipt") {
          receipts++;
          if (fault === "receipt-lost") await call(packet);
          throw Error("receipt");
        }
      }
      return call(packet);
    };
    inbox.remote = origin.route;
    const start = async (text) => {
      const ack = await inbox.submit({ agentId, text, clientMessageId: randomUUID() }, scope);
      await settled();
      return { id: ack.messageId, task: client.messages.local(agentId, ack.messageId).taskId };
    };
    const first = await start("执行 A");
    const other = await start("执行 B");
    assert.notEqual(first.task, other.task);
    const replies = ({ id }) =>
      client.messages.list(agentId).filter((m) => m.role === "bot" && m.replyToMessageId === id);
    const state = ({ id }) => client.messages.local(agentId, id).delivery;
    failedTask = first.task;
    if (fault === "reconnect") {
      await h.completeWorker(other.task, "独立 B");
      await pump();
    }
    broken = true;
    await h.completeWorker(first.task, "只有这一份 A");
    for (let i = 1; i <= 20; i++) {
      if (i === 3 && fault !== "reconnect") await h.completeWorker(other.task, "独立 B");
      clock += 2000;
      await pump();
      if (i >= 3) assert.equal(state(other), "answered");
      assert.equal(state(first), "processing");
    }
    assert.equal(replies(other).length, 1);
    if (fault !== "receipt-lost") assert.ok(!h.eventStore.getTask(first.task).results[0].deliveredAt);
    broken = false;
    let cycles = 0;
    while (state(first) !== "answered" && cycles < 3) {
      cycles++;
      clock += 2000;
      await pump();
    }
    await pump();
    console.log(
      "UX02 " +
        JSON.stringify({
          fault,
          reads,
          receipts,
          cycles,
          starts,
          finals: replies(first).length,
          other: replies(other).length,
        }),
    );
    assert.equal(state(first), "answered");
    assert.ok(h.eventStore.getTask(first.task).results[0].deliveredAt);
    assert.deepEqual(
      replies(first).map((m) => m.text),
      ["只有这一份 A"],
    );
    assert.deepEqual(
      replies(other).map((m) => m.text),
      ["独立 B"],
    );
    assert.equal(starts, 2);
    assert.equal(h.sessions.length, 2);
    assert.ok(cycles <= (fault === "reconnect" ? 1 : 3));
    assert.ok(reads <= 8 && receipts <= 8, "20 pumps should not continually read or resend receipts");
  });
}
