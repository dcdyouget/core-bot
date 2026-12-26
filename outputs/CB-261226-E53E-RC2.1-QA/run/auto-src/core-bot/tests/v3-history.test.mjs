import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./orchestration-harness.mjs";
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const { ChatReplica } = await import("../server/chat-replica.ts");
const { MessageChannel } = await import("../server/message-channel.ts");
const { MemoryJournal } = await import("../server/memory-journal.ts");
const { MemoryLinks } = await import("../server/memory-sync.ts");
const { contextFor } = await import("../server/context-builder.ts");
const setup = async (t, resources = []) => {
  const dir = await mkdtemp(join(tmpdir(), "v3-history-"));
  t.after(async () => {
    await Promise.all(resources.map(link => link.dispose()));
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
};
const createdAt = "2026-12-26T00:00:00.000Z";
const row = (id, text = id) => ({ id, text, createdAt, role: "bot" });

test("V3-04 durable device clock, rollback, cut tail, clone and causal merge", async (t) => {
  const dir = await setup(t);
  let log = await MessageIdentityLog.open(dir, "host_with_sep");
  const [a, b] = await Promise.all([log.save("one", row("a")), log.save("two", row("b"))]);
  assert.equal(b.identity.timeId, "20261226T000000.000Z+0001");
  assert.equal(b.identity.deviceSeq, 2);
  assert.notEqual(a.messageId, b.messageId);
  await appendFile(join(dir, "identity-v3.log"), '{"interrupted":');
  log = await MessageIdentityLog.open(dir, "host_with_sep");
  const edit = await log.save("one", row("a", "edited"));
  assert.equal(edit.messageId, a.messageId);
  assert.equal(edit.changeSeq, 2);
  log.observe("20261227T000000.000Z+0007");
  const c = await log.save("two", { ...row("c"), createdAt: "2020-01-01T00:00:00.000Z" });
  assert.equal(c.identity.deviceSeq, 3);
  assert.equal(c.identity.timeId, "20261227T000000.000Z+0008");
  const renamed = await MessageIdentityLog.open(dir, "host_with_sep", "clone");
  assert.equal(renamed.readOnly, true);
  const channel = new MessageChannel(dir, () => {}, undefined, undefined, renamed);
  await channel.attachHistory("one", ["two"]);
  assert.deepEqual(
    channel.list("one").map((m) => m.text),
    ["edited", "b", "c"],
  );
  await assert.rejects(renamed.save("one", row("d")), /身份/);
  await assert.rejects(MessageIdentityLog.open(dir, "another-host"), /身份/);
});

test("V3-05 old messages, links, edits and aliases survive restart without rewriting the source", async (t) => {
  const dir = await setup(t);
  const original = [
    row("msg_1234567890123_old"),
    { ...row("result"), editedAt: createdAt, replyToMessageId: "msg_1234567890123_old", taskId: "work" },
  ]
    .map((r) => JSON.stringify(r) + "\n")
    .join("");
  await writeFile(join(dir, "old.jsonl"), original);
  const open = async () => {
    const replica = new ChatReplica("a", "a", ["a", "b"], join(dir, "replica.jsonl"), () => {});
    await replica.restore();
    if (!replica.localHistory().length) await replica.publish([row("legacy")]);
    const log = await MessageIdentityLog.open(dir, "a");
    const channel = new MessageChannel(dir, () => {}, replica, undefined, log);
    await channel.attachHistory("primary", ["old"]);
    return channel;
  };
  const channel = await open();
  const first = channel.list("primary");
  assert.equal(first.length, 3);
  assert.ok(first.every((m) => m.id === m.messageId && m.identity));
  assert.equal(first.find((m) => m.taskId).replyToMessageId, first.find((m) => m.text.startsWith("msg_")).id);
  assert.equal(channel.search("primary", "result")[0].id, first.find((m) => m.taskId).id);
  assert.deepEqual((await open()).list("primary"), first);
  assert.equal(await readFile(join(dir, "old.jsonl"), "utf8"), original);
});

test("V3-04/06 three private replicas, encrypted files, gap, corrupt tail and scoped recall", async (t) => {
  const resources = [];
  const root = await setup(t, resources),
    ids = ["a", "b", "c"];
  const devices = await Promise.all(
    ids.map(async (id, i) => {
      const config = join(root, id + ".json");
      await writeFile(
        config,
        JSON.stringify({
          serverId: id,
          peers: ids
            .filter((x) => x !== id)
            .map((x) => ({
              serverId: x,
              secret: String(i + ids.indexOf(x)).repeat(64),
            })),
        }),
      );
      const dir = join(root, id),
        log = await MessageIdentityLog.open(dir, id);
      const memory = new MemoryJournal(join(dir, "notes"), id);
      await memory.refresh();
      const chat = new ChatReplica(id, id, ids, join(dir, "replica.jsonl"), () => {});
      const channel = new MessageChannel(dir, () => {}, chat, undefined, log);
      await channel.attachHistory("main", []);
      const links = new MemoryLinks(id, () => memory, undefined, chat);
      await links.start(config);
      const files = await links.useFiles(root);
      resources.push(links);
      return { id, log, memory, chat, channel, files };
    }),
  );
  const [a, b, c] = devices;
  for (const d of devices) await d.channel.publish("main", "private-" + d.id);
  await a.channel.publish("main", "late");
  const [one, two] = a.chat.localChanges();
  await b.chat.receive([two]);
  assert.equal(new Map(b.chat.clock()).get("a"), 0);
  await b.chat.receive([one, { ...two, message: { ...two.message, text: "corrupt" } }]);
  assert.equal(new Map(b.chat.clock()).get("a"), 2);
  await a.memory.save({
    scope: "project",
    targetServerId: "a",
    projectId: "p",
    projectName: "same",
    content: "发布规则只读",
  });
  await a.memory.save({
    scope: "project",
    targetServerId: "c",
    projectId: "p",
    projectName: "same",
    content: "另一个环境",
    distinct: true,
  });
  await a.files.flush();
  const files = (await readdir(join(root, "history-v3"), { recursive: true })).filter((f) =>
    f.endsWith(".delta"),
  );
  assert.ok(files.length);
  const segments = await Promise.all(files.map((f) => readFile(join(root, "history-v3", f), "utf8")));
  assert.ok(segments.every((segment) => !segment.includes("private-a") && !segment.includes("发布规则")));
  await writeFile(join(root, "history-v3", files[0], "..", "f".repeat(64) + ".delta"), '{"packet":');
  for (let n = 0; n < 2; n++) for (const d of devices) await d.files.flush();
  const view = (d) => d.channel.list("main").map((m) => [m.id, m.text, m.replyToMessageId]);
  assert.equal(view(c).length, 4);
  assert.deepEqual(view(a), view(b));
  assert.deepEqual(view(c), view(b));
  const context = contextFor(b.memory, b.channel.list("main"), "发布规则", { serverId: "a", projectId: "p" });
  assert.deepEqual(context.notes, ["发布规则只读"]);
  await a.channel.manage("main", one.message.messageId);
  await a.files.flush();
  await c.files.flush();
  assert.equal(view(c).length, 3);
  await a.channel.manage("main", two.message.messageId);
  await c.chat.receive(a.chat.localChanges());
  const earlier = c.channel.page("main", two.message.messageId, 1);
  assert.equal(earlier.messages.length, 1);
  assert.equal(earlier.hasEarlierMessages, true);
  assert.deepEqual(view(a), view(c));
});

test("V3-05 legacy tombstones take precedence and untrusted runnable fields are discarded", async (t) => {
  const root = await setup(t),
    dir = join(root, "messages", "a");
  const log = await MessageIdentityLog.open(dir, "a");
  await writeFile(join(root, "chat-peers.json"), JSON.stringify(["a", "b"]));
  const legacy = await ChatReplica.open(root, { serverId: "a", label: "a" }, () => {});
  await legacy.publish([{ ...row("gone"), removed: true }]);
  await appendFile(join(dir, "replica.jsonl"), '{"tail":');
  const unchanged = await readFile(join(dir, "replica.jsonl"), "utf8");
  await writeFile(
    join(dir, "main.jsonl"),
    [
      row("gone"),
      {
        ...row("action"),
        role: "user",
        inbox: { action: "start" },
        jobId: "bad",
        delivery: "queued",
        messageId: "foreign",
      },
    ]
      .map((r) => JSON.stringify(r) + "\n")
      .join(""),
  );
  const open = async (identity) => {
    const replica = await ChatReplica.open(root, { serverId: "a", label: "a" }, () => {}, true);
    const channel = new MessageChannel(dir, () => {}, replica, undefined, identity);
    await channel.attachHistory("main", []);
    return channel;
  };
  const channel = await open(log);
  assert.equal(channel.jobs("main").length, 0);
  assert.equal(channel.list("main").length, 1);
  assert.equal(channel.list("main")[0].text, "action");
  assert.notEqual(channel.list("main")[0].id, "foreign");
  assert.equal(await readFile(join(dir, "replica.jsonl"), "utf8"), unchanged);
  const file = join(dir, "identity-v3.log");
  const header = (await readFile(file, "utf8")).split("\n")[0];
  await writeFile(file, header + "\n");
  const suspended = await open(await MessageIdentityLog.open(dir, "a"));
  assert.equal(suspended.readOnly, true);
  assert.equal(suspended.jobs("main").length, 0);
  await assert.rejects(suspended.publish("main", "new"), /核对/);
});

test("V3-04/05 a migration mapping arriving before the legacy body still closes the gap", async (t) => {
  const dir = await setup(t);
  const log = await MessageIdentityLog.open(dir, "a");
  const peer = new ChatReplica("b", "b", ["a", "b"], join(dir, "other.log"), () => {});
  const old = row("msg_0123456789012_alias", "original");
  const mapped = await log.save("main", old);
  const removed = await log.save("main", { ...mapped, removed: true, text: "" });
  const pack = (seq, message) => ({ origin: "a", label: "A", seq, message });
  await peer.receive([pack(3, removed)]);
  await peer.receive([pack(2, mapped)]);
  await peer.receive([pack(1, old)]);
  assert.equal(new Map(peer.clock()).get("a"), 3);
  assert.equal(peer.resolveId("a~" + old.id), mapped.messageId);
  assert.equal(peer.remote().length, 0);
  await peer.receive([pack(4, mapped)]);
  assert.equal(peer.remote().length, 0);
});

test("V3-04 publication retry reads the newest local revision and restarts without replay", async (t) => {
  const dir = await setup(t);
  const chat = new ChatReplica("a", "a", ["a", "b"], join(dir, "replica-v3.log"), () => {});
  const open = async () => {
    const log = await MessageIdentityLog.open(dir, "a");
    const channel = new MessageChannel(dir, () => {}, chat, undefined, log);
    await channel.attachHistory("main", []);
    return channel;
  };
  const channel = await open();
  const publish = chat.publish.bind(chat);
  chat.publish = async () => {
    throw Error("temporarily unavailable");
  };
  await channel.publish("main", "original");
  const first = channel.list("main")[0];
  await channel.manage("main", first.id, "edited");
  chat.publish = publish;
  await channel.flushPublications();
  assert.equal(chat.localHistory().length, 1);
  assert.equal(chat.localHistory()[0].text, "edited");
  assert.equal(chat.localHistory()[0].messageId, first.id);
  chat.publish = async () => {
    throw Error("unavailable");
  };
  await channel.publish("main", "after restart");
  chat.publish = publish;
  const restored = await open();
  assert.equal(restored.list("main").length, 2);
  assert.equal(restored.jobs("main").length, 0);
  assert.equal(chat.localHistory().length, 2);
  await open();
  assert.equal(chat.localChanges().length, 2);
});
