import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Match the extensionless relative imports resolved by Paseo's plugin bundler.
registerHooks({
  resolve(id, context, next) {
    return next(
      /^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts")
        ? id + ".ts"
        : id,
      context,
    );
  },
});
const { MessageChannel } = await import("../server/message-channel.ts");
const { BotSessionManager } = await import("../server/bot-session.ts");
const { DecisionRouter } = await import("../server/decision-router.ts");
const { CoreBotEventStore } = await import("../server/event-store.ts");
const {
  conversationState,
  decisionState,
  submitChoice,
  deliver,
  takeSubmission,
  shouldSubmit,
  reconcile,
  mergedMessages,
  shouldFollow,
  shouldAnimate,
  visibleUnread,
  isValidTarget,
  quoteOf,
  openIfNeeded,
} = await import("../client/state.ts");
const { ChatMessageSchema } = await import("../shared/contracts.ts");

async function local(t) {
  const dir = await mkdtemp(join(tmpdir(), "core-bot-regression-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sends = [],
    entries = [],
    items = [];
  const messages = new MessageChannel(dir, () => {});
  const ref = {
    send: async (text, { messageId: id }) => {
      sends.push({ text, id });
      items.push({ text, id });
    },
    queue: { list: async () => ({ items }) },
    timeline: { refetch: async () => ({ entries }) },
  };
  const paseo = { agents: { ref: () => ref } };
  return { dir, messages, ref, paseo, sends, entries, items };
}

test("Enter consumes one draft synchronously, Shift, repeated and composing keys never submit", () => {
  const store = conversationState("mac", "enter");
  store.set({ draft: "你好" });
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { shiftKey: true }]) {
    assert.equal(shouldSubmit({ key: "Enter", ...flags }), false);
  }
  assert.equal(shouldSubmit({ key: "Enter" }), true);
  const first = takeSubmission(store, false);
  assert.equal(first.message.text, "你好");
  assert.equal(store.get().draft, "");
  assert.equal(takeSubmission(store, false), undefined);
  assert.equal(store.get().outbox.length, 1);
});
test("RPC failure, retry and late ACK leave newer input and quote untouched", async () => {
  const s = conversationState("mac", "failure");
  s.set({ draft: "旧内容" });
  const o = takeSubmission(s, false);
  await deliver(s, o, async () => {
    s.set({ draft: "下一句" });
    throw Error("offline");
  });
  const failed = s.get().outbox[0];
  assert.equal(failed.status, "failed");
  assert.equal(s.get().draft, "下一句");
  let calls = 0;
  const retry = () =>
    deliver(s, failed, async () => {
      calls++;
      return { messageId: o.message.id };
    });
  await Promise.all([retry(), retry()]);
  assert.equal(calls, 1);
  assert.equal(s.get().draft, "下一句");
  const live = [{ ...o.message, delivery: "processing" }];
  assert.deepEqual(mergedMessages([o.message], live, s.get().outbox), live);
  reconcile(s, live);
  assert.equal(s.get().outbox.length, 0);
});
test("live subscription before RPC ACK cannot recreate an optimistic bubble", async () => {
  const s = conversationState("mac", "push-first");
  s.set({ draft: "one" });
  const o = takeSubmission(s, false);
  await deliver(s, o, async () => {
    reconcile(s, [o.message]);
    s.set({ draft: "two" });
    return { messageId: o.message.id };
  });
  assert.equal(s.get().draft, "two");
  assert.equal(s.get().outbox.length, 0);
});
test("five active opens, leave/return and a host switch isolate target, position and draft", () => {
  const s = conversationState("mac", "a");
  s.set({ draft: "draft", target: { serverId: "self", projectId: "p", label: "项目" } });
  s.scroll.y = 143;
  s.scroll.follow = false;
  for (let i = 0; i < 5; i++) openIfNeeded("core-bot", () => assert.fail("remounted"));
  for (const other of [conversationState("mac", "b"), conversationState("win", "a")]) {
    assert.equal(other.get().draft, "");
    assert.equal(other.get().target.projectId, undefined);
    other.set({ draft: "other" });
  }
  const restored = conversationState("mac", "a");
  assert.equal(restored.get().draft, "draft");
  assert.equal(restored.scroll.y, 143);
  assert.equal(restored.get().target.projectId, "p");
  assert.equal(
    isValidTarget({ hosts: [{ serverId: "self", status: "online" }], projects: [] }, s.get().target),
    false,
  );
  assert.equal(takeSubmission(s, true), undefined);
  assert.equal(s.get().draft, "draft");
});
test("scroll-up freezes follow mode, unread counts bot only, history and reduced motion never animate", () => {
  assert.equal(shouldFollow(true, 700, 400, 300), false);
  assert.equal(shouldFollow(false, 400, 400, 480), false);
  assert.equal(shouldFollow(false, 400, 880, 0), true);
  assert.equal(
    visibleUnread(
      [
        { role: "user", createdAt: "2" },
        { role: "bot", createdAt: "3" },
        { role: "bot", createdAt: "1" },
      ],
      "1",
    ),
    1,
  );
  assert.equal(shouldAnimate(true, false), false);
  assert.equal(shouldAnimate(false, true), false);
  assert.equal(shouldAnimate(false, false), true);
});
test("quote whole message or selection, cancel, forward snapshot to model, retain original link after recall", async (t) => {
  const { paseo, messages, sends } = await local(t);
  const bot = await messages.publish("a", "湖蓝与薄荷绿");
  const s = conversationState("mac", "quote");
  s.set({ quote: quoteOf(bot) });
  assert.equal(s.get().quote.quotedText, bot.text);
  s.set({ quote: undefined });
  assert.equal(s.get().quote, undefined);
  s.set({ quote: quoteOf(bot, "薄荷绿"), draft: "这是什么颜色？" });
  const o = takeSubmission(s, false);
  assert.equal(s.get().quote, undefined);
  await messages.send(paseo, "a", o.message.text, undefined, {
    ...o.message,
    clientMessageId: o.message.id,
  });
  assert.match(sends[0].text, /薄荷绿/);
  await messages.manage("a", bot.id, "编辑");
  await messages.manage("a", bot.id);
  const sent = messages.list("a")[0];
  assert.equal(sent.replyToMessageId, bot.id);
  assert.equal(sent.quotedText, "薄荷绿");
  assert.equal(quoteOf(sent).quotedRole, "user");
  await assert.rejects(messages.send(paseo, "a", "再次引用", undefined, quoteOf(bot)), /撤回/);
  assert.ok(
    ChatMessageSchema.safeParse({ id: "legacy", text: "old", createdAt: "2026", role: "bot" }).success,
  );
});
test("three sends, duplicate retries, a worker turn and two prompts in a single provider turn", async (t) => {
  const { messages, paseo, sends, entries, dir } = await local(t);
  const send = (id) => messages.send(paseo, "a", id, undefined, { clientMessageId: id });
  await Promise.all(["u1", "u2", "u3", "u1"].map(send));
  assert.equal(sends.length, 3);
  assert.deepEqual(
    messages.list("a").map((m) => m.delivery),
    ["queued", "queued", "queued"],
  );
  async function begin(key, ...ids) {
    messages.begin("a", key);
    for (const id of ids)
      entries.push({ turnId: key, item: { type: "user_message", clientMessageId: id, text: id } });
    await messages.linkTurn(paseo, "a", key);
  }
  await begin("report", "worker");
  const report = await messages.publish("a", "进度", "task");
  assert.equal(report.replyToMessageId, undefined);
  await messages.finish(paseo, "a", "report", { kind: "completed" });
  await begin("t1", "u1");
  assert.deepEqual(
    messages
      .list("a")
      .slice(0, 3)
      .map((m) => m.delivery),
    ["processing", "queued", "queued"],
  );
  assert.equal((await messages.publish("a", "一")).replyToMessageId, "u1");
  await messages.finish(paseo, "a", "t1", { kind: "completed" });
  await begin("t2", "u2", "u3");
  assert.equal((await messages.publish("a", "二")).replyToMessageId, "u2");
  assert.equal(messages.awaitingReply("a"), true);
  assert.equal((await messages.publish("a", "三")).replyToMessageId, "u3");
  assert.equal(messages.awaitingReply("a"), false);
  await messages.finish(paseo, "a", "t2", { kind: "completed" });
  const reopened = new MessageChannel(dir, () => {});
  await reopened.send(paseo, "a", "u2", undefined, { clientMessageId: "u2" });
  assert.equal(sends.length, 3);
  assert.deepEqual(
    reopened
      .list("a")
      .slice(0, 3)
      .map((m) => m.delivery),
    ["answered", "answered", "answered"],
  );
  await assert.rejects(
    reopened.send(paseo, "a", "changed", undefined, { clientMessageId: "u2" }),
    /编号/,
  );
});
test("explicit reply IDs can reverse the order within a batch and cannot escape this turn", async (t) => {
  const { messages, paseo, entries } = await local(t);
  for (const id of ["x", "y"]) {
    await messages.send(paseo, "a", id, undefined, { clientMessageId: id });
    entries.push({ turnId: "t", item: { type: "user_message", messageId: id, text: id } });
  }
  messages.begin("a", "t");
  await messages.linkTurn(paseo, "a", "t");
  assert.equal((await messages.publish("a", "first", undefined, "y")).replyToMessageId, "y");
  assert.equal((await messages.publish("a", "second", undefined, "foreign")).replyToMessageId, "x");
});
test("workspace removal leaves read-only history, a stale agent can never submit", async (t) => {
  const { dir, paseo, ref, messages, sends } = await local(t);
  const agent = {
    id: "old",
    workspaceId: "w",
    background: true,
    metadata: { "coreBot.role": "main" },
    createdAt: "2025",
    cwd: dir,
  };
  const w = {
    id: "w",
    name: "Core Bot Workspace",
    background: true,
    workspaceDirectory: dir,
    projectId: "p",
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": "old" },
  };
  let valid = true;
  paseo.workspaces = {
    list: async () => ({ entries: [w], pageInfo: {} }),
    ref: () => ({ id: "w", refresh: async () => (valid ? w : null) }),
  };
  paseo.projects = { list: async () => ({ projects: [{ projectId: "p", projectRootPath: dir }] }) };
  paseo.agents.list = async () => ({
    entries: [agent, { ...agent, id: "new", createdAt: "2026-01-01" }].map((agent) => ({ agent })),
    pageInfo: {},
  });
  ref.refresh = async () => ({ agent });
  const manager = new BotSessionManager({
    messages,
    paseo,
    eventStore: { getBotWorkspacePath: () => dir },
  });
  await messages.publish("old", "first");
  await messages.publish("old", "latest");
  await manager.ensureMainSession({});
  await manager.assertSendable("old");
  await assert.rejects(manager.assertSendable("new"));
  const sessions = await manager.sessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, "old");
  assert.equal(sessions[0].preview, "latest");
  valid = false;
  await assert.rejects(
    messages.send(paseo, "old", "blocked", undefined, {}, () => manager.assertSendable("old")),
  );
  assert.ok(manager.getState().initError);
  valid = true;
  await assert.rejects(manager.assertSendable("old"));
  assert.equal(messages.list("old").length, 2);
  assert.equal(sends.length, 0);
});
test("two mounted decision consumers share a synchronous lock, failure unlocks without losing custom text", async () => {
  const a = decisionState("d"),
    b = decisionState("d");
  a.set({ note: "保留草稿", editing: true });
  let fail;
  const one = submitChoice(
    a,
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  assert.ok(b.get().busy);
  await submitChoice(b, () => assert.fail("duplicate"));
  fail(Error("offline"));
  await one;
  assert.equal(b.get().busy, false);
  assert.equal(b.get().note, "保留草稿");
  await submitChoice(b, async () => ({
    ok: true,
    decision: { status: "resolved", resolution: { customText: "保留草稿" } },
  }));
  assert.equal(a.get().result.resolution.customText, "保留草稿");
});
async function mockWorker(store, targetServerId, workerAgentId) {
  const now = new Date().toISOString();
  await store.createTask({
    id: "test-task",workspaceId:"ws",botAgentId:"main",
    targetServerId,
    workerAgentId,
    originServerId: "origin",
    status: "running",
    steps: [],
    createdAt: now,
    updatedAt: now,
  });
  return async () => ({
    agent: { id: workerAgentId,provider:"codex",currentModeId:"auto",workspaceId:"ws",labels:{"paseo.parent-agent-id":"main","paseo.parent-server-id":"origin"},
      pendingPermissions:[{id:"simulated-only"}],metadata: { "coreBot.role": "worker", "coreBot.taskId": "test-task" } },
  });
}

async function decisions(t, send, followupWorker, sourceType) {
  const { dir } = await local(t);
  const eventStore = new CoreBotEventStore({ dataDir: dir, botWorkspacePath: dir, serverId: "origin" });
  await eventStore.init();
  t.after(() => eventStore.dispose());
  const refresh = await mockWorker(eventStore, "mock", "receiver");
  if (followupWorker) await eventStore.updateTask("test-task", { status: "completed", summary: "原轮" });
  const router = new DecisionRouter({
    followupWorker,
    eventStore,
    hostRegistry: {
      getSelf: () => ({ serverId: "origin" }),
      getClient: async () => ({providers:{listModes:async()=>({modes:[{id:"auto"}]})},hosts:{list:async()=>({self:{serverId:"mock"}})}, agents: { ref: () => ({ send, refresh }) } }),
    },
    botSession: { getState: () => ({agentId:"main"}),paseo:{agents:{ref:id=>({timeline:{append:async()=>{}},refresh:async()=>({agent:{id,currentModeId:"auto",provider:"codex"}})})}} },
    getSettings: () => ({}),
  });
  const d = await router.createQuestionDecision({
    taskId: "test-task",
    sourceType,
    title: "布局",
    options: [
      { id: "list", label: "列表" },
      { id: "table", label: "表格" },
    ],
    targetServerId: "mock",
    workerAgentId: "receiver",
  });
  return {
    eventStore,
    resolve: (optionId, customText) =>
      router.resolveDecision({ decisionId: d.id, optionId, customText }),
  };
}
for (let round = 1; round <= 3; round++)
  test(
    "decision race " +
      round +
      " delivers only one result, including identical retry and conflicting replay",
    async (t) => {
      let release;
      const calls = [];
      const { resolve, eventStore } = await decisions(t, async (text) => {
        calls.push(text);
        await new Promise((r) => (release = r));
      });
      const first = resolve("list"),
        same = resolve("list");
      const conflict = await resolve("table");
      assert.equal(conflict.ok, false);
      assert.match(conflict.error, /正在提交/);
      await new Promise((r) => setImmediate(r));
      release();
      assert.ok((await first).ok);
      assert.ok((await same).ok);
      assert.equal((await resolve("list")).ok, true);
      const stale = await resolve("table");
      assert.equal(stale.ok, false);
      assert.match(stale.error, /已处理/);
      assert.equal(stale.decision.resolution.optionId, "list");
      assert.equal(calls.length, 1);
      await eventStore.mergeAll();
      assert.equal(eventStore.getProjection().totalEvents, 5); // task, card, wait, resolve, resume
    },
  );
test("decision delivery retry after transport and journal errors never double-sends a receipt", async (t) => {
  let calls = 0;
  const { resolve, eventStore } = await decisions(t, async () => {
    if (++calls === 1) throw Error("offline");
  });
  assert.equal((await resolve("list", "custom")).ok, false);
  assert.equal(calls, 0);
  assert.equal((await resolve("list")).ok, false);
  t.mock.method(
    eventStore,
    "resolveDecision",
    async () => {
      throw Error("disk full");
    },
    { times: 1 },
  );
  await assert.rejects(resolve("list"), /disk full/);
  assert.equal((await resolve("table")).ok, false);
  assert.ok((await resolve("list")).ok);
  assert.equal(calls, 2);
});
test("a lost daemon ACK with a visible queue item cannot enqueue a duplicate", async (t) => {
  const { ref, messages, sends, paseo } = await local(t);
  const original = ref.send;
  ref.send = async (...args) => {
    await original(...args);
    throw Error("connection closed after acceptance");
  };
  for (let i = 0; i < 2; i++) {
    const result = await messages.send(paseo, "a", "hello", undefined, { clientMessageId: "unique" });
    assert.equal(result.message.delivery, "queued");
  }
  assert.equal(sends.length, 1);
  assert.equal(messages.list("a").length, 1);
});
test("a late timeline event still links the correct prompt before the reply is published", async (t) => {
  const { ref, messages, sends, paseo } = await local(t);
  await messages.send(paseo, "a", "hello", undefined, { clientMessageId: "late" });
  let reads = 0;
  ref.timeline.refetch = async () => ({
    entries: ++reads < 2 ? [] : [{ turnId: "t", item: { type: "user_message", text: sends[0].text } }],
  });
  messages.begin("a", "t");
  const linking = messages.linkTurn(paseo, "a", "t");
  const reply = await messages.publish("a", "world");
  await linking;
  assert.equal(reply.replyToMessageId, "late");
});

test("history and sidebar previews strip formatting, collapse lines and keep emoji intact", async () => {
  const { messagePreview } = await import("../shared/preview.ts");
  assert.equal(messagePreview("**星空笔记**\n- [第一项](https://example.test/)"), "星空笔记 第一项");
  assert.equal(messagePreview("星🌙空白", 3), "星🌙…");
});

test("simulated permission.after racing custom denial preserves the same refusal on retry", async (t) => {
  const { dir } = await local(t);
  const store = new CoreBotEventStore({ dataDir: dir, botWorkspacePath: dir, serverId: "origin" });
  await store.init();
  t.after(() => store.dispose());
  const calls = [];
  const request = {
    targetServerId: "fake",
    workerAgentId: "worker",
    permissionRequestId: "simulated-only",
  };
  const respondToPermission = async ({ response }) => {
    calls.push(response);
    await router.markPermissionResolvedExternally({ ...request, resolution: response });
  };
  const refresh = await mockWorker(store, "fake", "worker");
  const router = new DecisionRouter({
    eventStore: store,
    hostRegistry: {
      getSelf: () => ({ serverId: "origin" }),
      getClient: async () => ({providers:{listModes:async()=>({modes:[{id:"auto"}]})},hosts:{list:async()=>({self:{serverId:"fake"}})}, agents: { ref: () => ({ refresh, respondToPermission }) } }),
    },
    botSession: { getState: () => ({agentId:"main"}),paseo:{agents:{ref:id=>({timeline:{append:async()=>{}},refresh:async()=>({agent:{id,currentModeId:"auto",provider:"codex"}})})}} },
  });
  const now = new Date().toISOString();
  await store.createDecision({
    ...request,
    taskId: "test-task",
    sourceType: "permission",
    status: "pending",
    allowCustomReply: true,
    options: [{ id: "deny", label: "拒绝", behavior: "deny" }],
    id: "d",
    createdAt: now,
    updatedAt: now,
  });
  for (let i = 0; i < 2; i++)
    assert.equal((await router.resolveDecision({ decisionId: "d", customText: "暂停" })).ok, true);
  assert.deepEqual(calls, [{ behavior: "deny", message: "暂停" }]);
});

test("a single main thread searches, pages and quotes legacy messages without editing their source", async (t) => {
  const { paseo, messages, sends } = await local(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const old = await messages.publish("previous", "第一条 旧内容");
  const recalled = await messages.publish("previous", "撤回内容");
  await messages.manage("previous", recalled.id);
  await messages.publish("manual", "手动会话记录");
  await messages.attachHistory("main", ["previous", "main", "previous"]);
  // Merged history breaks timestamp ties by ID, independently of insertion order.
  t.mock.timers.tick(1);
  await messages.send(
    paseo,
    "main",
    "后续",
    { projectName: "Project X" },
    { replyToMessageId: old.id, quotedText: "旧内容" },
  );
  assert.equal(messages.search("main", "旧内容")[0].id, old.id);
  assert.equal(messages.search("main", "project x")[0].preview, "后续");
  assert.equal(messages.search("main", "撤回").length, 0);
  assert.equal(messages.search("main", "手动").length, 0);
  const recent = messages.page("main", undefined, 1);
  assert.equal(recent.hasEarlierMessages, true);
  assert.equal(messages.page("main", recent.messages[0].id, 1).messages[0].id, old.id);
  assert.equal(recent.messages[0].replyToMessageId, old.id);
  assert.equal(sends.length, 1);
  await assert.rejects(messages.manage("main", old.id, "覆盖"));
  assert.equal(messages.list("previous")[0].text, "第一条 旧内容");
  await messages.attachHistory("other", ["other"]);
  assert.equal(messages.search("other", "旧内容").length, 0);
});

test("project groups keep same-named remote projects and legacy paths separate", async () => {
  const { groupWorkers } = await import("../client/state.ts");
  const task = { projectName: "同名", projectId: "project", targetServerId: "local" };
  const rows = [
    task,
    { ...task, targetServerId: "remote" },
    task,
    { ...task, projectId: undefined, projectPath: "/a" },
    { ...task, projectId: undefined, projectPath: "/b" },
  ];
  assert.deepEqual(
    groupWorkers(rows).map(([, group]) => group.length),
    [2, 1, 1, 1],
  );
});

test("a synced journal shares memory but cannot transfer ownership or reassign a worker", async (t) => {
  const { dir } = await local(t);
  const make = async (serverId) => {
    const store = new CoreBotEventStore({ dataDir: dir, botWorkspacePath: dir, serverId });
    await store.init();
    t.after(() => store.dispose());
    return store;
  };
  const mac = await make("mac");
  const win = await make("win");
  const now = new Date().toISOString();
  await mac.createTask({
    id: "mine",
    originServerId: "mac",
    targetServerId: "win",
    steps: [],
    status: "queued",
    createdAt: now,
    updatedAt: now,
  });
  await win.createTask({
    id: "theirs",
    originServerId: "mac",
    targetServerId: "mac",
    steps: [],
    status: "running",
    createdAt: now,
    updatedAt: now,
  });
  await win.appendEvent("task.updated", {
    taskId: "mine",
    patch: { workerAgentId: "manual", status: "running" },
  });
  await win.createDecision({
    id: "theirs",
    originServerId: "mac",
    options: [],
    createdAt: now,
    updatedAt: now,
  });
  await win.addMemory({ id: "shared", createdAt: now, content: "memory" });
  const merged = await mac.mergeAll();
  assert.equal(merged.tasks.length, 2);
  assert.equal(mac.getProjection().memories.length, 1);
  assert.deepEqual(
    mac.getProjection().tasks.map((t) => t.id),
    ["mine"],
  );
  assert.equal(mac.getTask("mine").workerAgentId, undefined);
  assert.equal(mac.getTask("theirs"), undefined);
  assert.equal(mac.getDecision("theirs"), undefined);
  assert.equal(win.getTask("mine"), undefined);
});

test("replying in a native draft retains the exact draft and rejects a forged, ambiguous or missing quote", async () => {
  const { quotedPrompt, quotedDraft, nativeBody } = await import("../shared/native-message.ts");
  for (const role of ["user", "bot"]) {
    const original = { id: "message-12345678", role, text: "第一行\n\n第二行\n末行" };
    const quote = quoteOf(original, "第一行\n\n第二行");
    const prefix = quotedPrompt(quote);
    const draft = "还有问题\n第二行 ";
    assert.equal(quotedDraft(prefix, [original]).draft, "");
    assert.deepEqual(quotedDraft(prefix + draft, [original]), { quote, draft });
    assert.deepEqual(nativeBody(prefix + draft, [original]), { ...quote, text: draft.trim() });
    for (const history of [
      [],
      [{ ...original, text: "已编辑" }],
      [original, { ...original, id: "other-12345678" }],
    ]) {
      assert.deepEqual(nativeBody(prefix + draft, history), { text: prefix + draft });
    }
    assert.equal(nativeBody(prefix, [original]).text, prefix);
    const altered = (prefix + draft).replace("第二行", "改写");
    assert.deepEqual(nativeBody(altered, [original]), { text: altered });
  }
});

test("a native user prompt and a steer share the selected project and bind to separate replies", async (t) => {
  const { messages, entries, paseo, sends, dir } = await local(t);
  const { quotedPrompt } = await import("../shared/native-message.ts");
  const source = await messages.publish("main", "历史原文");
  const scope = { serverId: "win", hostLabel: "Windows", projectId: "p", projectName: "econtrol" };
  const quoted = quotedPrompt(quoteOf(source, "原文"));
  const append = (n, text) => {
    const id = "msg_1798168322496_step" + n;
    entries.push({
      timestamp: Date.now() + n,
      turnId: "t",
      item: { type: "user_message", messageId: id, text },
    });
    return id;
  };
  messages.enableNativeInput("main");
  messages.begin("main", "t", scope);
  const first = append(1, quoted + "接着说");
  await messages.linkTurn(paseo, "main", "t");
  const user = messages.list("main").at(-1);
  assert.equal(user.text, "接着说");
  assert.equal(user.replyToMessageId, source.id);
  assert.equal(user.quotedText, "原文");
  assert.equal(user.target, "Windows / econtrol");
  assert.equal(messages.scopeFor("main", first).projectId, "p");
  assert.equal((await messages.publish("main", "答一")).replyToMessageId, first);
  const second = append(2, "追问");
  await Promise.all([1, 2, 3].map(() => messages.onNativePrompt(paseo, "main", second)));
  assert.equal(messages.awaitingReply("main"), true);
  assert.equal(messages.list("main").filter((m) => m.id === second).length, 1);
  assert.equal((await messages.publish("main", "答二")).replyToMessageId, second);
  await messages.finish(paseo, "main", "t", { kind: "completed" });
  assert.equal(messages.scopeFor("main"), undefined);
  const reloaded = new MessageChannel(dir, () => {});
  await reloaded.load("main");
  assert.deepEqual(reloaded.scopeFor("main", second), scope);
  assert.equal(reloaded.list("main").length, 5);
  assert.equal(sends.length, 0);
});

test("image-only native prompts remain attributable without copying attachments to history", async (t) => {
  const { messages, entries, paseo, sends } = await local(t);
  const id = "msg_1798168322496_photo";
  messages.enableNativeInput("main");
  messages.begin("main", "image");
  entries.push({
    timestamp: Date.now(),
    turnId: "image",
    item: { type: "user_message", clientMessageId: id, text: "", images: [{ data: "sensitive" }] },
  });
  await messages.linkTurn(paseo, "main", "image");
  assert.equal(messages.list("main")[0].text, "[图片 × 1]");
  assert.equal(JSON.stringify(messages.list("main")).includes("sensitive"), false);
  assert.equal((await messages.publish("main", "收到")).replyToMessageId, id);
  assert.equal(sends.length, 0);
});

test("Paseo's slash command keeps the originating agent separate and preserves Core Bot's unfinished draft", async () => {
  const { sendFromPaseo } = await import("../client/native-command.ts");
  const { getBootstrapRpc, sendMessageRpc } = await import("../shared/contracts.ts");
  const store = conversationState("mini", "slash");
  const quote = { replyToMessageId: "q", quotedRole: "bot", quotedText: "引用" };
  const target = { label: "remote", serverId: "other" };
  store.set({ draft: "下个问题", quote, target });
  const opened = [],
    requests = [];
  const input = {
    args: " 这是听写的消息 ",
    agent: { id: "regular", hostId: "mini" },
    openScreen: (screen) => opened.push(screen),
    rpc: async (contract, data) => {
      if (contract === getBootstrapRpc) return { selfServerId: "mini", botAgentId: "slash" };
      assert.equal(contract, sendMessageRpc);
      requests.push(data);
      return { messageId: data.clientMessageId };
    },
  };
  await sendFromPaseo(input);
  assert.equal(requests.length, 1);
  const { clientMessageId, ...body } = requests[0];
  assert.ok(clientMessageId);
  assert.deepEqual(body, { agentId: "slash", text: "这是听写的消息" });
  assert.equal(store.get().draft, "下个问题");
  assert.equal(store.get().quote, quote);
  assert.equal(store.get().target, target);
  assert.equal(store.get().outbox[0].status, "accepted");
  await sendFromPaseo({ ...input, args: "" });
  assert.equal(requests.length, 1);
  assert.deepEqual(opened, [{ screenId: "core-bot" }, { screenId: "core-bot" }]);
  await sendFromPaseo({
    ...input,
    args: "第二句",
    rpc: (contract, data) => {
      if (contract === sendMessageRpc) throw new Error("offline");
      return input.rpc(contract, data);
    },
  });
  assert.equal(store.get().outbox[1].status, "failed");
  assert.equal(store.get().draft, "下个问题");
});

test("an invalid native destination restores only the originating empty composer", async () => {
  const { sendFromPaseo } = await import("../client/native-command.ts");
  const draft = {
    prompt: "",
    setPrompt(text) {
      this.prompt = text;
    },
  };
  const command = {
    args: "听写原文",
    agent: { id: "source", hostId: "mini" },
    composers({ agentId }) {
      assert.equal(agentId, "source");
      return [draft];
    },
    rpc: async () => ({ selfServerId: "mini", botAgentId: "a", botInitError: "只读" }),
    openScreen: () => assert.fail("should not open"),
  };
  await assert.rejects(sendFromPaseo(command), /只读/);
  assert.equal(draft.prompt, "/corebot 听写原文");
  draft.prompt = "新草稿";
  await assert.rejects(sendFromPaseo(command), /只读/);
  assert.equal(draft.prompt, "新草稿");
});

test("native sends bind exactly once to the live primary turn, without replaying worker reports or history", async (t) => {
  const { messages, entries, paseo, sends } = await local(t);
  const id = "msg_1798168322496_81a8e1sjh";
  for (const [clientMessageId, text, turnId] of [
    ["msg_1798168322496_old", "旧消息", "old"],
    ["msg_1798168322496_worker", "[Worker 汇报] 私有状态", "live"],
    ["msg_1798168322496_internal", "[Core Bot 消息 abc]\n信封", "live"],
    ["unknown", "内部通知", "live"],
    [id, "原生听写内容", "live"],
  ])
    entries.push({
      timestamp: new Date(),
      turnId,
      item: { type: "user_message", clientMessageId, text },
    });
  messages.begin("main", "live");
  await messages.linkTurn(paseo, "main", "live");
  assert.deepEqual(messages.list("main"), []);
  messages.enableNativeInput("main");
  await messages.recover(paseo, "main");
  assert.deepEqual(messages.list("main"), []);
  await Promise.all([
    messages.linkTurn(paseo, "main", "live"),
    messages.linkTurn(paseo, "main", "live"),
  ]);
  assert.deepEqual(
    messages.list("main").map((m) => [m.text, m.delivery]),
    [["原生听写内容", "processing"]],
  );
  const reply = await messages.publish("main", "确认");
  assert.equal(reply.replyToMessageId, id);
  await messages.finish(paseo, "main", "live", { kind: "completed" });
  assert.equal(messages.list("main").length, 2);
  assert.equal(messages.list("main")[0].delivery, "answered");
  assert.equal(sends.length, 0);
});

test("event files merge in the background without opening a panel or calling refresh", async (t) => {
  const { dir } = await local(t);
  const create = (serverId) => new CoreBotEventStore({ serverId, dataDir: dir, botWorkspacePath: dir });
  const localStore = create("local"),
    linkedStore = create("linked");
  await Promise.all([localStore.init(), linkedStore.init()]);
  t.after(() => {
    localStore.dispose();
    linkedStore.dispose();
  });
  const incoming = new Promise((resolve, reject) => {
    const stop = localStore.onChange(() => {
      const memory = localStore.getProjection().memories.find((m) => m.id === "background");
      if (!memory) return;
      clearTimeout(timeout);
      stop();
      resolve(memory.content);
    });
    const timeout = setTimeout(() => {
      stop();
      reject(Error("watch did not reconcile"));
    }, 4000);
  });
  await linkedStore.addMemory({ id: "background", createdAt: new Date().toISOString(), content: "new" });
  assert.equal(await incoming, "new");
});

test("header selection reuses the agent's existing target across auto, host and project choices", async () => {
  const { currentTarget, targetMetadata } = await import("../client/target-scope.ts");
  const hosts = [
    { serverId: "mac", label: "Mac", status: "online" },
    { serverId: "win", label: "Windows", status: "online" },
  ];
  const projects = hosts.map((host) => ({
    serverId: host.serverId,
    projectId: "shared",
    projectName: "Control",
    rootPath: host.serverId + "/Control",
  }));
  const registry = { hosts, projects };
  const oldScope = {
    serverId: "win",
    hostLabel: "Windows",
    projectId: "shared",
    projectName: "Control",
    projectPath: "win/Control",
  };
  const project = currentTarget(oldScope);
  assert.equal(project.label, "Windows / Control");
  assert.deepEqual(targetMetadata(registry, project), oldScope);
  const host = targetMetadata(registry, { label: "Mac", serverId: "mac" });
  assert.deepEqual(host, { serverId: "mac", hostLabel: "Mac" });
  assert.equal(currentTarget(host).label, "Mac");
  assert.equal(currentTarget(null).label, "自动选择");
  assert.equal(targetMetadata(registry, currentTarget(undefined)), null);
  assert.throws(() => targetMetadata(registry, { ...project, rootPath: "changed" }), /不可用/);
  hosts[1].status = "offline";
  assert.throws(() => targetMetadata(registry, project), /不可用/);
});

test("target picker nests projects under each host, expands on toggle or search, and caches snapshots", async () => {
  const { buildTargetRows } = await import("../client/target-scope.ts");
  const { rememberSnapshot, cachedSnapshot } = await import("../client/state.ts");
  const snapshot = {
    hosts: [
      { serverId: "mac", label: "Mac mini", isLocal: true, status: "online", platform: "darwin" },
      { serverId: "win", label: "Windows", isLocal: false, status: "online", platform: "windows" },
      { serverId: "off", label: "Offline", isLocal: false, status: "offline" },
    ],
    projects: [
      {
        serverId: "mac",
        hostLabel: "Mac mini",
        isLocal: true,
        projectId: "p1",
        projectName: "core-bot",
        rootPath: "/src/core-bot",
        kind: "git",
      },
      {
        serverId: "win",
        hostLabel: "Windows",
        isLocal: false,
        projectId: "p2",
        projectName: "econtrol",
        rootPath: "D:\\econtrol",
        kind: "git",
      },
    ],
  };

  // Collapsed by default: only auto + online hosts, no flat project dump.
  const collapsed = buildTargetRows(snapshot, { query: "", expandedHosts: new Set() });
  assert.deepEqual(
    collapsed.map((r) => [r.kind, r.kind === "host" ? r.serverId : r.kind]),
    [
      ["auto", "auto"],
      ["host", "mac"],
      ["host", "win"],
    ],
  );

  // Expanding Windows reveals only Windows host-all + Windows projects.
  const expanded = buildTargetRows(snapshot, { query: "", expandedHosts: new Set(["win"]) });
  assert.deepEqual(
    expanded.map((r) => [r.kind, "projectName" in r ? r.projectName : "serverId" in r ? r.serverId : r.kind]),
    [
      ["auto", "auto"],
      ["host", "mac"],
      ["host", "win"],
      ["host-all", "win"],
      ["project", "econtrol"],
    ],
  );

  // Searching a project name auto-expands only its parent host and keeps hierarchy.
  const searched = buildTargetRows(snapshot, { query: "econ", expandedHosts: new Set() });
  assert.deepEqual(
    searched.map((r) => [r.kind, "projectName" in r ? r.projectName : "serverId" in r ? r.serverId : r.kind]),
    [
      ["host", "win"],
      ["project", "econtrol"],
    ],
  );
  assert.equal(searched[1].target.label, "Windows / econtrol");

  // A new machine can leave dispatch on automatic even before adding a project.
  const fresh = buildTargetRows({ ...snapshot, projects: [] }, { query: "", expandedHosts: new Set() });
  assert.equal(fresh[0].kind, "auto");
  assert.ok(!fresh.some((r) => r.kind === "project"));

  rememberSnapshot("host-a", { selfServerId: "mac", botAgentId: "bot-1" });
  assert.equal(cachedSnapshot("host-a")?.botAgentId, "bot-1");
  assert.equal(cachedSnapshot("host-b"), undefined);
});

test("atomic snapshot merges with only a temporary-name event or no notification at all", async (t) => {
  const { default: fs } = await import("node:fs");
  const { EventEmitter } = await import("node:events");
  const { MemoryJournal } = await import("../server/memory-journal.ts");
  const { dir } = await local(t);
  const watcher = Object.assign(new EventEmitter(), { close: t.mock.fn() });
  let notify;
  t.mock.method(fs, "watch", (_, listener) => {
    notify = listener;
    return watcher;
  });
  const store = new CoreBotEventStore({ serverId: "a", dataDir: dir, botWorkspacePath: dir });
  t.after(() => store.dispose());
  await store.init();
  const other = new MemoryJournal(join(dir, "events"), "b");
  await other.refresh();
  const waitFor = async (content) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(() => reject(Error("missed " + content)), 3000);
    const stop = store.onChange(() => {
      if (store.getProjection().memories.some((r) => r.content === content)) resolve();
    });
    try {
      await promise;
    } finally {
      stop();
      clearTimeout(timer);
    }
  };
  const first = waitFor("initial");
  notify("rename", "b.memory.jsonl.some-uuid.tmp");
  await other.save({ content: "initial", scope: "global" });
  await first;
  const second = waitFor("second");
  await other.save({ content: "second", scope: "global" });
  await second;
  store.dispose();
  assert.equal(watcher.close.mock.callCount(), 1);
});

test("project lookup errors stay distinct from empty hosts and 本机 matches local targets", async () => {
  const { buildTargetRows } = await import("../client/target-scope.ts");
  const snapshot = {
    hosts: ["mac", "win", "linux"].map((id) => ({
      serverId: id, label: id, status: "online", isLocal: id === "mac",
    })),
    projects: [{ serverId: "mac", isLocal: true, projectName: "code", projectId: "local" }],
    coverage: { unavailable: [{ serverId: "win", label: "win", reason: "项目读取失败" }] },
  };
  const rows = (query) =>
    buildTargetRows(snapshot, { query, expandedHosts: new Set(["win", "linux"]) });
  assert.deepEqual(rows("").filter((r) => r.kind === "empty-host").map((r) => r.serverId), ["linux"]);
  assert.equal(rows("win").find((r) => r.kind === "unavailable-host").reason, "项目读取失败");
  assert.equal(rows("win").find((r) => r.kind === "host").projectCount, null);
  assert.deepEqual(rows("本机").map((r) => r.kind), ["host", "host-all", "project"]);
  assert.equal(rows("本机")[2].target.projectId, "local");
});

test("preview truncation counts grapheme clusters and respects identifiers and arithmetic", async () => {
  const { messagePreview } = await import("../shared/preview.ts");
  for (const emoji of ["🇨🇳", "👨‍👩‍👧‍👦", "👋🏽", "e\u0301", "🏳️‍🌈"]) {
    assert.equal(messagePreview("A" + emoji.repeat(4), 3), "A" + emoji + "…");
    assert.equal(messagePreview(emoji.repeat(3), 3), emoji.repeat(3));
  }
  assert.equal(messagePreview("*斜体* 和 _下划线_ a_b_c 2 * 3 * 4"), "斜体 和 下划线 a_b_c 2 * 3 * 4");
  assert.equal(messagePreview("long", 1), "…");
  assert.equal(messagePreview("long", 0), "");
});

test("blank message searches never enumerate history", async (t) => {
  const { messages } = await local(t);
  await messages.publish("a", "hello");
  for (const q of ["", "   ", " \t\n　"]) assert.deepEqual(messages.search("a", q), []);
  assert.equal(messages.search("a", "  HELLO ")[0].preview, "hello");
});

test("multiple dispatch sources require a matching user ID and an unknown report never borrows another question", async (t) => {
  const { messages, paseo, entries } = await local(t);
  for (const id of ["x", "y"]) {
    await messages.send(paseo, "a", id, undefined, { clientMessageId: id });
    entries.push({ turnId: "batch", item: { type: "user_message", messageId: id, text: id } });
  }
  messages.begin("a", "batch");
  await messages.linkTurn(paseo, "a", "batch");
  assert.equal(await messages.dispatchSource("a"), undefined);
  assert.equal(await messages.dispatchSource("a", "x"), "x");
  assert.equal(await messages.dispatchSource("a", "y"), "y");
  assert.equal(await messages.dispatchSource("a", "other~x"), undefined);
  const report = await messages.publish("a", "进度", "missing");
  assert.equal(report.replyToMessageId, undefined);
  assert.equal((await messages.publish("a", "First")).replyToMessageId, "x");
  assert.equal((await messages.publish("a", "Second")).replyToMessageId, "y");
  assert.equal((await messages.publish("a", "Unattributed update")).replyToMessageId, undefined);
  assert.equal((await messages.publish("a", "Explicit", undefined, "y")).replyToMessageId, "y");
});

test("old acknowledgements repair mixed and report-only turns exactly once, without editing message bodies", async (t) => {
  const { dir } = await local(t);
  const { readFile, writeFile } = await import("node:fs/promises");
  const file = join(dir, "main.jsonl");
  const time = (n) => new Date(1000 * n).toISOString();
  const tasks = [
    { id: "econtrol", createdAt: time(2), botAgentId: "main" },
    { id: "buddy", createdAt: time(5), botAgentId: "main" },
    { id: "orphan", createdAt: time(2), botAgentId: "main" },
  ];
  const original = [
    ["user", "u1", "a", "查 issue"],
    ["bot", "ack1", "a", "正在检查", "econtrol", "u1"],
    ["user", "u2", "b", "查 Actions"],
    ["bot", "ack2", "b", "正在审查", "buddy", "u2"],
    ["user", "u3", "c", "圣诞的由来是什么？"],
    ["bot", "holiday", "c", "圣诞节", undefined, "u3"],
    ["bot", "result1", "c", "Issue 核查完成", "econtrol", "u3"],
    ["bot", "result2", "d", "Actions 审查完成", "buddy"],
    ["bot", "unknown", "e", "无法核对", "orphan"],
  ].map(([role, id, turnId, text, taskId, replyToMessageId], i) => ({
    role, id, text, turnId, taskId, replyToMessageId, createdAt: time([1, 3, 4, 6, 7, 8, 9, 10, 11][i]),
    ...(replyToMessageId && { quotedText: "旧引用", quotedRole: "user" }),
  }));
  await writeFile(file, original.map((m) => JSON.stringify(m) + "\n").join(""));
  const open = async () => {
    const c = new MessageChannel(dir, () => {}, undefined, (id) => tasks.find((t) => t.id === id));
    await c.attachHistory("main", []);
    return c;
  };
  const channel = await open();
  const rows = channel.list("main");
  assert.deepEqual(rows.map((m) => [m.id, m.text, m.createdAt]), original.map((m) => [m.id, m.text, m.createdAt]));
  assert.deepEqual(rows.slice(5).map((m) => [m.replyToMessageId, m.quotedText]), [
    ["u3", "旧引用"], ["u1", "查 issue"], ["u2", "查 Actions"], [undefined, undefined],
  ]);
  const fixed = await readFile(file, "utf8");
  assert.equal(fixed.trim().split("\n").length, original.length + 2);
  const reopened = await open();
  assert.deepEqual(reopened.list("main"), rows);
  assert.equal(await readFile(file, "utf8"), fixed);
  assert.equal((await reopened.publish("main", "后续报告", "buddy")).replyToMessageId, "u2");
});

for (const source of ["question", "review"]) {
  for (const custom of [true, false]) {
    test(`completed ${source} follows up once (custom=${custom})`, async (t) => {
      const calls = [];
      const { resolve, eventStore } = await decisions(t, assert.fail, async (input) => {
        calls.push(input);
        return { ok: true };
      }, source);
      const reply = () => custom ? resolve(undefined, "继续") : resolve("list");
      assert.equal(eventStore.getTask("test-task").status, "completed");
      for (const result of await Promise.all([reply(), reply()])) assert.equal(result.ok, true, result.error);
      assert.equal((await reply()).ok, true);
      assert.equal(calls.length, 1);
      assert.match(calls[0].message, custom ? /继续/ : /列表/);
    });
  }
}
