import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makeHarness } from "./orchestration-harness.mjs";
const { MessageInbox } = await import("../server/message-inbox.ts");
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const agentId = "bot-main";
const request = (text, extra) => ({ agentId, text, clientMessageId: randomUUID(), ...extra });
const project = { serverId: "mini", projectId: "proj-econtrol", projectName: "Sample" };
async function until(ok) {
  for (let i = 0; i < 250; i++) {
    if (ok()) return;
    await delay(10);
  }
  assert.fail("condition timed out");
}
async function setup(t, engine) {
  const h = await makeHarness(t);
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  await h.messages.attachHistory(agentId, []);
  const inbox = new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", engine);
  t.after(() => inbox.dispose());
  const replies = ({ messageId }) =>
    h.messages.list(agentId).filter((m) => m.role === "bot" && m.replyToMessageId === messageId);
  return { h, inbox, replies };
}
test("RC2 ten simultaneous messages use ten independent calls, same-key replay and receipts settle once", async (t) => {
  const gate = Promise.withResolvers(),
    calls = [];
  const { inbox, h, replies } = await setup(t, async (input) => {
    calls.push(input);
    await gate.promise;
    return "模型回复 " + input.text;
  });
  try {
    const req = ["hi", "你好", "糯米好", ...Array.from({ length: 7 }, (_, i) => "问 " + i)].map((x) =>
      request(x),
    );
    const acks = await Promise.all([...req, req[0]].map((r) => inbox.submit(r)));
    assert.equal(acks[0].messageId, acks[10].messageId);
    await assert.rejects(inbox.submit({ ...req[0], text: "wrong" }), /编号/);
    assert.equal(new Set(acks.map((a) => a.messageId)).size, 10);
    await until(() => calls.length === 10);
    assert.equal(new Set(calls.map((c) => c.signal)).size, 10);
    gate.resolve();
    await until(() => acks.every((a) => replies(a).length));
    for (const [i, r] of req.entries()) {
      assert.deepEqual(
        replies(acks[i]).map((m) => m.text),
        ["模型回复 " + r.text],
      );
      const job = h.messages.local(agentId, acks[i].messageId);
      await h.messages.independentReply(agentId, "answer-" + job.jobId, acks[i].messageId, "迟到");
      assert.equal(replies(acks[i]).length, 1);
      assert.equal(job.inbox.provider, "codex/gpt-5.4");
    }
    assert.equal(h.sentToBot.length + h.sentToWorkers.length + h.sessions.length, 0);
  } finally {
    gate.resolve();
    await inbox.dispose();
  }
});
test("RC2 long question allows a short answer and project to start, with scoped memory and frozen model", async (t) => {
  const gate = Promise.withResolvers(),
    calls = [];
  const { inbox, h, replies } = await setup(t, async (input) => {
    calls.push(input);
    return input.text === "长问" ? gate.promise : "短答";
  });
  try {
    await h.eventStore.memory.save({ scope: "global", content: "全局约定" });
    await h.eventStore.memory.save({
      scope: "project",
      targetServerId: "mini",
      projectId: "p",
      projectName: "secret",
      content: "另一个项目",
    });
    const a = await inbox.submit(request("长问", { provider: "codex/gpt-5-mini" }));
    await until(() => calls.length);
    const [b, c] = await Promise.all([
      inbox.submit(request("短问")),
      inbox.submit(request("实现功能"), project),
    ]);
    await until(() => replies(b).length && h.sessions.length === 1);
    assert.equal(replies(a).length, 0);
    assert.equal(replies(c).length, 0);
    assert.equal(replies(b)[0].text, "短答");
    assert.equal(calls[0].provider, "codex/gpt-5-mini");
    assert.equal(calls[1].provider, "codex/gpt-5.4");
    assert.match(JSON.stringify(calls[0].context), /全局约定/);
    assert.doesNotMatch(JSON.stringify(calls[0].context), /另一个项目/);
    gate.resolve("长".repeat(3600));
    await until(() => replies(a).length);
    assert.equal(replies(a)[0].text.length, 3600);
    const q = await inbox.submit(request("解释一下", { replyToMessageId: b.messageId, quotedText: "短问" }));
    await until(() => replies(q).length);
    assert.equal(calls[2].context.quote, "短问");
  } finally {
    gate.resolve("done");
    await inbox.dispose();
  }
});
test("RC2 stop and status of one model call never stop another or launch a worker", async (t) => {
  const signals = [];
  const { inbox, h, replies } = await setup(
    t,
    ({ signal }) =>
      new Promise((resolve) => {
        signals.push(signal);
        signal.addEventListener("abort", () => resolve("late"));
      }),
  );
  try {
    const a = await inbox.submit(request("a")),
      b = await inbox.submit(request("b"));
    await until(() => signals.length === 2);
    const status = await inbox.submit(request("进度", { replyToMessageId: a.messageId }));
    await until(() => replies(status).length);
    assert.match(replies(status)[0].text, /运行|处理/);
    const stop = await inbox.submit(request("停止", { replyToMessageId: a.messageId }));
    await until(() => replies(a).length && replies(stop).length);
    assert.equal(signals.filter((s) => s.aborted).length, 1);
    assert.deepEqual(
      replies(a).map((m) => m.text),
      ["已停止本条问答。"],
    );
    assert.equal(replies(b).length, 0);
    assert.equal(h.sessions.length, 0);
  } finally {
    await inbox.dispose();
  }
});
test("RC1-05 dispose waits for pending async work and releases all jobs", async (t) => {
  const { inbox, h } = await setup(t, async () => "hello");
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  const update = h.messages.independentReply.bind(h.messages);
  h.messages.independentReply = async (...args) => {
    entered.resolve();
    await gate.promise;
    return update(...args);
  };
  await inbox.submit(request("hello"));
  await entered.promise;
  let closed = false;
  const pending = Promise.resolve(inbox.dispose()).then(() => (closed = true));
  await Promise.resolve();
  const early = closed;
  gate.resolve();
  await pending;
  await until(() => !inbox.active.size);
  assert.equal(early, false);
  await assert.rejects(inbox.submit(request("later")));
});

test("RC2 retained project does not turn greetings, questions or a chat quote into writes", async (t) => {
  const { inbox, h, replies } = await setup(t, async (o) => "回答 " + o.text);
  const ask = async (text, link) => {
    const ack = await inbox.submit(request(text, link), project);
    await until(() => !inbox.active.size);
    assert.equal(h.sessions.length, 0);
    assert.equal(replies(ack).length, 1);
    return replies(ack)[0];
  };
  const a = await ask("hi");
  for (const text of [
    "你好",
    "糯米好",
    "你是谁？",
    "今天过得怎么样",
    "如何写一个排序算法？",
    "说个笑话",
    "What is a promise?",
    "我今天更新了简历",
    "我刚做完测试",
    "上次部署失败是怎么回事",
    "别删除任何东西",
    "测试",
    "项目",
    "任务",
    "work",
    "配置文件是什么",
    "怎么修改这个配置",
    "我想问问部署",
    "Do not edit any file",
    "测试通过了",
    "部署失败了",
  ])
    await ask(text);
  const b = await ask("能再聊聊吗", { replyToMessageId: a.id });
  assert.equal(b.text, "回答 能再聊聊吗");
  await assert.rejects(inbox.submit(request("改文件", { replyToMessageId: "unknown" }), project), /原消息/);
  assert.equal(h.sessions.length, 0);
});
test("RC2 quote from project A never writes to project B or a renamed root", async (t) => {
  const { inbox, h } = await setup(t, async () => "answer");
  const a = await inbox.submit(request("执行项目任务"), {
    ...project,
    projectPath: h.hostRegistry.getProjects()[0].rootPath,
  });
  await until(() => !inbox.active.size);
  const q = request("补充", { replyToMessageId: a.messageId });
  for (const scope of [
    { ...project, projectId: "other" },
    { ...project, projectPath: "/different" },
  ]) {
    await assert.rejects(inbox.submit(q, scope), /不一致|冲突/);
  }
  assert.equal(h.sessions.length, 1);
  assert.equal(h.sentToWorkers.length, 0);
});
test("RC2 unavailable chat model doesn't consume the next request or inherit write access", async (t) => {
  const calls = [];
  const { inbox, h, replies } = await setup(t, async (input) => {
    calls.push(input);
    if (calls.length === 1) throw Error("secret");
    return "recovered";
  });
  const first = await inbox.submit(request("模型故障"));
  await until(() => !inbox.active.size);
  assert.doesNotMatch(replies(first)[0].text, /secret/);
  assert.match(replies(first)[0].text, /重试/);
  const second = await inbox.submit(request("换模", { provider: "codex/gpt-5-mini" }));
  await until(() => !inbox.active.size);
  assert.equal(replies(second)[0].text, "recovered");
  assert.equal(calls[1].provider, "codex/gpt-5-mini");
  assert.equal(h.sessions.length, 0);
});
test("RC2 W answers locally in M project scope including quoted chat, no remote dispatch", async (t) => {
  const calls = [];
  const { inbox, h, replies } = await setup(t, async (c) => {
    calls.push(c);
    return "local " + c.text;
  });
  let remote = 0;
  inbox.remote = async () => {
    remote++;
    throw Error("wrong machine");
  };
  const scope = { serverId: "M", projectId: "shop", projectName: "Shop", projectPath: "/qa/shop" };
  for (const [id, content] of [
    ["shop", "准许的约定"],
    ["other", "其他项目资料"],
  ])
    await h.eventStore.memory.save({
      scope: "project",
      targetServerId: "M",
      projectId: id,
      projectName: "Shop",
      content,
    });
  const first = await inbox.submit(request("你好"), scope);
  await until(() => !inbox.active.size);
  assert.equal(replies(first)[0].text, "local 你好");
  const q = await inbox.submit(request("下句呢", { replyToMessageId: replies(first)[0].id }), scope);
  await until(() => !inbox.active.size);
  assert.equal(replies(q)[0].text, "local 下句呢");
  assert.equal(calls[1].context.quote, "local 你好");
  assert.deepEqual(calls[1].context.notes, ["准许的约定"]);
  assert.equal(remote + h.sessions.length + h.sentToBot.length, 0);
});
test("RC2 explicit tools save one preference, run a restricted two-step plan, refuse unsafe review", async (t) => {
  const { h, inbox, replies } = await setup(t, async () => "chat");
  inbox.hosts = h.hostRegistry;
  const scope = { ...project, projectPath: h.hostRegistry.getProjects()[0].rootPath };
  const issue = async (tool, text, target = scope) => {
    const r = request(text, { tool, mode: "auto" });
    const [a, b] = await Promise.all([inbox.submit(r, target), inbox.submit(r, target)]);
    assert.equal(a.messageId, b.messageId);
    await until(() => !inbox.active.size);
    return replies(a)[0]?.text;
  };
  const plain = await inbox.submit(request("corebot_save_memory 每次先列风险"));
  await until(() => !inbox.active.size);
  assert.equal(replies(plain)[0].text, "chat");
  assert.equal(h.eventStore.memory.active().length, 0);
  assert.match(await issue("corebot_save_memory", "每次先列风险", null), /已保存/);
  assert.equal(h.eventStore.memory.active().length, 1);
  assert.match(await issue("corebot_save_memory", "接口变动要记录"), /已保存/);
  assert.equal(h.eventStore.memory.active().find((m) => m.scope === "project").projectId, scope.projectId);
  for (const tool of ["corebot_consult_advisor", "corebot_start_committee"]) {
    assert.match(await issue(tool, "接口方案"), /只读|隔离/);
    assert.equal(h.sessions.length, 0);
  }
  assert.match(await issue("corebot_orchestrate_plan", "检查项目\n修改样例"), /计划/);
  const tasks = h.eventStore.getProjection().tasks.filter((t) => t.jobId);
  assert.equal(tasks.length, 2);
  const first = tasks.find((t) => t.status === "running"),
    last = tasks.find((t) => t.status === "queued");
  assert.deepEqual(last.dependsOn, [first.id]);
  assert.equal(h.sessions.length, 1);
  await h.completeWorker(first.id, "done first");
  assert.equal(h.sessions.length, 2);
  await h.completeWorker(last.id, "done second");
  assert.deepEqual(
    h.sessions.map((s) => s.config.modeId),
    ["auto", "auto"],
  );
  assert.equal(h.sentToBot.length, 0);
  await assert.rejects(
    inbox.submit(request("禁止", { tool: "corebot_orchestrate_plan", mode: "chat" }), scope),
  );
  await assert.rejects(
    inbox.submit(request("计划", { tool: "corebot_orchestrate_plan" }), { ...scope, serverId: "other" }),
  );
  await assert.rejects(
    inbox.submit(request("不允许", { tool: "corebot_save_memory", replyToMessageId: plain.messageId })),
  );
  await assert.rejects(inbox.submit(request("password: SECRET", { tool: "corebot_save_memory" })));
  assert.ok(!h.messages.list(agentId).some((m) => m.text.includes("SECRET")));
});

test("RC2 lost ACK, process reload and repeated receipt keep one question and one reply", async (t) => {
  let calls = 0;
  const engine = async () => {
    calls++;
    return "once";
  };
  const { inbox, h, replies } = await setup(t, engine);
  const original = request("one", { provider: "codex/gpt-5.4" });
  const a = await inbox.submit(original, project);
  await until(() => !inbox.active.size);
  assert.equal(replies(a).length, 1);
  await inbox.dispose();
  await h.messages.drain();
  const { MessageChannel } = await import("../server/message-channel.ts");
  const root = join(h.dir, "messages");
  const channel = new MessageChannel(
    root,
    () => {},
    undefined,
    undefined,
    await MessageIdentityLog.open(root, "mini"),
  );
  await channel.attachHistory(agentId, []);
  const reopened = h.track(
    new MessageInbox(
      { messages: channel, getState: () => h.botSession.getState() },
      h.eventStore,
      h.workerManager,
      "mini",
      engine,
    ),
  );
  const again = await reopened.submit(original, project);
  assert.equal(again.messageId, a.messageId);
  await assert.rejects(reopened.submit({ ...original, provider: "codex/else" }, project), /编号/);
  await assert.rejects(reopened.submit(original, { ...project, serverId: "else" }), /编号/);
  reopened.pump();
  await until(() => !reopened.active.size);
  assert.equal(calls, 1);
  assert.equal(channel.list(agentId).filter((m) => m.replyToMessageId === a.messageId).length, 1);
  await reopened.submit(request("another"), project);
  await until(() => !reopened.active.size);
  assert.equal(calls, 2);
  await channel.drain();
});

test("RC2 fourth message quotes the first of three concurrent project workers", async (t) => {
  const { mkdir } = await import("node:fs/promises");
  const { ParallelScheduler } = await import("../server/parallel-scheduler.ts");
  const roots = await makeHarness(t);
  const projects = Array.from({ length: 3 }, (_, i) => ({
    projectId: "p" + i,
    projectDisplayName: "Demo",
    projectKind: "git",
    projectRootPath: join(roots.dir, "repo" + i),
  }));
  await Promise.all(projects.map((p) => mkdir(p.projectRootPath)));
  const h = await makeHarness(t, { projects });
  h.messages.identity = await MessageIdentityLog.open(join(h.dir, "messages"), "mini");
  await h.messages.attachHistory(agentId, []);
  const tasks = () => h.eventStore.getProjection().tasks;
  h.workerManager.scheduler = new ParallelScheduler("mini", tasks);
  const inbox = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini"));
  const [first] = await Promise.all(
    projects.map((p) =>
      inbox.submit(request("实施变更"), {
        ...project,
        projectId: p.projectId,
        projectPath: p.projectRootPath,
      }),
    ),
  );
  await until(() => tasks().filter((x) => x.status === "running").length === 3 && !inbox.active.size);
  const a = tasks().find((x) => x.sourceMessageId === first.messageId);
  const fourth = request("补充", { replyToMessageId: first.messageId });
  const ack = await inbox.submit(fourth);
  await until(() => !inbox.active.size);
  assert.match(inbox.waitReason(agentId, ack.messageId), /原轮/);
  assert.equal(h.sentToWorkers.length, 0);
  await h.completeWorker(a.id, "first");
  inbox.pump();
  await until(() => h.sentToWorkers.length === 1 && !inbox.active.size);
  assert.equal(h.sentToWorkers[0].agentId, a.workerAgentId);
  assert.equal(tasks().filter((x) => x.status === "running").length, 3);
  await h.completeWorker(a.id, "next");
  assert.deepEqual(
    h.messages
      .list(agentId)
      .filter((m) => m.replyToMessageId === ack.messageId)
      .map((m) => m.text),
    ["next"],
  );
  assert.equal(h.sessions.length, 3);
});

test("RC2 host disabled tools are rejected without mutating memory or creating workers", async (t) => {
  const { inbox, h } = await setup(t, async () => "chat");
  inbox.hosts = h.hostRegistry;
  h.botSession.observeToolPolicy(agentId, [
    "corebot_dispatch_worker",
    "corebot_save_memory",
    "corebot_orchestrate_plan",
    "corebot_consult_advisor",
    "corebot_start_committee",
  ]);
  for (const tool of [
    "corebot_save_memory",
    "corebot_dispatch_worker",
    "corebot_orchestrate_plan",
    "corebot_consult_advisor",
    "corebot_start_committee",
  ])
    await assert.rejects(inbox.submit(request("执行示例", { mode: "auto", tool }), project), /停用/);
  assert.equal(h.eventStore.memory.active().length + h.sessions.length, 0);
});

test("RC2 waiting question stopped before slot release never runs or answers twice", async (t) => {
  const calls = [],
    gate = Promise.withResolvers();
  const { h, inbox, replies } = await setup(t, async ({ text }) => {
    calls.push(text);
    await gate.promise;
    return text;
  });
  try {
    const items = await Promise.all(Array.from({ length: 11 }, (_, i) => inbox.submit(request("long " + i))));
    await until(() => calls.length === 10);
    const waiting = items.find((a) => inbox.waitReason(agentId, a.messageId));
    assert.ok(waiting);
    const stop = request("停止", { replyToMessageId: waiting.messageId });
    const ack = await inbox.submit(stop);
    await until(() => replies(ack).length);
    gate.resolve();
    await until(() => !inbox.active.size);
    await inbox.submit(stop);
    inbox.pump();
    await until(() => !inbox.active.size);
    assert.equal(calls.length, 10);
    assert.equal(replies(waiting).length, 1);
    assert.match(replies(waiting)[0].text, /停止/);
    assert.ok(items.every((i) => replies(i).length === 1));
    assert.equal(h.sessions.length, 0);
  } finally {
    gate.resolve();
    await inbox.dispose();
  }
});
test("RC2 default intent keeps conceptual, historical and ambiguous noun phrases in chat", async (t) => {
  const { h, inbox, replies } = await setup(t, async () => "chat");
  for (const text of [
    "优化 React 渲染性能的常见做法",
    "重构和重写的区别",
    "确认一下昨天说的发布规则",
    "Review CAP theorem",
    "配置文件的作用",
    "Build vs buy",
    "部署流程",
    "优化算法的原理",
    "确认上次的决定",
    "更新有什么风险",
    "check your understanding",
    "怎么测试项目",
    "不要运行脚本",
  ]) {
    const a = await inbox.submit(request(text), project);
    await until(() => !inbox.active.size);
    assert.equal(h.sessions.length, 0, text);
    assert.equal(replies(a)[0]?.text, "chat", text);
  }
  for (const text of ["运行 node sample.mjs", "请修改 src/example.ts", "请在当前项目中修复这个错误"]) {
    await inbox.submit(request(text), project);
    await until(() => !inbox.active.size);
  }
  assert.equal(h.sessions.length, 3);
});
test("RC2 cold policy: no hook, disabled, revoked, malformed, unrelated and restored direct actions", async (t) => {
  const { h, inbox, replies } = await setup(t, async () => "chat");
  inbox.hosts = h.hostRegistry;
  const scope = { ...project, projectPath: h.hostRegistry.getProjects()[0].rootPath };
  const policy = (disabledTools) =>
    (h.paseo.config.get = async () => ({
      config: { mcp: { injectIntoAgents: false }, providers: { codex: { paseoTools: { disabledTools } } } },
    }));
  const explicit = () => request("execute", { tool: "corebot_dispatch_worker", mode: "auto" });
  const save = () => request("保存偏好", { tool: "corebot_save_memory", mode: "chat" });
  policy(["corebot_dispatch_worker", "corebot_save_memory"]);
  for (const m of [
    explicit(),
    request("运行脚本"),
    save(),
    request("执行任务", { tool: "corebot_orchestrate_plan", mode: "auto" }),
  ])
    await assert.rejects(inbox.submit(m, scope), /停用|禁止/);
  let cross = 0;
  inbox.remote = async () => {
    cross++;
  };
  await assert.rejects(inbox.submit(request("运行脚本"), { ...scope, serverId: "other" }));
  assert.equal(cross, 0);
  policy("broken");
  await assert.rejects(inbox.submit(explicit(), scope));
  h.paseo.config.get = async () => {
    throw Error("offline");
  };
  await assert.rejects(inbox.submit(explicit(), scope));
  const q = await inbox.submit(request("你好"), scope);
  await until(() => !inbox.active.size);
  assert.equal(replies(q)[0].text, "chat");
  policy(["corebot_consult_advisor"]);
  const mem = await inbox.submit(save());
  await until(() => !inbox.active.size);
  assert.match(replies(mem)[0].text, /保存/);
  const job = await inbox.submit(explicit(), scope);
  await until(() => !inbox.active.size);
  assert.equal(h.sessions.length, 1);
  policy(["corebot_send_to_worker"]);
  await assert.rejects(inbox.submit(request("补充", { replyToMessageId: job.messageId })), /停用/);
  const read = await inbox.submit(request("进度", { replyToMessageId: job.messageId }));
  await until(() => !inbox.active.size);
  assert.equal(replies(read).length, 1);
  assert.equal(h.sentToWorkers.length, 0);
});
test("RC2 plan progress and stop bind only the source plan including pending children", async (t) => {
  const { inbox, h, replies } = await setup(t, async () => "WRONG");
  inbox.hosts = h.hostRegistry;
  const scope = { ...project, projectPath: h.hostRegistry.getProjects()[0].rootPath };
  const start = async () => {
    const a = await inbox.submit(
      request("第一步\n第二步", { tool: "corebot_orchestrate_plan", mode: "auto" }),
      scope,
    );
    await until(() => !inbox.active.size);
    return a;
  };
  const a = await start(),
    b = await start();
  const control = async (text) => {
    const ack = await inbox.submit(request(text, { replyToMessageId: a.messageId }));
    await until(() => !inbox.active.size);
    return replies(ack)[0]?.text;
  };
  assert.match(await control("进度"), /运行中/);
  const items = (m) => h.eventStore.getProjection().tasks.filter((r) => r.sourceMessageId === m.messageId);
  const active = items(a).find((x) => x.workerAgentId);
  h.workerAgents.get(active.workerAgentId).status = "idle";
  assert.match(await control("停止"), /停止/);
  assert.equal(items(a).length, 2);
  assert.ok(items(a).every((x) => x.status === "canceled" && x.results[0]?.deliveredAt));
  assert.deepEqual(
    items(b)
      .map((x) => x.status)
      .sort(),
    ["queued", "running"],
  );
  assert.equal(h.sessions.length, 2);
});

test("RC2 memory search, confirm, revision conflict, scope, update and forget", async (t) => {
  const { h } = await setup(t, async () => "chat");
  const { manageMemory } = await import("../server/memory-tools.ts");
  const rpc = (input) => manageMemory(h.botSession, h.eventStore, h.hostRegistry, { agentId, ...input });
  await h.eventStore.memory.save({ scope: "global", content: "上周约定" });
  await h.eventStore.memory.save({
    scope: "project",
    targetServerId: "mini",
    projectId: project.projectId,
    projectName: "Sample",
    content: "项目约定",
  });
  const rows = await rpc({ op: "search", query: "约定" });
  assert.deepEqual(
    rows.map((r) => r.content),
    ["上周约定"],
  );
  const { id, revision } = rows[0];
  const edit = { id, revision, op: "edit", content: "本周约定", confirm: true };
  await assert.rejects(rpc({ ...edit, confirm: false }));
  await assert.rejects(rpc({ ...edit, projectId: project.projectId, serverId: "mini" }));
  await rpc(edit);
  await assert.rejects(rpc({ id, revision, op: "forget", confirm: true }));
  const [updated] = await rpc({ op: "search", query: "本周" });
  assert.equal(updated.id, id);
  assert.notEqual(updated.revision, revision);
  const forget = { op: "forget", id, revision: updated.revision, confirm: true };
  h.botSession.observeToolPolicy(agentId, ["corebot_forget_memory"]);
  await assert.rejects(rpc(forget));
  h.botSession.observeToolPolicy(agentId, []);
  await rpc(forget);
  assert.equal(h.eventStore.memory.active().length, 1);
  assert.equal(h.eventStore.memory.active()[0].content, "项目约定");
});
for (const phase of ["before", "in-flight"])
  test("RC2 durable cancel during worker creation " + phase, async (t) => {
    const { inbox, h, replies } = await setup(t, async () => "chat");
    const gate = Promise.withResolvers(),
      entered = Promise.withResolvers();
    const intercept = async () => {
      entered.resolve();
      await gate.promise;
    };
    if (phase === "before") {
      const old = h.workerManager.workerMode.bind(h.workerManager);
      let n = 0;
      h.workerManager.workerMode = async (...a) => {
        if (++n === 2) await intercept();
        return old(...a);
      };
    } else {
      interceptStop(t, async id => {
        const task = h.eventStore.getProjection().tasks[0];
        assert.equal(task.workerAgentId,id);
        h.workerAgents.get(id).status = "idle";
        await h.workerManager.handleWorkerCanceled(task.id,task.turnId);
      });
      for (const method of ["ref", "create"]) {
        const old = h.paseo.workspaces[method];
        const wrap = (handle) => {
          const create = handle.agents.create;
          handle.agents.create = async (...a) => {
            await intercept();
            const res = await create(...a);
            return res;
          };
          return handle;
        };
        h.paseo.workspaces[method] = (...a) => {
          const w = old(...a);
          return w.then ? w.then(wrap) : wrap(w);
        };
      }
    }
    try {
      const a = await inbox.submit(request("运行脚本"), project);
      await entered.promise;
      const stop = await inbox.submit(request("停止", { replyToMessageId: a.messageId }));
      await until(() => replies(stop).length);
      assert.match(replies(stop)[0].text, /停止.*核对|停止.*确认/);
      gate.resolve();
      await until(() => !inbox.active.size);
      const task = h.eventStore.getProjection().tasks[0];
      assert.equal(task.status, "canceled");
      assert.equal(h.sessions.length, phase === "before" ? 0 : 1);
      assert.equal(replies(a).length, 1);
      assert.match(replies(a)[0].text, /停止/);
      await h.workerManager.maintain();
      assert.equal(replies(a).length, 1);
    } finally {
      gate.resolve();
      await inbox.dispose();
    }
  });

test("RC2.1 remote new project preflight keeps the same request, without affecting chat or accepted jobs", async (t) => {
  const { inbox, h, replies } = await setup(t, async (input) => "local:" + input.provider);
  const scope = { ...project, serverId: "peer", projectPath: "/registered" };
  const attempts = [],
    targets = [];
  const option = { provider: "codex", model: "peer-only", id: "codex/peer-only" };
  inbox.hosts = {
    getProvidersForHost: async (id) => {
      targets.push(id);
      return [
        option,
        option,
        { provider: "other", model: "x", id: "other/x" },
        { provider: "codex", id: "codex", model: "" },
      ];
    },
  };
  inbox.remote = async (job, agent) => {
    attempts.push(job);
    await h.messages.independentReply(agent, "answer-" + job.jobId, job.messageId, "已确认");
    return "done";
  };
  const initial = request("运行脚本", { provider: "codex/local-only" });
  const refusal = await inbox.submit(initial, scope);
  assert.deepEqual(refusal, {
    kind: "remote-model",
    clientMessageId: initial.clientMessageId,
    serverId: "peer",
    provider: initial.provider,
    models: [option.id],
  });
  assert.equal(h.messages.list(agentId).length, 0);
  assert.equal(attempts.length, 0);
  const explicit = await inbox.submit({ ...initial, tool: "corebot_dispatch_worker" }, scope);
  assert.equal(explicit.kind, "remote-model");
  const chat = await inbox.submit(request("你好", { provider: initial.provider }), scope);
  await until(() => replies(chat).length);
  assert.equal(replies(chat)[0].text, "local:" + initial.provider);
  const quote = await inbox.submit(
    request("再解释一下", { provider: initial.provider, replyToMessageId: replies(chat)[0].id }),
    scope,
  );
  await until(() => replies(quote).length);
  assert.equal(replies(quote)[0].text, "local:" + initial.provider);
  assert.deepEqual(targets, ["peer", "peer"]);
  const selected = { ...initial, provider: option.id };
  const accepted = await inbox.submit(selected, scope);
  await until(() => attempts.length && !inbox.active.size);
  inbox.hosts.getProvidersForHost = async () => {
    throw Error("directory changed");
  };
  assert.equal((await inbox.submit(selected, scope)).messageId, accepted.messageId);
  await assert.rejects(inbox.submit(initial, scope), /编号/);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].inbox.provider, option.id);
  assert.equal(attempts[0].text, initial.text);
  assert.equal(attempts[0].scope.serverId, "peer");
  assert.equal(h.sessions.length, 0);
});
test("RC2.1 missing remote catalog does not assert incompatibility or dispatch", async (t) => {
  const { inbox, h } = await setup(t);
  const scope = { ...project, serverId: "peer", projectPath: "/registered" };
  for (const lookup of [
    async () => [],
    async () => {
      throw Error("private cause");
    },
  ]) {
    inbox.hosts = { getProvidersForHost: lookup };
    await assert.rejects(inbox.submit(request("实现功能"), scope), /未能核实目标机器/);
  }
  assert.equal(h.messages.list(agentId).length, 0);
});

import { interceptStop } from "./stop-transport.mjs";
for (const phase of [
  "canceled first",
  "cancel then lost ACK",
  "completed",
  "failed",
  "run",
  "attempt",
  "worker",
  "permission",
  "unconfirmed",
  "transport",
  "ownership",
]) {
  test("RC2.1 stop acknowledgement tracks the same run: " + phase, async (t) => {
    const { h, inbox, replies } = await setup(t);
    const first = await inbox.submit(request("执行脚本"), project);
    await until(() => !inbox.active.size);
    const row = h.eventStore.getProjection().tasks[0];
    const worker = h.workerAgents.get(row.workerAgentId);
    const calls = [];
    const trace = [];
    const update = h.eventStore.updateTask.bind(h.eventStore);
    t.mock.method(h.eventStore, "updateTask", async (...args) => {
      const res = await update(...args);
      if (args[1].status === "canceled") trace.push([args[1].lastError, !!res]);
      return res;
    });
    interceptStop(t, async (id) => {
      calls.push(id);
      if (phase === "transport") throw Error("unknown delivery");
      if (phase === "unconfirmed") return;
      worker.status = "idle";
      worker.activeTurn = null;
      if (phase === "permission") {
        worker.pendingPermissions = [{ id: "pending" }];
        await update(row.id, { status: "waiting_decision" });
      }
      if (phase === "canceled first" || phase === "cancel then lost ACK") {
        await h.workerManager.handleWorkerCanceled(row.id, row.turnId);
        if (phase === "cancel then lost ACK") throw Error("lost ACK");
      }
      if (phase === "completed") await h.completeWorker(row.id, "有效终答");
      if (phase === "failed") await h.failWorker(row.id, "failure");
      if (["run", "attempt", "worker"].includes(phase)) {
        // The real store pins Worker IDs. Simulate a different snapshot at
        // the read boundary, rather than sending an ignored patch to that store.
        if (phase === "worker") {
          const get = h.eventStore.getTask.bind(h.eventStore);
          t.mock.method(h.eventStore, "getTask", (key) =>
            key === row.id
              ? {
                  ...get(key),
                  workerAgentId: "another",
                  status: "canceled",
                  results: [{ runId: row.runId, status: "canceled", sourceMessageId: row.sourceMessageId }],
                }
              : get(key),
          );
          assert.notEqual(h.eventStore.getTask(row.id).workerAgentId, row.workerAgentId);
        } else {
          await update(
            row.id,
            phase === "run" ? { runId: randomUUID() } : { attempt: (row.attempt || 0) + 1 },
          );
          await update(row.id, { status: "canceled" });
        }
      }
    });
    if (phase === "ownership") worker.workspaceId = "unrelated";
    const req = request("停止", { replyToMessageId: first.messageId });
    const stop = await inbox.submit(req);
    await until(() => !inbox.active.size);
    assert.equal((await inbox.submit(req)).messageId, stop.messageId);
    await until(() => !inbox.active.size);
    assert.deepEqual(calls, phase === "ownership" ? [] : [row.workerAgentId]);
    assert.equal(replies(stop).length, 1);
    const ack = replies(stop)[0].text;
    if (phase.startsWith("cancel")) {
      assert.equal(replies(first).length, 1);
      assert.equal(replies(first)[0].text, "任务已停止。");
      assert.equal(h.eventStore.getTask(row.id).results.length, 1);
      assert.equal(trace.filter((x) => x[1]).length, 1);
      assert.match(ack, /本轮已停止/, JSON.stringify({ ack, trace }));
    } else if (phase === "completed") assert.match(ack, /本轮已完成/);
    else if (phase === "failed") assert.match(ack, /本轮执行失败/);
    else if (["run", "attempt", "worker"].includes(phase)) assert.match(ack, /轮次.*变化/);
    else if (phase === "ownership") assert.match(ack, /未能.*停止.*归属|权限/);
    else {
      assert.match(ack, /等待.*确认|尚未确认/);
      assert.equal(replies(first).length, 0);
      if (phase === "permission") assert.equal(h.eventStore.getTask(row.id).status, "waiting_decision");
    }
    if (!phase.startsWith("cancel")) assert.doesNotMatch(ack, /已停止/);
  });
}

test("RC2.1 private question reaches only one local model, no history or disk content, same key after restart", async (t) => {
  const gate = Promise.withResolvers(),
    calls = [];
  const { h, inbox } = await setup(t, async (input) => {
    calls.push(input);
    await gate.promise;
    return "PRIVATE_REPLY";
  });
  const req = {
    op: "submit",
    agentId,
    hostId: "mini",
    clientMessageId: randomUUID(),
    provider: "codex/local",
    text: "PRIVATE_QUESTION",
    attachment: { kind: "text", text: "PRIVATE_BODY" },
  };
  const check = { op: "read", agentId, hostId: req.hostId, clientMessageId: req.clientMessageId };
  try {
    for (const extra of [
      { hostId: "other" },
      { tool: "corebot_save_memory" },
      { projectId: "p" },
      { replyToMessageId: "x" },
      { text: "/corebot execute" },
      { attachment: { kind: "text", text: "\0bad" } },
      { attachment: { kind: "text", text: "k".repeat(16385) } },
      { attachment: { kind: "text", text: "好".repeat(6000) } },
      { attachment: { kind: "text", text: "valid", path: "/private" } },
      { attachment: { kind: "text", text: "Authorization: Bearer synthetic" } },
      { attachment: { kind: "png", data: "aHR0cDovL2JhZA==" } },
      { attachment: { kind: "png", data: "!" } },
      { attachment: { kind: "png", data: "A".repeat(280000) } },
    ])
      assert.equal((await inbox.privateQuestion({ ...req, ...extra })).status, "rejected");
    assert.equal(calls.length, 0);
    for (const ack of await Promise.all([req, req, check].map((x) => inbox.privateQuestion(x))))
      assert.equal(ack.status, "pending");
    await until(() => calls.length);
    assert.equal(calls[0].attachment.text, req.attachment.text);
    assert.deepEqual(calls[0].context, { quote: undefined, recent: [], notes: [], matches: [], older: [] });
    assert.equal((await inbox.privateQuestion({ ...req, text: "changed" })).status, "rejected");
    gate.resolve();
    await until(() => inbox.calls.size === 0);
    for (const input of [check, req]) {
      const ack = await inbox.privateQuestion(input);
      assert.equal(ack.status, "done");
      assert.equal(ack.answer, "PRIVATE_REPLY");
    }
    await inbox.dispose();
    const after = h.track(
      new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async () => {
        calls.push("again");
        return "duplicate";
      }),
    );
    assert.equal((await after.privateQuestion(check)).status, "unknown");
    assert.equal((await after.privateQuestion(req)).status, "unknown");
    assert.equal(calls.length, 1);
    assert.equal(
      h.messages.list(agentId).length +
        h.eventStore.memory.active().length +
        h.sentToBot.length +
        h.sessions.length,
      0,
    );
    const fs = await import("node:fs/promises");
    for (const path of await fs.readdir(h.dir, { recursive: true })) {
      const f = join(h.dir, path);
      if ((await fs.stat(f)).isFile()) assert.ok(!(await fs.readFile(f)).includes("PRIVATE_"));
    }
  } finally {
    gate.resolve();
  }
});

test("RC2.1 busy binding before stop says not submitted, no delayed cancellation", async (t) => {
  const { h, inbox, replies } = await setup(t);
  const a = await inbox.submit(request("运行脚本"), project);
  await until(() => !inbox.active.size);
  const row = h.eventStore.getProjection().tasks[0];
  let count = 0;
  interceptStop(t, async () => {
    count++;
  });
  h.workerManager.operating.add(row.id);
  const ack = await inbox.submit(request("停止", { replyToMessageId: a.messageId }));
  await until(() => !inbox.active.size);
  h.workerManager.operating.delete(row.id);
  inbox.pump();
  await until(() => !inbox.active.size);
  assert.equal(count, 0);
  assert.match(replies(ack)[0].text, /未提交停止.*稍后重试/);
});
