import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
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
const { BotSessionManager } = await import("../server/bot-session.ts");

async function fixture(initialStatus = "closed") {
  const directory = tmpdir();
  const workspace = {
    id: "w",
    background: true,
    projectId: "p",
    workspaceDirectory: directory,
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": "main" },
  };
  const agent = {
    id: "main",
    background: true,
    workspaceId: "w",
    status: "idle",
    archivedAt: null,
    metadata: { "coreBot.role": "main" },
    provider: "test",
  };
  const effects = [];
  const forbidden = () => {
    effects.push("unexpected mutation");
    throw Error("unexpected mutation");
  };
  const reads = [];
  const ref = {
    subscribe: () => () => {},
    refresh: async () => ({ agent }),
    reload: forbidden,
    refreshAgent: forbidden,
    send: forbidden,
    respondToPermission: forbidden,
  };
  const manager = new BotSessionManager({
    messages: { attachHistory: async () => {}, savePause: async () => {}, publish: forbidden },
    eventStore: { getBotWorkspacePath: () => directory },
    paseo: {
      workspaces: {
        list: async () => ({ entries: [workspace], pageInfo: {} }),
        ref: () => ({ id: "w", refresh: async () => workspace, setMetadata: forbidden }),
        create: forbidden,
      },
      agents: {
        list: async () => ({ entries: [{ agent: { ...agent, status: initialStatus } }], pageInfo: {} }),
        ref: (id) => {
          reads.push(id);
          return ref;
        },
        create: forbidden,
      },
    },
    hostRegistry: {},
  });
  await manager.restoreExisting();
  assert.equal(manager.getState().status, initialStatus);
  reads.length = 0;
  return { manager, agent, workspace, ref, reads, effects };
}

test("passive primary read corrects only stale closed status, once", async () => {
  const { manager, reads, effects } = await fixture();
  const before = manager.getState();
  await manager.reconcileClosedPrimary();
  const idle = manager.getState();
  await manager.reconcileClosedPrimary();
  assert.equal(manager.getState(), idle);
  assert.deepEqual(manager.getState(), { ...before, status: "idle" });
  assert.deepEqual(reads, ["main", "main"]);
  assert.deepEqual(effects, []);
});

test("passive idle reads reflect a verified closed primary without waking it", async () => {
  const { manager, agent, effects, reads } = await fixture("idle");
  const before = manager.getState();
  agent.status = "closed";
  await manager.reconcileClosedPrimary();
  const closed = manager.getState();
  assert.deepEqual(closed, { ...before, status: "closed" });
  await manager.reconcileClosedPrimary();
  assert.equal(manager.getState(), closed);
  assert.deepEqual(reads, ["main", "main"]);
  assert.deepEqual(effects, []);
});

test("idle to closed rejects activity, permissions, conflicting identity and stale responses", async () => {
  for (const patch of [
    { activeTurn: { turnId: "active" } },
    { nextTurnPending: true },
    { pendingPermissions: [{ id: "pending" }] },
    { archivedAt: "2026-12-26" },
    { id: "other" },
    { workspaceId: "other" },
    { background: false },
    { labels: { "core-bot.role": "worker" } },
    { metadata: { "coreBot.role": "worker" }, labels: { "core-bot.role": "main" } },
    { status: "running" },
  ]) {
    const { manager, agent, effects } = await fixture("idle");
    Object.assign(agent, { status: "closed" }, patch);
    const before = manager.getState();
    await manager.reconcileClosedPrimary();
    assert.equal(manager.getState(), before, JSON.stringify(patch));
    assert.deepEqual(effects, []);
  }
  const { manager, agent, ref } = await fixture("idle");
  const pending = Promise.withResolvers();
  ref.refresh = () => pending.promise;
  const read = manager.reconcileClosedPrimary();
  manager.permissionChanged("main");
  pending.resolve({ agent: { ...agent, status: "closed" } });
  await read;
  assert.equal(manager.getState().status, "idle");
});

test("native running and error statuses are preserved without starting work", async () => {
  for (const status of ["running", "error"]) {
    const { manager, agent, effects } = await fixture();
    agent.status = status;
    if (status === "running") agent.activeTurn = { turnId: "current" };
    await manager.reconcileClosedPrimary();
    assert.equal(manager.getState().status, status);
    assert.deepEqual(effects, []);
  }
});

test("closed, offline, unbound or unauthorized snapshots leave the primary untouched", async () => {
  for (const change of [
    ({ agent }) => {
      agent.nextTurnPending = true;
    },
    ({ agent }) => {
      agent.activeTurn = { turnId: "current" };
    },
    ({ agent }) => {
      agent.status = "closed";
    },
    ({ agent }) => {
      agent.id = "other";
    },
    ({ agent }) => {
      agent.workspaceId = "other";
    },
    ({ agent }) => {
      agent.archivedAt = "2026-12-26";
    },
    ({ agent }) => {
      agent.background = false;
    },
    ({ agent }) => {
      agent.metadata = {};
    },
    ({ agent }) => {
      agent.pendingPermissions = [{}];
    },
    ({ workspace }) => {
      workspace.metadata["coreBot.activeSession"] = "other";
    },
    ({ workspace }) => {
      workspace.archivingAt = "2026-12-26";
    },
    ({ ref }) => {
      ref.refresh = async () => null;
    },
    ({ ref }) => {
      ref.refresh = async () => {
        throw Error("offline");
      };
    },
    ({ manager }) => manager.invalidate(),
    ({ manager }) => manager.setPause({ reason: "model" }),
  ]) {
    const ctx = await fixture();
    await change(ctx);
    const before = ctx.manager.getState();
    await ctx.manager.reconcileClosedPrimary();
    assert.equal(ctx.manager.getState(), before, String(change));
    assert.deepEqual(ctx.effects, []);
  }
});

test("late idle cannot overwrite newer binding, permission, live update, invalidation or pause", async () => {
  for (const change of [
    (m, a) => m.updateLiveAgent({ ...a, workspaceId: "other", status: "closed" }),
    (m, a) => m.updateLiveAgent({ ...a, status: "running" }),
    (m) => m.permissionChanged("main"),
    (m) => m.invalidate(),
    (m) => m.setPause({ reason: "model" }),
    (m) => m.dispose(),
  ]) {
    const { manager, agent, ref, effects } = await fixture();
    const pending = Promise.withResolvers();
    ref.refresh = () => pending.promise;
    const read = manager.reconcileClosedPrimary();
    await change(manager, agent);
    const latest = manager.getState();
    pending.resolve({ agent });
    await read;
    assert.equal(manager.getState(), latest, String(change));
    assert.deepEqual(effects, []);
  }
});
