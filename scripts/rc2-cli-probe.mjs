// Optional developer probe. Only synthetic prompts and a loopback model.
// Run from an isolated test copy. No daemon, project, login or API key required.
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtemp, writeFile, mkdir, rm, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { restrictedChat } from "../server/restricted-chat.ts";
// A deterministic small RGB image when no browser is available. This
// exercises the CLI transport independently of the web decoding adapter.
function fixtureImage() {
  const chunk = (kind, data) => {
    const b = Buffer.alloc(data.length + 12);
    b.writeUInt32BE(data.length);
    b.write(kind, 4);
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 30, 45, 57]))),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}
const files =
  process.argv[2] === "--fixtures"
    ? [
        { kind: "text", text: "SYNTHETIC_ATTACHMENT_2189" },
        { kind: "png", data: fixtureImage() },
      ]
    : process.argv[2]
      ? await (async () => {
          const dir = await mkdtemp(join(tmpdir(), "chrome-"));
          try {
            const { browserInputs } = await import("./rc21-web-input.mjs");
            return await browserInputs(dir, process.argv[2]);
          } finally {
            await rm(dir, { recursive: true, force: true, maxRetries: 4 });
          }
        })()
      : null;
const base = await mkdtemp(join(tmpdir(), "cb-"));
const home = join(base, "config");
await mkdir(home);
Object.assign(process.env, {
  HOME: base,
  USERPROFILE: base,
  CODEX_HOME: home,
  APPDATA: base,
  LOCALAPPDATA: base,
});
let requestCount = 0;
let expected;
let matches = 0;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404);
    res.end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  requestCount++;
  const tools = body.tools.map((t) => t.name ?? t.type);
  console.log("Loopback model", body.model, "tool names", JSON.stringify(tools));
  assert.ok(tools.every((t) => t === "message_user"));
  assert.ok(JSON.stringify(body.input).includes("QA_ONLY"));
  if (expected) {
    const content = body.input.flatMap((item) => (Array.isArray(item.content) ? item.content : []));
    const data = content.filter((item) => item.type === "input_text").map((item) => item.text);
    const images = content.filter((item) => item.type === "input_image");
    const question = data.find((text) => text.includes("QA_ONLY_PRIVATE_"));
    const parsed = question && JSON.parse(question);
    assert.ok(parsed?.question === expected.text);
    assert.ok(!JSON.stringify(body.input).includes("private_filename"));
    if (expected.attachment.kind === "text") {
      assert.ok(parsed.attachment === expected.attachment.text && images.length === 0);
    } else {
      assert.ok(
        images.length === 1 && images[0].image_url === "data:image/png;base64," + expected.attachment.data,
        "wrong preview at model",
      );
    }
    matches++;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const item = {
    type: "message",
    id: "msg_123",
    role: "assistant",
    phase: "final_answer",
    content: [{ type: "output_text", text: expected ? "QA_PRIVATE_ANSWER" : "QA_ANSWER" }],
  };
  for (const event of [
    { type: "response.created", response: { id: "res_mock", status: "in_progress" } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "res_mock", status: "completed", output: [item] } },
  ])
    res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n");
  res.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const config =
    'cli_auth_credentials_store="file"\nopenai_base_url="http://127.0.0.1:' +
    server.address().port +
    '/v1"\n';
  const run = () =>
    restrictedChat({
      text: "QA_ONLY",
      provider: "codex/gpt-5.4",
      context: {},
      signal: AbortSignal.timeout(45000),
    });
  await writeFile(join(home, "config.toml"), config);
  const start = Date.now();
  await assert.rejects(run(), /尚未登录/);
  assert.equal(requestCount, 0);
  console.log(
    "PASS empty isolated home, explicit unauthenticated, zero HTTP requests, ms",
    Date.now() - start,
  );
  // Dummy fixture in the disposable file-only home, never a login operation.
  await writeFile(join(home, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "synthetic-loopback-only" }), {
    mode: 0o600,
  });
  assert.equal(await run(), "QA_ANSWER");
  assert.equal(requestCount, 1);
  console.log(
    "PASS real local CLI, verified thread/start readOnly, networkAccess=false, no environments, no MCP, turn/completed, synthetic SSE only",
  );
  if (files) {
    const { makeHarness } = await import("../tests/orchestration-harness.mjs");
    const { MessageInbox } = await import("../server/message-inbox.ts");
    const { privateQuestionRpc } = await import("../shared/attachments.ts");
    const cleanup = [];
    const h = await makeHarness({ after: (f) => cleanup.push(f) });
    const inbox = h.track(
      new MessageInbox(h.botSession, h.eventStore, h.workerManager, "mini", restrictedChat),
    );
    try {
      const ask = async (data) =>
        privateQuestionRpc.output.parse(await inbox.privateQuestion(privateQuestionRpc.input.parse(data)));
      for (const [i, attachment] of files.entries()) {
        const key = { clientMessageId: randomUUID(), agentId: "bot-main", hostId: "mini" };
        expected = {
          ...key,
          op: "submit",
          text: "QA_ONLY_PRIVATE_" + i,
          provider: "codex/gpt-5.4",
          attachment,
        };
        const lookup = { ...key, op: "read" };
        await Promise.all([ask(expected), ask(expected)]);
        let ack;
        for (let count = 0; count < 300; count++) {
          ack = await ask(lookup);
          if (ack.status !== "pending") break;
          await delay(50);
        }
        if (ack.status !== "done") throw Error("Private case " + i + ": " + (ack.error ?? "timeout"));
        assert.ok(ack.answer === "QA_PRIVATE_ANSWER");
        assert.ok((await ask(expected)).answer === ack.answer);
        assert.ok((await ask(lookup)).answer === ack.answer);
        assert.equal(matches, i + 1);
        assert.equal(requestCount, i + 2);
        console.log(
          "PASS model HTTP input matches preview, same ID and receipt rereads, one request",
          ["UTF-8", "PNG", "JPEG to PNG"][i],
        );
      }
      assert.equal(
        h.messages.list("bot-main").length + h.eventStore.memory.active().length + h.sessions.length,
        0,
      );
      const markers = [
        "QA_ONLY_PRIVATE_",
        "QA_PRIVATE_ANSWER",
        "private_filename",
        ...files.map((f) => f.data || f.text),
      ];
      for (const root of [home, h.dir]) {
        for (const name of await readdir(root, { recursive: true })) {
          if (name === "auth.json") continue;
          const path = join(root, name);
          if (!(await stat(path)).isFile()) continue;
          const data = await readFile(path);
          assert.ok(
            !markers.some((marker) => data.includes(marker)),
            "synthetic content found in " +
              (root === home ? "CLI" : "plugin") +
              " persistence " +
              name.split(".").at(-1),
          );
        }
      }
      console.log(
        "PASS no private markers in test plugin storage or CLI files, no shared messages, memory or project workers",
      );
    } finally {
      expected = undefined;
      for (const close of cleanup) await close();
    }
  }
  const beforeExtra = requestCount;
  await writeFile(join(home, "config.toml"), config + "unknown_extra_config_for_qa=true\n");
  await assert.rejects(run(), /隔离|配置/);
  assert.equal(requestCount, beforeExtra);
  console.log("PASS extra unsupported CLI configuration stopped before turn");
} finally {
  server.close();
  await rm(base, { recursive: true, force: true, maxRetries: 4 });
}
