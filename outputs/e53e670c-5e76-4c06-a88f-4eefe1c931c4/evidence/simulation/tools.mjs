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
      /^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts")
        ? id + ".ts"
        : id,
      context,
    );
  },
});
const { MessageChannel } = await import("./server/message-channel.ts");
const { createCoreBotTools } = await import("./server/bot-tools.ts");
const { BotSessionManager } = await import("./server/bot-session.ts");
const { HostRegistry } = await import("./server/host-registry.ts");
const { WorkerManager } = await import("./server/worker-manager.ts");
const { mainToolPolicy } = await import("./server/tool-policy.ts");

test("the main policy only trusts this plugin's exact Paseo chat and query identities", async () => {
  const approvals = [];
  const policy = mainToolPolicy;
  assert.equal(policy.unmatched, "ask");
  assert.deepEqual(
    policy.preapproved,
    [
      "corebot_list_targets",
      "corebot_list_tasks",
      "corebot_inspect_worker",
      "corebot_list_messages",
      "corebot_search_memory",
      "corebot_send_message",
      "corebot_manage_message",
      "list_agent_subscriptions",
    ].map((tool) => ({ kind: "mcp", server: "paseo", tool })),
  );
  const manager = new BotSessionManager({
    eventStore: { getBotWorkspacePath: () => "/project" },
    paseo: {
      workspaces: {
        ref: (id) => ({
          refresh: async () => ({
            background: true,
            workspaceDirectory: "/project",
            metadata: { "coreBot.workspace": id, "coreBot.activeSession": "bot" },
          }),
        }),
      },
      agents: {
        ref: (id) => ({ respondToPermission: async (request) => approvals.push({ id, ...request }) }),
      },
    },
  });
  const agent = {
    id: "bot",
    workspaceId: "main",
    background: true,
    metadata: { "coreBot.role": "main" },
  };
  const request = {
    id: "request",
    kind: "tool",
    mcp: { server: "paseo", tool: "corebot_list_targets" },
    description: 'Allow the paseo MCP server to run tool "corebot_list_targets"?',
    actions: [
      { id: "mcp_persist_always", behavior: "allow" },
      { id: "allow_once", behavior: "allow" },
    ],
  };
  const approve = (patch = {}, override = {}) =>
    manager.approveMainTool({ ...agent, ...override }, { ...request, ...patch });
  assert.deepEqual(await Promise.all([approve(), approve()]), [true, true]);
  assert.deepEqual(approvals, [
    { id: "bot", requestId: "request", response: { behavior: "allow", selectedActionId: "allow_once" } },
  ]);
  for (const patch of [
    { kind: "question" },
    { mcp: undefined },
    { mcp: { server: "other", tool: "corebot_list_targets" } },
    ...[
      "shell",
      "create_workspace","create_agent",
      "corebot_list_targets_extra",
      "corebot_dispatch_worker",
      "corebot_send_to_worker",
      "corebot_save_memory",
    ].map((tool) => ({ mcp: { server: "paseo", tool } })),
    { actions: [{ id: "deny", behavior: "deny" }] },
  ])
    assert.equal(await approve(patch), false);
  for (const other of [
    { metadata: { "coreBot.role": "worker" } },
    { background: false },
    { workspaceId: "unrelated" },
    { id: "superseded" },
    { workspaceId: null },
  ]) {
    assert.equal(await approve({}, other), false);
  }
  assert.equal(approvals.length, 1);
  const lookup = { server: "paseo", tool: "corebot_search_memory" };
  assert.equal(await approve({ mcp: lookup }), true);
  assert.equal(await approve({ mcp: { ...lookup, server: "other" } }), false);
  assert.equal(await approve({ mcp: lookup }, { metadata: { "coreBot.role": "worker" } }), false);
  for (const tool of ["corebot_save_digest", "corebot_forget_memory", "corebot_compact_memory"])
    assert.equal(await approve({ mcp: { ...lookup, tool } }), false);
  assert.equal(approvals.length, 2);console.log('T07',JSON.stringify({whitelist:policy.preapproved,approvals:approvals.length}))
});
