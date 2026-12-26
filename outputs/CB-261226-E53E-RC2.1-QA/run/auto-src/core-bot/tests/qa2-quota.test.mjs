import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Node strips TypeScript directly; resolve extensionless relative TS imports.
registerHooks({
  resolve(id, context, next) {
    if (/^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts"))
      return next(id + ".ts", context);
    return next(id, context);
  },
});

const { WorkerManager } = await import("../server/worker-manager.ts");
const { MessageChannel } = await import("../server/message-channel.ts");
const { quotaWarning, classifyFailure } = await import("../server/execution.ts");
const text =
  "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 20m55s.";
const item = { type: "assistant_message", text };
const entries = [{ item, turnId: "QA-quota", seqEnd: 1, timestamp: 1798265722994 }];
const paseo = {
  agents: { ref: () => ({ current: () => null, timeline: { refetch: async () => ({ entries }) } }) },
};

for (const end of ["completed", "failed"]) {
  test("worker quota " + end, async () => {
    const task = {
      id: "X",
      status: "running",
      workerAgentId: "w",
      turnId: "QA-quota",
      mandate: "run",
      title: "X",
    };
    const manager = Object.assign(Object.create(WorkerManager.prototype), {
      controls: () => true,
      watchers: new Map(),
      settling: new Map(),
      releases: new Set(),
      hostRegistry: { getClient: async () => paseo },
      dismissPending: async () => {},
      eventStore: {
        getTask: () => task,
        getProjection: () => ({ decisions: [] }),
        updateTask: async (_, patch) => Object.assign(task, patch),
      },
    });
    if (end === "completed") await manager.handleWorkerTurnSettled("X", paseo, "w");
    else await manager.handleWorkerFailed("X", "turn failed", "QA-quota");
    assert.equal(task.status, "paused_model");
    assert.equal(task.pause.reason, text);
  });
}

test("main channel checks the exact turn and local user source", async () => {
  const sources = [];
  const channel = Object.assign(Object.create(MessageChannel.prototype), {
    load: async () => {},
    sources: () => sources,
  });
  assert.equal(await channel.turnQuotaWarning(paseo, "main", "QA-quota"), text);
  assert.equal(await channel.turnQuotaWarning(paseo, "main", "other"), undefined);
  sources.push({ text: "复述 " + text });
  assert.equal(await channel.turnQuotaWarning(paseo, "main", "QA-quota"), undefined);
});

test("quotes, echoes, tool output and diagnostics", () => {
  for (const items of [
    [{ ...item, text: "示例 " + text }],
    [{ type: "user_message", text }, item],
    [{ type: "tool_call", text }, item],
    [{ type: "tool_result", text }],
    [item, item],
  ])
    assert.equal(quotaWarning(items, []), undefined);
  assert.equal(classifyFailure(text), "business");
  assert.equal(classifyFailure("quota query failed " + text, true), "quota_query");
  assert.equal(classifyFailure("business API " + text, true), "business");
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { BotSessionManager } = await import("../server/bot-session.ts");

for (const stage of ["send", "completed", "failed", "canceled"]) {
  test("original request recovery " + stage, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "quota-channel-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const messages = new MessageChannel(dir, () => {});
    const agentId = "main";
    const session = new BotSessionManager({ messages, paseo, onChange: () => {} });
    session.state = { agentId, status: "idle", provider: "codex" };
    const api =
      stage === "send"
        ? {
            agents: {
              ref: () => ({
                send: async () => {
                  throw Error("subscription expired");
                },
              }),
            },
          }
        : { agents: { ref: () => ({ send: async () => {} }) } };
    const { messageId } = await messages.send(
      api,
      agentId,
      "接续原话",
      undefined,
      {},
      undefined,
      (reason, id) => session.failure(reason, null, id),
    );
    const delivery = () => messages.list(agentId).find((m) => m.id === messageId).delivery;
    if (stage !== "send") {
      const turnId = "QA-quota";
      messages.begin(agentId, turnId);
      const host = {
        agents: {
          ref: () => ({
            timeline: {
              refetch: async () => ({
                entries: [
                  { turnId, item: { type: "user_message", text: "接续原话", clientMessageId: messageId } },
                  ...entries,
                ],
              }),
            },
          }),
        },
      };
      await messages.linkTurn(host, agentId, turnId);
      assert.equal(delivery(), "processing");
      const warning = await messages.turnQuotaWarning(host, agentId, turnId);
      const paused = stage !== "canceled" && (await session.failure(warning, turnId, undefined, true));
      await messages.finish(host, agentId, turnId, { kind: stage }, paused);
    }
    const pause = session.getState().pause ?? { turnId: "QA-quota", messageId };
    const stopped = stage === "canceled";
    assert.equal(delivery(), stopped ? "stopped" : "paused");
    messages.begin(agentId, "retry");
    const prompt = await messages.resumeContext(agentId, pause, "retry");
    assert.equal(prompt, stopped ? "" : messageId + " 接续原话");
    assert.equal(delivery(), stopped ? "stopped" : "processing");
    assert.equal(await messages.dispatchSource(agentId, messageId), stopped ? undefined : messageId);
  });
}

test("coded failure alone requires trusted error context", () => {
  assert.equal(quotaWarning([], [], "provider_error " + text), text);
  assert.equal(quotaWarning([], [], "business " + text), undefined);
  assert.equal(quotaWarning([item, { type: "assistant_message", text: "done" }], [], text), undefined);
  assert.equal(quotaWarning([{ type: "tool_call" }], [], text), undefined);
  assert.equal(quotaWarning([{ type: "user_message", text }], [], text), undefined);
});

const { makeHarness } = await import("./orchestration-harness.mjs");

for (const prefix of ["", "provider_error ", "429 ", "provider_error: 429 "]) {
  for (const turn of [undefined, "offline"]) {
    test("trusted worker failure " + prefix + (turn ?? "without turn"), async (t) => {
      const h = await makeHarness(t);
      const node = (key) => ({ key, title: key, mandate: "run", projectId: "proj-econtrol" });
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
      if (turn) {
        t.mock.method(h.hostRegistry, "getClient", async () => {
          throw Error("timeline offline");
        });
        await h.workerManager.handleWorkerFailed(id, prefix + text, turn);
      } else {
        await h.failWorker(id, prefix + text);
      }
      assert.equal(h.eventStore.getTask(id).pause.reason, text);
      assert.deepEqual(
        plan.tasks.map((p) => h.eventStore.getTask(p.taskId).status),
        ["paused_model", "queued", "queued"],
      );
    });
  }
}

test("execution fallback rejects quoted warnings and unrelated services", () => {
  for (const prefix of [
    "业务接口 429 ",
    "quota query failed ",
    "subscribe_agent ",
    "tool ",
    "用户要求复述 ",
    "> ",
    "429 Too Many Requests ",
  ]) {
    assert.equal(quotaWarning([], [], prefix + text), undefined);
  }
  assert.equal(quotaWarning([], ["复述 " + text], "429 " + text), undefined);
  assert.equal(quotaWarning([{ ...item, text: "429 " + text }], []), undefined);
});

test("primary agent.turn.after handles exact host failures with offline timeline", async (t) => {
  const os = (await import("node:os")).default;
  const { default: contribute } = await import("../index.server.ts");
  const h = await makeHarness(t);
  t.mock.method(os, "homedir", () => h.dir);
  let session;
  t.mock.method(BotSessionManager.prototype, "restoreExisting", async function () {
    session = this;
    this.state = { agentId: "primary", workspaceId: "ws-bot", status: "idle", provider: "codex" };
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
        values: { dataDir: join(h.dir, "offline"), botWorkspacePath: h.dir },
      }),
      subscribe: () => () => {},
    }),
  });
  t.after(stop);
  const agent = {
    id: "primary",
    workspaceId: "ws-bot",
    metadata: { "coreBot.role": "main" },
    background: true,
  };
  const ref = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => ({
    ...ref(id),
    timeline: {
      refetch: async () => {
        throw Error("timeline unavailable");
      },
    },
  });
  for (const code of [undefined, "provider_error", "429"]) {
    const outcome = { kind: "failed", error: { code, message: text } };
    await hooks.get("agent.turn.after")({ agent, turnId: null, outcome }, { paseo: h.paseo });
    assert.equal(session.getState().pause.reason, text);
    await session.setPause(null);
  }
});
