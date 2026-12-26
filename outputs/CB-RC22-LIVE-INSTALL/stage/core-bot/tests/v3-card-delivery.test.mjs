import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeHarness } from "./orchestration-harness.mjs";
const { MessageChannel } = await import("../server/message-channel.ts");
const { DecisionRouter } = await import("../server/decision-router.ts");
const { createCoreBotTools } = await import("../server/bot-tools.ts");

const main = "bot-main";
const visible = (channel, id = main) =>
  channel
    .list(id)
    .filter((m) => m.role === "bot")
    .map((m) => m.text);
async function setup(t, append = async () => {}) {
  const h = await makeHarness(t);
  const cards = [];
  const ref = h.paseo.agents.ref;
  h.paseo.agents.ref = (id) => {
    const r = ref(id);
    r.timeline.append = async (card) => {
      await append();
      cards.push({ id, card });
    };
    return r;
  };
  const router = new DecisionRouter({
    ...h,
    localPaseo: h.paseo,
    getSettings: () => ({ autoNotifyOnDecision: false }),
  });
  const tool = createCoreBotTools({ ...h, decisionRouter: router }).find(
    (x) => x.name === "corebot_post_decision",
  );
  const ch = h.messages;
  await ch.attachHistory(main, []);
  async function start(turnId, id = main) {
    ch.begin(id, turnId);
    await ch.write(id, () => ({
      role: "user",
      id: "q-" + turnId,
      turnId,
      text: "问题",
      createdAt: new Date().toISOString(),
      delivery: "processing",
    }));
    h.timelineEntries.set(
      id,
      [
        { type: "user_message", text: "问题", clientMessageId: "q-" + turnId },
        { type: "assistant_message", text: "最终 " + turnId },
      ].map((item, i) => ({ item, turnId, seqEnd: i + 1, timestamp: Date.now() })),
    );
  }
  await start("U08");
  const { task } = await h.workerManager.dispatchWorker({
    title: "sample",
    mandate: "q",
    sourceMessageId: "q-U08",
    projectId: "proj-econtrol",
  });
  const post = () =>
    tool.execute(
      tool.input.parse({
        taskId: task.id,
        title: "选择",
        description: "确认原文",
        options: [{ id: "a", label: "确认" }],
      }),
      { agent: { id: main } },
    );
  const finish = (channel = ch, turnId = "U08", id = main) =>
    channel.finish(h.paseo, id, turnId, { kind: "completed" });
  const reload = () =>
    new MessageChannel(
      join(h.dir, "messages"),
      () => {},
      undefined,
      (id) => h.eventStore.getTask(id),
    );
  return { h, ch, post, finish, cards, start, reload };
}

test("CB-04 U08 | successful card survives missing timeline receipt, retries and reload, scoped to session and turn", async (t) => {
  const { ch, post, finish, cards, start, reload } = await setup(t);
  assert.ok(!(await post()).isError);
  await finish();
  await finish();
  const reopened = reload();
  await finish(reopened);
  assert.equal(cards.length, 1);
  assert.deepEqual(visible(ch), []);
  assert.deepEqual(visible(reopened), []);
  await start("U08", "other");
  await finish(ch, "U08", "other");
  assert.deepEqual(visible(ch, "other"), ["最终 U08"]);
  await start("next");
  await finish();
  await finish(ch, "next");
  assert.deepEqual(visible(ch), ["最终 next"]);
});

test("CB-04 U08 | completed tool transport cannot stand in for a failed card", async (t) => {
  const { h, ch, post, finish, cards } = await setup(t, async () => {
    throw Error("offline");
  });
  const result = await post().catch((e) => ({ isError: true, text: e.message }));
  h.timelineEntries
    .get(main)
    .splice(1, 0, {
      turnId: "U08",
      item: { type: "tool_call", name: "paseo.corebot_post_decision", status: "completed" },
    });
  await finish();
  await finish();
  assert.equal(cards.length, 0);
  assert.deepEqual(visible(ch), ["最终 U08"]);
  assert.ok(result.isError);
});

test("CB-04 U08 | finish during append cannot steal next turn or create fallback", async (t) => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const { ch, post, finish, cards, start } = await setup(t, () => {
    entered.resolve();
    return release.promise;
  });
  const pending = post();
  await entered.promise;
  const first = Promise.all([finish(), finish()]);
  await new Promise((resolve) => setImmediate(resolve));
  await start("next");
  release.resolve();
  await Promise.all([pending, first]);
  assert.equal(ch.awaitingReply(main), true);
  await finish(ch, "next");
  assert.equal(cards.length, 1);
  assert.deepEqual(visible(ch), ["最终 next"]);
});

test("CB-04 | ordinary completion is single even with concurrent re-entry and reload", async (t) => {
  const { ch, finish, reload } = await setup(t);
  await Promise.all([finish(), finish(), finish()]);
  const reopened = reload();
  await finish(reopened);
  assert.deepEqual(visible(ch), ["最终 U08"]);
  assert.deepEqual(visible(reopened), ["最终 U08"]);
});

test("CB-04 | a real plugin card alone survives reload even if the private receipt is lost", async (t) => {
  const { h, ch, post, finish, cards, reload } = await setup(t);
  assert.ok(!(await post()).isError);
  await finish();
  const reopened = reload();
  t.mock.method(reopened, "hasClaim", async () => false);
  h.timelineEntries.get(main).splice(1, 0, { turnId: "U08", item: cards[0].card });
  await finish(reopened);
  assert.deepEqual(visible(ch), []);
  assert.deepEqual(visible(reopened), []);
});

test("CB-04 | a card for another task cannot suppress an ordinary answer after reload", async (t) => {
  const { h, post, cards, finish, reload } = await setup(t);
  await post();
  const other = structuredClone(cards[0].card);
  other.data.taskId = "unrelated";
  const reopened = reload();
  t.mock.method(reopened, "hasClaim", async () => false);
  h.timelineEntries.get(main).splice(1, 0, { turnId: "U08", item: other });
  await finish(reopened);
  assert.deepEqual(visible(reopened), ["最终 U08"]);
});
