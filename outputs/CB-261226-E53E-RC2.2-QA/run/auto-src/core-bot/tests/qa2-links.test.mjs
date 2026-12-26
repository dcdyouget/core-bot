import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
registerHooks({
  resolve(id, ctx, next) {
    return next(
      id.startsWith(".") && !id.endsWith(".ts") && ctx.parentURL.endsWith(".ts") ? id + ".ts" : id,
      ctx,
    );
  },
});
const { matchesWorker } = await import("../server/worker-ownership.ts");
const { CORE_BOT_ROLE_KEY, CORE_BOT_TASK_ID_KEY } = await import("../shared/contracts.ts");
const { ChatReplica } = await import("../server/chat-replica.ts");
const { MessageChannel } = await import("../server/message-channel.ts");

test("late worker binding survives relays, restart and removal", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "core-links-"));
  t.after(() => rm(root, { recursive: true }));
  const ids = ["A", "B", "C"];
  const open = async (id) => {
    const replica = new ChatReplica(id, id, ids, join(root, id), () => {});
    await replica.restore();
    return replica;
  };
  let [a, b, c] = await Promise.all(ids.map(open));
  const tasks = new Map();
  const identity = {
    id: "agent",
    workspaceId: "workspace",
    parentAgentId: "main",
    labels: { "paseo.parent-server-id": "A" },
    metadata: { [CORE_BOT_ROLE_KEY]: "worker", [CORE_BOT_TASK_ID_KEY]: "hot" },
  };
  const start = async () => {
    const channel = new MessageChannel(
      join(root, "local"),
      () => {},
      a,
      (id) => tasks.get(id),
    );
    channel.setWorkerVerifier(async (task) => matchesWorker(task, identity, "A", task.targetServerId));
    await channel.attachHistory("main", []);
    return channel;
  };
  const channel = await start();
  const sync = (x, y) => x.sync(y.clock(), (page) => y.exchange(page));
  const first = await channel.publish("main", "pause", "hot");
  await channel.publish("main", "cold", "cold");
  const dead = await channel.publish("main", "dead", "dead");
  for (let i = 0; i < 66; i++) await channel.publish("main", "line" + i);
  await sync(a, b);
  assert.equal(b.remote().length, 69);
  const bind = (id) =>
    tasks.set(id, {
      id,
      originServerId: "A",
      botAgentId: "main",
      workerAgentId: "agent",
      targetServerId: "C",
      targetHostLabel: "Windows",
      workspaceId: "workspace",
      projectName: "buddy",
      title: "Review",
    });
  bind("hot");
  const valid = tasks.get("hot");
  const before = a.clock();
  for (const mismatch of [
    { originServerId: "B" },
    { botAgentId: "other" },
    { ownerGroup: "core-bot-other" },
    { controllerId: "other" },
    { workspaceId: "wrong" },
    { workerAgentId: "unknown" },
    { workerStatus: "unverified" },
    { id: "different" },
  ]) {
    tasks.set("hot", { ...valid, ...mismatch });
    await channel.refreshWorkerLinks();
    assert.deepEqual(a.clock(), before);
  }
  bind("hot");
  await Promise.all([channel.refreshWorkerLinks(), channel.manage("main", first.id, "updated")]);
  await assert.rejects(
    a.sync(b.clock(), async () => {
      throw Error("offline");
    }),
  );
  await sync(a, b);
  assert.equal(b.remote().find((m) => m.text === "updated").workerLink.workerAgentId, "agent");
  await channel.manage("main", dead.id);
  bind("dead");
  bind("cold");
  identity.metadata[CORE_BOT_TASK_ID_KEY] = "cold";
  a = await open("A");
  const restored = await start();
  await restored.refreshWorkerLinks();
  const clock = a.clock();
  await restored.refreshWorkerLinks();
  assert.deepEqual(a.clock(), clock);
  await sync(a, b);
  await sync(b, c);
  assert.equal(c.remote().find((m) => m.text === "cold").workerLink.originServerId, "A");
  assert.equal(c.remote().length, 68);
  for (const peer of [b, c]) {
    const copies = peer.remote().filter((m) => m.id === "A~" + first.id);
    assert.equal(copies.length, 1);
    assert.equal(copies[0].createdAt, first.createdAt);
    assert.equal(copies[0].workerLink.id, "hot");
    assert.equal(copies[0].workerLink.workspaceId, "workspace");
    assert.equal(copies[0].workerLink.workerAgentId, "agent");
  }
});

test(
  "slow modern Worker verification leaves startup and delivery available",
  { timeout: 3000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "core-slow-"));
    t.after(() => rm(root, { recursive: true }));
    const replica = new ChatReplica("A", "A", ["A", "B"], join(root, "replica"), () => {});
    const tasks = new Map();
    const open = () =>
      new MessageChannel(
        join(root, "messages"),
        () => {},
        replica,
        (id) => tasks.get(id),
      );
    const channel = open();
    await channel.attachHistory("main", []);
    const bind = (id) =>
      tasks.set(id, {
        id,
        originServerId: "A",
        botAgentId: "main",
        ownerGroup: "core-bot-main",
        workerAgentId: "agent-" + id,
        targetServerId: "B",
        targetHostLabel: "Air",
        workspaceId: "ws",
        projectName: "buddy",
        title: "Review",
      });
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const calls = [];
    const verify = async (task) => {
      calls.push(task.id);
      started.resolve();
      await gate.promise;
      return matchesWorker(
        task,
        {
          id: "agent-" + task.id,
          workspaceId: "ws",
          labels: {
            "paseo.parent-server-id": "A",
            "paseo.parent-agent-id": "main",
            "core-bot.owner": "core-bot-main",
          },
          metadata: {
            [CORE_BOT_ROLE_KEY]: "worker",
            [CORE_BOT_TASK_ID_KEY]: task.id,
          },
        },
        "A",
        "B",
      );
    };
    await channel.publish("main", "first", "one");
    await channel.publish("main", "same task", "one");
    await channel.publish("main", "pending", "two");
    bind("one");
    const restored = open();
    restored.setWorkerVerifier(verify);
    await restored.attachHistory("main", []);
    await started.promise;
    await restored.publish("main", "new task", "three");
    await restored.publish("main", "ordinary");
    assert.equal(restored.list("main").length, 5);
    bind("two");
    const done = restored.refreshWorkerLinks();
    assert.equal(done, restored.refreshWorkerLinks());
    gate.resolve();
    await done;
    assert.deepEqual(calls, ["one", "two"]);
    assert.equal(replica.localHistory().filter((row) => row.workerLink).length, 3);
    const again = open();
    again.setWorkerVerifier(verify);
    await again.attachHistory("main", []);
    await again.refreshWorkerLinks();
    assert.deepEqual(calls, ["one", "two"]);
  },
);

test("task verification survives first removal, missing rows and explicit detach", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "core-detach-"));
  t.after(() => rm(root, { recursive: true }));
  const open = async (id) => {
    const replica = new ChatReplica(id, id, ["A", "B", "C"], join(root, id), () => {});
    await replica.restore();
    return replica;
  };
  let [a, b, c] = await Promise.all(["A", "B", "C"].map(open));
  const sync = (x, y) => x.sync(y.clock(), (page) => y.exchange(page));
  let task;
  const start = async () => {
    const channel = new MessageChannel(
      join(root, "log"),
      () => {},
      a,
      () => task,
    );
    await channel.attachHistory("main", []);
    return channel;
  };
  const channel = await start();
  const first = await channel.publish("main", "first", "job");
  const second = await channel.publish("main", "second", "job");
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let calls = 0;
  channel.setWorkerVerifier(async () => {
    calls++;
    started.resolve();
    return gate.promise;
  });
  task = {
    id: "job",
    originServerId: "A",
    botAgentId: "main",
    workerAgentId: "worker",
    targetServerId: "B",
    targetHostLabel: "Air",
    workspaceId: "ws",
    projectName: "project",
    title: "Review",
  };
  const ready = channel.refreshWorkerLinks();
  await started.promise;
  await channel.manage("main", first.id);
  gate.resolve(true);
  await ready;
  assert.equal(calls, 1);
  assert.equal(a.localRow(first.id).removed, true);
  assert.equal(a.localRow(second.id).workerLink.id, "job");
  const original = a.publish.bind(a);
  t.mock.method(a, "publish", async () => {});
  const late = await channel.publish("main", "missing", "job");
  await channel.refreshWorkerLinks();
  assert.equal(a.localRow(late.id), undefined);
  await original([late]);
  await channel.refreshWorkerLinks();
  assert.equal(a.localRow(late.id).workerLink.id, "job");
  a.publish.mock.restore();
  await sync(a, b);
  await sync(b, c);
  assert.equal(c.remote().filter((m) => m.workerLink).length, 2);
  channel.setWorkerVerifier(async () => {
    throw Error("offline");
  });
  await channel.manage("main", second.id, "edited");
  await channel.refreshWorkerLinks();
  assert.equal(a.localRow(second.id).workerLink.id, "job");
  task = { ...task, workerStatus: "unverified" };
  await channel.refreshWorkerLinks();
  const clock = a.clock();
  await channel.refreshWorkerLinks();
  assert.deepEqual(a.clock(), clock);
  await sync(a, b);
  await sync(b, c);
  for (const peer of [b, c]) {
    assert.equal(peer.remote().length, 2);
    assert.equal(
      peer.remote().some((m) => m.workerLink),
      false,
    );
    assert.equal(peer.remote().find((m) => m.id === "A~" + second.id).text, "edited");
  }
  task = { ...task, workerStatus: "ready" };
  channel.setWorkerVerifier(async () => true);
  await channel.refreshWorkerLinks();
  assert.equal(a.localRow(second.id).workerLink.id, "job");
  task = { ...task, workerStatus: "unverified" };
  a = await open("A");
  const restarted = await start();
  await restarted.refreshWorkerLinks();
  assert.equal(a.localRow(second.id).workerLink, undefined);
  assert.equal(a.localRow(first.id).removed, true);
});
