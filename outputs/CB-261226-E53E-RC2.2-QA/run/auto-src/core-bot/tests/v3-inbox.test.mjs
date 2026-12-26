import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { interceptStop } from "./stop-transport.mjs";
import { makeHarness } from "./orchestration-harness.mjs";
import { conversationState, takeSubmission, deliver, reconcile, mergedMessages } from "../client/state.ts";
const { MessageInbox } = await import("../server/message-inbox.ts");
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const { ParallelScheduler } = await import("../server/parallel-scheduler.ts");

async function until(condition) {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await delay(10);
  }
  assert.fail("condition timed out");
}
const agentId = "bot-main";
const request = (text) => ({ agentId, text, clientMessageId: randomUUID() });
const scope = { serverId: "mini", projectId: "proj-econtrol", projectName: "Sample" };

test("V3-07/08 simultaneous independent requests, duplicate RPC, follow-up bound once and long answer", async (t) => {
  const h = await makeHarness(t);
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  const a = request("查找重复响应"),
    b = request("检查丢失消息");
  await h.eventStore.memory.save({ scope: "global", content: "发布规则需确认" });
  h.botSession.state.pause = { id: "pause" };
  const [first, second, ask, retry] = await Promise.all([
    api.submit(a, scope),
    api.submit(b, scope),
    api.submit(request("发布规则是什么")),
    api.submit(a, scope),
  ]);
  assert.equal(first.messageId, retry.messageId);
  assert.ok(first.messageId.includes("_"));
  await assert.rejects(api.submit(a, { ...scope, projectId: "other" }), /编号/);
  await until(() => h.sessions.length === 2);
  await until(() => h.eventStore.getProjection().tasks.every((t) => t.status === "running"));
  assert.equal(h.sessions.filter((s) => s.config.modeId === "auto").length, 2);
  const messages = () => h.messages.list(agentId);
  // The local answer and the two launches are independent completions.
  await until(() => messages().some((m) => m.replyToMessageId === ask.messageId));
  assert.equal(messages().find((m) => m.replyToMessageId === ask.messageId)?.text, "发布规则需确认");
  const follow = { ...request("也查原因"), replyToMessageId: first.messageId };
  const d = await api.submit(follow);
  await api.submit(follow);
  const ambiguous = await api.submit(request("刚才那个继续修改"), scope);
  await until(() => api.attention(agentId).length === 1);
  const attention = api.attention(agentId)[0];
  assert.equal(attention.id, ambiguous.messageId);
  assert.equal(attention.choices.length, 2);
  await assert.rejects(api.clarify(agentId, attention.id, "foreign"));
  await api.clarify(agentId, attention.id);
  assert.equal(api.attention(agentId).length, 0);
  await assert.rejects(api.clarify(agentId, attention.id, attention.choices[0].taskId));
  const task = (id) => h.eventStore.getProjection().tasks.find((t) => t.sourceMessageId === id);
  const original = task(first.messageId);
  assert.notEqual(original.workerAgentId, task(second.messageId).workerAgentId);
  assert.equal(h.sentToWorkers.length, 0);
  await h.completeWorker(original.id, "答".repeat(3500));
  assert.equal(
    messages().find((m) => m.replyToMessageId === first.messageId && m.role === "bot")?.text.length,
    3500,
  );
  api.pump();
  await until(() => h.sentToWorkers.length === 1);
  assert.equal(h.sentToWorkers[0].agentId, original.workerAgentId);
  await until(() => h.eventStore.getTask(original.id).workerStatus === "running");
  await h.completeWorker(original.id, "follow answer");
  await h.completeWorker(task(second.messageId).id, "second answer");
  api.pump();
  assert.equal(h.sentToWorkers.length, 1);
  assert.equal(h.sentToBot.length, 0);
  assert.equal(h.sessions.length, 2);
  assert.equal(messages().find((m) => m.text === "follow answer").replyToMessageId, d.messageId);
  assert.equal(messages().find((m) => m.text === "second answer").replyToMessageId, second.messageId);
  assert.equal(h.eventStore.getTask(original.id).results.length, 2);
});

test("V3-09 real temporary directories, symlink and concurrent reservations", async (t) => {
  const h = await makeHarness(t);
  const root = join(h.dir, "Root"),
    alias = join(h.dir, "alias"),
    isolated = join(h.dir, "isolated");
  await mkdir(root);
  await mkdir(isolated);
  await symlink(root, alias, "dir");
  const records = [];
  const scheduler = new ParallelScheduler("mini", () => records);
  const record = (id, projectPath) => ({
    id,
    targetServerId: "mini",
    projectPath,
    workspaceMode: "directory",
    status: "queued",
  });
  const a = record("a", root),
    b = record("b", alias),
    c = record("c", isolated);
  records.push(a, b, c);
  assert.deepEqual(await Promise.all([a, b, c].map((t) => scheduler.reserve(t))), [true, false, true]);
  assert.match(scheduler.waitReason("b"),/目录/);
  a.status = "waiting_decision";
  a.workerAgentId = "x";
  scheduler.finishStarting(a.id);
  assert.equal(await scheduler.reserve(b), false);
  a.status = "completed";
  a.workerStatus = "idle";
  assert.equal(await scheduler.reserve(b), true);
  assert.equal(scheduler.waitReason("b"),undefined);
});

test("V3-12 subscription before ACK reconciles the client alias to one canonical bubble", async () => {
  const store = conversationState("mac", "local-v3");
  store.set({ draft: "hello" });
  const item = takeSubmission(store, false, undefined, { provider: "codex/test" });
  const message = { ...item.message, id: "canonical", clientMessageId: item.message.id };
  assert.equal(mergedMessages([], [message], store.get().outbox).length, 1);
  reconcile(store, [message]);
  await deliver(store, item, async () => ({ messageId: "canonical", message }));
  assert.deepEqual(store.get().outbox, []);
});

test("V3-07/09 three live workers overlap, fourth waits, independent data query unaffected", async (t) => {
  const roots = await makeHarness(t);
  const projects = Array.from({ length: 4 }, (_, i) => ({
    projectId: "project-" + i,
    projectDisplayName: "sample",
    projectKind: "git",
    projectRootPath: join(roots.dir, "repo-" + i),
  }));
  await Promise.all(projects.map((p) => mkdir(p.projectRootPath)));
  const h = await makeHarness(t, { projects });
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  const tasks = () => h.eventStore.getProjection().tasks;
  h.workerManager.scheduler = new ParallelScheduler("mini", tasks);
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  const accepted = await Promise.all(
    projects.map((p) =>
      api.submit(request("执行 " + p.projectId), {
        ...scope,
        projectId: p.projectId,
        projectPath: p.projectRootPath,
      }),
    ),
  );
  // Observe admission after all attempts finish, independently of the expected reason.
  await until(() => !api.active.size && tasks().length === 4 && tasks().filter((r) => r.status === "running").length === 3);
  assert.equal(h.sessions.length, 3);
  const active = tasks().filter((t) => t.status === "running");
  const waiting = tasks().find((t) => t.status === "queued");
  assert.match(h.workerManager.waitReason(waiting.id),/任务槽/);
  assert.equal(new Set(active.map((t) => t.workspaceId)).size, 3);
  for (const task of tasks()) {
    const index = projects.findIndex((p) => p.projectId === task.projectId);
    assert.equal(task.sourceMessageId, accepted[index].messageId);
  }
  await h.eventStore.memory.save({ scope: "global", content: "发布规则需确认" });
  const query = await api.submit(request("发布规则是什么"));
  await until(() => h.messages.list(agentId).some((m) => m.replyToMessageId === query.messageId));
  assert.equal(h.sessions.length, 3);
  await h.completeWorker(active[0].id, "done");
  await until(() => h.eventStore.getTask(waiting.id).status === "running");
  assert.equal(h.sessions.length, 4);
  await api.submit(request("只读审查，禁止修改"), scope);
  await until(() => h.messages.list(agentId).some((m) => m.text.includes("尚未确认能隔离")));
  assert.equal(tasks().length, 4);
});

test("V3-07 selection consumes an ambiguous request once and rechecks the local registration", async (t) => {
  const h = await makeHarness(t);
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  await api.submit(request("实施修复"), scope);
  const task = () => h.eventStore.getProjection().tasks[0];
  await until(() => task()?.status === "running");
  const job = await api.submit(request("刚才那个继续修改"));
  await until(() => api.attention(agentId).length === 1);
  assert.equal(await h.workerManager.registered({ ...task(), mandate: "different" }), false);
  await api.clarify(agentId, job.messageId, task().id);
  await assert.rejects(api.clarify(agentId, job.messageId, task().id));
  await h.completeWorker(task().id, "first");
  api.pump();
  await until(() => h.sentToWorkers.length === 1);
  assert.equal(h.sentToWorkers[0].agentId, task().workerAgentId);
  await until(() => task().workerStatus === "running");
});

test("V3-09 real temporary Git worktrees, plan quota and approval release", async (t) => {
  const { execFileSync } = await import("node:child_process");
  const h = await makeHarness(t);
  const root = join(h.dir, "Repo"),
    tree = join(h.dir, "worktree");
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "core.hooksPath=/dev/null", ...args],
      {
        cwd: h.dir,
        stdio: "pipe",
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      },
    );
  git("init", "-q", root);
  git("-C", root, "worktree", "add", "--orphan", "-q", "-b", "check", tree);
  const records = [];
  const make = (id, projectPath, group = "plan") => ({
    id,
    targetServerId: "mini",
    projectPath,
    workspaceMode: "directory",
    status: "running",
    orchestrationGroupId: group,
  });
  const a = make("a", root),
    b = make("b", tree),
    c = make("c", h.dir);
  const scheduler = new ParallelScheduler("mini", () => records);
  for (const item of [a, b]) {
    assert.equal(await scheduler.reserve(item), true);
    assert.equal(await scheduler.bind(item.id, item.projectPath), true);
    records.push(item);
    item.workerAgentId = item.id;
    scheduler.finishStarting(item.id);
  }
  assert.equal(await scheduler.reserve(c), false);
  a.status = "waiting_decision";
  assert.equal(await scheduler.reserve(c), true);
  assert.equal(await scheduler.reserve(make("alias", root, "other")), false);
  assert.equal(await scheduler.bind("c", tree), false);
  const { existsSync } = await import("node:fs");
  if (existsSync(join(h.dir, "repo")))
    assert.equal(await scheduler.reserve(make("case", join(h.dir, "repo"), "other")), false);
});

test("V3-11 the mode name alone cannot authorize automated work", async (t) => {
  const { restrictedWorkerMode } = await import("../server/worker-ownership.ts");
  const h = await makeHarness(t);
  const task = { modeCeiling: "auto", projectPath: h.dir };
  for (const capability of [
    {},
    { permissionTier: "dangerous" },
    { permissionTier: "safe", isUnattended: true },
  ]) {
    h.paseo.providers.listModes = async () => ({ modes: [{ id: "auto", ...capability }] });
    await assert.rejects(restrictedWorkerMode(h.paseo, task, "codex"), /核验/);
  }
  h.paseo.providers.listModes = async () => ({ modes: [{ id: "auto", permissionTier: "moderate" }] });
  assert.equal(await restrictedWorkerMode(h.paseo, task, "codex"), "auto");
  await assert.rejects(restrictedWorkerMode(h.paseo, task, "other"), /核验/);
});

test("V3-11 only a matching built-in catalog can supply a missing 0.22.4 tier", async () => {
  const { permittedMode } = await import("../server/restricted-mode.ts");
  const { getAgentProviderDefinition } = await import("@getpaseo/protocol/provider-manifest");
  const { permissionTier, ...mode } = getAgentProviderDefinition("codex").modes.find((m) => m.id === "auto");
  assert.equal(permissionTier, "moderate");
  const entry = { provider: "codex", enabled: true, source: "builtin", modes: [{ ...mode }] };
  const api = {
    providers: { listModes: async () => ({ modes: [mode] }), snapshot: async () => ({ entries: [entry] }) },
  };
  assert.equal(await permittedMode(api, "auto"), true);
  assert.equal(await permittedMode(api, "full-access"), false);
  entry.source = "custom";
  assert.equal(await permittedMode(api, "auto"), false);
  entry.source = "builtin";
  entry.modes[0].permissionTier = "dangerous";
  assert.equal(await permittedMode(api, "auto"), false);
  delete entry.modes[0].permissionTier;
  mode.description = "different";
  assert.equal(await permittedMode(api, "auto"), false);
});

test("V3-12 legacy receipt compatibility matches the canonical ACK and the early subscription on retries", async (t) => {
  const h = await makeHarness(t);
  const { DEFAULT_CORE_BOT_SETTINGS } = await import("../shared/settings.ts");
  assert.equal("parallelInput" in DEFAULT_CORE_BOT_SETTINGS, false);
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  await h.messages.attachHistory(agentId, []);
  const store = conversationState("mac", randomUUID());
  store.set({ draft: "native" });
  const item = takeSubmission(store, false, undefined, { provider: "codex/test" });
  const send = () =>
    h.messages.send(h.paseo, agentId, item.message.text, undefined, { clientMessageId: item.message.id });
  const ack = await send(),
    snapshot = h.messages.list(agentId);
  assert.equal(snapshot[0].clientMessageId, item.message.id);
  assert.equal(ack.messageId, snapshot[0].id);
  assert.notEqual(ack.messageId, item.message.id);
  assert.equal(mergedMessages([], snapshot, store.get().outbox).length, 1);
  reconcile(store, snapshot);
  await deliver(store, item, send);
  assert.deepEqual(store.get().outbox, []);
  assert.equal((await send()).message.id, ack.messageId);
  assert.equal(h.sentToBot.length, 1);
});
test("V3-07/11 explicitly read-only requests cannot start a project writer", async (t) => {
  const h = await makeHarness(t);
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  for (const text of [
    "请仅分析原因",
    "不改代码，排查一下",
    "禁止任何修改",
    "do not write to the project",
    "read only review",
  ]) {
    const ack = await api.submit(request(text), scope);
    await until(() => !api.active.size);
    assert.match(h.messages.list(agentId).find((m) => m.replyToMessageId === ack.messageId).text, /隔离/);
  }
  assert.equal(h.sessions.length, 0);
});

test("V3-09 a removed workspace cannot block healthy directories or give up its compute slot", async (t) => {
  const h = await makeHarness(t);
  const gone = {
    id: "gone",
    projectPath: join(h.dir, "missing"),
    workspaceMode: "directory",
    workerAgentId: "x",
    workerStatus: "unverified",
    status: "running",
    targetServerId: "mini",
  };
  const scheduler = new ParallelScheduler("mini", () => [gone]);
  for (let i = 0; i < 3; i++) {
    const projectPath = join(h.dir, "live-" + i);
    await mkdir(projectPath);
    assert.equal(await scheduler.reserve({ ...gone, id: "new-" + i, projectPath }), i < 2);
  }
  await assert.rejects(scheduler.reserve({ ...gone, id: "same" }));
});

test("V3-07/11 an earlier waiting follow-up cannot block status and stop", async (t) => {
  const h = await makeHarness(t);
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  const first = await api.submit(request("修复问题"), scope);
  await until(() => !api.active.size);
  const task = h.eventStore.getProjection().tasks[0];
  const submit = (text) => api.submit({ ...request(text), replyToMessageId: first.messageId });
  const follow = await submit("补充定位");
  await until(() => !api.active.size);
  assert.match(api.waitReason(agentId,follow.messageId),/原轮/);
  const status = await submit("进度");
  await until(() => !api.active.size);
  const response = (sent) =>
    h.messages.list(agentId).find((m) => m.replyToMessageId === sent.messageId && m.role === "bot");
  assert.match(response(status).text, /运行/);
  const worker = h.workerAgents.get(task.workerAgentId);
  interceptStop(t, async id => {
    assert.equal(id,task.workerAgentId);
    worker.status = "idle";
    await h.workerManager.handleWorkerCanceled(task.id,task.turnId);
  });
  const stop = await submit("停止");
  await until(() => !api.active.size);
  assert.match(response(stop).text, /停止请求/);
  api.pump();
  await until(() => !api.active.size);
  assert.match(response(follow).text, /已停止/);
  assert.equal(h.sentToWorkers.length, 0);
});
test("V3-07 a transient worker lock leaves the follow-up queued with its original id", async (t) => {
  const h = await makeHarness(t);
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  const api = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
  t.after(() => api.dispose());
  const first = await api.submit(request("确认错误"), scope);
  await until(() => !api.active.size);
  const task = h.eventStore.getProjection().tasks[0];
  await h.completeWorker(task.id, "result");
  h.workerManager.operating.add(task.id);
  const follow = await api.submit({ ...request("补充条件"), replyToMessageId: first.messageId });
  await until(() => !api.active.size);
  assert.equal(h.messages.local(agentId, follow.messageId).delivery, "queued");
  h.workerManager.operating.delete(task.id);
  api.pump();
  await until(() => !api.active.size);
  assert.equal(h.sentToWorkers.length, 1);
  assert.equal(h.eventStore.getTask(task.id).runSourceMessageId, follow.messageId);
});

test("RC2 receipted is distinct from waiting and a recheck keeps the last verified reason", async (t) => {
  const h = await makeHarness(t);
  const active = {
    id: "running",
    status: "running",
    targetServerId: "mini",
    projectPath: h.dir,
    workspaceMode: "directory",
    workerAgentId: "a",
  };
  const queued = { ...active, id: "next", status: "queued", workerAgentId: undefined };
  const scheduler = new ParallelScheduler("mini", () => [active, queued]);
  const original = scheduler.lease.bind(scheduler);
  let gate = Promise.withResolvers(),
    enter = Promise.withResolvers();
  scheduler.lease = async (...args) => {
    if (args[0].id === queued.id) {
      enter.resolve();
      await gate.promise;
    }
    return original(...args);
  };
  const first = scheduler.reserve(queued);
  await enter.promise;
  assert.equal(scheduler.waitReason(queued.id), undefined);
  gate.resolve();
  assert.equal(await first, false);
  assert.match(scheduler.waitReason(queued.id), /目录/);
  gate = Promise.withResolvers();
  enter = Promise.withResolvers();
  const again = scheduler.reserve(queued);
  await enter.promise;
  try {
    assert.match(scheduler.waitReason(queued.id), /目录/);
  } finally {
    gate.resolve();
    await again;
  }
  active.status = "completed";
  active.workerStatus = "idle";
  assert.equal(await scheduler.reserve(queued), true);
  assert.equal(scheduler.waitReason(queued.id), undefined);
});
