import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { makeHarness } from "./orchestration-harness.mjs";
const { MessageInbox } = await import("../server/message-inbox.ts");
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const { CoreBotEventStore } = await import("../server/event-store.ts");
const { ParallelScheduler } = await import("../server/parallel-scheduler.ts");
const { sendMessageRpc } = await import("../shared/contracts.ts");
const agentId = "bot-main";
async function fixture(t, privateStore = true, mode = "auto") {
  const root = await mkdtemp(join(tmpdir(), "plan-"));
  const projects = await Promise.all(
    ["qa-shop", "qa-blue", "qa-green", "qa-four"].map(async (name) => {
      const path = join(root, name);
      await mkdir(path);
      return {
        projectId: "prj_" + randomUUID(),
        projectRootPath: path,
        projectDisplayName: name,
        projectKind: "git",
      };
    }),
  );
  const h = await makeHarness(t, { privateStore, mode, projects });
  t.after(() => rm(root, { force: true, recursive: true }));
  const self = h.hostRegistry.getSelf().serverId;
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), self);
  await h.messages.attachHistory(agentId, []);
  h.workerManager.scheduler = new ParallelScheduler(self, () => h.eventStore.getProjection().tasks);
  const inbox = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, self));
  inbox.hosts = h.hostRegistry;
  const submit = async (project, text, fields, id = randomUUID()) => {
    const target = projects[project];
    const input = sendMessageRpc.input.parse({
      clientMessageId: id,
      agentId,
      text,
      provider: "codex/gpt-5.4",
      mode: "auto",
      serverId: self,
      projectId: target.projectId,
      expectedRoot: target.projectRootPath,
      ...fields,
    });
    const ack = await inbox.submit(input, {
      serverId: self,
      projectName: target.projectDisplayName,
      projectId: target.projectId,
      projectPath: target.projectRootPath,
    });
    return sendMessageRpc.output.parse(ack);
  };
  const plan = (project, n, id) =>
    submit(
      project,
      Array.from({ length: n }, (_, i) => "运行 node qa-hold.mjs SAMPLE" + project + "-" + i + " 10").join(
        "\n",
      ),
      { tool: "corebot_orchestrate_plan" },
      id,
    );
  const rows = (a) => h.eventStore.getProjection().tasks.filter((t) => t.sourceMessageId === a.messageId);
  const replies = (a) =>
    h.messages.list(agentId, Infinity).filter((m) => m.role === "bot" && m.replyToMessageId === a.messageId);
  const settle = async () => {
    for (let i = 0; i < 500; i++) {
      if (!inbox.active.size) return;
      await sleep(10);
    }
    assert.fail("inbox timeout");
  };
  const journal = async () =>
    (await readFile(join(h.dir, "messages", "execution-v3.log"), "utf8").catch(() => ""))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((x) => JSON.parse(x));
  const shared = async () =>
    await readFile(join(h.dir, "data", "events", self + ".jsonl"), "utf8").catch(() => "");
  return { h, inbox, submit, settle, rows, replies, plan, journal, shared, self };
}
for (const [priv, mode] of [
  [false, "auto"],
  [true, "full-access"],
  [true, "auto"],
]) {
  test("B02 package journal vs legacy control private=" + priv + " mode=" + mode, async (t) => {
    const { h, plan, rows, settle, replies, journal, shared } = await fixture(t, priv, mode);
    const stages = [];
    const orig = h.workerManager.orchestratePlan.bind(h.workerManager);
    t.mock.method(h.workerManager, "orchestratePlan", async (...args) => {
      try {
        return await orig(...args);
      } catch (e) {
        stages.push([e.name, e.stack?.split("\n")[1].split("/").at(-1)]);
        throw e;
      }
    });
    const a = await plan(1, 2);
    await settle();
    const entries = await journal();
    const inLegacy = (await shared()).includes("plan.created");
    console.log(
      JSON.stringify({
        priv,
        mode,
        inLegacy,
        privatePlan: entries.filter((x) => x.kind === "plan.created").length,
        rows: rows(a).length,
        stages,
      }),
    );
    assert.equal(rows(a).length, 2);
    assert.match(replies(a)[0].text, /已登记计划/);
    assert.equal(inLegacy, !priv);
    assert.equal(entries.filter((x) => x.kind === "plan.created").length, Number(priv));
    assert.equal(h.sessions.length, 1);
    assert.deepEqual(
      rows(a)
        .map((x) => x.status)
        .sort(),
      ["queued", "running"],
    );
  });
}
test("B02 1/2/12 rows with concurrent retries, 13 refused, independent of remote lookup", async (t) => {
  const { h, inbox, plan, rows, settle, replies, journal, shared } = await fixture(t);
  const n = 0;
  for (const count of [1, 2, 12, 13]) {
    const key = randomUUID();
    const [a, b] = await Promise.all([plan(n, count, key), plan(n, count, key)]);
    assert.equal(a.messageId, b.messageId);
    await settle();
    assert.equal(replies(a).length, 1);
    if (count > 12) {
      assert.match(replies(a)[0].text, /12/);
      assert.equal(rows(a).length, 0);
      continue;
    }
    assert.equal(rows(a).length, count);
    const items = rows(a).sort(
      (a, b) =>
        Number(a.title.split("-").at(-1).split(" ")[0]) - Number(b.title.split("-").at(-1).split(" ")[0]),
    );
    assert.equal(new Set(items.map((x) => x.orchestrationGroupId)).size, 1);
    assert.equal(new Set(items.map((x) => x.jobId)).size, count);
    for (const [i, r] of items.entries()) {
      assert.equal(r.modeCeiling, "auto");
      assert.equal(r.runSourceMessageId, a.messageId);
      assert.ok(await h.workerManager.registered(r));
      if (i) assert.deepEqual(r.dependsOn, [items[i - 1].id]);
    }
    assert.equal((await plan(n, count, key)).messageId, a.messageId);
    await settle();
    assert.equal(rows(a).length, count);
  }
  assert.equal((await journal()).filter((e) => e.kind === "plan.created").length, 3);
  assert.doesNotMatch(await shared(), /SAMPLE|plan.created/);
  assert.equal(h.sessions.length, 1);
});
for (const stage of ["before", "after", "launch"]) {
  test("B02 " + stage + " registration fault never re-registers or leaks exception text", async (t) => {
    const { h, plan, rows, settle, replies, journal } = await fixture(t);
    const key = randomUUID();
    const create = h.eventStore.createPlan.bind(h.eventStore);
    const failure = () => {
      throw TypeError("sensitive error SAMPLE");
    };
    if (stage === "launch") t.mock.method(h.workerManager, "tryAdvanceQueuedTask", failure);
    else
      t.mock.method(h.eventStore, "createPlan", async (tasks) => {
        if (stage === "after") await create(tasks);
        failure();
      });
    const a = await plan(2, 2, key);
    await settle();
    assert.equal(rows(a).length, stage === "before" ? 0 : 2);
    const ack = replies(a)[0].text;
    assert.match(ack, stage === "before" ? /未确认登记|未登记/ : /已登记/);
    assert.match(ack, stage === "launch" ? /启动/ : /登记/);
    assert.doesNotMatch(ack, /sensitive|SAMPLE|权限/);
    assert.equal((await plan(2, 2, key)).messageId, a.messageId);
    await settle();
    assert.equal(
      (await journal()).filter((e) => e.kind === "plan.created").length,
      stage === "before" ? 0 : 1,
    );
    assert.equal(replies(a).length, 1);
  });
}

for (const creating of [false, true])
  test(
    "B02 parallel plans: group control while " + (creating ? "creating" : "running") + ", terminal on reload",
    async (t) => {
      const { h, self, submit, plan, rows, settle, replies, journal, shared } = await fixture(t);
      const gate = Promise.withResolvers(),
        entered = Promise.withResolvers();
      if (creating) {
        const original = h.workerManager.workerMode.bind(h.workerManager);
        let calls = 0;
        t.mock.method(h.workerManager, "workerMode", async (...args) => {
          if (++calls === 2) {
            entered.resolve();
            await gate.promise;
          }
          return original(...args);
        });
      }
      const waitFor = async (test) => {
        for (let n = 0; n < 500; n++) {
          if (test()) return;
          await sleep(10);
        }
        assert.fail("step timeout");
      };
      try {
        const first = await plan(1, 2);
        if (creating) await waitFor(() => rows(first).some((r) => r.workerStatus === "creating"));
        else await settle();
        const second = await plan(2, 2);
        await waitFor(() => rows(second).some((r) => r.status === "running"));
        assert.notEqual(rows(first)[0].orchestrationGroupId, rows(second)[0].orchestrationGroupId);
        const control = async (text) => {
          const ack = await submit(1, text, { replyToMessageId: first.messageId });
          await waitFor(() => replies(ack).length);
          assert.equal(replies(ack).length, 1);
          return replies(ack)[0].text;
        };
        const info = await control("进度");
        assert.match(info, /SAMPLE1/);
        assert.doesNotMatch(info, /SAMPLE2/);
        if (!creating)
          h.workerAgents.get(rows(first).find((x) => x.workerAgentId).workerAgentId).status = "idle";
        assert.match(await control("停止"), /停止/);
        gate.resolve();
        await settle();
        await h.workerManager.maintain();
        assert.ok(rows(first).every((x) => x.status === "canceled" && x.results?.length === 1));
        assert.deepEqual(
          rows(second)
            .map((x) => x.status)
            .sort(),
          ["queued", "running"],
        );
        assert.equal(h.sessions.length, creating ? 1 : 2);
        assert.ok(rows(first).find((r) => r.dependsOn)?.workerAgentId === undefined);
        const original = rows(first)[0];
        const projected = (await journal()).filter((e) => e.kind === "plan.created");
        assert.equal(projected.length, 2);
        assert.doesNotMatch(await shared(), /SAMPLE|plan.created/);
        // An old replica cannot resurrect a plan or change its private children.
        const events = join(h.dir, "data", "events", self + ".jsonl");
        const fake = {
          ...projected[0],
          seq: 900000,
          id: self + ":900000",
          kind: "task.updated",
          payload: { taskId: original.id, ordered: true, patch: { status: "running", title: "forged" } },
        };
        await appendFile(
          events,
          JSON.stringify(fake) + "\n" + JSON.stringify({ ...projected[0], id: self + ":old" }) + "\n",
        );
        const fresh = new CoreBotEventStore({
          dataDir: join(h.dir, "data"),
          privateDir: join(h.dir, "messages"),
          serverId: self,
          botWorkspacePath: join(h.dir, "bot"),
        });
        try {
          await fresh.init();
          assert.equal(fresh.getProjection().tasks.length, 4);
          for (const task of rows(first)) {
            assert.equal(fresh.getTask(task.id).status, "canceled");
            assert.notEqual(fresh.getTask(task.id).title, "forged");
          }
        } finally {
          fresh.dispose();
        }
      } finally {
        gate.resolve();
        await settle();
      }
    },
  );
test("B02 identical source and mixed registration denied atomically; legacy plan body never adopted", async (t) => {
  const { h, plan, settle, journal, shared, self } = await fixture(t);
  await plan(0, 2);
  await settle();
  const [event] = (await journal()).filter((x) => x.kind === "plan.created");
  const batch = event.payload.tasks;
  await assert.rejects(h.eventStore.createPlan(batch));
  await assert.rejects(h.eventStore.createPlan([...batch, { id: "foreign" }]));
  assert.doesNotMatch(await shared(), /SAMPLE/);
  const row = { ...batch[0], id: "task_intruder", jobId: "intruder" };
  await appendFile(
    join(h.dir, "data", "events", self + ".jsonl"),
    JSON.stringify({ ...event, id: "legacy-plan", payload: { tasks: [row] } }) + "\n",
  );
  await h.eventStore.mergeAll();
  assert.equal(h.eventStore.getTask(row.id), undefined);
  assert.equal(h.sessions.length, 1);
});
test("B02 same registered directory releases step two only after verified completion", async (t) => {
  const { h, plan, settle, rows } = await fixture(t);
  const a = await plan(0, 2);
  await settle();
  const first = rows(a).find((x) => !x.dependsOn),
    next = rows(a).find((x) => x.dependsOn);
  assert.equal(h.sessions.length, 1);
  assert.equal(next.dependencyRuns[first.id], first.runId);
  await h.completeWorker(first.id, "verified answer");
  await h.workerManager.maintain();
  assert.equal(h.eventStore.getTask(next.id).status, "running");
  assert.equal(h.sessions.length, 2);
});

test("B02 upgrade reads a legacy-only misfiled RC2 plan without adopting or rewriting it", async (t) => {
  const { h, plan, settle, journal, self } = await fixture(t);
  await plan(1, 2);
  await settle();
  const event = (await journal()).find((e) => e.kind === "plan.created");
  const legacy = join(h.dir, "legacy"),
    path = join(legacy, "events", self + ".jsonl");
  await mkdir(join(legacy, "events"), { recursive: true });
  const raw = JSON.stringify({ ...event, id: self + ":00000001" }) + "\n";
  await appendFile(path, raw);
  for (let n = 0; n < 2; n++) {
    const newStore = new CoreBotEventStore({
      dataDir: legacy,
      privateDir: join(h.dir, "upgrade"),
      serverId: self,
      botWorkspacePath: join(h.dir, "bot"),
    });
    try {
      await newStore.init();
      await newStore.mergeAll();
      assert.equal(newStore.getProjection().tasks.length, 0);
      assert.equal(await readFile(path, "utf8"), raw);
    } finally {
      newStore.dispose();
    }
  }
});
