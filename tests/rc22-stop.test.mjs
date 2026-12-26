// B03: synthetic SDK, production submit, journal, scheduler, creation and cancellation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { makeHarness } from "./orchestration-harness.mjs";
import { interceptStop } from "./stop-transport.mjs";
const { MessageInbox } = await import("../server/message-inbox.ts");
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const { ParallelScheduler } = await import("../server/parallel-scheduler.ts");
const { stopTarget, stopNotice, sourceOf, runOf } = await import("../server/execution.ts");
const { sendMessageRpc } = await import("../shared/contracts.ts");
const scenarios = [
  "late",
  "consume-first",
  "bound-first",
  "run",
  "attempt",
  "worker",
  "workspace",
  "late-run",
  "late-attempt",
  "late-worker",
  "late-workspace",
  "during-update",
  "during-authorization",
  "during-claim",
  "during-connect-run",
  "during-connect-permission",
  "during-connect-workspace",
  "during-connect-attempt",
  "during-connect-archived",
  "during-connect-completed",
  "late-launch",
  "late-request",
  "late-pause",
  "late-unknown",
  "late-idle",
  "late-contradiction",
  "during-connect-turn",
  "during-connect-first-turn",
  "during-connect-turn-replaced",
  "during-connect-turn-disagrees",
  "during-connect-turn-unseen",
  "during-connect-launch",
  "during-connect-pause",
  "before-cleanup",
  "consume-unknown",
  "restart",
  "late-restart",
];
const wait = async (p, name) => {
  let timer;
  try {
    return await Promise.race([
      p,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout " + name)), 4000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
function fields(t) {
  return {
    id: t.id,
    jobId: t.jobId,
    run: runOf(t),
    attempt: t.attempt,
    source: sourceOf(t),
    worker: t.workerAgentId ?? null,
    workspace: t.workspaceId ?? null,
    bot: t.botAgentId,
    origin: t.originServerId,
    target: t.targetServerId,
    project: t.projectId,
    root: t.projectPath,
    launch: t.launchKey,
    request: t.requestId,
  };
}
for (const phase of scenarios)
  for (let trial = 1; trial <= (phase === "late" ? 12 : 1); trial++)
    test("B03 " + phase + " #" + trial, { timeout: 15000 }, async (t) => {
      const agentId = "bot-main",
        self = "mini",
        h = await makeHarness(t, { privateStore: true, mode: "auto" });
      const { messages: channel, workerManager: wm, eventStore: store } = h;
      const projectPath = join(h.dir, "repo");
      await mkdir(projectPath, { recursive: true });
      const scope = { serverId: self, projectId: "proj-econtrol", projectPath, projectName: "econtrol" };
      const identity = (channel.identity = await MessageIdentityLog.open(
        join(h.dir, "messages"),
        self,
        "fixture",
      ));
      await channel.attachHistory(agentId, []);
      wm.scheduler = new ParallelScheduler(self, () => store.getProjection().tasks);
      const inbox = h.track(new MessageInbox(h.botSession, store, wm, self));
      inbox.hosts = h.hostRegistry;
      const request = (text, replyToMessageId) =>
        sendMessageRpc.input.parse({
          agentId,
          text,
          clientMessageId: randomUUID(),
          serverId: self,
          projectId: scope.projectId,
          expectedRoot: projectPath,
          mode: "auto",
          provider: "codex/gpt-5.4",
          replyToMessageId,
        });
      const submit = async (req) => sendMessageRpc.output.parse(await inbox.submit(req, scope));
      const replies = (a) =>
        channel.list(agentId, Infinity).filter((m) => m.role === "bot" && m.replyToMessageId === a.messageId);
      const started = Promise.withResolvers(),
        create = Promise.withResolvers(),
        saved = Promise.withResolvers(),
        consume = Promise.withResolvers();
      const dispatched = Promise.withResolvers(),
        calls = [],
        follow = [],
        trace = [];
      const bound = Promise.withResolvers(),
        finish = Promise.withResolvers();
      if (phase === "before-cleanup") {
        const write = store.updateTask.bind(store);
        t.mock.method(store, "updateTask", async (...args) => {
          const result = await write(...args);
          if (args[1].workerAgentId) {
            bound.resolve();
            await finish.promise;
          }
          return result;
        });
      }
      const originalDispatch = wm.dispatchWorker.bind(wm);
      t.mock.method(wm, "dispatchWorker", async (...args) => {
        const result = await originalDispatch(...args);
        dispatched.resolve(result);
        return result;
      });
      for (const method of ["ref", "create"]) {
        const old = h.paseo.workspaces[method].bind(h.paseo.workspaces);
        const wrap = (handle) => {
          const original = handle.agents.create.bind(handle.agents);
          handle.agents.create = async (...args) => {
            trace.push("creating");
            started.resolve();
            await create.promise;
            if (phase === "late-contradiction") {
              const handle = args[0];
              for (const agentId of ["worker_1", "wrong"])
                handle.onEvent({
                  kind: "agent",
                  idempotencyKey: handle.idempotencyKey,
                  workspaceId: null,
                  revision: 1,
                  agentId,
                });
            }
            const worker = await original(...args);
            trace.push("create returned");
            return worker;
          };
          return handle;
        };
        t.mock.method(h.paseo.workspaces, method, (...args) => {
          const result = old(...args);
          return result.then ? result.then(wrap) : wrap(result);
        });
      }
      // Use real append and checkpoint. Hold only the completion of this one identity write.
      const checkpoint = identity.checkpoint.bind(identity);
      t.mock.method(identity, "checkpoint", async (entry) => {
        const result = await checkpoint(entry);
        if (entry.inbox?.action === "stop" && entry.delivery === "queued" && entry.changeSeq === 1) {
          trace.push("stop persisted");
          saved.resolve(entry);
          await consume.promise;
          trace.push("resume stop");
        }
        return result;
      });
      const releaseCreate = async () => {
        create.resolve();
        assert.ok((await wait(dispatched.promise, "first dispatch")).ok);
      };
      const originalFollow = wm.followupWorker.bind(wm);
      const update = channel.updateJob.bind(channel);
      t.mock.method(channel, "updateJob", async (...args) => {
        const res = await update(...args);
        if (
          phase === "during-update" &&
          args[2] === "processing" &&
          channel.local(agentId, args[1]).inbox.action === "stop"
        ) {
          trace.push("stop processing");
          await releaseCreate();
        }
        return res;
      });
      const registered = wm.registered.bind(wm);
      let released = false;
      t.mock.method(wm, "registered", async (task) => {
        const result = await registered(task);
        if (!released && phase === "during-authorization" && follow.length) {
          released = true;
          trace.push("registration checked");
          await releaseCreate();
        }
        return result;
      });
      const claim = channel.claim.bind(channel);
      t.mock.method(channel, "claim", async (...args) => {
        if (phase === "during-claim" && args[0].startsWith("stop-create-")) {
          trace.push("claim in flight");
          await releaseCreate();
        }
        return claim(...args);
      });
      t.mock.method(wm, "followupWorker", async (arg) => {
        if (arg.action === "cancel") {
          follow.push(arg);
          trace.push("followup cancel");
        }
        return originalFollow(arg);
      });
      let taskId;
      interceptStop(
        t,
        async (id) => {
          calls.push(id);
          trace.push("SDK cancel");
          if (phase.endsWith("unknown")) throw Error("lost stop ACK");
          const worker = h.workerAgents.get(id);
          if (worker) {
            worker.status = "idle";
            worker.activeTurn = null;
            await wm.handleWorkerCanceled(taskId, store.getTask(taskId).turnId);
          }
        },
        async () => {
          if (!phase.startsWith("during-connect")) return;
          trace.push("SDK connected");
          const live = store.getTask(taskId);
          if (phase.endsWith("-run")) await store.updateTask(taskId, { runId: randomUUID() }, live);
          if (phase.endsWith("-attempt")) await store.updateTask(taskId, { attempt: live.attempt + 1 }, live);
          if (phase.endsWith("-workspace")) h.workerAgents.get(live.workerAgentId).workspaceId = "replaced";
          if (phase.endsWith("-archived"))
            h.workerAgents.get(live.workerAgentId).archivedAt = new Date().toISOString();
          if (phase.endsWith("-permission")) wm.canExecute = () => false;
          if (phase.endsWith("-launch")) await store.updateTask(taskId, { launchKey: "different" }, live);
          if (phase === "during-connect-turn" || phase.endsWith("-replaced"))
            await store.updateTask(taskId, { turnId: "different" }, live);
          if (
            phase === "during-connect-first-turn" ||
            phase.endsWith("-disagrees") ||
            phase.endsWith("-unseen")
          ) {
            h.workerAgents.get(live.workerAgentId).activeTurn = {
              turnId: phase.endsWith("-disagrees") ? "different" : "first",
            };
            await store.updateTask(taskId, { turnId: "first" }, live);
          }
          if (phase.endsWith("-pause"))
            await store.updateTask(taskId, { pause: { id: "different", pending: true } }, live);
          if (phase.endsWith("-completed")) await h.completeWorker(taskId, "先完成");
        },
      );
      const settled = () => wait(Promise.all([...inbox.pending]), "inbox");
      const early = phase.startsWith("consume-"),
        late = phase.startsWith("late");
      const adjacent = ["during-update", "during-authorization", "during-claim"].includes(phase);
      const afterAuth = phase.startsWith("during-connect");
      let send;
      try {
        const a = await submit(request("运行脚本"));
        await wait(started.promise, "creating");
        const start = channel.local(agentId, a.messageId);
        taskId = "task_" + start.jobId;
        const current = () => store.getTask(taskId);
        const creating = current();
        assert.ok(creating.jobId && creating.workspaceId && creating.launchKey && !creating.workerAgentId);
        assert.equal(creating.workerStatus, "creating");
        assert.equal(sourceOf(creating), a.messageId);
        assert.equal(await wm.registered(creating), true);
        if (!late && !early && !adjacent) {
          create.resolve();
          if (phase === "before-cleanup") await wait(bound.promise, "first bind");
          else await settled();
          assert.ok(current().workerAgentId);
        }
        if (
          phase === "during-connect-first-turn" ||
          phase.endsWith("-replaced") ||
          phase.endsWith("-disagrees")
        ) {
          h.workerAgents.get(current().workerAgentId).activeTurn = { turnId: "first" };
          if (phase.endsWith("-replaced")) await store.updateTask(taskId, { turnId: "first" }, current());
        }
        const before = current(),
          req = request("停止", a.messageId);
        send = submit(req);
        const frozen = await wait(saved.promise, "stop checkpoint");
        assert.equal(frozen.inbox.bound, taskId);
        assert.equal(frozen.inbox.stopTarget, stopTarget(before));
        const disk = (await readFile(join(h.dir, "messages", "identity-v3.log"), "utf8"))
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s).entry)
          .find((r) => r?.messageId === frozen.messageId);
        assert.equal(disk?.inbox?.stopTarget, stopTarget(before));
        assert.equal(disk.replyToMessageId, a.messageId);
        if (late) {
          create.resolve();
          assert.ok((await wait(dispatched.promise, "first dispatch")).ok);
          assert.equal(current().workerAgentId, h.sessions[0].agentId);
          assert.ok(!wm.launchingQueued.has(taskId));
          assert.deepEqual(fields(current()), { ...fields(creating), worker: h.sessions[0].agentId });
          trace.push("first Worker bound");
        }
        const actualGet = store.getTask.bind(store);
        if (!afterAuth && phase.endsWith("run"))
          assert.ok(await store.updateTask(taskId, { runId: randomUUID() }, current()));
        if (!afterAuth && phase.endsWith("attempt"))
          assert.ok(await store.updateTask(taskId, { attempt: current().attempt + 1 }, current()));
        if (phase === "late-launch") await store.updateTask(taskId, { launchKey: "changed" }, current());
        if (phase === "late-request") await store.updateTask(taskId, { requestId: "changed" }, current());
        if (phase === "late-pause")
          await store.updateTask(
            taskId,
            { status: "paused_model", pause: { id: "pause", pending: true } },
            current(),
          );
        if (!afterAuth && (phase.endsWith("worker") || phase.endsWith("workspace"))) {
          // Store pins both IDs, so force a *read* mismatch; do not mistake an ignored patch for drift.
          const prop = phase.endsWith("worker") ? "workerAgentId" : "workspaceId";
          t.mock.method(store, "getTask", (id) =>
            id === taskId ? { ...actualGet(id), [prop]: "other-" + phase } : actualGet(id),
          );
        }
        const atRead = current(),
          changed = Object.keys(fields(before)).filter((k) => fields(before)[k] !== fields(atRead)[k]);
        const drift = phase.replace(/^late-/, "");
        const expected = [
          ...new Set([
            ...(late ? ["worker"] : []),
            ...(["run", "attempt", "worker", "workspace", "launch", "request"].includes(drift)
              ? [drift]
              : []),
          ]),
        ].sort();
        assert.deepEqual(changed.sort(), expected);
        assert.equal(await wm.registered(atRead), true);
        assert.equal(stopTarget(atRead) !== frozen.inbox.stopTarget, changed.length > 0);
        // The hash comparison alone, ignoring the newly supplied ID, cannot prove first binding.
        const strippedMatches =
          stopTarget({ ...atRead, workerAgentId: undefined }) === frozen.inbox.stopTarget;
        if (late)
          assert.equal(strippedMatches, !["late-attempt", "late-workspace", "late-run"].includes(phase));
        if (phase === "late-worker") assert.notEqual(atRead.workerAgentId, h.sessions[0].agentId);
        if (phase === "late-idle") h.workerAgents.get(atRead.workerAgentId).status = "idle";
        const closing = phase.endsWith("restart") ? inbox.dispose() : undefined;
        consume.resolve();
        const b = await wait(send, "stop ACK");
        await wait(closing, "dispose");
        if (early || phase === "before-cleanup") {
          await wait(Promise.all([...inbox.pending].slice(1)), "creating intent");
          finish.resolve();
          assert.equal(await wm.stopPending(current()), true);
          assert.equal(replies(b)[0]?.text, stopNotice.creating);
          create.resolve();
        }
        await settled();
        if (phase.endsWith("restart") || phase.endsWith("unknown")) {
          const recovered = h.track(new MessageInbox(h.botSession, store, wm, self));
          for (let i = 0; i < 2; i++) {
            recovered.pump();
            await wait(Promise.all([...recovered.pending]), "restart");
            await wm.maintain();
          }
          assert.equal((await recovered.submit(req, scope)).messageId, b.messageId);
          await recovered.dispose();
          await channel.drain();
          // Reopen both real private journals and a new manager, without any
          // of the first process's launch/stop maps. Maintenance is observational.
          const directory = join(h.dir, "messages");
          const diskStore = new store.constructor({
            privateDir: directory,
            dataDir: join(h.dir, "data"),
            botWorkspacePath: join(h.dir, "bot"),
            serverId: self,
          });
          await diskStore.init();
          const reopened = new channel.constructor(
            directory,
            () => {},
            undefined,
            (id) => diskStore.getTask(id),
            await MessageIdentityLog.open(directory, self, "fixture"),
          );
          await reopened.attachHistory(agentId, []);
          const bot = { messages: reopened, paseo: h.paseo, getState: () => h.botSession.getState() };
          const manager = new wm.constructor({
            localPaseo: h.paseo,
            hostRegistry: h.hostRegistry,
            eventStore: diskStore,
            botSession: bot,
            getSettings: () => h.settings,
          });
          manager.startTracking = async () => {};
          const cold = new MessageInbox(bot, diskStore, manager, self);
          try {
            const count = calls.length;
            const task = diskStore.getTask(taskId);
            assert.equal(task.workerAgentId, h.sessions[0].agentId);
            assert.equal(await manager.registered(task), true);
            assert.equal(await manager.stopPending(task), phase === "consume-unknown");
            assert.equal((await cold.submit(req, scope)).messageId, b.messageId);
            for (let n = 0; n < 2; n++) {
              cold.pump();
              await wait(Promise.all([...cold.pending]), "cold restart");
              await manager.maintain();
            }
            assert.equal(calls.length, count);
            assert.equal(
              reopened.list(agentId).filter((m) => m.role === "bot" && m.replyToMessageId === b.messageId)
                .length,
              1,
            );
          } finally {
            await cold.dispose();
            await manager.dispose();
            await reopened.drain();
            diskStore.dispose();
          }
        } else {
          const again = await submit(req);
          assert.equal(again.messageId, b.messageId);
          inbox.pump();
          await settled();
        }
        assert.equal(h.sessions.length, 1);
        assert.equal(replies(b).length, 1);
        const ack = replies(b)[0].text,
          result = actualGet(taskId),
          intent = await wm.stopPending(result);
        const message = channel.local(agentId, b.messageId);
        assert.equal(message.delivery, "answered");
        assert.equal(b.messageId, frozen.messageId);
        const row = {
          phase,
          trial,
          changed,
          trace,
          ack,
          strippedMatches,
          cancelEntries: follow.length,
          sdkCalls: calls.length,
          attempted: !!message.inbox.attemptedAt,
          creatingIntent: intent,
          task: result.status,
          worker: h.workerAgents.get(result.workerAgentId)?.status,
          stopReplies: replies(b).length,
          taskReplies: replies(a).length,
          sameKeyReplay: true,
          registered: true,
        };
        console.log("OBS " + JSON.stringify(row));
        if (phase.endsWith("unknown")) {
          assert.deepEqual(calls, [h.sessions[0].agentId]);
          assert.doesNotMatch(ack, /已停止/);
          assert.equal(result.status, "running");
          assert.equal(replies(a).length, 0);
        } else if (
          (afterAuth && phase !== "during-connect-first-turn") ||
          phase.endsWith("restart") ||
          phase === "late-pause" ||
          phase === "late-idle"
        ) {
          assert.deepEqual(calls, []);
          assert.doesNotMatch(ack, /已停止/);
          if (phase.endsWith("completed")) {
            assert.equal(result.status, "completed");
            assert.equal(replies(a).length, 1);
          } else assert.equal(replies(a).length, 0);
        } else if (
          early ||
          phase === "before-cleanup" ||
          phase === "bound-first" ||
          phase === "late" ||
          phase === "during-connect-first-turn" ||
          adjacent
        ) {
          assert.deepEqual(
            calls,
            [h.sessions[0].agentId],
            "same-run first Worker must receive exactly one stop",
          );
          assert.equal(result.status, "canceled");
          assert.equal(replies(a).length, 1);
          if (adjacent) assert.ok([stopNotice.creating, stopNotice.canceled].includes(ack), ack);
          else
            assert.equal(
              ack,
              early || phase === "before-cleanup" ? stopNotice.creating : stopNotice.canceled,
            );
        } else {
          assert.equal(ack, stopNotice.changed);
          assert.deepEqual(calls, []);
          assert.deepEqual(follow, []);
          assert.equal(intent, false);
          assert.equal(message.inbox.attemptedAt, undefined);
          assert.equal(result.status, "running");
          assert.equal(row.worker, "running");
          assert.equal(replies(a).length, 0);
        }
      } finally {
        finish.resolve();
        create.resolve();
        consume.resolve();
        await send?.catch(() => {});
        await inbox.dispose();
      }
    });

for (const phase of [
  "before-register",
  "registered-queued",
  "wait-register",
  "early-claim",
  "creating-write",
  "non-start-creating",
  "non-start-sdk",
  "unproven",
  "different-source",
  "different-job",
  "non-start",
  "new-attempt",
  "switched-project",
  "reopened",
]) {
  test("B03 original message before workspace " + phase, { timeout: 15000 }, async (t) => {
    const self = "mini",
      agentId = "bot-main";
    const h = await makeHarness(t, { privateStore: true, mode: "auto" });
    const { workerManager: wm, eventStore: store, messages: channel } = h;
    const projectPath = join(h.dir, "repo");
    await mkdir(projectPath);
    const scope = { serverId: self, projectId: "proj-econtrol", projectName: "econtrol", projectPath };
    const identity = (channel.identity = await MessageIdentityLog.open(
      join(h.dir, "messages"),
      self,
      "fixture",
    ));
    await channel.attachHistory(agentId, []);
    wm.scheduler = new ParallelScheduler(self, () => store.getProjection().tasks);
    const api = h.track(new MessageInbox(h.botSession, store, wm, self, async () => "独立问答"));
    const submit = (text, replyToMessageId, key = randomUUID()) =>
      api.submit({ agentId, clientMessageId: key, text, replyToMessageId }, scope);
    const replies = (ack) =>
      channel.list(agentId).filter((x) => x.role === "bot" && x.replyToMessageId === ack.messageId);
    const enter = Promise.withResolvers(),
      go = Promise.withResolvers(),
      written = Promise.withResolvers(),
      resume = Promise.withResolvers(),
      ready = Promise.withResolvers();
    const dispatch = wm.dispatchWorker.bind(wm),
      register = store.createTask.bind(store);
    const queued = phase === "registered-queued" || phase === "non-start";
    const duringLaunch =
      phase === "non-start-sdk" ||
      phase === "early-claim" ||
      phase === "creating-write" ||
      phase === "non-start-creating";
    const waitRegister = phase === "wait-register";
    if (phase === "early-claim") {
      const prepare = wm.prepareTargetWorkspace.bind(wm);
      t.mock.method(wm, "prepareTargetWorkspace", async (...args) => {
        enter.resolve();
        await go.promise;
        return prepare(...args);
      });
      const claim = channel.claim.bind(channel);
      t.mock.method(channel, "claim", async (...args) => {
        if (args[0].startsWith("stop-create-")) {
          go.resolve();
          await wait(ready.promise, "launch during claim");
        }
        return claim(...args);
      });
    }
    if (phase === "creating-write" || phase === "non-start-creating") {
      const change = store.updateTask.bind(store);
      t.mock.method(store, "updateTask", async (...args) => {
        const updated = await change(...args);
        if (args[1].workerStatus === "creating") {
          enter.resolve();
          await go.promise;
        }
        return updated;
      });
    }
    t.mock.method(wm, "dispatchWorker", async (...args) => {
      if (!queued && !duringLaunch) {
        enter.resolve();
        await go.promise;
      }
      const result = await dispatch(...args);
      ready.resolve(result);
      return result;
    });
    if (queued)
      t.mock.method(store, "createTask", async (row) => {
        const result = await register(row);
        enter.resolve();
        await go.promise;
        return result;
      });
    if (phase === "non-start-sdk") {
      const check = wm.stopPending.bind(wm);
      t.mock.method(wm, "stopPending", async (task) => {
        if (task.workerStatus === "creating") {
          enter.resolve();
          await go.promise;
        }
        return check(task);
      });
    }
    const checkpoint = identity.checkpoint.bind(identity);
    t.mock.method(identity, "checkpoint", async (row) => {
      await checkpoint(row);
      if (row.inbox?.action === "stop" && row.changeSeq === 1) {
        written.resolve(row);
        await resume.promise;
      }
    });
    const canceled = [];
    interceptStop(t, async (id) => {
      canceled.push(id);
      const row = store.getProjection().tasks.find((x) => x.workerAgentId === id);
      h.workerAgents.get(id).status = "idle";
      await wm.handleWorkerCanceled(row.id, row.turnId);
    });
    let send;
    try {
      const a = await submit("运行脚本");
      await wait(enter.promise, "waiting for original dispatch");
      const start = channel.local(agentId, a.messageId);
      const taskId = "task_" + start.jobId;
      assert.equal(start.inbox.action, "start");
      assert.equal(!!store.getTask(taskId), queued || duringLaunch);
      assert.equal(
        !!store.getTask(taskId)?.workspaceId,
        phase === "non-start-sdk" || phase === "creating-write" || phase === "non-start-creating",
      );
      const target = phase.startsWith("non-start") ? await submit("进度", a.messageId) : a;
      const key = randomUUID();
      send = submit("停止", target.messageId, key);
      const stop = await wait(written.promise, "intake");
      assert.equal(stop.inbox.bound, taskId);
      assert.equal(stop.replyToMessageId, target.messageId);
      if (waitRegister || phase === "early-claim") {
        resume.resolve();
        const b = await wait(send, "ACK");
        if (waitRegister) {
          const q = await submit("你能解释一下并行吗？");
          await wait([...api.pending].at(-1), "independent question");
          assert.equal(replies(q)[0]?.text, "独立问答");
          assert.equal(replies(b).length, 0, "only this stop should wait for the original registration");
        }
      }
      if (phase === "unproven") {
        resume.resolve();
        const b = await wait(send, "early ACK");
        await wait(Promise.all([...api.pending].slice(1)), "no registration");
        assert.match(replies(b)[0]?.text ?? "", /原任务.*重试/);
      }
      if (phase !== "early-claim") go.resolve();
      const launched = await wait(ready.promise, "registered worker");
      if (!waitRegister) assert.ok(launched.ok);
      const get = store.getTask.bind(store),
        task = get(taskId);
      assert.equal(task.sourceMessageId, a.messageId);
      const patch = {
        "different-source": { runSourceMessageId: "other" },
        "different-job": { jobId: randomUUID() },
        "new-attempt": { attempt: 1 },
        "switched-project": { projectId: "other" },
      }[phase];
      if (patch)
        t.mock.method(store, "getTask", (id) => (id === taskId ? { ...get(id), ...patch } : get(id)));
      const closing = phase === "reopened" ? api.dispose() : undefined;
      resume.resolve();
      const b = await wait(send, "ack");
      await closing;
      await wait(Promise.all([...api.pending]), "consumption");
      const live = closing ? h.track(new MessageInbox(h.botSession, store, wm, self)) : api;
      live.pump();
      await wait(Promise.all([...live.pending]), "second pump");
      const again = await live.submit(
        { agentId, clientMessageId: key, text: "停止", replyToMessageId: target.messageId },
        scope,
      );
      assert.equal(again.messageId, b.messageId);
      assert.equal(replies(b).length, 1);
      assert.equal(h.sessions.length, waitRegister && !task.workerAgentId ? 0 : 1);
      const ack = replies(b)[0].text;
      console.log(
        "EARLY " + JSON.stringify({ phase, queued, calls: canceled.length, ack, state: get(taskId).status }),
      );
      if (waitRegister) {
        assert.deepEqual(canceled, task.workerAgentId ? [task.workerAgentId] : []);
        assert.ok([stopNotice.creating, stopNotice.canceled].includes(ack), ack);
        assert.equal(get(taskId).status, "canceled");
        assert.equal(replies(a).length, 1);
      } else if (
        phase === "before-register" ||
        phase === "registered-queued" ||
        phase === "early-claim" ||
        phase === "creating-write"
      ) {
        assert.deepEqual(canceled, [task.workerAgentId]);
        assert.match(ack, /本轮已停止/);
        assert.equal(replies(a).length, 1);
        assert.equal(get(taskId).status, "canceled");
      } else {
        assert.deepEqual(canceled, []);
        assert.doesNotMatch(ack, /已停止/);
        assert.equal(get(taskId).status, "running");
        assert.equal(replies(a).length, 0);
      }
    } finally {
      go.resolve();
      resume.resolve();
      await send?.catch(() => {});
      await api.dispose();
    }
  });
}
