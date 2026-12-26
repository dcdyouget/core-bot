import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { makeHarness } from "./orchestration-harness.mjs";
const { MessageIdentityLog } = await import("../server/message-identity.ts");
const { MessageChannel } = await import("../server/message-channel.ts");
const { ChatReplica } = await import("../server/chat-replica.ts");
const { MessageInbox } = await import("../server/message-inbox.ts");

const agentId = "bot-main";
const row = { id: "old", role: "user", text: "原文", createdAt: "2026-12-26T00:00:00.000Z" };
async function fixture(t, paired = true) {
  const h = await makeHarness(t);
  const peers = join(h.dir, "chat-peers.json");
  const dir = join(h.dir, "messages", "mini");
  const file = join(dir, "identity-v3.log");
  if (paired) await writeFile(peers, '["mini","air"]');
  async function boot(machine = "original", check) {
    const replica = await ChatReplica.open(h.dir, { serverId: "mini", label: "M" }, () => {}, true);
    const log = await MessageIdentityLog.open(dir, "mini", machine);
    await check?.(log);
    const channel = new MessageChannel(
      dir,
      () => {},
      replica,
      (id) => h.eventStore.getTask(id),
      log,
    );
    await channel.attachHistory(agentId, []);
    h.botSession.messages = channel;
    return channel;
  }
  const ch = await boot();
  assert.equal(ch.readOnly, false);
  await ch.write(agentId, () => row);
  await ch.independentReply(agentId, "answer", "old", "答复");
  await ch.flushPublications();
  return { h, dir, file, peers, boot, ch };
}

for (const damage of ["missing", "offline", "header", "cut", "broken", "empty", "renamed", "wrong device"]) {
  test(
    "CB-01 H07 | " + damage + " keeps original identities, quotes and bytes until trusted restore",
    async (t) => {
      const { h, dir, file, peers, boot, ch } = await fixture(t);
      const before = ch.list(agentId);
      const raw = await readFile(file, "utf8");
      const replica = join(dir, "replica-v3.log");
      const evidence = await readFile(replica);
      const absent = damage === "missing" || damage === "offline";
      if (absent) await rename(file, file + ".backup");
      if (damage === "offline") await unlink(peers);
      if (damage === "header") await writeFile(file, raw.split("\n")[0] + "\n");
      if (damage === "cut") await writeFile(file, raw.slice(0, -13));
      if (damage === "broken") await writeFile(file, raw.split("\n")[0] + "\ninvalid\n");
      if (damage === "empty") await writeFile(file, "");
      if (damage === "wrong device")
        await writeFile(file, raw.replaceAll(before[0].identity.deviceId, randomUUID()));
      // Include pre-upgrade logs that have no local checkpoint.
      await unlink(file + ".checkpoint").catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      const original = absent ? undefined : await readFile(file);
      const current = await boot(damage === "renamed" ? "clone" : "original", async (log) => {
        if (absent) await assert.rejects(readFile(file), { code: "ENOENT" });
        assert.equal(log.readOnly, true);
      });
      assert.equal(current.readOnly, true);
      const projection = (c) =>
        c
          .list(agentId)
          .map(({ id, text, replyToMessageId, quotedText }) => ({ id, text, replyToMessageId, quotedText }));
      assert.deepEqual(projection(current), projection(ch));
      assert.equal(current.search(agentId, "答复")[0].id, before[1].id);
      assert.equal(current.list(agentId)[1].replyToMessageId, before[0].id);
      const inbox = h.track(new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", async ({context}) => context.matches[0] || "model answer"));
      t.after(() => inbox.dispose());
      await assert.rejects(
        inbox.submit(
          { agentId, text: "核对合成文档", clientMessageId: randomUUID() },
          { serverId: "mini", projectId: "proj-econtrol", projectName: "Sample" },
        ),
        /核对/,
      );
      await assert.rejects(current.publish(agentId, "new"), /核对/);
      assert.equal(
        (await h.workerManager.dispatchWorker({ title: "new", mandate: "test", projectId: "proj-econtrol" }))
          .ok,
        false,
      );
      assert.equal(
        current.jobs(agentId).length + h.sessions.length + h.eventStore.getProjection().tasks.length,
        0,
      );
      assert.deepEqual(await readFile(replica), evidence);
      if (absent) await assert.rejects(readFile(file), { code: "ENOENT" });
      else assert.deepEqual(await readFile(file), original);
      await writeFile(file, raw);
      const restored = await boot();
      assert.deepEqual(projection(restored), projection(ch));
      await restored.publish(agentId, "continued");
      assert.equal(restored.list(agentId).at(-1).identity.deviceSeq, 3);
      assert.equal(restored.list(agentId).at(-1).identity.deviceId, before[0].identity.deviceId);
    },
  );
}

test("CB-01 | private only, losing committed rows without a replica still stops allocation", async (t) => {
  const { file, boot } = await fixture(t, false);
  const bytes = await readFile(file, "utf8");
  await writeFile(file, bytes.slice(0, bytes.lastIndexOf("\n", bytes.length - 2) + 1));
  assert.equal((await boot()).readOnly, true);
  await unlink(file);
  assert.equal((await boot()).readOnly, true);
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("CB-01 | blank and legacy-only migration allocate exactly once without replay", async (t) => {
  const h = await makeHarness(t);
  const dir = join(h.dir, "messages", "mini");
  const legacy = join(dir, agentId + ".jsonl");
  const first = await MessageIdentityLog.open(dir, "mini");
  assert.equal(first.readOnly, false);
  const data = JSON.stringify(row) + "\n";
  await writeFile(legacy, data);
  await unlink(join(dir, "identity-v3.log"));
  const boot = async () => {
    const log = await MessageIdentityLog.open(dir, "mini");
    const ch = new MessageChannel(dir, () => {}, undefined, undefined, log);
    await ch.attachHistory(agentId, []);
    assert.equal(ch.readOnly, false);
    assert.equal(ch.jobs(agentId).length, 0);
    return ch.list(agentId);
  };
  const history = await boot();
  assert.equal(history[0].identity.deviceSeq, 1);
  assert.deepEqual(await boot(), history);
  assert.equal(await readFile(legacy, "utf8"), data);
});

test("CB-01 | a live writer never recreates a missing file and private execution evidence survives restart", async (t) => {
  const { file, dir, ch, boot } = await fixture(t, false);
  await unlink(file);
  await assert.rejects(ch.publish(agentId, "new"));
  assert.equal(ch.readOnly, true);
  await assert.rejects(readFile(file), { code: "ENOENT" });
  await unlink(file + ".checkpoint").catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  await writeFile(join(dir, "execution-v3.log"), '{"taskId":"synthetic"}\n');
  assert.equal((await boot()).readOnly, true);
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("CB-01 | losing the journal cannot remigrate an earlier legacy alias or run native work", async (t) => {
  const { h, file, dir, ch, boot } = await fixture(t);
  const { task } = await h.workerManager.dispatchWorker({
    title: "test",
    mandate: "sample",
    projectId: "proj-econtrol",
  });
  await h.completeWorker(task.id, "done");
  const legacy = join(dir, agentId + ".jsonl");
  const bytes = JSON.stringify({ ...row, text: "旧稿" }) + "\n";
  await writeFile(legacy, bytes);
  await unlink(file);
  const locked = await boot();
  assert.equal(locked.list(agentId)[0].id, ch.list(agentId)[0].id);
  assert.equal(locked.list(agentId)[0].text, row.text);
  assert.equal(await readFile(legacy, "utf8"), bytes);
  const result = await h.workerManager.followupWorker({ taskId: task.id, action: "send", message: "new" });
  assert.equal(result.ok, false);
  assert.equal(h.sentToWorkers.length, 0);
});

test("CB-01 | an interrupted replica and missing identity are not an empty first launch", async (t) => {
  const { file, dir, boot } = await fixture(t);
  const replica = join(dir, "replica-v3.log");
  const fragment = (await readFile(replica, "utf8")).slice(0, 90);
  await writeFile(replica, fragment);
  await unlink(file);
  await unlink(file + ".checkpoint").catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  const locked = await boot();
  assert.equal(locked.readOnly, true);
  assert.equal(await readFile(replica, "utf8"), fragment);
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("CB-01 | a header alone with pre-checkpoint execution history is not a blank device", async (t) => {
  const { file, dir, boot } = await fixture(t, false);
  const header = (await readFile(file, "utf8")).split("\n")[0] + "\n";
  await writeFile(file, header);
  await unlink(file + ".checkpoint").catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  await writeFile(join(dir, "execution-v3.log"), '{"taskId":"synthetic"}\n');
  assert.equal((await boot()).readOnly, true);
  assert.equal(await readFile(file, "utf8"), header);
});
