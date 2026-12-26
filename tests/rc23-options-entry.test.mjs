import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import os from "node:os";
import { join } from "node:path";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import "./orchestration-harness.mjs";
const { sendMessageRpc, getBootstrapRpc, monitorSubscription } = await import("../shared/contracts.ts");
const { privateQuestionRpc } = await import("../shared/attachments.ts");
const { dictationRpc } = await import("../shared/dictation.ts");
const { conversationState, takeSubmission, deliver } = await import("../client/state.ts");

async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await sleep(10);
  }
  assert.fail("timed out waiting for snapshot");
}

// Load the real server entry and only replace the external CLI and dialer.
// Use a fresh self-contained HOME and synthetic workspace, never a live host.
test("RC23 server manifest, cold mic, LIVE-02 preflight, ordinary/private usage and simultaneous submissions", async (t) => {
  const root = await mkdtemp(join(os.tmpdir(), "options-entry-"));
  t.mock.method(os, "homedir", () => root);
  const cli = "data:text/javascript," + encodeURIComponent(`
    export class ChatUnavailable extends Error {}
    export const seen = [];
    export async function restrictedChat(input) {
      seen.push(input);
      if (input.attachment) {
        if (input.onUsage) throw Error("private leaked usage");
        return "private response";
      }
      if (input.text !== "no metrics") input.onUsage?.({ tokens: 1973, maxTokens: 201123 });
      if (input.text === "failed") throw new ChatUnavailable("synthetic error");
      if (input.text === "hold") await new Promise((resolve) => input.signal.addEventListener("abort", resolve, {once:true}));
      return "ok-" + input.text;
    }`);
  const stub = registerHooks({
    resolve(id, context, next) {
      if (context.parentURL?.endsWith("/index.server.ts")) {
        if (id === "./server/restricted-chat") return { shortCircuit: true, url: cli };
        if (id === "./server/local-session") return { shortCircuit: true, url:
          "data:text/javascript,export function connectLocalSession(){throw Error('no live connection')}" };
      }
      return next(id, context);
    },
  });
  const { default: contribute } = await import("../index.server.ts");
  const { seen } = await import(cli);
  stub.deregister();
  const handlers = new Map(), snapshots = [];
  let initialized = 0;
  const dispose = contribute({
    addHook: () => () => {},
    handle(contract, handler) {
      assert.equal(handlers.has(contract.name), false, "duplicate registration");
      handlers.set(contract.name, handler);
    },
    registerSettings: () => ({
      read: async () => {
        initialized++;
        return { status: "ready", values: { dataDir: join(root, "data"), botWorkspacePath: root } };
      },
      subscribe: () => () => {},
    }),
  });
  const agentId = "owner", provider = "codex/sample", hostId = "local";
  const agent = { id: agentId, provider: "other", model: "owner-model", status: "idle",
    workspaceId: "w", background: true, currentModeId: "auto", metadata: { "coreBot.role": "main" } };
  const workspace = { id: "w", projectId: "p", workspaceDirectory: root, background: true,
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": agentId } };
  const entry = { provider: "codex", status: "ready", source: "builtin", enabled: true,
    models: [{ id: "sample", label: "test", isDefault: true, thinkingOptions: [{ id: "high", label: "High" }] }] };
  const paseo = {
    config: { get: async () => ({ config: { mcp: { injectIntoAgents: true }, providers: {} } }) },
    hosts: { list: async () => ({ self: { serverId: hostId, label: "fixture" }, hosts: [] }),
      observe: () => ({ subscribe() {}, async release() {} }) },
    projects: { list: async () => ({ projects: [{ projectId: "p", projectRootPath: root, projectDisplayName: "Test", projectKind: "git" }] }) },
    providers: { snapshot: async () => ({ entries: [entry] }) },
    workspaces: { list: async () => ({ entries: [workspace], pageInfo: {} }),
      ref: () => ({ id: workspace.id, refresh: async () => workspace }) },
    agents: { list: async () => ({ entries: [{ agent }], pageInfo: {} }),
      ref: () => ({ refresh: async () => ({ agent }), subscribe: () => () => {} }) },
  };
  const invoke = async (rpc, input) => rpc.output.parse(await handlers.get(rpc.name)(rpc.input.parse(input), { paseo }));
  const boot = () => invoke(getBootstrapRpc, { ensureBot: false });
  const ask = (text, more) => invoke(sendMessageRpc, { agentId, clientMessageId: randomUUID(), text, ...more });
  const mic = () => invoke(dictationRpc, { id: randomUUID(), hostId, created: Date.now(), audio: Buffer.alloc(4000).toString("base64") });
  let close;
  try {
    assert.equal(typeof handlers.get(dictationRpc.name), "function");
    await assert.rejects(mic(), /听写请求不可用/);
    assert.equal(initialized, 0);
    const initial = await boot();
    assert.equal(initial.botAgentId, agentId);
    assert.match(initial.projectBlockedReason, /主会话.*Codex/);
    assert.equal(initial.lastChatUsage, undefined);
    const session = conversationState(hostId, randomUUID());
    session.set({ draft: "运行测试脚本", target: { serverId: hostId, projectId: "p", label: "test" } });
    const o = takeSubmission(session, false, undefined, { mode: "auto", provider });
    const reason = [];
    await deliver(session, o, () => ask(o.message.text, { provider, mode: o.mode, serverId: hostId, projectId: "p",
      expectedRoot: root, clientMessageId: o.message.id }), undefined, (text) => reason.push(text));
    assert.equal(session.get().draft, o.message.text);
    assert.match(reason[0], /主会话.*Codex/);
    assert.equal((await boot()).messages.length, 0);
    close = await handlers.get(monitorSubscription.name)({ passive: true }, { paseo, signal: new AbortController().signal,
      push: async (s) => { snapshots.push(monitorSubscription.event.parse(s)); } });
    const first = await ask("hold");
    await until(() => seen.length === 1);
    assert.equal((await boot()).lastChatUsage, undefined);
    const answer = async (text) => {
      const ack = await ask(text, { provider, composer: { thinkingOptionId: "high", includeContext: false } });
      await until(() => snapshots.at(-1).messages.some((m) => m.role === "bot" && m.replyToMessageId === ack.messageId));
    };
    await answer("short");
    assert.deepEqual(snapshots.at(-1).lastChatUsage, { provider, tokens: 1973, maxTokens: 201123 });
    assert.equal(seen[0].provider, provider);
    assert.equal(seen[1].composer.thinkingOptionId, "high");
    assert.equal(seen[1].context.recent.length, 0);
    const id = randomUUID();
    await invoke(privateQuestionRpc, { hostId, agentId, clientMessageId: id, op: "submit", text: "private test",
      provider, attachment: { kind: "text", text: "private input" }, composer: { includeContext: false } });
    await until(async () => (await invoke(privateQuestionRpc, { hostId, agentId, clientMessageId: id, op: "read" })).status === "done");
    assert.equal(seen.at(-1).onUsage, undefined);
    assert.equal((await boot()).lastChatUsage.tokens, 1973);
    await answer("no metrics");
    assert.equal(snapshots.at(-1).lastChatUsage, undefined);
    await answer("failed");
    assert.equal(snapshots.at(-1).lastChatUsage, undefined);
    await ask("停止", { replyToMessageId: first.messageId });
    await until(() => snapshots.at(-1).messages.some((m) => m.role === "bot" && m.replyToMessageId === first.messageId));
    const final = await boot();
    assert.equal(final.lastChatUsage, undefined);
    assert.equal(final.tasks.length, 0);
    assert.equal(final.botProvider, "other/owner-model");
    assert.equal(seen.length, 5);
    for (const name of await readdir(root, { recursive: true })) {
      if (/\.(json|log|jsonl)$/.test(name))
        assert.doesNotMatch(await readFile(join(root, name), "utf8"), /lastChatUsage|201123|private input|private test/);
    }
  } finally {
    close?.();
    await dispose();
    await rm(root, { force: true, recursive: true });
  }
  await assert.rejects(mic(), /听写请求不可用/);
});
