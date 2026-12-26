import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Match the extensionless relative imports resolved by Paseo's plugin bundler.
registerHooks({
  resolve(id, context, next) {
    return next(
      /^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts") ? id + ".ts" : id,
      context,
    );
  },
});
const { MessageChannel } = await import("../server/message-channel.ts");
const { createCoreBotTools } = await import("../server/bot-tools.ts");

test("N3 stopped request cannot authorize a subscription turn or a new native batch", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "qa2-source-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const main = "main";
  const agent = { id: main };
  const old = "6bc99c9a-0e86-4d3d-a3ab-c816e6182ed9";
  const entries = [];
  const paseo = { agents: { ref: () => ({ timeline: { refetch: async () => ({ entries }) } }) } };
  const messages = new MessageChannel(dir, () => {});
  messages.enableNativeInput(main);
  const turn = async (id, ...ids) => {
    for (const clientMessageId of ids)
      entries.push({
        turnId: id,
        timestamp: Date.now(),
        item: { type: "user_message", clientMessageId, text: clientMessageId },
      });
    messages.begin(main, id);
    await messages.linkTurn(paseo, main, id);
  };
  const codex = "codex-turn-ab0c60b0-ba2f-43a2-9725-56c92cfc3a76-1";
  const acp = "acp:follow-81fbee3f-76f8-4ed8-97ff-28b4dd5c9bc2";
  const remote = "remote:2026-12-26T06:07:59.119Z";
  const task = {
    id: "t",
    runId: "r",
    originServerId: "local",
    botAgentId: main,
    status: "running",
    workerAgentId: "w",
    targetServerId: "srv_remote",
    turnId: codex,
    updatedAt: "2026-12-26T06:20:00.000Z",
  };
  const members = ["A", "B"].map((id) => ({
    ...task,
    id,
    workerAgentId: id,
    status: "completed",
    orchestrationGroupId: "g",
    orchestrationKind: "committee_member",
  }));
  const created = [];
  const tools = createCoreBotTools({
    messages,
    eventStore: {
      getTask: (id) => (id === "t" ? task : undefined),
      getProjection: () => ({ tasks: members }),
    },
    workerManager: {
      orchestratePlan: async (input) => {
        created.push(input.sourceMessageId);
        return { ok: true };
      },
      checkSource: async () => {},
      exchangeCommitteeRound: async () => ({ ok: true }),
    },
    decisionRouter: { createQuestionDecision: async () => ({ id: "d" }) },
  });
  const call = (name, input) =>
    tools.find((tool) => tool.name === "corebot_" + name).execute(input, { agent });
  await messages.send(
    {
      agents: {
        ref: () => ({
          send: async (text) =>
            entries.push({
              turnId: "initial",
              timestamp: Date.now(),
              item: { type: "user_message", text, clientMessageId: old },
            }),
        }),
      },
    },
    main,
    "XYZ",
    undefined,
    { clientMessageId: old },
  );
  await turn("initial");
  assert.equal(await messages.dispatchSource(main), old);
  task.sourceMessageId = old;
  await messages.finish(paseo, main, "initial", { kind: "canceled" });
  assert.equal(messages.callbacks.size, 0);
  const wake = (turnId, worker, token = remote, server = "srv_remote") =>
    entries.push({
      turnId,
      timestamp: Date.now(),
      item: {
        type: "tool_call",
        name: "agent_finished",
        status: "completed",
        callId: "paseo-agent-message:d33a5f00-b49c-427e-8f44-a6a046d14777:idle:" + token,
        detail: {
          type: "plain_text",
          text:
            "Agent " +
            worker +
            " ([Core Bot] BUDDY) finished.\n\nServer: " +
            server +
            "\n\n<agent-response>ok</agent-response>",
        },
      },
    });
  wake("wake", "buddy");
  await turn("wake", old);
  assert.equal((await call("committee_exchange", { groupId: "g" })).isError, true);
  for (const tool of tools.filter((t) =>
    /_(dispatch_worker|orchestrate_plan|handoff_worker|start_committee|consult_advisor|send_to_worker|update_task_steps|post_decision)$/.test(
      t.name,
    ),
  )) {
    for (const messageId of [old, undefined])
      assert.equal((await tool.execute({ messageId, taskId: "t" }, { agent })).isError, true, tool.name);
  }
  assert.deepEqual(created, []);
  const result = { runId: "r", status: "completed", sourceMessageId: old };
  messages.getTask = () => ({ ...task, results: [result] });
  const report = await messages.publish(main, "XYZ completed", task.id, undefined, "r", "final");
  assert.equal(report.replyToMessageId, old);
  assert.equal(await messages.dispatchSource(main, old), undefined);
  await turn("retry", "msg_1000000000000_retry");
  await call("orchestrate_plan", {});
  assert.deepEqual(created, ["msg_1000000000000_retry"]);
  await messages.finish(paseo, main, "retry", { kind: "completed" });
  assert.equal(messages.callbacks.size, 0);
  const steps = () => call("update_task_steps", { taskId: "t" });
  wake("remote", "w");
  await turn("remote");
  assert.equal((await steps()).isError, true);
  const retry = "msg_1000000000000_retry";
  task.workspaceId = "workspace";
  task.runSourceMessageId = retry;
  const worker = {
    id: "w",
    workspaceId: "workspace",
    parentAgentId: main,
    labels: { "paseo.parent-server-id": "local" },
    metadata: { "coreBot.role": "worker", "coreBot.taskId": "t" },
    status: "idle",
    updatedAt: remote.slice(7),
  };
  let server = "srv_remote";
  let last = codex;
  let switchDuringRead = () => {};
  messages.setCallbackHost("local", async () => ({
    hosts: { list: async () => ({ self: { serverId: server } }) },
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: worker }),
        timeline: {
          refetch: async () => {
            switchDuringRead();
            return {
              entries: [{ turnId: last, item: { type: "user_message", clientMessageId: "follow-r" } }],
            };
          },
        },
      }),
    },
  }));
  const explicit = (messageId) => call("update_task_steps", { taskId: "t", messageId });
  assert.ok(!(await steps()).isError);
  assert.ok(!(await explicit(retry)).isError);
  task.runSourceMessageId = old;
  assert.equal((await explicit(old)).isError, true);
  task.runSourceMessageId = retry;
  const source = messages.conversations.get(main).get(retry);
  source.removed = true;
  assert.equal((await explicit(retry)).isError, true);
  source.removed = false;
  assert.equal((await explicit("unknown")).isError, true);
  assert.equal((await call("orchestrate_plan", { messageId: retry })).isError, true);
  assert.equal((await call("send_to_worker", { taskId: "t", messageId: retry })).isError, true);
  server = "another";
  assert.equal((await steps()).isError, true);
  server = "srv_remote";
  worker.workspaceId = "other";
  assert.equal((await steps()).isError, true);
  worker.workspaceId = task.workspaceId;
  worker.status = "running";
  assert.equal((await steps()).isError, true);
  worker.status = "idle";
  worker.updatedAt = "2026-12-26T06:07:59.120Z";
  assert.equal((await steps()).isError, true);
  worker.updatedAt = remote.slice(7);
  last = acp;
  assert.equal((await steps()).isError, true);
  task.turnId = undefined;
  task.requestId = "follow-other";
  assert.equal((await steps()).isError, true);
  task.requestId = "follow-r";
  assert.ok(!(await steps()).isError);
  switchDuringRead = () => {
    task.runId = "changed";
  };
  assert.equal((await steps()).isError, true);
  task.runId = "r";
  switchDuringRead = () => messages.begin(main, "switched");
  assert.equal((await steps()).isError, true);
  await turn("unrelated");
  assert.equal((await explicit(retry)).isError, true);
  task.turnId = codex;
  task.targetServerId = "local";
  wake("callback", "w", codex, "local");
  await turn("callback");
  assert.equal((await call("update_task_steps", { taskId: "t" })).isError, undefined);
  assert.equal((await call("post_decision", { taskId: "t", messageId: old })).isError, true);
  assert.equal((await call("committee_exchange", { groupId: "g" })).isError, true);
  assert.equal((await call("orchestrate_plan", {})).isError, true);
  await messages.finish(paseo, main, "callback", { kind: "completed" });
  assert.equal(messages.callbacks.size, 0);
  task.turnId = acp;
  task.runId = "r2";
  wake("late", "w", codex, "local");
  wake("late", "w", acp, "srv_remote");
  wake("late", "buddy", acp, "local");
  await turn("late");
  assert.equal((await steps()).isError, true);
  await turn("stale-report", "corebot-result:local:t:r");
  assert.equal((await steps()).isError, true);
  wake("current", "w", acp, "local");
  await turn("current");
  assert.ok(!(await steps()).isError);
  assert.equal((await call("orchestrate_plan", {})).isError, true);
  task.targetServerId = "srv_remote";
  await turn("report", "corebot-result:local:t:r2");
  assert.ok(!(await call("post_decision", { taskId: "t" })).isError);
  await turn("committee", "corebot-result:local:A:r");
  assert.equal((await call("committee_exchange", { groupId: "g" })).isError, false);
  assert.equal((await call("update_task_steps", { taskId: "t" })).isError, true);
  await turn("fake", "agent_finished");
  assert.equal((await call("update_task_steps", { taskId: "t" })).isError, true);
  const a = "msg_1000000000000_first",
    b = "msg_1000000000001_second";
  await turn("new", a, b);
  assert.equal(await messages.dispatchSource(main), undefined);
  assert.equal(await messages.dispatchSource(main, old), undefined);
  assert.equal(await messages.dispatchSource(main, a), a);
  assert.equal(await messages.dispatchSource(main, b), b);
  assert.equal(await messages.dispatchSource("other", b), undefined);
  let received;
  const plan = createCoreBotTools({
    messages,
    workerManager: {
      orchestratePlan: async (input) => {
        received = input.sourceMessageId;
        return { ok: true };
      },
    },
  }).find((tool) => tool.name === "corebot_orchestrate_plan");
  assert.equal((await plan.execute({ messageId: old }, { agent })).isError, true);
  assert.equal(received, undefined);
  await plan.execute({ messageId: b }, { agent });
  assert.equal(received, b);
  const reopened = new MessageChannel(dir, () => {});
  reopened.enableNativeInput(main);
  reopened.begin(main, "wake");
  await reopened.linkTurn(paseo, main, "wake");
  assert.equal(await reopened.dispatchSource(main, old), undefined);
  assert.equal(reopened.conversations.get(main).get(old).delivery, "stopped");
  assert.equal(messages.conversations.get(main).get(old).delivery, "stopped");
});
