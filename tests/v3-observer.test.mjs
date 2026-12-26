import test from "node:test";
import assert from "node:assert/strict";
import "./orchestration-harness.mjs";
const { SessionObserver } = await import("../server/session-observer.ts");
import { activityCounts } from "../client/state.ts";

test("V3-03 paged snapshots, slow host, same names, expiring approvals and offline", async (t) => {
  let hosts = ["local", "other", "slow"].map((serverId) => ({ serverId, label: serverId, status: "online" }));
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const a = { id: "a", title: "人工改名", status: "running", workspaceId: "w" };
  const worker = {
    ...a,
    id: "child",
    metadata: { "coreBot.role": "worker", "coreBot.taskId": "t" },
    labels: { "paseo.parent-agent-id": "bot", "paseo.parent-server-id": "local" },
    pendingPermissions: [{ id: "request" }],
  };
  const task = {
    id: "t",
    targetServerId: "local",
    originServerId: "local",
    botAgentId: "bot",
    workerAgentId: "child",
    projectId: "p",
    workspaceId: "w",
    status: "running",
    runId: "r",
    steps: [],
  };
  const d = {
    ...task,
    taskId: "t",
    id: "d",
    status: "pending",
    sourceType: "permission",
    permissionRequestId: "request",
  };
  const registry = {
    getSelf: () => hosts[0],
    getHosts: () => hosts,
    currentConnection: () => true,
    getProjects: () => hosts.map((h) => ({ ...h, projectId: "p", projectName: "same" })),
    getClient: async (id) =>
      id === "slow"
        ? new Promise(() => {})
        : {
            hosts: { list: async () => ({ self: { serverId: id } }) },
            workspaces: { list: async () => ({ entries: [{ id: "w", projectId: "p" }], pageInfo: {} }) },
            agents: {
              list: async ({ page }) =>
                page.cursor
                  ? {
                      pageInfo: {},
                      entries: [
                        a,
                        { ...a, id: "idle", status: "idle", nextTurnPending: true },
                        { ...a, id: "private", internal: true },
                        { ...a, id: "bg", background: true },
                        { ...a, id: "archived", archivedAt: "x" },
                        { ...a, id: "rogue", workspaceId: "x" },
                        { ...a, id: "active", status: "idle", backgroundWork: { runningCount: 1 } },
                        ...(id === "local" ? [worker] : []),
                      ].map((agent) => ({ agent })),
                    }
                  : { entries: [{ agent: a }], pageInfo: { nextCursor: "2" } },
            },
          },
  };
  const observer = new SessionObserver(registry, () => {});
  t.after(() => observer.dispose());
  const read = async () => {
    observer.refresh();
    await new Promise((r) => setImmediate(r));
    return observer.summary(
      [task],
      [d, { ...d, id: "dup" }, { ...d, permissionRequestId: "expired" }],
      "bot",
      false,
    );
  };
  const activity = await read();
  assert.deepEqual(activityCounts({ activity }), { pending: 1, running: 4 });
  assert.equal(activity.sessions.filter((s) => s.title === "人工改名").length, 4);
  hosts[1].status = "offline";
  worker.pendingPermissions = [];
  assert.deepEqual(activityCounts({ activity: await read() }), { pending: 0, running: 3 });
  now += 21000;
  assert.equal(observer.summary([task], [], "bot", false).sessions.length, 0);
});

test("V3-02/03 native subscribe changes state immediately and disconnect releases the stream", async (t) => {
  let stopped = 0,
    announced,
    online = true;
  const agent = { id: "native", workspaceId: "work", title: "Keep title", status: "running" };
  const api = {
    hosts: { list: async () => ({ self: { serverId: "local" } }) },
    workspaces: { list: async () => ({ entries: [{ id: "work", projectId: "p" }], pageInfo: {} }) },
    agents: {
      list: async () => ({
        entries: [{ agent }],
        pageInfo: {},
        subscription: {
          subscribe: () => () => {
            stopped++;
          },
          release: async () => {
            stopped++;
          },
        },
      }),
      subscribe: (fn) => {
        announced = fn;
        return () => {
          stopped++;
        };
      },
    },
  };
  const registry = {
    getSelf: () => ({ serverId: "local" }),
    currentConnection: () => true,
    getClient: async () => api,
    getHosts: () => (online ? [{ serverId: "local", label: "l", status: "online" }] : []),
    getProjects: () => [{ projectId: "p", serverId: "local", projectName: "sample" }],
  };
  const observer = new SessionObserver(registry, () => {});
  t.after(() => observer.dispose());
  observer.refresh();
  await new Promise((r) => setImmediate(r));
  const rows = () => observer.summary([], [], null, false).sessions;
  assert.equal(rows().length, 1);
  announced({ kind: "upsert", agent: { ...agent, status: "idle" } });
  assert.equal(rows().length, 0);
  announced({ kind: "upsert", agent: { ...agent, title: "User rename" } });
  assert.equal(rows()[0].title, "User rename");
  online = false;
  observer.refresh();
  assert.equal(rows().length, 0);
  assert.equal(stopped, 3);
});

test("V3-04 unread anchors follow the logical clock even after recall and physical clock rollback", async () => {
  const { readAnchor, visibleUnread } = await import("../client/state.ts");
  const row = (timeId, createdAt, deviceSeq) => ({
    identity: { deviceId: "host_a", timeId, deviceSeq },
    createdAt,
    role: "bot",
  });
  const first = row("20261226T000000.000Z+0000", "2026", 9);
  const next = row("20261226T000000.000Z+0001", "2024", 10);
  assert.equal(visibleUnread([next], readAnchor(first)), 1);
  assert.equal(visibleUnread([first, next], readAnchor(next)), 0);
});
