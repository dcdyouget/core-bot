import { join } from "node:path";
import assert from "node:assert/strict";
import { makeHarness, makeReadOnlySimulation } from "./orchestration-harness.mjs";
import test from "node:test";

const { selectWorkerModel, inferTaskKind } = await import("../server/model-selector.ts");
const { CoreBotEventStore } = await import("../server/event-store.ts");
const { HostRegistry } = await import("../server/host-registry.ts");
const { WorkerManager } = await import("../server/worker-manager.ts");
const { BotSessionManager } = await import("../server/bot-session.ts");
const { MessageChannel } = await import("../server/message-channel.ts");
const { createCoreBotTools } = await import("../server/bot-tools.ts");

test("multi-model selector handles explicit choice, taskKind auto-selection, profile matching and provider contrast", () => {
  const availableProviders = [
    { id: "codex/gpt-5.4", provider: "codex", model: "gpt-5.4", label: "Codex · GPT-5.4" },
    { id: "codex/gpt-5-mini", provider: "codex", model: "gpt-5-mini", label: "Codex · GPT-5 Mini" },
    {
      id: "antigravity/gemini-4-neon",
      provider: "antigravity",
      model: "gemini-4-neon",
      label: "Antigravity · Neon",
    },
    {
      id: "antigravity/gemini-4-flash",
      provider: "antigravity",
      model: "gemini-4-flash",
      label: "Antigravity · Flash",
    },
  ];
  const profiles = [
    {
      id: "document-writer",
      name: "文档写作",
      provider: "antigravity",
      model: "gemini-4-neon",
      notes: "用于撰写 README、技术文档、设计方案和报告。",
    },
  ];

  // 1. Explicit provider always wins
  const explicit = selectWorkerModel({
    explicitProvider: "codex/gpt-5-mini",
    availableProviders,
    profiles,
    taskKind: "deep_analysis",
  });
  assert.equal(explicit.providerSpec, "codex/gpt-5-mini");

  // 2. Docs task automatically matches the doc-writer profile
  const docs = selectWorkerModel({
    availableProviders,
    profiles,
    title: "更新 README 与 API 文档",
    mandate: "整理最新接口使用指南",
  });
  assert.equal(docs.effectiveTaskKind, "docs");
  assert.equal(docs.profile?.id, "document-writer");
  assert.equal(docs.providerSpec, "antigravity/gemini-4-neon");

  // 3. Code task does NOT misuse the doc-writer profile
  const code = selectWorkerModel({
    availableProviders,
    profiles,
    taskKind: "code",
  });
  assert.equal(code.profile, null);
  assert.equal(code.providerSpec, "codex/gpt-5.4");

  // 4. Fast task selects a fast/lightweight model
  const fast = selectWorkerModel({
    availableProviders,
    profiles,
    taskKind: "fast",
  });
  assert.match(fast.providerSpec, /(mini|flash)/);

  // 5. Contrast avoids the specified provider family
  const contrast = selectWorkerModel({
    availableProviders,
    profiles: [],
    taskKind: "advisor",
    avoidProviderFamilies: ["codex"],
  });
  assert.equal(contrast.providerSpec, "antigravity/gemini-4-neon");
  assert.equal(contrast.contrastSatisfied, true);

  // 6. Single provider family falls back transparently
  const singleFamily = selectWorkerModel({
    availableProviders: availableProviders.slice(0, 2),
    profiles: [],
    taskKind: "committee",
    avoidProviderFamilies: ["codex"],
    avoidModels: ["codex/gpt-5.4"],
  });
  assert.equal(singleFamily.providerSpec, "codex/gpt-5-mini");
  assert.equal(singleFamily.contrastSatisfied, false);
  assert.match(singleFamily.reason, /回退/);
  assert.equal(inferTaskKind({ presetId: "review" }), "review");
});

async function waitForReceipt(receipt) {
  let timer;
  try {
    await Promise.race([
      receipt,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("subscription receipt did not finish in 2s")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

test("native receipt completes only after the subscription change is committed", async (t) => {
  const h = await makeHarness(t);
  const start = await h.workerManager.dispatchWorker({
    title: "receipt", mandate: "inspect", projectId: "proj-econtrol",
  });
  assert.equal(start.ok, true);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const update = h.eventStore.updateTask.bind(h.eventStore);
  h.eventStore.updateTask = async (...args) => {
    if (args[1].nativeSubscribed === true) {
      entered.resolve();
      await release.promise;
    }
    return update(...args);
  };
  h.emitBotTimeline({
    agentId: "bot-main",
    event: {
      type: "timeline",
      item: {
        type: "tool_call", name: "paseo.subscribe_agent", status: "completed",
        input: { agentId: start.task.workerAgentId },
      },
    },
  });
  const receipt = h.botSession.sync;
  try {
    await waitForReceipt(entered.promise);
    assert.equal(h.eventStore.getTask(start.task.id).nativeSubscribed, false);
  } finally {
    release.resolve();
    await waitForReceipt(receipt);
  }
  assert.equal(h.eventStore.getTask(start.task.id).nativeSubscribed, true);
  assert.equal(h.eventStore.getTask(start.task.id).notificationMode, "native_subscription");
});

test("native durable subscription suppresses duplicate plugin reports while fallback still notifies once", async (t) => {
  const h = await makeHarness(t);
  assert.equal(h.hostRegistry.isOrchestrationEnabled(), true);

  // Task 1: main bot subscribes via Paseo native subscribe_agent
  const d1 = await h.workerManager.dispatchWorker({
    title: "排查日志",
    mandate: "查看错误日志",
    projectId: "proj-econtrol",
    taskKind: "deep_analysis",
  });
  assert.equal(d1.ok, true);
  assert.equal(d1.subscription?.recommended, true);
  assert.deepEqual(d1.subscription?.args, { agentId: d1.task.workerAgentId });

  // Simulate main bot calling Paseo's subscribe_agent tool on its timeline
  h.emitBotTimeline({
    agentId: "bot-main",
    event: {
      type: "timeline",
      item: {
        type: "tool_call",
        name: "paseo.subscribe_agent",
        status: "completed",
        input: { agentId: d1.task.workerAgentId },
      },
    },
  });
  // record() appends this receipt synchronously to the primary session chain.
  await waitForReceipt(h.botSession.sync);
  assert.equal(h.eventStore.getTask(d1.task.id)?.nativeSubscribed, true);
  assert.equal(h.eventStore.getTask(d1.task.id)?.notificationMode, "native_subscription");

  // Completing task 1 updates EventStore without sending a duplicate [Worker 汇报] prompt
  await h.completeWorker(d1.task.id, "根因已定位在 auth.ts");
  assert.equal(h.eventStore.getTask(d1.task.id)?.status, "completed");
  assert.equal(h.sentToBot.length, 0);

  // Inspecting by workerAgentId works for native subscription wakeups
  const inspected = await h.workerManager.inspectWorker({ workerAgentId: d1.task.workerAgentId });
  assert.equal(inspected.ok, true);
  assert.equal(inspected.task?.id, d1.task.id);
  assert.match(inspected.recentSummary, /auth\.ts/);

  // Task 2: NOT natively subscribed -> plugin watcher fallback notifies main bot exactly once
  const d2 = await h.workerManager.dispatchWorker({
    title: "检查测试",
    mandate: "运行单元测试",
    projectId: "proj-econtrol",
  });
  assert.equal(d2.ok, true);
  await h.completeWorker(d2.task.id, "全部测试通过");
  await h.completeWorker(d2.task.id, "全部测试通过");
  assert.equal(h.sentToBot.length, 1);
  assert.match(h.sentToBot[0].text, /全部测试通过/);
});

test("serial and parallel DAG launches roots in parallel, injects upstream summaries, and handles fail_fast / continue", async (t) => {
  const h = await makeReadOnlySimulation(t);

  // Cycle rejection before creating any worker
  const cyclic = await h.workerManager.orchestratePlan({
    name: "循环测试",
    tasks: [
      { key: "a", title: "A", mandate: "A", projectId: "proj-econtrol", dependsOnKeys: ["b"] },
      { key: "b", title: "B", mandate: "B", projectId: "proj-econtrol", dependsOnKeys: ["a"] },
    ],
  });
  assert.equal(cyclic.ok, false);
  assert.match(cyclic.error, /循环依赖/);
  assert.equal(h.sessions.length, 0);

  // Diamond DAG: (issues || code) -> fix -> review
  const plan = await h.workerManager.orchestratePlan({
    name: "Issue 分析修复审查",
    sourceMessageId: "user-msg-1",
    tasks: [
      {
        key: "issues",
        title: "分析 Issues",
        mandate: "收集重要 Issue",
        projectId: "proj-econtrol",
        presetId: "investigate",
        taskKind: "deep_analysis",
      },
      {
        key: "code",
        title: "检查代码",
        mandate: "检查相关模块",
        projectId: "proj-econtrol",
        presetId: "investigate",
        taskKind: "code",
      },
      {
        key: "fix",
        title: "修复问题",
        mandate: "按上游分析实施修复",
        projectId: "proj-econtrol",
        dependsOnKeys: ["issues", "code"],
        presetId: "bugfix",
        workspaceMode: "worktree",
      },
      {
        key: "review",
        title: "交叉审查",
        mandate: "审查修复改动",
        projectId: "proj-econtrol",
        dependsOnKeys: ["fix"],
        presetId: "review",
        taskKind: "review",
      },
    ],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.launchedCount, 2);
  assert.equal(plan.queuedCount, 2);
  assert.equal(h.sessions.length, 2);

  const byKey = Object.fromEntries(plan.tasks.map((x) => [x.key, x]));
  assert.equal(h.eventStore.getTask(byKey.fix.taskId)?.status, "queued");
  assert.equal(h.eventStore.getTask(byKey.fix.taskId)?.sourceMessageId, "user-msg-1");
  assert.equal(h.eventStore.getTask(byKey.review.taskId)?.status, "queued");

  // Completing both roots concurrently must launch "fix" exactly once with both summaries!
  await Promise.all([
    h.completeWorker(byKey.issues.taskId, "Issue #42 是 P0 崩溃"),
    h.completeWorker(byKey.code.taskId, "崩溃位于 parser.ts:88"),
  ]);
  assert.equal(h.sessions.length, 3);
  const fixTask = h.eventStore.getTask(byKey.fix.taskId);
  assert.equal(fixTask?.status, "running");
  assert.equal(fixTask?.workspaceMode, "worktree");
  const fixSession = h.sessions.find((s) => s.agentId === fixTask.workerAgentId);
  assert.match(fixSession.prompt, /Issue #42 是 P0 崩溃/);
  assert.match(fixSession.prompt, /崩溃位于 parser\.ts:88/);

  // Completing "fix" launches "review" automatically with a contrasting provider family!
  await h.completeWorker(byKey.fix.taskId, "已修复空指针并补充单测");
  assert.equal(h.sessions.length, 4);
  const reviewTask = h.eventStore.getTask(byKey.review.taskId);
  assert.equal(reviewTask?.status, "running");
  assert.notEqual(
    reviewTask.provider?.split("/")[0],
    fixTask.provider?.split("/")[0],
    "dependent review should contrast with upstream coding worker provider family",
  );
  const reviewSession = h.sessions.find((s) => s.agentId === reviewTask.workerAgentId);
  assert.match(reviewSession.prompt, /已修复空指针并补充单测/);
  assert.match(reviewSession.prompt, /Do NOT edit/);

  // Test fail_fast cascade vs continue policy
  const root = await h.workerManager.dispatchWorker({
    title: "前置构建",
    mandate: "执行构建",
    projectId: "proj-econtrol",
  });
  const failFastChild = await h.workerManager.dispatchWorker({
    title: "部署验证",
    mandate: "验证构建产物",
    projectId: "proj-econtrol",
    dependsOn: [root.task.id],
    dependencyFailurePolicy: "fail_fast",
  });
  const continueChild = await h.workerManager.dispatchWorker({
    title: "失败归档汇总",
    mandate: "汇总构建日志",
    projectId: "proj-econtrol",
    dependsOn: [root.task.id],
    dependencyFailurePolicy: "continue",
  });
  assert.equal(failFastChild.queuedForDependencies, true);
  assert.equal(continueChild.queuedForDependencies, true);

  await h.failWorker(root.task.id, "compile error");
  assert.equal(h.eventStore.getTask(failFastChild.task.id)?.status, "canceled");
  assert.match(h.eventStore.getTask(failFastChild.task.id)?.lastError, /fail_fast/);
  assert.equal(h.eventStore.getTask(continueChild.task.id)?.status, "running");
});

test("worker handoff transfers full context to a fresh worker sub-session while main bot stays orchestrator", async (t) => {
  const h = await makeReadOnlySimulation(t);
  const first = await h.workerManager.dispatchWorker({
    sourceMessageId: "orig-user-msg",
    title: "排查性能瓶颈",
    mandate: "分析查询慢的原因",
    projectId: "proj-econtrol",
    presetId: "investigate",
  });
  await h.completeWorker(first.task.id, "确认 N+1 查询出现在 repo.ts");

  const handoff = await h.workerManager.handoffWorker({
    fromTaskId: first.task.id,
    taskDescription: "在独立 worktree 中实施批量查询优化并补测",
    context: "排查阶段已完成，需要转入开发实现阶段",
    relevantFiles: [{ path: "src/repo.ts", note: "N+1 查询所在文件" }],
    currentState: "已复现慢查询，未修改代码",
    whatWasTried: ["加索引效果不明显"],
    decisions: ["改用 IN 批量查询"],
    acceptanceCriteria: ["单测通过", "查询次数降至 1 次"],
    constraints: ["不改公开 API 签名"],
    presetId: "implement",
    provider: "antigravity/gemini-4-neon",
    workspaceMode: "worktree",
    archiveSource: true,
  });
  assert.equal(handoff.ok, true);
  assert.equal(handoff.sourceArchived, true);
  assert.deepEqual(h.archivedWorkers, [first.task.workerAgentId]);
  assert.equal(handoff.task.orchestrationKind, "handoff");
  assert.equal(handoff.task.parentTaskId, first.task.id);
  assert.equal(handoff.task.sourceMessageId, "orig-user-msg");
  assert.equal(handoff.task.workspaceMode, "worktree");
  assert.equal(handoff.task.provider, "antigravity/gemini-4-neon");
  // Main bot session itself was NEVER replaced or handed off
  assert.equal(h.botSession.getState().agentId, "bot-main");

  const session = h.sessions.find((s) => s.agentId === handoff.task.workerAgentId);
  assert.match(session.title, /^\[Handoff\]/);
  assert.equal(session.parent.agentId, "bot-main");
  assert.match(session.prompt, /## Task/);
  assert.match(session.prompt, /src\/repo\.ts/);
  assert.match(session.prompt, /加索引效果不明显/);
  assert.match(session.prompt, /改用 IN 批量查询/);
  assert.match(session.prompt, /确认 N\+1 查询出现在 repo\.ts/);
});

test("committee launches two contrasting read-only workers in parallel and supports cross-review exchange", async (t) => {
  const h = await makeReadOnlySimulation(t);
  const cmt = await h.workerManager.startCommittee({
    sourceMessageId: "cmt-msg",
    topic: "多机同步架构选型",
    problemPrompt: "分析冲突解决策略与离线重放方案",
    projectId: "proj-econtrol",
  });
  assert.equal(cmt.ok, true);
  assert.equal(cmt.members.length, 2);
  assert.equal(cmt.contrastingProviders, true);

  const [mA, mB] = cmt.members;
  assert.equal(mA.orchestrationKind, "committee_member");
  assert.equal(mB.orchestrationKind, "committee_member");
  assert.equal(mA.orchestrationGroupId, cmt.groupId);
  assert.equal(mB.orchestrationGroupId, cmt.groupId);
  assert.notEqual(mA.provider.split("/")[0], mB.provider.split("/")[0]);

  for (const member of [mA, mB]) {
    const s = h.sessions.find((x) => x.agentId === member.workerAgentId);
    assert.match(s.prompt, /Do NOT edit, create, or delete any files/);
    assert.match(s.config.systemPrompt, /Do NOT edit, create, or delete any files/);
  }

  // Exchange before completion is rejected
  const tooEarly = await h.workerManager.exchangeCommitteeRound({ groupId: cmt.groupId });
  assert.equal(tooEarly.ok, false);

  await h.completeWorker(mA.id, "方案 A：基于逻辑时钟的增量合并");
  await h.completeWorker(mB.id, "方案 B：基于快照检查点的状态同步");

  const exchanged = await h.workerManager.exchangeCommitteeRound({
    groupId: cmt.groupId,
    focus: "对比离线断网 7 天后的恢复开销",
  });
  assert.equal(exchanged.ok, true);
  assert.equal(h.sentToWorkers.length, 2);
  const toA = h.sentToWorkers.find((x) => x.agentId === mA.workerAgentId);
  const toB = h.sentToWorkers.find((x) => x.agentId === mB.workerAgentId);
  assert.match(toA.text, /方案 B：基于快照检查点的状态同步/);
  assert.match(toA.text, /Do NOT edit/);
  assert.match(toB.text, /方案 A：基于逻辑时钟的增量合并/);
  assert.equal(h.eventStore.getTask(mA.id)?.status, "running");
  assert.equal(h.eventStore.getTask(mB.id)?.status, "running");
});

test("advisor launches a contrasting read-only second-opinion worker with forwarded skill and source context", async (t) => {
  const h = await makeReadOnlySimulation(t);
  const worker = await h.workerManager.dispatchWorker({
    sourceMessageId: "adv-msg",
    title: "重构队列",
    mandate: "优化任务调度队列",
    projectId: "proj-econtrol",
    provider: "codex/gpt-5.4",
  });
  await h.completeWorker(worker.task.id, "已完成队列拆分，等待审查");

  const advice = await h.workerManager.consultAdvisor({
    topic: "检查队列并发安全性",
    question: "该队列重构是否存在竞态或内存泄漏风险？",
    considered: "考虑过单锁队列但担心吞吐",
    relevantFiles: ["server/worker-manager.ts"],
    sourceTaskId: worker.task.id,
    forwardedSkill: { name: "/unslop", args: "--risk" },
    persistent: true,
  });
  assert.equal(advice.ok, true);
  assert.equal(advice.persistent, true);
  assert.equal(advice.contrastingProvider, true);
  assert.equal(advice.task.orchestrationKind, "advisor");
  assert.equal(advice.task.parentTaskId, worker.task.id);
  assert.equal(advice.task.sourceMessageId, "adv-msg");
  assert.equal(advice.task.provider?.split("/")[0], "antigravity");

  const session = h.sessions.find((s) => s.agentId === advice.task.workerAgentId);
  assert.match(session.title, /^\[Advisor\]/);
  assert.match(session.prompt, /Invoke the `unslop` skill against this task/);
  assert.match(session.prompt, /Skill arguments: --risk/);
  assert.match(session.prompt, /已完成队列拆分，等待审查/);
  assert.match(session.prompt, /server\/worker-manager\.ts/);
  assert.match(session.prompt, /Do NOT edit, create, or delete any files/);
});

test("bot tools expose all orchestration tools and system prompt documents sub-session-only orchestration", async (t) => {
  const h = await makeHarness(t);
  const tools = createCoreBotTools({
    messages: h.messages,
    hostRegistry: h.hostRegistry,
    eventStore: h.eventStore,
    workerManager: h.workerManager,
    decisionRouter: { createQuestionDecision: async () => ({ id: "d1" }) },
  });
  const names = new Set(tools.map((tool) => tool.name));
  for (const expected of [
    "corebot_list_targets",
    "corebot_dispatch_worker",
    "corebot_orchestrate_plan",
    "corebot_handoff_worker",
    "corebot_start_committee",
    "corebot_committee_exchange",
    "corebot_consult_advisor",
    "corebot_inspect_worker",
  ]) {
    assert.ok(names.has(expected), `missing tool ${expected}`);
  }

  const prompt = h.botSession.buildSystemPrompt({ workspaceMode: "directory" }, {});
  assert.match(prompt, /均由主会话控制子会话，绝不替换或交接主会话本身/);
  assert.match(prompt, /subscribe_agent/);
  assert.match(prompt, /corebot_orchestrate_plan/);
  assert.match(prompt, /corebot_handoff_worker/);
  assert.match(prompt, /corebot_start_committee/);
  assert.match(prompt, /corebot_consult_advisor/);
});

const node = (key) => ({ key, title: key, mandate: key, projectId: "proj-econtrol" });
test("QA 02/03/15 - alias diamond persists before launch and archive freezes A", async (t) => {
  const h = await makeHarness(t);
  const plan = await h.workerManager.orchestratePlan({
    name: "qa",
    tasks: [
      node(" a "),
      node("b"),
      { ...node("c"), dependsOn: ["a", " b"] },
      { ...node("d"), dependsOn: ["c"] },
    ],
  });
  assert.equal(plan.launchedCount, 2);
  const [a, b, c] = plan.tasks;
  await h.completeWorker(a.taskId, "first");
  const handoff = await h.workerManager.handoffWorker({
    fromTaskId: a.taskId,
    title: "handover",
    taskDescription: "go",
    context: "ok",
    currentState: "ok",
    archiveSource: true,
  });
  assert.equal(handoff.task.title, "[Handoff] handover");
  assert.equal(h.eventStore.getTask(a.taskId).status, "completed");
  await h.completeWorker(b.taskId, "second");
  assert.match(
    h.sessions.find((s) => s.agentId === h.eventStore.getTask(c.taskId).workerAgentId).prompt,
    /first/,
  );
});
for (const reason of [
  "usageLimitExceeded: You have hit your usage limit",
  "model unavailable: provider offline",
  "subscription expired",
  "authentication_error",
]) {
  test("QA 01 - both dependency policies wait for " + reason, async (t) => {
    const h = await makeHarness(t);
    const plan = await h.workerManager.orchestratePlan({
      name: "qa",
      tasks: [
        node("x"),
        ...["continue", "fail_fast"].map((policy) => ({
          ...node(policy),
          dependsOnKeys: ["x"],
          dependencyFailurePolicy: policy,
        })),
      ],
    });
    await h.failWorker(plan.tasks[0].taskId, reason);
    assert.deepEqual(
      plan.tasks.map((p) => h.eventStore.getTask(p.taskId).status),
      ["paused_model", "queued", "queued"],
    );
  });
}
test("QA 08/12 - top-level profile wins, invalid and detached sources cannot dispatch", async (t) => {
  const h = await makeHarness(t, {
    config: { agentProfiles: [{ id: "doc", provider: "antigravity", model: "gemini-4-neon" }] },
  });
  const d = await h.workerManager.dispatchWorker({ ...node("a"), profileId: "doc" });
  assert.equal(d.task.provider, "antigravity/gemini-4-neon");
  await h.completeWorker(d.task.id, "stored");
  h.workerAgents.get(d.task.workerAgentId).labels["paseo.parent-agent-id"] = "foreign";
  assert.equal(
    (await h.workerManager.consultAdvisor({ topic: "x", question: "?", sourceTaskId: d.task.id })).ok,
    false,
  );
  assert.equal((await h.workerManager.dispatchWorker({ ...node("b"), profileId: "missing" })).ok, false);
  assert.equal(h.sessions.length, 1);
});
test("QA 04 - native nested receipt and unsubscribe", async (t) => {
  const h = await makeHarness(t);
  const d = await h.workerManager.dispatchWorker(node("a"));
  const agentId = d.task.workerAgentId;
  for (const tool of ["subscribe_agent", "unsubscribe_agent"]) {
    h.emitBotTimeline({
      agentId: "bot-main",
      event: {
        type: "timeline",
        item: {
          type: "tool_call",
          status: "completed",
          mcp: { server: "paseo", tool },
          detail: {
            type: "unknown",
            input: { agentId },
            output: JSON.stringify({ subscription: { agentId } }),
          },
        },
      },
    });
    const end = Date.now() + 2000;
    while (
      h.eventStore.getTask(d.task.id).nativeSubscribed !== (tool === "subscribe_agent") &&
      Date.now() < end
    )
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(h.eventStore.getTask(d.task.id).nativeSubscribed, tool === "subscribe_agent");
  }
});

test("QA 02 - plan schema is strict at both levels and dispatch has no side effects for invalid graphs", async (t) => {
  const h = await makeHarness(t);
  const tool = createCoreBotTools(h).find((t) => t.name === "corebot_orchestrate_plan");
  for (const bad of [
    { dependsOn: ["a"], dependsOnKeys: ["a"] },
    { dependsOnKey: ["a"] },
    { dependOn: ["a"] },
  ]) {
    assert.equal(
      tool.input.safeParse({ name: "x", tasks: [node("a"), { ...node("b"), ...bad }] }).success,
      false,
    );
  }
  assert.equal(tool.input.safeParse({ name: "x", tasks: [node("a")], unknown: 1 }).success, false);
  for (const bad of [
    { dependsOn: ["a", " a "] },
    { dependsOn: ["x"] },
    { profileId: "missing" },
    { dependsOn: ["b"] },
  ]) {
    const res = await h.workerManager.orchestratePlan({
      name: "qa",
      tasks: [node("a"), { ...node("b"), ...bad }],
    });
    assert.equal(res.ok, false);
  }
  assert.equal(h.eventStore.getProjection().tasks.length, 0);
  assert.equal(h.sessions.length, 0);
});

test("QA 01 - same-session resume, double click, stale failure, and exactly one downstream", async (t) => {
  const h = await makeHarness(t, { ack: true });
  const d = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
  await h.workerManager.dispatchWorker({ ...node("b"), dependsOn: [d.task.id] });
  await h.workerManager.handleWorkerFailed(d.task.id, "You’ve hit your usage limit.", "old");
  h.workerAgents.get(d.task.workerAgentId).status = "error";
  const paused = h.eventStore.getTask(d.task.id);
  const params = {
    agentId: "bot-main",
    taskId: d.task.id,
    action: "resume",
    provider: d.task.provider,
    pauseId: paused.pause.id,
  };
  const results = await Promise.allSettled([
    h.workerManager.recover(params),
    h.workerManager.recover(params),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, JSON.stringify(results));
  assert.equal(h.sentToWorkers.length, 1);
  const current = h.eventStore.getTask(d.task.id);
  assert.equal(current.attempt, 1);
  assert.equal(current.status, "running");
  assert.equal(current.runId, paused.runId);
  assert.equal(current.workerAgentId, paused.workerAgentId);
  assert.equal(current.workspaceId, paused.workspaceId);
  await h.workerManager.handleWorkerFailed(d.task.id, "late", "old");
  assert.equal(h.eventStore.getTask(d.task.id).status, "running");
  h.timelineEntries
    .get(current.workerAgentId)
    .push({ item: { type: "assistant_message", text: "done" }, turnId: "resumed" });
  await h.completeWorker(d.task.id, "done");
  await h.completeWorker(d.task.id, "done");
  assert.equal(h.sessions.length, 2);
  assert.equal(h.workspaces.length, 1);
  await assert.rejects(h.workerManager.recover(params), /暂停记录/);
});
test("QA 01 - unavailable explicit model pauses before opening worktree, retry creates exactly once", async (t) => {
  const h = await makeHarness(t);
  const result = await h.workerManager.dispatchWorker({
    ...node("a"),
    workspaceMode: "worktree",
    provider: "codex/missing",
  });
  assert.equal(result.task.status, "paused_model");
  assert.equal(h.sessions.length, 0);
  assert.equal(h.workspaces.length, 1);
  await h.workerManager.recover({
    agentId: "bot-main",
    action: "resume",
    taskId: result.task.id,
    pauseId: result.task.pause.id,
    provider: "codex/gpt-5.4",
  });
  assert.equal(h.sessions.length, 1);
  assert.equal(h.workspaces.length, 2);
});
test("QA 01/04 - a paused primary holds dispatch and frozen reports, reload keeps pause until native ack", async (t) => {
  const h = await makeHarness(t, { ack: true });
  const { task } = await h.workerManager.dispatchWorker(node("a"));
  const queued = await h.workerManager.dispatchWorker({ ...node("b"), dependsOn: [task.id] });
  await h.botSession.failure("subscription expired", "old");
  const pause = await h.messages.loadPause("bot-main");
  assert.equal(pause.id, h.botSession.getState().pause.id);
  await h.completeWorker(task.id, "saved");
  await h.workerManager.maintain();
  assert.equal(h.sentToBot.length, 0);
  assert.equal(h.sessions.length, 1);
  await h.workerManager.recover({
    agentId: "bot-main",
    action: "resume",
    provider: "codex/gpt-5.4",
    pauseId: pause.id,
  });
  assert.equal(await h.messages.loadPause("bot-main"), null);
  assert.equal(h.botSession.getState().agentId, "bot-main");
  for (let i = 0; i < 40 && h.sessions.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  await h.workerManager.maintain();
  await h.workerManager.maintain();
  assert.equal(h.eventStore.getTask(queued.task.id).status, "running");
  assert.equal(h.sentToBot.filter((m) => m.text.includes("saved")).length, 1);
});
test("QA 01 - provider switch includes one continuation, same-provider config readback, rejected switch never sends", async () => {
  const { continueAgent } = await import("../server/native-session.ts");
  const agent = { id: "agent", currentModeId: "auto", provider: "codex", model: "original" };
  const sends = [],
    calls = [];
  const ref = { refresh: async () => ({ agent }), send: async (...args) => sends.push(args) };
  const connect = async (origin, target, run) =>
    run({
      getLastServerInfoMessage: () => ({ features: { providerSwitching: true } }),
      switchAgentProvider: async (id, opts) => {
        calls.push([id, opts]);
        return { deliveryStatus: "queued" };
      },
      setAgentModel: async (id, model, opts) => {
        calls.push([id, opts]);
        agent.model = model;
      },
    });
  assert.equal(
    await continueAgent("one", "two", ref, "antigravity/next", "auto", "continue", "msg", connect),
    true,
  );
  assert.equal(calls[0][1].messageId, "msg");
  assert.equal(calls[0][1].text, "continue");
  assert.equal(sends.length, 0);
  await assert.rejects(
    continueAgent("one", "two", ref, "antigravity/next", "auto", "continue", "msg", async () => {
      throw Error("unavailable");
    }),
  );
  assert.equal(sends.length, 0);
  await continueAgent("one", "two", ref, "codex/next", "auto", "continue", "msg", connect);
  assert.equal(sends.length, 1);
  assert.equal(calls[1][1].expectedProvider, "codex");
});
test("QA 01/11 - same-provider restricted mode, no elevation across providers or on followups", async (t) => {
  const h = await makeHarness(t, { mode: "auto" });
  const first = await h.workerManager.dispatchWorker(node("one"));
  assert.equal(h.sessions[0].config.modeId, "auto");
  await h.completeWorker(first.task.id, "done");
  h.workerAgents.get(first.task.workerAgentId).currentModeId = "full-access";
  assert.equal(
    (await h.workerManager.followupWorker({ taskId: first.task.id, action: "send", message: "next" })).ok,
    false,
  );
  assert.equal(h.sentToWorkers.length, 0);
  const res = await h.workerManager.dispatchWorker({ ...node("b"), provider: "antigravity/gemini-4-neon" });
  assert.equal(res.ok, false);
  assert.equal(h.sessions.length, 1);
});
test("QA 03/07/14 - old graph consumes frozen summary while a new followup retains its own quote and delivery id", async (t) => {
  const h = await makeHarness(t);
  const agent = "bot-main";
  await h.messages.attachHistory(agent, []);
  for (const id of ["original", "M1", "M2"])
    await h.messages.write(agent, () => ({
      role: "user",
      id,
      text: id,
      createdAt: new Date().toISOString(),
      turnId: id,
    }));
  const { task: a } = await h.workerManager.dispatchWorker({ ...node("a"), sourceMessageId: "original" });
  const { task: b } = await h.workerManager.dispatchWorker(node("b"));
  await h.workerManager.dispatchWorker({ ...node("c"), dependsOn: [a.id, b.id] });
  await h.completeWorker(a.id, "frozen");
  assert.ok(h.eventStore.getTask(a.id).steps.every((s) => s.status === "skipped"));
  const next = await h.workerManager.followupWorker({
    action: "send",
    message: "next",
    sourceMessageId: "M1",
    taskId: a.id,
  });
  assert.ok(next.ok, next.error);
  const ack = await h.messages.publish(agent, "ack", a.id, "M1", undefined, "progress");
  assert.equal(ack.replyToMessageId, "M1");
  await h.completeWorker(b.id, "second");
  assert.match(h.sessions[2].prompt, /frozen/);
  assert.equal(h.sessions.length, 3);
  await h.completeWorker(a.id, "new");
  const reports = await Promise.all(
    ["one", "two"].map((text) => h.messages.publish(agent, text, a.id, "M2", next.runId, "final")),
  );
  assert.equal(reports[0].id, reports[1].id);
  assert.equal(reports[0].replyToMessageId, "M1");
  const old = await h.messages.publish(agent, "old", a.id, undefined, a.runId, "final");
  assert.equal(old.replyToMessageId, "original");
  assert.equal(h.messages.list(agent).filter((m) => m.id === reports[0].id).length, 1);
  await h.workerManager.maintain();
  assert.ok(h.eventStore.getTask(a.id).results.every((r) => r.deliveredAt));
});
test("QA 09 - real profile notes mentioning Gemini or MiniMax cannot override fast model ranking", () => {
  const availableProviders = ["gemini-4-neon", "gemini-4-carbon"].map((model) => ({
    id: "antigravity/" + model,
    provider: "antigravity",
    model,
    label: model,
  }));
  const profile = {
    id: "review",
    name: "独立交叉复核",
    notes: "由 Gemini 对 Codex 和 MiniMax 的输出进行复核",
    model: "gemini-4-neon",
    provider: "antigravity",
  };
  for (const candidates of [availableProviders, [...availableProviders].reverse()]) {
    const select = (taskKind, profiles) =>
      selectWorkerModel({ availableProviders: candidates, profiles, taskKind });
    const fast = select("fast", [profile]);
    assert.equal(fast.profile, null);
    assert.equal(fast.providerSpec, "antigravity/gemini-4-carbon");
    assert.equal(select("review", [profile]).profile.id, "review");
    assert.equal(
      select("fast", [profile, { ...profile, id: "quick", name: "Quick summarizer" }]).profile.id,
      "quick",
    );
  }
});

test("QA 09/16 - deterministic fast and single-family model choice", async (t) => {
  const models = ["gemini-4-neon", "gemini-4-carbon", "MiniMax-M3"].map((model) => ({
    id: "antigravity/" + model,
    model,
    provider: "antigravity",
    label: model,
  }));
  for (const availableProviders of [models, [...models].reverse()]) {
    assert.equal(
      selectWorkerModel({ availableProviders, profiles: [], taskKind: "fast" }).providerSpec,
      "antigravity/gemini-4-carbon",
    );
  }
  const h = await makeReadOnlySimulation(t, {
    providers: [
      {
        enabled: true,
        provider: "antigravity",
        status: "ready",
        models: models.slice(0, 2).map((m) => ({ id: m.model })),
      },
    ],
  });
  const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: models[0].id });
  await h.completeWorker(task.id, "answer");
  const advisor = await h.workerManager.consultAdvisor({
    topic: "topic",
    question: "?",
    sourceTaskId: task.id,
  });
  assert.equal(advisor.task.provider, models[1].id);
  assert.match(advisor.task.modelSelectionReason, /回退/);
  assert.equal(advisor.task.lifetime, "temporary");
});

test("QA 05 - idle grace, preview, opt-in archive, protection for pending work and persistent agents", async (t) => {
  const h = await makeHarness(t);
  const tasks = [];
  for (const key of ["idle", "persistent", "busy", "unknown", "open", "lost", "worktree", "unreported"]) {
    const { task } = await h.workerManager.dispatchWorker({
      ...node(key),
      lifetime: key === "persistent" ? "persistent" : "temporary",
      workspaceMode: key === "worktree" ? "worktree" : "directory",
    });
    await h.completeWorker(task.id, "ok");
    if (key !== "unreported") await h.eventStore.receipt(task.id, task.runId, "deliveredAt");
    const live = h.workerAgents.get(task.workerAgentId);
    live.updatedAt = new Date().toISOString();
    live.title = key;
    if (key === "busy") live.nextTurnPending = true;
    if (key === "lost") delete live.metadata["coreBot.role"];
    tasks.push(task);
  }
  const original = h.paseo.agents.ref;
  h.paseo.agents.list = async () => ({ entries: [], pageInfo: {} });
  h.paseo.agents.ref = (id) => ({
    ...original(id),
    queue: { list: async () => ({ items: [] }) },
    backgroundWork: {
      list: async () => {
        if (h.workerAgents.get(id)?.title === "unknown") throw Error("unavailable");
        return [];
      },
    },
  });
  await h.workerManager.maintain();
  assert.deepEqual(h.workerManager.archiveCandidates(), []);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 25 * 3600000);
  await h.workerManager.recover({ agentId: "bot-main", taskId: tasks[4].id, action: "opened" });
  await h.workerManager.maintain();
  assert.deepEqual(h.workerManager.archiveCandidates(), [tasks[0].id]);
  assert.equal(h.archivedWorkers.length, 0);
  h.settings.archivePolicy = "auto";
  await h.workerManager.maintain();
  assert.deepEqual(h.archivedWorkers, [tasks[0].workerAgentId]);
  const finished = h.eventStore.getTask(tasks[0].id);
  assert.equal(finished.status, "completed");
  assert.equal(finished.autoArchived, true);
  assert.equal(finished.summary, "ok");
});

test("QA 04/17 - foreign receipt, old sequence, failed unsubscribe and late fallback are safe", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker(node("x"));
  const agentId = task.workerAgentId;
  assert.equal(await h.workerManager.setNativeSubscribedByWorker(agentId, true, "foreign", 9), false);
  assert.equal(await h.workerManager.setNativeSubscribedByWorker(agentId, true, "mini", 10, true), true);
  assert.equal(h.eventStore.getTask(task.id).nativeSubscribed, false);
  await h.workerManager.setNativeSubscribedByWorker(agentId, true, "mini", 12);
  await h.workerManager.setNativeSubscribedByWorker(agentId, false, "mini", 11);
  assert.equal(h.eventStore.getTask(task.id).nativeSubscribed, true);
  await h.completeWorker(task.id, "done");
  await h.workerManager.inspectWorker({ workerAgentId: agentId });
  assert.equal(h.sentToBot.length, 0);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 65000);
  await h.workerManager.maintain();
  await h.workerManager.maintain();
  assert.equal(h.sentToBot.length, 1);
  const { subscriptionReceipt } = await import("../server/subscriptions.ts");
  for (const [server, output] of [
    ["other", "{}"],
    ["paseo", '{"isError":true}'],
    ["paseo", '{"subscription":{"agentId":"other"}}'],
  ]) {
    assert.equal(
      subscriptionReceipt({
        type: "tool_call",
        status: "completed",
        mcp: { server, tool: "unsubscribe_agent" },
        detail: { input: { agentId }, output },
      }),
      undefined,
    );
  }
});

test("QA 01/02 - graph snapshot and paused model survive disk reload, obsolete attempts rejected", async (t) => {
  const h = await makeHarness(t);
  const plan = await h.workerManager.orchestratePlan({
    name: "graph",
    tasks: [node("a"), { ...node("b"), dependsOn: ["a"] }],
  });
  const taskId = plan.tasks[0].taskId;
  const prior = h.eventStore.getTask(taskId);
  await h.failWorker(taskId, "subscription expired");
  assert.equal(await h.eventStore.updateTask(taskId, { status: "failed" }, prior), undefined);
  const store = new CoreBotEventStore({
    dataDir: join(h.dir, "data"),
    botWorkspacePath: join(h.dir, "bot"),
    serverId: "mini",
  });
  await store.init();
  t.after(() => store.dispose());
  assert.equal(store.getTask(taskId).pause.id, h.eventStore.getTask(taskId).pause.id);
  assert.equal(store.getTask(plan.tasks[1].taskId).dependencyRuns[taskId], prior.runId);
  assert.equal(store.getTask(plan.tasks[1].taskId).status, "queued");
  assert.equal(store.getTask(taskId).pendingDispatch.projectId, "proj-econtrol");
});

test("QA 01 - billing probe and notification failure cannot become a model pause", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker(node("a"));
  for (const reason of ["quota query failed: subscription expired", "Worker subscription failed"]) {
    await h.workerManager.handleWorkerFailed(task.id, reason);
    assert.equal(h.eventStore.getTask(task.id).status, "running");
  }
  assert.match(h.eventStore.getTask(task.id).quotaQueryError, /quota query/);
  assert.equal(h.eventStore.getTask(task.id).notificationError, "Worker subscription failed");
  await h.workerManager.setNativeSubscribedByWorker(task.workerAgentId, true, task.targetServerId, 87);
  assert.equal(h.eventStore.getTask(task.id).notificationError, "");
  assert.match(h.eventStore.getTask(task.id).quotaQueryError, /quota query/);
  await Promise.all([
    h.workerManager.handleWorkerFailed(task.id, "failed to fetch usage: token expired"),
    h.failWorker(task.id, "business API 401 authentication error"),
  ]);
  assert.equal(h.eventStore.getTask(task.id).status, "failed");
});

test("QA 05 - six independent workers share one project directory and have unique native identities", async (t) => {
  const h = await makeHarness(t);
  h.workspaces.length = 0;
  await Promise.all(Array.from({ length: 6 }, (_, i) => h.workerManager.dispatchWorker(node("r" + i))));
  assert.equal(h.workspaces.length, 1);
  assert.equal(new Set(h.sessions.map((s) => s.agentId)).size, 6);
  assert.equal(new Set(h.sessions.map((s) => s.idempotencyKey)).size, 6);
  assert.ok(h.sessions.every((s) => s.labels["core-bot.owner"] === "core-bot-bot-main"));
});

test("QA 04 - per-run report acknowledgement survives crash before receipt and a later recall", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker(node("a"));
  await h.completeWorker(task.id, "ok");
  const final = await h.messages.publish("bot-main", "once", task.id, undefined, task.runId, "final");
  await h.messages.manage("bot-main", final.id);
  const reloaded = new MessageChannel(
    join(h.dir, "messages"),
    () => {},
    undefined,
    (id) => h.eventStore.getTask(id),
  );
  await reloaded.attachHistory("bot-main", []);
  h.botSession.messages = reloaded;
  await h.workerManager.maintain();
  assert.ok(h.eventStore.getTask(task.id).results[0].deliveredAt);
  await reloaded.publish("bot-main", "duplicate", task.id, undefined, task.runId, "final");
  assert.deepEqual(reloaded.list("bot-main"), []);
});

test("QA 01/02 - missing creation acknowledgement binds the existing worker with zero replays", async (t) => {
  const h = await makeHarness(t);
  const ws = h.paseo.workspaces.ref;
  h.paseo.workspaces.ref = (input) => {
    const handle = ws(input);
    const create = handle.agents.create;
    handle.agents.create = async (payload) => {
      await create(payload);
      throw Error("connection timed out");
    };
    return handle;
  };
  h.paseo.agents.list = async () => ({
    entries: [...h.workerAgents.values()].map((agent) => ({ agent })),
    pageInfo: {},
  });
  const result = await h.workerManager.dispatchWorker(node("a"));
  assert.equal(result.ok, false);
  const task = h.eventStore.getProjection().tasks[0];
  assert.equal(task.pause.pending, true);
  await h.workerManager.reconcileResume(task);
  const restored = h.eventStore.getTask(task.id);
  assert.equal(restored.workerAgentId, h.sessions[0].agentId);
  assert.equal(restored.status, "running");
  assert.equal(h.sessions.length, 1);
  assert.equal(h.sentToWorkers.length, 0);
});

test("QA 06/10 - self replica fills missing old records, preserves tombstones and never executes them", async (t) => {
  const h = await makeHarness(t);
  const original = { role: "user", text: "previous", id: "old-query", createdAt: "2026-01-01T00:00:00Z" };
  const replica = {
    localHistory: () => [original, { ...original, id: "gone", removed: true }],
    remote: () => [],
    key: (id) => id,
    publish: async (rows) => assert.deepEqual(rows, []),
  };
  const channel = new MessageChannel(join(h.dir, "history"), () => {}, replica);
  await channel.attachHistory("new", []);
  assert.deepEqual(
    channel.list("new").map((r) => r.id),
    ["old-query"],
  );
  assert.equal(channel.search("new", "previous").length, 1);
  channel.begin("new", "background");
  h.timelineEntries.set("new", [
    { item: { type: "assistant_message", text: "private" }, turnId: "background" },
  ]);
  await channel.finish(h.paseo, "new", "background", { kind: "completed" });
  assert.deepEqual(
    channel.list("new").map((r) => r.id),
    ["old-query"],
  );
  assert.equal(h.sentToWorkers.length, 0);
});

test("QA 14 - todo replaces template steps and unfinished work stays unverified", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker(node("steps"));
  await h.eventStore.updateTask(task.id, {
    steps: [
      { id: "real", source: "todo", title: "open", status: "pending", updatedAt: new Date().toISOString() },
    ],
  });
  await h.completeWorker(task.id, "result");
  assert.deepEqual(
    h.eventStore.getTask(task.id).steps.map(({ id, status }) => [id, status]),
    [["real", "unverified"]],
  );
});

test("QA 01/12 - historical quota recovery requires explicit confirmation for the exact archived worker", async (t) => {
  let restored = 0;
  const h = await makeHarness(t, {
    unarchive: async (origin, target, id) => {
      assert.equal(origin, "mini");
      assert.equal(target, "mini");
      assert.equal(id, worker.id);
      restored++;
      worker.archivedAt = null;
    },
  });
  const { task } = await h.workerManager.dispatchWorker(node("legacy"));
  const worker = h.workerAgents.get(task.workerAgentId);
  const old = {
    ...task,
    id: "old-quota",
    status: "failed",
    lastError: "usageLimitExceeded",
    ownerGroup: undefined,
    runId: undefined,
    results: undefined,
  };
  await h.eventStore.createTask(old);
  worker.metadata = { ...worker.metadata, ["coreBot.taskId"]: old.id };
  worker.status = "closed";
  worker.archivedAt = new Date().toISOString();
  const recover = (confirmArchivedAt) =>
    h.workerManager.recover({ taskId: old.id, agentId: "bot-main", action: "legacy", confirmArchivedAt });
  const check = await recover();
  assert.equal(check.archivedAt, worker.archivedAt);
  assert.equal(h.eventStore.getTask(old.id).status, "failed");
  assert.equal(restored, 0);
  await assert.rejects(() => recover("stale"), /归档证明/);
  worker.labels["paseo.parent-agent-id"] = "other";
  await assert.rejects(() => recover(check.archivedAt), /归属/);
  worker.labels["paseo.parent-agent-id"] = "bot-main";
  assert.equal(restored, 0);
  await recover(check.archivedAt);
  assert.equal(restored, 1);
  const current = h.eventStore.getTask(old.id);
  assert.equal(current.status, "paused_model");
  assert.equal(current.results[0].status, "failed");
  assert.equal(current.workerAgentId, task.workerAgentId);
  assert.equal(h.sessions.length, 1);
  assert.equal(h.sentToWorkers.length, 0);
  await assert.rejects(() => recover(check.archivedAt), /历史额度/);
});

test("QA2 recovery never resends a successful send without a visible receipt", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
  await h.workerManager.handleWorkerFailed(task.id, "subscription expired", "old");
  h.workerAgents.get(task.workerAgentId).status = "error";
  const pauseId = h.eventStore.getTask(task.id).pause.id;
  const params = { agentId: "bot-main", taskId: task.id, action: "resume", provider: task.provider, pauseId };
  await h.workerManager.recover(params);
  await h.workerManager.recover(params);
  assert.equal(h.sentToWorkers.length, 1);
  const current = h.eventStore.getTask(task.id);
  await h.eventStore.updateTask(task.id, { pause: { ...current.pause, resumeStarted: 1 } }, current);
  h.workerAgents.get(task.workerAgentId).status = "idle";
  await h.workerManager.recover({ ...params, confirmRetry: true });
  assert.equal(h.sentToWorkers.length, 1);
  assert.equal(current.pause.resumeDelivery, "accepted");
});

for (const primary of [true, false]) {
  test(`QA2 ${primary ? "primary" : "worker"} legacy queue survives reload and incomplete history`, async (t) => {
    const h = await makeHarness(t);
    let taskId;
    if (primary) await h.botSession.failure("subscription expired", "old");
    else {
      const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
      taskId = task.id;
      await h.workerManager.handleWorkerFailed(taskId, "subscription expired", "old");
      h.workerAgents.get(task.workerAgentId).status = "idle";
    }
    const current = () => (taskId ? h.eventStore.getTask(taskId) : h.botSession.getState());
    const persist = async (pause) => {
      if (taskId)
        await h.eventStore.updateTask(taskId, { pause, requestId: "resume-" + pause.id }, current());
      else await h.botSession.setPause(pause);
    };
    const pause = { ...current().pause, pending: true };
    await persist(pause);
    const params = {
      agentId: "bot-main",
      taskId,
      action: "resume",
      provider: "codex/gpt-5.4",
      pauseId: pause.id,
      confirmRetry: true,
    };
    const original = h.paseo.agents.ref;
    let items = [];
    let complete = false;
    h.paseo.agents.ref = (id) => ({
      ...original(id),
      queue: { list: async () => ({ items, held: false }) },
      timeline: { refetch: async () => ({ entries: [], hasOlder: !complete, hasNewer: false }) },
    });
    await h.workerManager.recover(params);
    assert.equal(current().pause.pending, true);
    items = [{ id: "resume-" + pause.id }];
    await h.workerManager.recover(params);
    assert.equal(current().pause.resumeDelivery, "queued");
    if (primary) assert.equal((await h.messages.loadPause("bot-main")).resumeDelivery, "queued");
    items = [];
    complete = true;
    await h.workerManager.recover(params);
    assert.equal(h.sentToBot.length + h.sentToWorkers.length, 0);
    await persist({ ...pause, id: "legacy" });
    await h.workerManager.recover({ ...params, pauseId: "legacy", confirmRetry: false });
    assert.equal(h.sentToBot.length + h.sentToWorkers.length, 0);
    await h.workerManager.recover({ ...params, pauseId: "legacy" });
    assert.equal((primary ? h.sentToBot : h.sentToWorkers)[0].sendOpts.messageId, "resume-legacy");
  });
}

for (const queued of [false, true]) {
  test(`QA2 provider switch persists before dispatch and blocks replay after ${queued ? "queued" : "lost response"}`, async (t) => {
    const { registerHooks } = await import("node:module");
    const hook = registerHooks({
      resolve(id, context, next) {
        if (id === "@getpaseo/client/node")
          return {
            shortCircuit: true,
            url: "data:text/javascript,export const createHostClient=()=>globalThis.qa2Host",
          };
        return next(id, context);
      },
    });
    t.after(() => {
      hook.deregister();
      delete globalThis.qa2Host;
    });
    const h = await makeHarness(t);
    await h.botSession.failure("subscription expired", "old");
    const pauseId = h.botSession.getState().pause.id;
    const input = { agentId: "bot-main", action: "resume", provider: "antigravity/gemini-4-neon", pauseId };
    let online = false;
    let calls = 0;
    globalThis.qa2Host = {
      connect: async () => {
        if (!online) throw Error("connection timed out");
      },
      close: async () => {},
      getLastServerInfoMessage: () => ({ serverId: "mini", features: { providerSwitching: true } }),
      switchAgentProvider: async (_, opts) => {
        calls++;
        assert.equal(opts.messageId, "resume-" + pauseId);
        assert.equal((await h.messages.loadPause("bot-main")).resumeDelivery, "sending");
        if (queued) return { deliveryStatus: "queued" };
        throw Error("lost response");
      },
    };
    await assert.rejects(h.workerManager.recover(input), /connection timed out/);
    assert.ok(!(await h.messages.loadPause("bot-main")).pending);
    online = true;
    if (queued) await h.workerManager.recover(input);
    else await assert.rejects(h.workerManager.recover(input), /lost response/);
    assert.equal((await h.messages.loadPause("bot-main")).resumeDelivery, queued ? "queued" : "sending");
    await h.botSession.setPause(await h.messages.loadPause("bot-main"));
    await h.workerManager.recover({ ...input, confirmRetry: true });
    assert.equal(calls, 1);
  });
}

test("QA2 earlier timeline receipt wins over an empty queue and a stale pause", async (t) => {
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const pause = { ...h.botSession.getState().pause, pending: true, resumeDelivery: "accepted" };
  await h.botSession.setPause(pause);
  const original = h.paseo.agents.ref;
  let replace = true;
  const cursor = { epoch: "one", seq: 90 };
  h.paseo.agents.ref = (id) => ({
    ...original(id),
    timeline: {
      refetch: async (opts) => {
        if (opts.direction === "tail")
          return { hasOlder: true, hasNewer: false, entries: [], startCursor: cursor };
        assert.deepEqual(opts.cursor, cursor);
        if (replace) await h.botSession.setPause({ ...pause, id: "new" });
        return {
          endCursor: { epoch: "one", seq: 89 },
          entries: [
            { item: { type: "user_message", clientMessageId: "resume-" + pause.id }, turnId: "next" },
          ],
        };
      },
    },
  });
  await h.workerManager.reconcileResume();
  assert.equal(h.botSession.getState().pause.id, "new");
  replace = false;
  await h.botSession.setPause(pause);
  await h.workerManager.reconcileResume();
  assert.equal(await h.messages.loadPause("bot-main"), null);
  assert.equal(h.sentToBot.length, 0);
});

const qaQuota =
  "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 20m55s.";
for (const kind of ["completed", "failed", "error-only"]) {
  test("QA2 quota worker gates both policies " + kind, async (t) => {
    const h = await makeHarness(t);
    const plan = await h.workerManager.orchestratePlan({
      name: "quota",
      tasks: [
        node("x"),
        ...["continue", "fail_fast"].map((policy) => ({
          ...node(policy),
          dependsOnKeys: ["x"],
          dependencyFailurePolicy: policy,
        })),
      ],
    });
    const id = plan.tasks[0].taskId;
    const task = h.eventStore.getTask(id);
    h.timelineEntries.set(
      task.workerAgentId,
      kind === "error-only"
        ? []
        : [
            {
              item: { type: "assistant_message", text: qaQuota },
              turnId: "QA-quota",
              seqEnd: 1,
              timestamp: 1798265722994,
            },
          ],
    );
    h.workerAgents.get(task.workerAgentId).status = "idle";
    if (kind === "completed") await h.workerManager.handleWorkerTurnSettled(id, h.paseo, task.workerAgentId);
    else await h.workerManager.handleWorkerFailed(id, "provider_error " + qaQuota, "QA-quota");
    assert.deepEqual(
      plan.tasks.map((p) => h.eventStore.getTask(p.taskId).status),
      ["paused_model", "queued", "queued"],
    );
  });
}

test("QA2 primary quota through agent.turn.after", async (t) => {
  const os = (await import("node:os")).default;
  const { default: contribute } = await import("../index.server.ts");
  const h = await makeHarness(t);
  t.mock.method(os, "homedir", () => h.dir);
  let session;
  t.mock.method(BotSessionManager.prototype, "restoreExisting", async function () {
    session = this;
    this.state = { agentId: "primary-quota", workspaceId: "ws-bot", status: "idle", provider: "codex" };
  });
  const hooks = new Map();
  const stop = contribute({
    addHook(name, handler) {
      hooks.set(name, handler);
      return () => hooks.delete(name);
    },
    handle() {},
    registerSettings: () => ({
      read: async () => ({
        status: "ready",
        values: { dataDir: join(h.dir, "quota"), botWorkspacePath: h.dir },
      }),
      subscribe: () => () => {},
    }),
  });
  t.after(stop);
  for (const kind of ["completed", "failed", "error-only"]) {
    const agent = {
      id: "primary-quota",
      workspaceId: "ws-bot",
      metadata: { "coreBot.role": "main" },
      background: true,
    };
    const turnId = "QA-" + kind;
    h.timelineEntries.set(
      agent.id,
      kind === "error-only"
        ? []
        : [
            { item: { type: "turn_started" }, turnId },
            {
              item: { type: "assistant_message", text: qaQuota },
              turnId,
              seqEnd: 1,
              timestamp: 1798265722994,
            },
            { item: { type: "usage_updated" }, turnId },
          ],
    );
    const outcome =
      kind === "completed"
        ? { kind }
        : { kind: "failed", error: { code: "provider_error", message: qaQuota } };
    await hooks.get("agent.turn.after")({ agent, turnId, outcome }, { paseo: h.paseo });

    assert.equal(session.getState().pause.reason, qaQuota);
    assert.equal(session.getState().pause.turnId, turnId);
    await session.setPause(null);
  }
});

for (const primary of [true, false]) {
  test(`QA2 ${primary ? "primary" : "worker"} early turn acknowledgement survives projection refresh`, async (t) => {
    const h = await makeHarness(t, { ack: true });
    let taskId;
    if (primary) await h.botSession.failure("subscription expired", "old");
    else {
      const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
      taskId = task.id;
      await h.workerManager.handleWorkerFailed(taskId, "subscription expired", "old");
      h.workerAgents.get(task.workerAgentId).status = "error";
    }
    const current = () => (taskId ? h.eventStore.getTask(taskId) : h.botSession.getState());
    const input = {
      agentId: "bot-main",
      taskId,
      action: "resume",
      provider: "codex/gpt-5.4",
      pauseId: current().pause.id,
    };
    const original = h.paseo.agents.ref;
    h.paseo.agents.ref = (id) => {
      const ref = original(id);
      const send = ref.send;
      ref.send = async (...args) => {
        await send(...args);
        const snapshot = current();
        await h.eventStore.mergeAll();
        if (taskId) assert.notEqual(snapshot.pause, current().pause);
        await h.workerManager.reconcileResume(taskId ? snapshot : undefined);
        assert.equal(current().pause, null);
      };
      return ref;
    };
    await h.workerManager.recover(input);
    assert.equal(current().pause, null);
    assert.equal(h.sentToBot.length + h.sentToWorkers.length, 1);
  });
}

test("QA2 receipt lookup skips provider discovery and respects timestamp coverage", async (t) => {
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const pause = { ...h.botSession.getState().pause, pending: true, resumeStarted: Date.now() - 120000 };
  await h.botSession.setPause(pause);
  const original = h.paseo.agents.ref;
  let reads = 0;
  h.hostRegistry.fetchProvidersForHost = async () => {
    throw Error("no models");
  };
  h.paseo.agents.ref = (id) => ({
    ...original(id),
    timeline: {
      refetch: async () => {
        reads++;
        return {
          hasNewer: false,
          hasOlder: true,
          startCursor: { epoch: "one", seq: 9000 },
          entries: [
            {
              timestamp: new Date(pause.resumeStarted - 1000).toISOString(),
              item: { type: "assistant_message" },
            },
          ],
        };
      },
    },
    queue: { list: async () => ({ items: [], held: false }) },
  });
  const result = await h.workerManager.recover({ agentId: "bot-main", action: "receipt", pauseId: pause.id });
  assert.match(result.notice, /确认重试/);
  assert.equal(reads, 1);
  assert.equal(h.sentToBot.length, 0);
});

test("QA2 explicit send rejection restores model selection while a timeout stays uncertain", async (t) => {
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const pauseId = h.botSession.getState().pause.id;
  const original = h.paseo.agents.ref;
  let failure = "sendAgentMessage rejected";
  h.paseo.agents.ref = (id) => ({
    ...original(id),
    send: async () => {
      throw Error(failure);
    },
  });
  const input = { agentId: "bot-main", action: "resume", provider: "codex/gpt-5.4", pauseId };
  await assert.rejects(h.workerManager.recover(input), /sendAgentMessage rejected/);
  assert.ok(!(await h.messages.loadPause("bot-main")).pending);
  failure = "connection timed out";
  await assert.rejects(h.workerManager.recover(input), /connection timed out/);
  assert.equal((await h.messages.loadPause("bot-main")).resumeDelivery, "sending");
});

test("QA2 provider refusal permits choosing another model without losing a newer pause", async (t) => {
  const { registerHooks } = await import("node:module");
  const hook = registerHooks({
    resolve(id, context, next) {
      if (id === "@getpaseo/client/node")
        return {
          shortCircuit: true,
          url: "data:text/javascript,export const createHostClient=()=>globalThis.qa2RejectedHost",
        };
      return next(id, context);
    },
  });
  t.after(() => {
    hook.deregister();
    delete globalThis.qa2RejectedHost;
  });
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const pauseId = h.botSession.getState().pause.id;
  const input = { agentId: "bot-main", action: "resume", provider: "antigravity/gemini-4-neon", pauseId };
  let replace = false;
  globalThis.qa2RejectedHost = {
    connect: async () => {},
    close: async () => {},
    getLastServerInfoMessage: () => ({ serverId: "mini", features: { providerSwitching: true } }),
    switchAgentProvider: async () => {
      if (replace) await h.botSession.setPause({ ...h.botSession.getState().pause, resumeStarted: 123 });
      throw Object.assign(Error("provider declined"), { name: "AgentProviderSwitchError" });
    },
  };
  await assert.rejects(h.workerManager.recover(input), /provider declined/);
  assert.ok(!(await h.messages.loadPause("bot-main")).pending);
  replace = true;
  await assert.rejects(h.workerManager.recover(input), /provider declined/);
  assert.equal((await h.messages.loadPause("bot-main")).resumeStarted, 123);
});

test("QA2 worker state can be rebuilt during dispatch without losing host acceptance", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
  await h.workerManager.handleWorkerFailed(task.id, "subscription expired", "old");
  h.workerAgents.get(task.workerAgentId).status = "error";
  const current = () => h.eventStore.getTask(task.id);
  const snapshot = current();
  const original = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => {
    const ref = original(id);
    const send = ref.send;
    ref.send = async (...args) => {
      await send(...args);
      await h.eventStore.mergeAll();
    };
    return ref;
  };
  const context = h.botSession.messages.savedPrompt.bind(h.botSession.messages);
  h.botSession.messages.savedPrompt = async (key) => {
    await h.eventStore.mergeAll();
    return context(key);
  };
  await h.workerManager.recover({
    agentId: "bot-main",
    taskId: task.id,
    action: "resume",
    provider: task.provider,
    pauseId: snapshot.pause.id,
  });
  assert.equal(current().pause.resumeDelivery, "accepted");
  assert.equal(h.sentToWorkers.length, 1);
});

test("QA2 stale worker receipt cannot erase a replacement at the same attempt", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
  await h.workerManager.handleWorkerFailed(task.id, "subscription expired", "old");
  const current = () => h.eventStore.getTask(task.id);
  const pending = { ...current().pause, pending: true, resumeDelivery: "sending", resumeStarted: Date.now() };
  await h.eventStore.updateTask(task.id, { pause: pending, requestId: "resume-" + pending.id }, current());
  const stale = current();
  const original = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => ({
    ...original(id),
    timeline: {
      refetch: async () => {
        await h.eventStore.updateTask(
          task.id,
          { pause: { ...pending, resumeStarted: pending.resumeStarted + 2 } },
          stale,
        );
        await h.eventStore.mergeAll();
        return {
          entries: [{ item: { type: "user_message", clientMessageId: stale.requestId }, turnId: "new" }],
        };
      },
    },
  });
  await h.workerManager.reconcileResume(stale);
  assert.equal(current().pause.resumeStarted, pending.resumeStarted + 2);
  assert.equal(current().attempt, stale.attempt);
  assert.equal(h.sentToWorkers.length, 0);
});

test("BUG01 conditional receipt checks a same-attempt replacement inside the task write queue", async (t) => {
  const h = await makeHarness(t);
  const { task } = await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
  await h.workerManager.handleWorkerFailed(task.id, "subscription expired", "old");
  const current = () => h.eventStore.getTask(task.id);
  const pending = { ...current().pause, pending: true, resumeDelivery: "sending", resumeStarted: 123 };
  const requestId = "resume-" + pending.id;
  await h.eventStore.updateTask(task.id, { pause: pending, requestId }, current());
  const original = current();
  h.timelineEntries.set(task.workerAgentId, [
    { item: { type: "user_message", clientMessageId: requestId }, turnId: "receipt" },
  ]);
  const update = h.eventStore.updateTask.bind(h.eventStore);
  let replacement;
  h.eventStore.updateTask = (id, patch, ...args) => {
    if (patch.pause === null && !replacement)
      replacement = update(id, { pause: { ...pending, resumeStarted: 456 } }, original);
    return update(id, patch, ...args);
  };
  await h.workerManager.reconcileResume(original);
  assert.ok(await replacement);
  await h.eventStore.mergeAll();
  assert.equal(current().pause.resumeStarted, 456);
  assert.equal(current().attempt, original.attempt);
  assert.equal(current().status, original.status);
  assert.equal(current().turnId, original.turnId);
});

test("BUG01 primary receipt rechecks the saved pause while its read is in flight", async (t) => {
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const pending = {
    ...h.botSession.getState().pause,
    pending: true,
    resumeDelivery: "sending",
    resumeStarted: 123,
  };
  await h.botSession.setPause(pending);
  h.timelineEntries.set("bot-main", [
    { item: { type: "user_message", clientMessageId: "resume-" + pending.id }, turnId: "receipt" },
  ]);
  const read = h.messages.loadPause.bind(h.messages);
  let replacement;
  h.messages.loadPause = async (id) => {
    const old = await read(id);
    replacement = h.botSession.setPause({ ...pending, resumeStarted: 456 });
    return old;
  };
  const save = h.messages.savePause.bind(h.messages);
  const writes = [];
  h.messages.savePause = async (id, value) => {
    writes.push(value?.resumeStarted);
    await save(id, value);
  };
  await h.workerManager.reconcileResume();
  await replacement;
  assert.deepEqual(writes, [456]);
  assert.equal((await read("bot-main")).resumeStarted, 456);
  assert.equal(h.botSession.getState().pause.resumeStarted, 456);
});

test("BUG01 late create receipt binds once after empty lookups and a racing replacement", async (t) => {
  const h = await makeHarness(t);
  const workspace = h.paseo.workspaces.ref;
  h.paseo.workspaces.ref = (args) => {
    const handle = workspace(args);
    const create = handle.agents.create;
    handle.agents.create = async (payload) => {
      await create(payload);
      throw Error("connection timed out");
    };
    return handle;
  };
  let visible = false;
  h.paseo.agents.list = async () => ({
    entries: visible ? [...h.workerAgents.values()].map((agent) => ({ agent })) : [],
    pageInfo: {},
  });
  await h.workerManager.dispatchWorker(node("a"));
  const task = h.eventStore.getProjection().tasks[0];
  const current = () => h.eventStore.getTask(task.id);
  const input = { agentId: "bot-main", taskId: task.id, pauseId: task.pause.id };
  await h.eventStore.mergeAll();
  const receipt = await h.workerManager.recover({ ...input, action: "receipt" });
  assert.match(receipt.notice, /待核实/);
  await assert.rejects(
    h.workerManager.recover({
      ...input,
      action: "resume",
      provider: "codex/gpt-5.4",
      confirmRetry: true,
    }),
    /创建回执/,
  );
  assert.equal(h.sessions.length, 1);
  visible = true;
  const update = h.eventStore.updateTask.bind(h.eventStore);
  let replaced = false;
  h.eventStore.updateTask = (id, patch, ...args) => {
    if (patch.workerAgentId && !replaced) {
      replaced = true;
      void update(id, { pause: { ...task.pause, at: new Date(1).toISOString() } }, task);
    }
    return update(id, patch, ...args);
  };
  await assert.rejects(h.workerManager.reconcileResume(task), /创建记录/);
  assert.equal(current().pause.at, new Date(1).toISOString());
  assert.ok(!current().workerAgentId);
  await h.workerManager.reconcileResume(current());
  assert.equal(current().workerAgentId, h.sessions[0].agentId);
  assert.equal(current().pause, null);
  assert.equal(h.sessions.length, 1);
  assert.equal(h.sentToWorkers.length, 0);
});

test("BUG01 a model error after allocation cannot rotate the launch key or duplicate a hidden worker", async (t) => {
  const h = await makeHarness(t);
  const workspace = h.paseo.workspaces.ref;
  h.paseo.workspaces.ref = (args) => {
    const handle = workspace(args);
    const create = handle.agents.create;
    handle.agents.create = async (payload) => {
      await create(payload);
      throw Error("model not available");
    };
    return handle;
  };
  h.paseo.agents.list = async () => ({ entries: [], pageInfo: {} });
  await h.workerManager.dispatchWorker(node("a"));
  const task = h.eventStore.getProjection().tasks[0];
  assert.equal(task.pause.pending, true);
  assert.ok(!task.workerAgentId);
  await assert.rejects(
    h.workerManager.recover({
      agentId: "bot-main",
      taskId: task.id,
      pauseId: task.pause.id,
      action: "resume",
      provider: "codex/gpt-5-mini",
      confirmRetry: true,
    }),
    /创建回执/,
  );
  assert.equal(h.eventStore.getTask(task.id).launchKey, h.sessions[0].idempotencyKey);
  assert.equal(h.sessions.length, 1);
});

test("BUG01 stale primary receipt leaves a newer persisted pause intact after refresh", async (t) => {
  const h = await makeHarness(t);
  await h.botSession.failure("subscription expired", "old");
  const pending = {
    ...h.botSession.getState().pause,
    pending: true,
    resumeDelivery: "sending",
    resumeStarted: 123,
  };
  await h.botSession.setPause(pending);
  const latest = { ...pending, resumeStarted: 789 };
  await h.messages.savePause("bot-main", latest);
  h.timelineEntries.set("bot-main", [
    { item: { type: "user_message", clientMessageId: "resume-" + pending.id }, turnId: "receipt" },
  ]);
  await h.workerManager.reconcileResume();
  assert.deepEqual(await h.messages.loadPause("bot-main"), JSON.parse(JSON.stringify(latest)));
  assert.equal(h.botSession.getState().pause.resumeStarted, 789);
  assert.equal(h.sentToBot.length, 0);
});

for (const scenario of ["refused", "unknown", "allocated", "prompt", "stale", "foreign", "wrong workspace"]) {
  test(`BUG01 native creation snapshots: ${scenario}`, async (t) => {
    const h = await makeHarness(t);
    const original = h.paseo.workspaces.ref;
    const calls = [];
    h.paseo.agents.list = async () => ({ entries: [], pageInfo: {} });
    h.paseo.workspaces.ref = (args) => {
      const handle = original(args);
      const create = handle.agents.create;
      handle.agents.create = async (options) => {
        calls.push({
          key: options.idempotencyKey,
          workspaceId: handle.id,
          provider: options.config.provider,
        });
        if (calls.length > 1) return create(options);
        const snapshot = {
          kind: "agent",
          idempotencyKey: options.idempotencyKey,
          workspaceId: handle.id,
          agentId: null,
          revision: 1,
          phase: "accepted",
          error: null,
        };
        options.onEvent(snapshot);
        if (scenario === "allocated" || scenario === "prompt")
          options.onEvent({
            ...snapshot,
            revision: 2,
            phase: scenario === "allocated" ? "agent_ready" : "prompt_started",
            agentId: "hidden",
          });
        if (scenario === "stale") options.onEvent({ ...snapshot, revision: 8, phase: "workspace_ready" });
        options.onEvent({
          ...snapshot,
          phase: "failed",
          failedStage: "agent",
          error: "model not available",
          revision: 3,
          outcomeUnknown: scenario === "unknown",
          idempotencyKey: scenario === "foreign" ? "other" : options.idempotencyKey,
          workspaceId: scenario === "wrong workspace" ? "elsewhere" : handle.id,
        });
        throw Error("model not available");
      };
      return handle;
    };
    await h.workerManager.dispatchWorker({ ...node("a"), provider: "codex/gpt-5.4" });
    const task = h.eventStore.getProjection().tasks[0];
    await h.eventStore.mergeAll();
    const live = h.eventStore.getTask(task.id);
    assert.ok(!live.workerAgentId);
    const input = {
      agentId: "bot-main",
      taskId: task.id,
      pauseId: live.pause.id,
      action: "resume",
      provider: "codex/gpt-5-mini",
      confirmRetry: true,
    };
    if (scenario === "refused") {
      assert.ok(!live.pause.pending);
      assert.equal(live.workerStatus, "waiting");
      await h.workerManager.recover(input);
      assert.equal(calls.length, 2);
      assert.equal(calls[1].workspaceId, task.workspaceId);
      assert.equal(calls[1].provider, input.provider);
      assert.notEqual(calls[1].key, calls[0].key);
      assert.equal(h.eventStore.getTask(task.id).workerAgentId, h.sessions[0].agentId);
      assert.equal(h.sessions.length, 1);
    } else {
      assert.equal(live.pause.pending, true);
      assert.equal(live.workerStatus, "creating");
      await assert.rejects(h.workerManager.recover(input), /创建回执/);
      assert.equal(calls.length, 1);
      assert.equal(h.eventStore.getTask(task.id).launchKey, calls[0].key);
    }
    assert.equal(h.sentToWorkers.length, 0);
  });
}

for (const primary of [true, false]) {
  test(`BUG01 ${primary ? "accepted main" : "withdrawn worker queue"} requires a fresh, single-use receipt check`, async (t) => {
    const h = await makeHarness(t);
    let taskId;
    if (primary) await h.botSession.failure("subscription expired", "old");
    else {
      const { task } = await h.workerManager.dispatchWorker({ ...node("x"), provider: "codex/gpt-5.4" });
      taskId = task.id;
      await h.workerManager.handleWorkerFailed(task.id, "subscription expired", "old");
      h.workerAgents.get(task.workerAgentId).status = "idle";
    }
    const current = () => (taskId ? h.eventStore.getTask(taskId) : h.botSession.getState());
    const pause = {
      ...current().pause,
      pending: true,
      resumeDelivery: primary ? "accepted" : "queued",
      resumeStarted: Date.now() - 121000,
      resumeProvider: "codex/gpt-5.4",
    };
    const requestId = primary ? "resume-" + pause.id : "worker-original-message";
    if (taskId) await h.eventStore.updateTask(taskId, { requestId, pause }, current());
    else await h.botSession.setPause(pause);
    const original = h.paseo.agents.ref;
    let queue = [{ id: requestId }];
    let busy = false;
    let complete = true;
    let history = [];
    let queueReads = 0;
    let lateQueue = false;
    h.paseo.agents.ref = (id) => {
      const ref = original(id);
      return {
        ...ref,
        queue: {
          list: async () => {
            queueReads++;
            return { items: lateQueue && queueReads >= 3 ? [{ id: "other" }] : queue, held: false };
          },
        },
        refresh: async () => {
          const { agent } = await ref.refresh();
          return { agent: { ...agent, status: busy ? "running" : "idle" } };
        },
        timeline: { refetch: async () => ({ entries: history, hasNewer: false, hasOlder: !complete }) },
      };
    };
    const check = () =>
      h.workerManager.recover({ agentId: "bot-main", taskId, action: "receipt", pauseId: pause.id });
    const resume = (receiptToken, provider = pause.resumeProvider) =>
      h.workerManager.recover({
        agentId: "bot-main",
        taskId,
        action: "resume",
        provider,
        pauseId: pause.id,
        confirmRetry: true,
        receiptToken,
      });
    const sent = primary ? h.sentToBot : h.sentToWorkers;
    await resume();
    assert.equal(sent.length, 0);
    assert.ok(!(await check()).retryReceipt);
    assert.equal(queueReads, 2);
    queue = [];
    busy = true;
    assert.ok(!(await check()).retryReceipt);
    busy = false;
    complete = false;
    assert.ok(!(await check()).retryReceipt);
    complete = true;
    history = [
      {
        item: { type: "assistant_message", text: "already working" },
        timestamp: new Date(pause.resumeStarted + 1000).toISOString(),
      },
    ];
    assert.ok(!(await check()).retryReceipt);
    history = [];
    const checked = (await check()).retryReceipt;
    assert.equal(checked.requestId, requestId);
    await resume(checked.token, "codex/gpt-5-mini");
    await resume("fake");
    assert.equal(sent.length, 0);
    queueReads = 0;
    lateQueue = true;
    await assert.rejects(resume(checked.token), /状态已变更/);
    assert.equal(sent.length, 0);
    lateQueue = false;
    await resume(checked.token);
    assert.equal(sent.length, 0);
    const next = (await check()).retryReceipt;
    const pair = await Promise.allSettled([resume(next.token), resume(next.token)]);
    assert.equal(pair.filter((r) => r.status === "fulfilled").length, 1);
    await resume(next.token);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].sendOpts.messageId, requestId);
    assert.equal(current().pause.resumeProvider, pause.resumeProvider);
    assert.equal(current().pause.resumeDelivery, "accepted");
    assert.ok(!(await check()).retryReceipt);
    assert.equal(sent.length, 1);
  });
}

for (const [reason, status, phase, diagnostic] of [
  ["subscription expired", "paused_model", "turn"],
  [
    "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 20m55s.",
    "paused_model",
    "turn",
  ],
  ["business API 401 unauthorized", "failed"],
  ["network error: connection timed out", "blocked", "connection"],
  ["Worker subscription failed: subscription expired", "blocked", undefined, "notificationError"],
  ["quota query failed: subscription expired", "blocked", undefined, "quotaQueryError"],
  [undefined, "blocked"],
]) {
  test(`BUG01 lost launch receipt classifies recovered error: ${reason ?? "no worker detail"}`, async (t) => {
    const h = await makeHarness(t);
    const workspace = h.paseo.workspaces.ref;
    h.paseo.workspaces.ref = (args) => {
      const handle = workspace(args);
      const create = handle.agents.create;
      handle.agents.create = async (params) => {
        const agent = await create(params);
        Object.assign(h.workerAgents.get(agent.id), { status: "error", lastError: reason });
        throw Error("subscription expired");
      };
      return handle;
    };
    h.paseo.agents.list = async () => ({
      entries: [...h.workerAgents.values()].map((agent) => ({ agent })),
      pageInfo: {},
    });
    let trackers = 0;
    h.workerManager.startTracking = async () => {
      trackers++;
    };
    await h.workerManager.dispatchWorker(node("a"));
    const pending = h.eventStore.getProjection().tasks[0];
    await h.workerManager.reconcileResume(pending);
    await h.eventStore.mergeAll();
    const live = h.eventStore.getTask(pending.id);
    assert.equal(live.status, status);
    assert.equal(live.workerAgentId, h.sessions[0].agentId);
    assert.equal(live.workerStatus, "error");
    assert.equal(live.pause?.stage, phase);
    assert.ok(!live.pause?.pending);
    if (diagnostic) assert.equal(live[diagnostic], reason);
    assert.equal(trackers, 0);
    assert.equal(h.sessions.length, 1);
    assert.equal(h.sentToWorkers.length, 0);
  });
}
