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

import { appendFile, writeFile, readdir, readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
const { MemoryJournal } = await import("../server/memory-journal.ts");
const { MemoryLinks, exchange, reconcileMemory } = await import("../server/memory-sync.ts");
const { createMemoryTools } = await import("../server/memory-tools.ts");
const { BotSessionManager } = await import("../server/bot-session.ts");
const { CORE_BOT_SCOPE_KEY } = await import("../shared/contracts.ts");

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "core-bot-memory-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const node = async (name) => {
    const j = new MemoryJournal(join(root, name), name);
    await j.refresh();
    return j;
  };
  return {
    node,
    root,
    file: async (name) => {
      const files = (await readdir(join(root, name))).filter((f) => f.endsWith(".memory.jsonl"));
      assert.equal(files.length, 1);
      return join(root, name, files[0]);
    },
  };
}
const sync = (a, b) => reconcileMemory(a, (query) => exchange(b, query));
// A V1 receiver strips unrecognized fields and serves live eight-row pages.
const legacyExchange = (j, { pullId, ...q }) => exchange(j, q);
const note = (j, topic, content) => j.save({ scope: "global", topic, content });

test("offline V1 additions rebase on V3, older edits and tombstones survive replay and restart", async (t) => {
  const { node, file } = await setup(t);
  const a = await node("A"),
    b = await node("B");
  const old = (await note(a, "language", "English")).entry;
  const dropped = (await note(a, "obsolete", "not needed")).entry;
  assert.ok(await sync(a, b));
  const backup = b.export();
  await a.forget(dropped.id, dropped.revision);
  const next = (await note(a, "language", "中文")).entry;
  assert.equal(next.id, old.id);
  await assert.rejects(a.forget(old.id, old.revision), /已变更/);
  assert.equal(await a.compact(), 3);
  await note(b, "time", "UTC+8");
  assert.equal(b.version, 1);
  const ops = [];
  assert.ok(
    await reconcileMemory(b, (q) => {
      ops.push(q);
      return exchange(a, q);
    }),
  );
  assert.equal(ops[0].op, "pull");
  assert.equal(ops[1].frame.version, 3);
  assert.deepEqual(
    ops[1].frame.records.map((r) => r.content),
    ["UTC+8"],
  );
  await a.import(backup);
  await a.import(backup);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.deepEqual(
    a
      .active()
      .map((r) => r.content)
      .sort(),
    ["UTC+8", "中文"].sort(),
  );
  const restarted = await node("B");
  assert.equal(restarted.fingerprint, a.fingerprint);
  const bytes = await readFile(await file("B"), "utf8");
  assert.doesNotMatch(bytes, /English|not needed/);
});

test("simultaneous V2 compaction and same-time conflicting writes converge regardless of merge order", async (t) => {
  const { node } = await setup(t);
  const a = await node("A"),
    b = await node("B"),
    c = await node("C");
  t.mock.method(Date, "now", () => 1760000000000);
  await note(a, "format", "list");
  await note(b, "format", "table");
  await note(b, "language", "中文");
  await note(c, "time", "UTC");
  await Promise.all([a.compact(), b.compact(), c.compact()]);
  const inputs = [a.export(), b.export(), c.export()];
  for (const [i, j] of [a, b, c].entries())
    for (let k = 0; k < 3; k++) await j.import(inputs[(i + k) % 3]);
  assert.equal(a.version, 2);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.fingerprint, c.fingerprint);
  assert.equal(c.active().length, 3);
  assert.equal(c.search("format")[0].content, "table");
  await note(c, "format", "列表");
  assert.ok(await sync(a, c));
  assert.ok(await sync(b, a));
  assert.equal(b.search("format")[0].content, "列表");
});

test("32 nodes converge by neighbor exchanges with pagination and duplicate delivery", async (t) => {
  const { node } = await setup(t);
  const nodes = await Promise.all(Array.from({ length: 32 }, (_, i) => node("N" + i)));
  await Promise.all(
    nodes.map(async (j, i) => {
      await note(j, "item" + i, "fact" + i);
      if (i % 5 === 0) await j.compact();
    }),
  );
  for (let i = 1; i < nodes.length; i++) assert.ok(await sync(nodes[i - 1], nodes[i]));
  for (let i = nodes.length - 1; i > 0; i--) assert.ok(await sync(nodes[i], nodes[i - 1]));
  assert.equal(new Set(nodes.map((j) => j.fingerprint)).size, 1);
  assert.equal(nodes[0].active().length, 32);
  let calls = 0;
  assert.ok(
    await reconcileMemory(nodes[0], (q) => {
      calls++;
      return exchange(nodes[1], q);
    }),
  );
  assert.equal(calls, 1);
});

test("a mixed or interrupted snapshot is never committed as a full checkpoint", async (t) => {
  const { node } = await setup(t);
  const a = await node("A"),
    b = await node("B");
  for (let i = 0; i < 9; i++) await note(a, "test" + i, "v" + i);
  await a.compact();
  await assert.rejects(
    reconcileMemory(b, (q) => {
      if (q.after) throw Error("offline");
      return legacyExchange(a, q);
    }),
    /offline/,
  );
  assert.equal(b.version, 1);
  assert.equal(b.active().length, 0);
  assert.equal(
    await reconcileMemory(b, async (q) => {
      if (q.after) await note(a, "extra", "change");
      return legacyExchange(a, q);
    }),
    false,
  );
  assert.equal(b.active().length, 0);
  assert.ok(await sync(b, a));
  assert.equal(b.active().length, 10);
});

test("history folding, torn tail repair, and refusal to overwrite a broken checkpoint", async (t) => {
  const { node, file } = await setup(t);
  const a = await node("A");
  await Promise.all(Array.from({ length: 65 }, (_, i) => note(a, "format", "value" + i)));
  assert.equal(a.version, 2);
  const f = await file("A");
  assert.equal((await readFile(f, "utf8")).trim().split("\n").length, 1);
  await appendFile(f, '{"version":2,"records":[');
  const recovered = await node("A");
  assert.equal(recovered.fingerprint, a.fingerprint);
  await note(recovered, "x", "另一条");
  assert.equal((await node("A")).active().length, 2);
  await writeFile(f, "{");
  await assert.rejects(node("A"), /不完整/);
  assert.equal(await readFile(f, "utf8"), "{");
});

test("legacy logs stay readable, forgotten rows do not come back after a restart", async (t) => {
  const { node } = await setup(t);
  const a = await node("A");
  const old = [
    {
      id: "legacy",
      scope: "global",
      content: "concise",
      originServerId: "A",
      createdAt: "2025-01-01T00:00:00.000Z",
    },
  ];
  await a.refresh(old);
  await a.forget("legacy", a.active()[0].revision);
  const b = await node("A");
  await b.refresh(old);
  assert.equal(b.active().length, 0);
});

test("encrypted, pinned links reject third parties, wrong keys and replayed responses", async (t) => {
  const { root, node } = await setup(t);
  const a = await node("A"),
    b = await node("B");
  const key = randomBytes(32).toString("hex");
  async function peer(id, j, target, secret = key) {
    const l = new MemoryLinks(id, () => j);
    t.after(() => l.dispose());
    const file = join(root, id + "-peers.json");
    await writeFile(file, JSON.stringify({ serverId: id, peers: [{ serverId: target, secret }] }));
    await l.start(file);
    return l;
  }
  const x = await peer("A", a, "B"),
    y = await peer("B", b, "A");
  await note(a, "tone", "concise");
  await note(b, "language", "中文");
  let response;
  assert.ok(
    await x.sync("B", async (w) => {
      assert.doesNotMatch(Buffer.from(w.packet, "base64").toString(), /concise|中文/);
      return (response = await y.receive(w));
    }),
  );
  assert.equal(a.active().length, 2);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.ok(x.status()[0].lastExchange);
  await assert.rejects(x.sync("B", async () => response));
  await assert.rejects(y.receive({ sender: "C", packet: "" }), /未授权/);
  const other = await peer("A", a, "B", randomBytes(32).toString("hex"));
  await assert.rejects(
    other.sync("B", (w) => y.receive(w)),
    /无效/,
  );
  assert.equal(a.fingerprint, b.fingerprint);
});

async function toolHarness(t) {
  const { node } = await setup(t);
  const memory = await node("host");
  const hostRegistry = {
    getSelf: () => ({ label: "Mac", serverId: "mac" }),
    getHosts: () => [],
    getAgentProfiles: () => [],
    getProjects: () =>
      ["mac", "pc"].map((serverId) => ({ serverId, projectId: "same", projectName: "Control" })),
  };
  const eventStore = {
    memory,
    getProjection: () => ({ tasks: [], decisions: [], ...memory.visible() }),
  };
  const tools = createMemoryTools(eventStore, hostRegistry);
  const run = async (name, input = {}) => {
    const tool = tools.find((t) => t.name === "corebot_" + name);
    const r = await tool.execute(tool.input.parse(input), {});
    if (r.isError) throw Error(r.text);
    return JSON.parse(r.text);
  };
  const prompt = (serverId) =>
    BotSessionManager.prototype.buildSystemPrompt.call(
      { hostRegistry, eventStore },
      { workspaceMode: "directory" },
      { [CORE_BOT_SCOPE_KEY]: serverId ? { serverId, projectId: "same" } : undefined },
    );
  return { run, prompt, memory };
}
test("tools keep same-named projects separate across hosts and only inject relevant facts", async (t) => {
  const { run, prompt } = await toolHarness(t);
  const input = { scope: "project", projectName: "Control", topic: "runner", content: "WindowsRule" };
  await assert.rejects(run("save_memory", input), /唯一/);
  await run("save_memory", { ...input, targetServerId: "pc" });
  await run("save_memory", { ...input, targetServerId: "mac", content: "MacRule" });
  await run("save_memory", { topic: "format", content: "PreferLists" });
  const where = { targetServerId: "pc", projectId: "same" };
  await run("save_digest", { ...where, topic: "build", summary: "BuildComplete" });
  assert.match(prompt("pc"), /WindowsRule/);
  assert.match(prompt("pc"), /BuildComplete/);
  assert.doesNotMatch(prompt("pc"), /MacRule/);
  assert.match(prompt("mac"), /MacRule/);
  assert.doesNotMatch(prompt("mac"), /WindowsRule|BuildComplete/);
  assert.match(prompt(), /PreferLists/);
  assert.doesNotMatch(prompt(), /MacRule|WindowsRule|BuildComplete/);
  const { entries } = await run("search_memory", { ...where, query: "runner" });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].content, "WindowsRule");
  await assert.rejects(
    run("save_memory", {
      updates: entries[0].id,
      expectedRevision: entries[0].revision,
      content: "overwrite",
      scope: "global",
    }),
    /跨范围/,
  );
  await assert.rejects(run("save_digest", { summary: "first\nsecond" }));
  await assert.rejects(run("save_memory", { content: "token=example" }), /凭据/);
  assert.equal((await run("search_memory")).entries.length, 4);
});

test("tools deduplicate exact notes, suggest similar notes and check revisions on merge, edit and forget", async (t) => {
  const { run, memory } = await toolHarness(t);
  const list = { topic: "reply.format", content: "用户喜欢用列表形式回复" };
  const { entry } = await run("save_memory", list);
  assert.equal((await run("save_memory", { ...list, topic: "other" })).changed, false);
  const candidate = { content: "用户喜欢用列表形式回复问题", topic: "answer" };
  const possible = await run("save_memory", candidate);
  assert.equal(possible.ok, false);
  assert.equal(possible.similar[0].id, entry.id);
  assert.equal(memory.active().length, 1);
  const second = (await run("save_memory", { ...candidate, distinct: true })).entry;
  const merge = { combine: { sources: [entry, second], content: "列表优先" } };
  await run("save_memory", {
    updates: entry.id,
    expectedRevision: entry.revision,
    content: "列表加小标题",
  });
  await assert.rejects(run("compact_memory", merge), /已变更/);
  await assert.rejects(run("forget_memory", entry), /已变更/);
  const latest = (await run("search_memory", { query: "小标题" })).entries[0];
  assert.equal(latest.id, entry.id);
  merge.combine.sources[0] = latest;
  const snapshot = memory.export();
  assert.equal((await run("compact_memory", merge)).version, 2);
  assert.equal(memory.active().length, 1);
  const remaining = memory.active()[0];
  assert.equal(remaining.id, entry.id);
  assert.equal(remaining.content, "列表优先");
  await run("forget_memory", remaining);
  await memory.import(snapshot);
  assert.equal(memory.active().length, 0);
});

test("interrupted multi-page push cannot publish a partial version, retry starts cleanly", async (t) => {
  const { node } = await setup(t);
  const a = await node("A"),
    b = await node("B");
  for (let i = 0; i < 18; i++) await note(a, "example" + i, "v" + i);
  await a.compact();
  await assert.rejects(
    reconcileMemory(a, (q) => {
      if (q.batch?.offset) throw Error("disconnected");
      assert.ok(!q.frame || q.frame.records.length <= 8);
      return legacyExchange(b, q);
    }),
    /disconnected/,
  );
  assert.equal(b.active().length, 0);
  assert.equal(b.version, 1);
  await note(b, "own", "local");
  assert.ok(await sync(a, b));
  assert.equal(b.version, 2);
  assert.equal(b.active().length, 19);
  assert.equal(a.fingerprint, b.fingerprint);
});

test("old stage transcripts remain readable locally but are never paired automatically", async (t) => {
  const { node } = await setup(t);
  const a = await node("A"),
    b = await node("B");
  await a.refresh(
    [],
    [
      {
        id: "stage",
        summary: "legacy transcript",
        createdAt: "2025-01-01T00:00:00.000Z",
        originServerId: "A",
        hostLabel: "A",
      },
    ],
  );
  await note(a, "format", "brief");
  await a.compact();
  assert.ok(await sync(a, b));
  assert.equal(a.visible().digests.length, 1);
  assert.equal(b.visible().digests.length, 0);
  assert.equal(b.visible().memories.length, 1);
});

test("Paseo availability pauses all dialing, reconnect exchanges local changes and closes the old link", async (t) => {
  const { root, node } = await setup(t);
  const a = await node("A"),
    b = await node("B");
  const secret = randomBytes(32).toString("hex");
  const links = new MemoryLinks("A", () => a);
  t.after(() => links.dispose());
  const file = join(root, "peers.json");
  await writeFile(
    file,
    JSON.stringify({
      serverId: "A",
      peers: [{ serverId: "B", secret, address: "example.invalid:6767" }],
    }),
  );
  const attempts = [];
  t.mock.method(links, "connect", async (peer) => {
    attempts.push(peer.serverId);
    await sync(a, b);
  });
  await links.start(file);
  const online = [{ serverId: "B", status: "online" }];
  const offline = [
    { serverId: "B", status: "offline" },
    { serverId: "unpaired", status: "online" },
  ];
  links.setOnlineHosts(offline);
  await note(a, "display", "列表");
  links.request();
  assert.equal(links.timer, undefined);
  assert.equal(links.wake, undefined);
  links.setOnlineHosts(online);
  links.setOnlineHosts(offline);
  await new Promise((r) => setTimeout(r, 520));
  assert.equal(attempts.length, 0);
  assert.equal(a.active().length, 1);
  assert.equal(b.active().length, 0);
  links.setOnlineHosts(online);
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(attempts, ["B"]);
  assert.equal(b.fingerprint, a.fingerprint);
  let closed = 0;
  links.connections.set("B", {
    async close() {
      closed++;
    },
  });
  links.setOnlineHosts([]);
  assert.equal(closed, 1);
  assert.equal(links.timer, undefined);
  assert.equal(links.connections.size, 0);
});

test("launch selects the exact project before bounding memories and work results", async (t) => {
  const { memory, prompt } = await toolHarness(t);
  const project = { scope: "project", projectId: "same", projectName: "Control", targetServerId: "pc" };
  await memory.save({ ...project, content: "OldWinRule" });
  await memory.save({ ...project, kind: "result", content: "OldWinResult" });
  await memory.save({ ...project, targetServerId: "mac", content: "OldMacRule" });
  await memory.import({
    version: 2,
    records: Array.from({ length: 150 }, (_, i) => ({
      id: "i" + i, revision: "r" + i, kind: i < 110 ? "memory" : "result",
      content: "recentGlobal" + i, removed: false, originServerId: "mac", scope: "global",
      updatedAt: new Date(Date.now() + 10000 + i).toISOString(),
    })),
  });
  assert.equal(memory.visible().memories.length, 112);
  assert.match(prompt("pc"), /OldWinRule/);
  assert.match(prompt("pc"), /OldWinResult/);
  assert.match(prompt("pc"), /recentGlobal109/);
  assert.doesNotMatch(prompt("pc"), /OldMacRule/);
  assert.doesNotMatch(prompt(), /OldWin|OldMac/);
  assert.equal(prompt("pc").match(/recentGlobal/g).length, 11 + 4);
  for (let i = 0; i < 15; i++)
    await memory.save({ ...project, content: "newProject " + i, distinct: true });
  assert.equal(prompt("pc").match(/newProject/g).length, 8);
  assert.match(prompt("pc"), /recentGlobal109/);
});

test("memory guards reject embedded credentials in notes, topics, results and merges", async (t) => {
  const { run, memory } = await toolHarness(t);
  for (const content of [
    "云账号 AKIA" + "X1".repeat(8),
    "Slack xoxb-00000000-fakevalue",
    "postgres://admin:pass@host/db",
    "https://user:p%40ss@localhost",
    "eyJhbGciOiJIUzI1NiJ9.eyJkZW1vIjoxfQ.fake_signature",
    "AIza" + "X".repeat(35),
    "测试口令是 Example99",
    "口令：demo",
  ]) {
    await assert.rejects(run("save_memory", { content }), /凭据/);
    await assert.rejects(run("save_digest", { summary: content }), /凭据/);
    await assert.rejects(run("save_memory", { content: "safe", topic: content }), /凭据/);
  }
  assert.equal(memory.active().length, 0);
  const sources = [];
  for (const content of ["减少 token 开销", "密码长度应不少于 16 位", "API key 每季度轮换", "口令需要定期更新"]) {
    sources.push((await run("save_memory", { content })).entry);
  }
  await assert.rejects(run("compact_memory", { combine: { sources, content: "口令=demo" } }), /凭据/);
  assert.equal(memory.active().length, 4);
});

const bulk = (size, content) => ({
  version: 3,
  records: Array.from({ length: size }, (_, i) => ({
    id: "record-" + i, revision: "revision-" + i, originServerId: "a",
    updatedAt: "2026-01-01T00:00:00.000Z", removed: false, scope: "global",
    kind: "memory", content: content ?? "row " + i,
  })),
});

test("a write on every continuation still publishes one whole snapshot and catches up next pass", async (t) => {
  const { node } = await setup(t);
  const a = await node("a"), b = await node("b");
  await a.import(bulk(1000));
  const before = a.fingerprint;
  let calls = 0;
  const ok = await reconcileMemory(b, async (q) => {
    calls++;
    if (q.after) {
      if (calls === 2) await a.forget("record-0", "revision-0");
      await a.save({ scope: "global", content: "new row " + calls, distinct: true });
    }
    return exchange(a, q);
  });
  assert.equal(ok, false, "newer writes still pending");
  assert.ok(calls > 1 && calls <= 10);
  assert.equal(b.fingerprint, before);
  assert.equal(b.active().length, 1000);
  assert.ok(await sync(b, a));
  assert.equal(b.fingerprint, a.fingerprint);
  assert.equal(b.active().some((r) => r.id === "record-0"), false);
});

test("negotiated pull and push stay atomic on disconnect and keep encrypted packets bounded", async (t) => {
  const { node } = await setup(t);
  const a = await node("a"), b = await node("b");
  await a.import(bulk(20, "\u0001".repeat(32000)));
  for (const [local, remote] of [[a, b], [b, a]]) {
    await assert.rejects(reconcileMemory(local, async (q) => {
      if (q.after || q.batch?.offset) throw Error("offline");
      const r = await exchange(remote, q);
      assert.ok(Buffer.byteLength(JSON.stringify([q, r])) < 1_800_000);
      return r;
    }), /offline/);
    assert.equal(b.active().length, 0);
    assert.equal(b.version, 1);
  }
  assert.ok(await sync(a, b));
  assert.equal(a.fingerprint, b.fingerprint);
});

test("new senders negotiate larger pushes but fall back safely with old receivers", async (t) => {
  const { node } = await setup(t);
  const a = await node("a");
  await a.import(bulk(300));
  for (const legacy of [false, true]) {
    const b = await node(legacy ? "old" : "new");
    const sizes = [];
    assert.ok(await reconcileMemory(a, (q) => {
      if (q.op === "push") sizes.push(q.frame.records.length);
      return legacy ? legacyExchange(b, q) : exchange(b, q);
    }));
    assert.equal(sizes.length, legacy ? 38 : 3);
    assert.equal(a.fingerprint, b.fingerprint);
  }
});

test("retrieval handles inflections, paraphrases and multilingual developer vocabulary", async (t) => {
  const { memory } = await toolHarness(t);
  const entries = [
    ["editor", "主要使用 Zed", "editors"],
    ["test", "发布前运行单测", "testing"],
    ["git", "never push to main", "pushed"],
    ["schema", "数据结构变更需评审", "schemas"],
    ["deploy", "发布前执行回滚演练", "上线准备"],
    ["meeting", "每天早上有站会", "standup"],
    ["prefs", "时区为 UTC", "timezone"],
  ];
  for (const [topic, content] of entries)
    await memory.save({ topic, content, scope: "global", distinct: true });
  for (const [topic, , query] of entries)
    assert.equal(memory.search(query)[0]?.topic, topic, query);
  for (const query of ["用户使用什么渲染框架", "项目的告警邮箱", "使用", "用户最喜欢的餐厅"])
    assert.deepEqual(memory.search(query), [], query);
});

test("rare terms and query coverage outrank boilerplate and short fragments", async (t) => {
  const { memory } = await toolHarness(t);
  await memory.import(bulk(190, "项目测试环境配置检查与系统默认参数"));
  await memory.save({ scope: "global", content: "环境配置" });
  const { entry } = await memory.save({
    scope: "global", content: "生产发布前变更环境配置必须由两位管理员审批并进行回滚演练",
  });
  assert.equal(memory.search("系统发布环境检查配置")[0].id, entry.id);
  assert.equal(memory.search("生产环境配置变更审批流程")[0].id, entry.id);
  assert.deepEqual(memory.search("系统配置里的卫星轨道参数"), []);
});

test("two identifier hops recover a bridge without crossing targets or leaking filtered kinds", async (t) => {
  const { memory } = await toolHarness(t);
  const project = { scope: "project", targetServerId: "pc", projectId: "svc" };
  for (const content of ["Delta 服务位于 east-node-08", "east-node-08 连接 storage-04", "storage-04 维护在周日"])
    await memory.save({ ...project, content, distinct: true });
  await memory.save({ ...project, targetServerId: "mac", content: "east-node-08 unrelated" });
  await memory.save({ ...project, kind: "result", content: "storage-04 offline" });
  const hits = memory.search("Delta 服务维护", { kind: "memory" });
  assert.equal(hits.length, 3);
  assert.ok(hits.every((h) => h.targetServerId === "pc"));
  assert.equal(memory.search("Delta 服务", { ...project, kind: "memory" }).length, 3);
});

test("memory tool filters by UTC date/time, kind, target and limit before ranking", async (t) => {
  const { memory, run } = await toolHarness(t);
  const frame = bulk(4);
  for (const [i, updatedAt] of [
    "2026-10-31T23:59:59.999Z", "2026-11-01T00:00:00.000Z",
    "2026-11-30T23:59:59.999Z", "2026-12-01T00:00:00.000Z",
  ].entries()) Object.assign(frame.records[i], {
    updatedAt, kind: i === 1 ? "memory" : "result", content: "shipping release",
    scope: "project", targetServerId: "pc", projectId: "p",
  });
  await memory.import(frame);
  const search = async (args) => (await run("search_memory", args)).entries.map((r) => r.id);
  const dates = { since: "2026-11-01", until: "2026-11-30" };
  assert.deepEqual(await search(dates), ["record-2", "record-1"]);
  for (const query of ["2026-11", "11月", "2026年11月 shipping"])
    assert.deepEqual(await search({ query }), ["record-2", "record-1"]);
  assert.deepEqual(await search({ ...dates, kind: "result", limit: 1 }), ["record-2"]);
  assert.deepEqual(await search({ ...dates, kind: "memory", targetServerId: "pc" }), ["record-1"]);
  assert.deepEqual(await search({ ...dates, targetServerId: "mac" }), []);
  assert.deepEqual(await search({ until: "2026-11-01T07:59:59.999+08:00" }), ["record-0"]);
  await assert.rejects(search({ since: dates.until, until: dates.since }), /日期范围/);
  for (const input of [{ limit: 0 }, { limit: 51 }, { kind: "all" }, { since: "2026-02-30" }])
    await assert.rejects(search(input));
});

test("near-duplicate results request review within the same scope and support distinct", async (t) => {
  const { memory, run } = await toolHarness(t);
  const summary = "修复音频驱动内存泄漏问题";
  const { entry } = await run("save_digest", { summary });
  const draft = { summary: "修复了音频驱动内存泄漏的问题" };
  const similar = await run("save_digest", draft);
  assert.equal(similar.ok, false);
  assert.equal(similar.similar[0].id, entry.id);
  assert.equal(memory.active().length, 1);
  assert.ok((await run("save_digest", { ...draft, distinct: true })).changed);
  assert.ok((await run("save_digest", { ...draft, projectId: "same", targetServerId: "mac" })).changed);
  assert.ok((await run("save_memory", { content: summary })).changed);
});

test("encrypted pages honor the wire cap and report completion to passive monitors", async (t) => {
  const { node, root } = await setup(t);
  const a = await node("a"), b = await node("b");
  const secret = randomBytes(32).toString("hex");
  const changed = [0, 0];
  const pair = async (serverId, peerId, journal, i) => {
    const link = new MemoryLinks(serverId, () => journal, () => changed[i]++);
    t.after(() => link.dispose());
    const file = join(root, serverId + ".json");
    await writeFile(file, JSON.stringify({ serverId, peers: [{ serverId: peerId, secret }] }));
    await link.start(file);
    return link;
  };
  const x = await pair("a", "b", a, 0), y = await pair("b", "a", b, 1);
  await b.import(bulk(20, "\u0001".repeat(32000)));
  let calls = 0;
  assert.ok(await x.sync("b", async (packet) => {
    assert.equal(changed[1], 0);
    const reply = await y.receive(packet);
    assert.ok(reply.packet.length <= 2_500_000);
    calls++;
    return reply;
  }));
  assert.ok(calls > 1);
  assert.deepEqual(changed, [1, 1]);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.ok(x.status()[0].lastExchange && y.status()[0].lastExchange);
});

const { ChatReplica } = await import("../server/chat-replica.ts");
const { MessageChannel } = await import("../server/message-channel.ts");

test("three local chats can send concurrently, relay links and quote across devices without replay", async (t) => {
  const { root, node } = await setup(t);
  const ids = ["A", "B", "C"];
  const keys = { B: randomBytes(32).toString("hex"), C: randomBytes(32).toString("hex") };
  const worker = {
    id: "task", originServerId: "A", botAgentId: "main", workerAgentId: "agent", targetServerId: "C", targetHostLabel: "Windows",
    workspaceId: "workspace", projectName: "buddy", title: "Review", mandate: "private",
    projectPath: "/private", steps: [{ id: "hidden" }],
  };
  const setupChat = async (id) => {
    const j = await node(id);
    const replica = new ChatReplica(id, "host-" + id, ids, join(root, id + ".jsonl"), () => {});
    await replica.restore();
    const channel = new MessageChannel(join(root, id + "-messages"), () => {}, replica, () => worker);
    channel.setWorkerVerifier(async task => task.workerAgentId === "agent");
    await channel.attachHistory("main", []);
    const links = new MemoryLinks(id, () => j, undefined, replica);
    t.after(() => links.dispose());
    const file = join(root, id + "-pair.json");
    const peers = (id === "A" ? ["B", "C"] : ["A"]).map((serverId) => ({
      serverId, secret: keys[id === "A" ? serverId : id],
    }));
    await writeFile(file, JSON.stringify({ serverId: id, peers }));
    await links.start(file);
    return { id, channel, links, replica, list: () => channel.list("main") };
  };
  const [a, b, c] = await Promise.all(ids.map(setupChat));
  const exchangeWith = async (peer) => a.links.sync(peer.id, (wire) => peer.links.receive(wire));
  const all = async () => {
    await exchangeWith(b);
    await exchangeWith(c);
    await exchangeWith(b);
  };
  let sent = 0;
  const api = { agents: { ref: () => ({ send: async () => { sent++; } }) } };
  await Promise.all([a, b, c].map((host) =>
    host.channel.send(api, "main", host.id, undefined, { clientMessageId: "same" })));
  const review = await a.channel.publish("main", "审查", worker.id);
  await a.channel.refreshWorkerLinks();
  await all();
  const visible = (host) => host.list().map((m) => m.text);
  assert.equal(sent, 3);
  assert.equal(a.list().length, 4);
  assert.deepEqual(visible(a), visible(b));
  assert.deepEqual(visible(a), visible(c));
  assert.equal(new Set(c.list().map((m) => m.id)).size, 4);
  const link = b.list().find((m) => m.text === "审查");
  assert.equal(link.originLabel, "host-A");
  assert.equal(link.workerLink.workerAgentId, worker.workerAgentId);
  assert.equal(link.workerLink.projectName, "buddy");
  assert.doesNotMatch(JSON.stringify(link), /mandate|private|steps|turnId|taskId/);
  assert.equal(b.channel.search("main", "审查")[0].id, link.id);
  await assert.rejects(b.channel.manage("main", link.id), /只能管理/);
  await b.channel.send(api, "main", "继续", undefined, { replyToMessageId: link.id });
  await a.channel.manage("main", review.id, "审查完成");
  await all();
  assert.equal(a.list().find((m) => m.text === "继续").replyToMessageId, review.id);
  assert.equal(c.list().find((m) => m.text === "继续").replyToMessageId, link.id);
  assert.equal(c.list().find((m) => m.id === link.id).text, "审查完成");
  await a.channel.manage("main", review.id);
  await all();
  await all();
  assert.equal(sent, 4);
  assert.equal(b.list().some((m) => m.id === link.id), false);
  assert.deepEqual(visible(c), visible(b));
  const again = await setupChat("C");
  assert.deepEqual(visible(again), visible(c));
  assert.deepEqual(again.replica.clock(), c.replica.clock());
});

test("chat sync is opt-in, resumes after a partial page and skips unaccepted prompts", async (t) => {
  const { root } = await setup(t);
  const open = (serverId) => ChatReplica.open(root, { serverId, label: serverId }, () => {});
  assert.equal(await open("A"), undefined);
  await writeFile(join(root, "chat-peers.json"), JSON.stringify(["A", "B"]));
  await assert.rejects(open("C"), /未加入/);
  const a = await open("A"), b = await open("B");
  assert.equal(a.allows("C"), false);
  const record = { role: "user", createdAt: new Date().toISOString(), text: "来源" };
  await a.publish([{ ...record, id: "staged", removed: true }]);
  assert.deepEqual(a.clock(), []);
  await a.publish(Array.from({ length: 134 }, (_, id) => ({ ...record, id: String(id) })));
  await a.publish([{ ...record, id: "2", text: "edited" }]);
  let count = 0;
  await assert.rejects(a.sync(b.clock(), async (page) => {
    if (++count === 2) throw Error("offline");
    return b.exchange(page);
  }), /offline/);
  assert.equal(b.remote().length, 64);
  await appendFile(join(root, "messages", "B", "replica.jsonl"), '{"partial":');
  const again = await open("B");
  await again.sync(a.clock(), (page) => a.exchange(page));
  assert.equal(again.remote().length, 134);
  assert.equal(again.remote().find((m) => m.id === "A~2").text, "edited");
  assert.deepEqual((await open("B")).remote(), again.remote());
  assert.deepEqual(again.clock(), a.clock());
  await again.exchange({ op: "chat", clock: [], changes: [
    { origin: "C", label: "unpaired", seq: 1, message: { ...record, id: "test" } },
    { origin: "B", label: "self", seq: 9, message: { ...record, id: "test" } },
  ] });
  assert.deepEqual(again.clock(), a.clock());
});
