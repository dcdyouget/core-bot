import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makeHarness } from "./orchestration-harness.mjs";

const client = await import("../client/state.ts");
const { sendMessageRpc, ProviderOptionSchema } = await import("../shared/contracts.ts");
const { privateQuestionRpc } = await import("../shared/attachments.ts");
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const { MessageInbox } = await import("../server/message-inbox.ts");
const agentId = "bot-main", hostId = "mini", provider = "codex/sample";
const scope = { serverId: hostId, projectId: "proj-econtrol", projectName: "fixture" };
const option = { id: "high", label: "High" };
const fast = { type: "select", key: "service_tier", label: "Speed", choices: [
  { value: "default", label: "Normal" }, { value: "fast", label: "Fast" },
] };
const settings = { thinkingOptionId: "high", fastMode: true };
function catalog() {
  return [{ provider: "codex", source: "builtin", enabled: true, status: "ready", label: "Codex",
    models: [
      { id: "plain", label: "Plain" },
      { id: "sample", isDefault: true, label: "Example", thinkingOptions: [{ ...option, isDefault: true, metadata: { other: "private" } }], contextWindowMaxTokens: 67000 },
    ] }];
}
const request = (text, fields = {}) => sendMessageRpc.input.parse({ clientMessageId: randomUUID(), agentId, provider, text, ...fields });
async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await delay(10);
  }
  assert.fail("timed out waiting for expected event");
}
async function fixture(t, opts = {}, answer = (a) => "answer-" + a.text) {
  const providers = catalog(), h = await makeHarness(t, { privateStore: true, mode: "auto", botProvider: provider, providers, ...opts });
  h.paseo.providers.listControls = async (draft) => ({ provider: "codex", controls: draft.provider === provider ? [fast] : [] });
  await h.hostRegistry.refreshAll();
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), hostId, "test");
  await h.messages.attachHistory(agentId, []);
  const calls = [];
  const inbox = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, hostId, async (a) => { calls.push(a); return answer(a); }));
  inbox.hosts = h.hostRegistry;
  const replies = (ack) => h.messages.list(agentId, Infinity).filter((m) => m.replyToMessageId === ack.messageId && m.role === "bot");
  const submit = async (input, target) => sendMessageRpc.output.parse(await inbox.submit(input, target));
  return { h, inbox, calls, replies, submit, providers, target: { ...scope, projectPath: join(h.dir, "repo") } };
}
test("RC23 provider catalog keeps verified controls, no invented defaults, local Codex fallback only when implicit", async (t) => {
  const { h } = await fixture(t);
  const options = h.hostRegistry.getAvailableProviders().map((m) => ProviderOptionSchema.parse(m));
  const snapshot = { availableProviders: options, botProvider: "other/old" };
  const selected = client.selectChatModel(snapshot);
  assert.equal(selected.id, provider);
  assert.deepEqual(selected.thinkingOptions, [option]);
  assert.equal(selected.defaultThinkingOptionId, "high");
  assert.equal(selected.fastModeSupported, true);
  assert.equal(selected.contextWindowMaxTokens, 67000);
  assert.equal(client.selectChatModel(snapshot, "codex/gone"), undefined);
  const plain = client.selectChatModel({ ...snapshot, botProvider: "codex/plain" });
  assert.equal(plain.id, "codex/plain");
  assert.ok(!plain.fastModeSupported && !plain.thinkingOptions && plain.contextWindowMaxTokens === undefined);
  assert.equal(client.selectChatModel({ ...snapshot, availableProviders: [] }), undefined);
  for (const composer of [{ mode: "full-access" }, { fastMode: "yes" }, { thinkingOptionId: "xx\n" }, { includeContext: 1 }])
    assert.throws(() => request("hello", { composer }));
});

test("RC23 frozen outgoing and same-key retry, safe refusal recovery never overwrites newer text", async () => {
  const s = client.conversationState(hostId, randomUUID());
  const composer = { ...settings, includeContext: false };
  s.set({ draft: "原文 ", provider, composer, target: { ...scope, label: "project" } });
  const item = client.takeSubmission(s, false, undefined, { provider, mode: "auto" });
  composer.fastMode = false;
  assert.deepEqual(item.composer, { ...settings, includeContext: false });
  await client.deliver(s, item, async () => { throw Error("connection"); });
  const old = s.get().outbox[0];
  assert.deepEqual(old.composer, item.composer);
  s.set({ draft: "later", composer: undefined });
  const refusal = async () => ({ kind: "not-dispatched", clientMessageId: old.message.id, reason: "主会话提供方不兼容，未派发。" });
  await client.deliver(s, old, refusal);
  assert.equal(s.get().draft, "later");
  assert.match(s.get().outbox[0].error, /提供方/);
  s.set({ draft: "" });
  assert.equal(client.recoverQuote(s, s.get().outbox[0]), true);
  assert.equal(s.get().draft, "原文 ");
  assert.deepEqual(s.get().composer, item.composer);
  const next = client.takeSubmission(s, false, undefined, { provider, mode: "auto" });
  await client.deliver(s, next, async () => ({ ...(await refusal()), clientMessageId: next.message.id }));
  assert.equal(s.get().draft, "原文 ");
  assert.equal(s.get().outbox.length, 0);
  assert.equal(client.takeSubmission(s, false, "unrelated").composer, undefined);
});

for (const change of ["model", "options", "implicit", "quote"]) {
  test("RC23 Q12 late refusal leaves new selection alone until explicit recovery / " + change, async () => {
    const s = client.conversationState(hostId, randomUUID());
    const quote = { replyToMessageId: "a:b:1", quotedText: "来源", quotedRole: "bot" };
    const composer = { ...settings, includeContext: false };
    const next = { thinkingOptionId: "low", fastMode: false };
    const target = { serverId: "away", projectId: "another", label: "另一个项目" };
    s.set({ draft: "  原始问题 ", provider: change === "implicit" ? undefined : provider, composer, quote });
    const item = client.takeSubmission(s, false, undefined, { provider, mode: "auto" });
    let calls = 0;
    const chosen = change === "options" ? provider : "codex/new";
    await client.deliver(s, item, async () => {
      calls++;
      s.set({ provider: chosen, composer: next, target, forbidWrites: true });
      if (change === "quote") throw Error("引用和当前项目不一致");
      return { kind: "not-dispatched", clientMessageId: item.message.id, reason: "尚未派发" };
    });
    assert.equal(s.get().provider, chosen);
    assert.deepEqual(s.get().composer, next);
    assert.equal(s.get().draft, "");
    assert.equal(s.get().quote, undefined);
    const [failed] = s.get().outbox;
    assert.equal(failed.projectConflict, true);
    assert.match(failed.error, /原模型/);
    s.set({ draft: "下一条" });
    assert.equal(client.recoverQuote(s, failed), false);
    assert.equal(s.get().provider, chosen);
    s.set({ draft: "" });
    assert.equal(client.recoverQuote(s, failed), true);
    assert.equal(s.get().provider, provider);
    assert.deepEqual(s.get().composer, composer);
    assert.equal(s.get().draft, "  原始问题 ");
    assert.deepEqual(s.get().quote, quote);
    assert.equal(s.get().forbidWrites, true);
    assert.deepEqual(s.get().target, target);
    assert.equal(client.recoverQuote(s, failed), false);
    assert.equal(s.get().outbox.length, 0);
    assert.equal(calls, 1);
  });
}

test("RC23 Q12 implicit model vanished at refusal, pin it and warn instead of falling back", async () => {
  const id = randomUUID(), s = client.conversationState(hostId, id);
  const latest = { selfServerId: hostId, botAgentId: id, availableProviders: [
    { provider: "codex", model: "new", id: "codex/new", isDefault: true },
  ] };
  s.set({ draft: "问答原文", composer: settings });
  const item = client.takeSubmission(s, false, undefined, { provider });
  const notices = [];
  await client.deliver(s, item, async () => {
    client.rememberSnapshot("host-" + id, latest);
    return { kind: "not-dispatched", clientMessageId: item.message.id, reason: "不支持此设置" };
  }, undefined, (text) => notices.push(text));
  assert.equal(s.get().provider, provider);
  assert.equal(client.selectChatModel(latest, s.get().provider), undefined);
  assert.match(notices[0], /原模型.*不可用.*重新选择/);
  assert.deepEqual(s.get().composer, settings);
  assert.equal(s.get().draft, "问答原文");
  assert.equal(s.get().outbox.length, 0);
});

test("RC23 independent calls, quote-only context, frozen inbox, dedup and no project dispatch on local Q&A", async (t) => {
  const gate = Promise.withResolvers();
  const { h, submit, calls, replies } = await fixture(t, {}, (input) => input.text === "long" ? gate.promise : "ok");
  try {
    await h.eventStore.memory.save({ content: "global note", scope: "global" });
    const first = request("long", { composer: settings });
    const a = await submit(first);
    await until(() => calls.length === 1);
    const q = request("why?", { replyToMessageId: a.messageId, quotedText: "long", composer: { ...settings, includeContext: false } });
    const remote = { ...scope, serverId: "away" };
    const b = await submit(q, remote);
    await until(() => replies(b).length === 1);
    assert.equal(replies(a).length, 0);
    assert.deepEqual(calls[0].composer, settings);
    assert.deepEqual(calls[0].context.notes, ["global note"]);
    assert.deepEqual(calls[1].context, { quote: "long", notes: [], matches: [], older: [], recent: [] });
    assert.deepEqual(calls[1].composer, q.composer);
    assert.deepEqual(h.messages.local(agentId, b.messageId).inbox.composer, q.composer);
    const replay = { ...q, composer: { includeContext: false, fastMode: true, thinkingOptionId: "high" } };
    assert.equal((await submit(replay, remote)).messageId, b.messageId);
    await assert.rejects(submit({ ...q, composer: settings }, remote), /编号/);
    assert.equal(calls.length, 2);
    assert.equal(h.sentToBot.length + h.sessions.length, 0);
  } finally {
    gate.resolve("long result");
  }
  await until(() => replies({ messageId: h.messages.list(agentId).find((m) => m.text === "long").id }).length === 1);
});

test("RC23 private question gets frozen effort/speed but no history, read recovery never resends", async (t) => {
  const { h, inbox, calls } = await fixture(t);
  const s = client.conversationState(hostId, randomUUID()), submitted = [];
  await h.eventStore.memory.save({ content: "private note", scope: "global" });
  s.set({ draft: "describe", attachment: { kind: "text", text: "sample" }, composer: { ...settings, includeContext: true } });
  const send = async (input) => {
    const data = privateQuestionRpc.input.parse(input);
    submitted.push(data);
    const result = await inbox.privateQuestion(data);
    if (input.op === "submit") throw Error("ACK lost");
    return result;
  };
  await client.privateSend(s, hostId, agentId, provider, send);
  await until(() => calls.length === 1 && !inbox.calls.size);
  const card = s.get().privateCards[0];
  assert.equal(card.status, "unknown");
  assert.deepEqual(card.composer, { ...settings, includeContext: false });
  assert.deepEqual(calls[0].composer, card.composer);
  assert.deepEqual(calls[0].context, { quote: undefined, recent: [], notes: [], older: [], matches: [] });
  await client.privateSend(s, hostId, agentId, provider, send, card.id);
  assert.deepEqual(submitted[1], { hostId, agentId, clientMessageId: card.id, op: "read" });
  assert.equal(s.get().privateCards[0].status, "done");
  assert.equal((await inbox.privateQuestion(submitted[0])).status, "done");
  assert.equal((await inbox.privateQuestion({ ...submitted[0], composer: { fastMode: false } })).status, "rejected");
  assert.equal((await inbox.privateQuestion({ ...submitted[0], clientMessageId: randomUUID(), composer: { includeContext: true } })).status, "rejected");
  assert.equal(h.messages.list(agentId).length, 0);
  assert.equal(calls.length, 1);
});

test("RC23 natural project commands in chat-only mode restore the draft without dispatch or permission changes", async (t) => {
  const { h, submit, target, calls } = await fixture(t);
  for (const serverId of [hostId, "peer"]) {
    const scope = { ...target, serverId };
    const s = client.conversationState(hostId, randomUUID());
    const draft = "  执行项目脚本  ";
    s.set({ draft, target: { ...scope, label: "test" }, forbidWrites: true });
    const row = client.takeSubmission(s, false, undefined, { mode: "chat", provider });
    const input = request(row.message.text, { clientMessageId: row.message.id, mode: row.mode });
    const notices = [];
    await client.deliver(s, row, () => submit(input, scope), undefined, (msg) => notices.push(msg));
    assert.equal(s.get().draft, draft);
    assert.equal(s.get().forbidWrites, true);
    assert.equal(s.get().outbox.length, 0);
    assert.match(notices[0], /只允许问答.*未派发/);
    assert.equal((await submit(input, scope)).kind, "not-dispatched");
    await assert.rejects(submit({ ...input, tool: "corebot_dispatch_worker" }, scope), /本次工具权限/);
    assert.equal(h.messages.list(agentId).length, 0);
    assert.equal(h.sessions.length + h.sentToBot.length + h.eventStore.getProjection().tasks.length + calls.length, 0);
  }
});

test("RC23 LIVE-02 non-Codex primary allows local chat and refuses new project and plan before local or remote registration", async (t) => {
  const { h, submit, target, calls, replies } = await fixture(t, { botProvider: "other/old" });
  h.workerAgents.set(agentId, { id: agentId, provider: "other", currentModeId: "auto", model: "old" });
  const q = await submit(request("hello", { provider: undefined }), { ...target, serverId: "peer" });
  await until(() => replies(q).length === 1);
  assert.equal(calls[0]?.provider, provider);
  for (const tool of [undefined, "corebot_dispatch_worker", "corebot_orchestrate_plan"]) {
    for (const serverId of tool === "corebot_orchestrate_plan" ? [hostId] : [hostId, "other"]) {
      const res = await submit(request("执行项目脚本", { mode: "auto", tool }), { ...target, serverId });
      assert.equal(res.kind, "not-dispatched");
      assert.match(res.reason, /主会话.*Codex/);
    }
  }
  assert.equal(h.messages.list(agentId).length, 2);
  assert.equal(h.sessions.length + h.eventStore.getProjection().tasks.length + h.sentToBot.length, 0);
  assert.equal(h.botSession.getState().provider, "other/old");
});

for (const fastMode of [true, false]) test("RC23 new local worker config applies frozen supported options, fast=" + fastMode, async (t) => {
  const { h, submit, target } = await fixture(t, { mode: "full-access" });
  const data = request("实施功能", { mode: "auto", composer: { ...settings, fastMode } });
  const ack = await submit(data, target);
  assert.ok(ack.messageId);
  await until(() => h.sessions.length === 1);
  assert.equal((await submit(data, target)).messageId, ack.messageId);
  const config = h.sessions[0].config;
  assert.equal(config.provider, provider);
  assert.equal(config.modeId, "auto");
  assert.equal(config.thinkingOptionId, "high");
  assert.deepEqual(config.options, { service_tier: fastMode ? "fast" : "default" });
  assert.equal(h.sessions.length, 1);
  assert.equal(h.sentToBot.length, 0);
  assert.equal(h.botSession.getState().provider, provider);
});
test("RC23 options fail before inbox on unsupported scope, invalid model capability or changed permissions", async (t) => {
  const { h, submit, target, calls } = await fixture(t);
  for (const [text, extra, project] of [
    ["hi", { composer: { thinkingOptionId: "max" } }],
    ["执行脚本", { composer: settings }, { ...target, serverId: "peer" }],
    ["执行脚本", { composer: { includeContext: true } }, target],
    ["执行脚本", { composer: settings, provider: "codex/plain" }, target],
    ["执行脚本", { composer: settings, tool: "corebot_orchestrate_plan" }, target],
    ["执行脚本", { mode: "auto-review" }, target],
  ]) {
    assert.equal((await submit(request(text, extra), project)).kind, "not-dispatched");
  }
  h.workerAgents.set(agentId, { id: agentId, provider: "codex", currentModeId: "auto", archivedAt: "2026-01-01" });
  assert.equal((await submit(request("执行脚本"), target)).kind, "not-dispatched");
  assert.equal(h.sessions.length + calls.length + h.messages.list(agentId).length, 0);
});

const { checkedModelOptions, supportsFast, RecentChatUsage } = await import("../server/composer-options.ts");
const { createPaseoApi } = await import("@getpaseo/client");
const { ProviderControlsListResponseMessageSchema } = await import("@getpaseo/protocol/messages");
const speedControl = (...ids) => ({ ...fast, choices: ids.map((value) => ({ value, label: "not an identifier" })) });
test("RC23 service_tier uses exactly one advertised id, never icon, labels, availability of flex, or defaults", async () => {
  for (const [controls, expected] of [
    [[speedControl("default", "priority")], "priority"],
    [[speedControl("default", "fast", "flex")], "fast"],
    [[speedControl("default", "priority", "fast")]],
    [[speedControl("default", "priority", "priority")]],
    [[speedControl("priority")]],
    [[speedControl("default", "default", "fast")]],
    [[speedControl("default", "flex")]],
    [[{ ...fast, key: "other" }]],
    [[{ ...fast, type: "toggle" }]],
    [[{ ...fast, choices: [{ value: "default", label: "Normal" }, { value: "express", label: "Fast" }] }]],
    [[fast, fast]], [[]],
  ]) {
    const api = { providers: {
      snapshot: async () => ({ entries: catalog() }),
      listControls: async () => ({ provider: "codex", controls, options: { service_tier: "fast" } }),
    } };
    assert.equal(await supportsFast(api, provider), !!expected);
    for (const fastMode of [false, true]) {
      const checked = await checkedModelOptions(api, provider, { fastMode });
      if (expected) assert.deepEqual(checked, { serviceTier: fastMode ? expected : "default" });
      else assert.match(checked.problem, /加速/);
    }
  }
});
for (const enabled of [true, false]) test("RC23 real Paseo SDK maps Codex catalog priority to a fresh Worker only, enabled=" + enabled, async (t) => {
  const { h, submit, target } = await fixture(t);
  const drafts = [], created = [];
  const api = createPaseoApi({
    getLastServerInfoMessage: () => ({ serverId: hostId }),
    listProviderControls: async (data) => {
      drafts.push(data);
      return ProviderControlsListResponseMessageSchema.parse({
        type: "provider.controls.list.response", payload: { provider: data.provider,
          requestId: "fixture", controls: [speedControl("default", "priority")], fetchedAt: "now" },
      }).payload;
    },
    createAgent: async (payload) => { created.push(payload); return { id: "synthetic" }; },
  });
  t.after(() => api.dispose());
  h.paseo.providers.listControls = api.providers.listControls;
  const composer = { ...settings, fastMode: enabled };
  const ack = await submit(request("执行脚本", { composer, tool: "corebot_dispatch_worker", mode: "auto" }), target);
  assert.ok(ack.messageId);
  await until(() => h.sessions.length === 1);
  const session = h.sessions[0];
  // Real client serializes the config into a local in-memory daemon double.
  await api.agents.create({ cwd: target.projectPath, config: session.config });
  assert.equal(created.length, 1);
  const config = created[0].config;
  assert.equal(config.model, "sample");
  assert.equal(config.provider, "codex");
  assert.equal(config.modeId, "auto");
  assert.equal(config.thinkingOptionId, "high");
  assert.deepEqual(config.providerOptions, { service_tier: enabled ? "priority" : "default" });
  assert.ok(drafts.length >= 2);
  assert.ok(drafts.every((d) => d.provider === "codex" && d.model === "sample" &&
    d.thinkingOptionId === "high" && d.modeId === "auto" && d.cwd === target.projectPath));
  assert.equal(h.sentToBot.length, 0);
});
test("RC23 a capability lost after admission cannot start a differently configured worker", async (t) => {
  const { h, submit, target } = await fixture(t);
  let checks = 0;
  h.paseo.providers.listControls = async () => ({
    provider: "codex", controls: ++checks === 1 ? [fast] : [speedControl("fast", "priority", "default")],
  });
  const req = request("执行脚本", { composer: settings, mode: "auto" });
  const ack = await submit(req, target);
  assert.ok(ack.messageId);
  await until(() => checks >= 2);
  await until(() => h.eventStore.getProjection().tasks.some((t) => ["failed","blocked","paused_model"].includes(t.status)));
  assert.equal(h.sessions.length, 0);
  assert.equal((await submit(req, target)).messageId, ack.messageId);
  assert.equal(h.eventStore.getProjection().tasks.length, 1);
});
test("RC23 usage is per binding and completion, late events, cancellation, missing data and rollback", () => {
  const latest = new RecentChatUsage();
  const controller = new AbortController();
  const sample = { tokens: 19, maxTokens: 256 };
  const a = latest.begin("A", provider), b = latest.begin("A", "codex/plain");
  a.onUsage(sample);
  assert.equal(latest.read("A"), undefined);
  b.onUsage({ tokens: 3, maxTokens: 512 });
  b.complete("A", controller.signal);
  assert.deepEqual(latest.read("A"), { provider: "codex/plain", tokens: 3, maxTokens: 512 });
  a.complete("A", controller.signal);
  a.onUsage({ tokens: 7, maxTokens: 999 });
  assert.deepEqual(latest.read("A"), { provider, ...sample });
  const canceled = latest.begin("A", provider);
  canceled.onUsage({ tokens: 2, maxTokens: 128 });
  canceled.complete("A", AbortSignal.abort());
  assert.deepEqual(latest.read("A"), { provider, ...sample });
  const other = latest.begin("A", provider);
  other.onUsage(sample);
  assert.equal(latest.read("B"), undefined);
  assert.equal(latest.read("A"), undefined);
  other.complete("A", controller.signal);
  assert.equal(latest.read("A"), undefined);
  for (const invalid of [undefined, { tokens: -1, maxTokens: 512 }, { tokens: 8, maxTokens: 0 },
    { tokens: 3.5, maxTokens: 1 }, { tokens: 4, maxTokens: Infinity }]) {
    const ok = latest.begin("A", provider);
    ok.onUsage(sample);
    ok.complete("A", controller.signal);
    const empty = latest.begin("A", provider);
    if (invalid) empty.onUsage(invalid);
    empty.complete("A", controller.signal);
    assert.equal(latest.read("A"), undefined);
  }
});
