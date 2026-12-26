import { test } from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import assert from "node:assert/strict";
import child from "node:child_process";
import { cliEnvironment, restrictedChat, windowsCodex } from "../server/restricted-chat.ts";

test("RC2 Windows executable selection skips .cmd, relative paths, UNC and shell wrappers", () => {
  const p = "C:\\Program Files\\Codex";
  const npm = "D:\\npm";
  const binary = win32.join(p, "codex.exe");
  assert.equal(
    windowsCodex(".;\\\\other\\share;" + p, "x64", () => true),
    binary,
  );
  for (const arch of ["arm64", "x64"]) {
    const cpu = arch === "x64" ? "x86_64" : "aarch64";
    const file = win32.join(
      npm,
      "node_modules",
      "@openai",
      "codex",
      "node_modules",
      "@openai",
      "codex-win32-" + arch,
      "vendor",
      cpu + "-pc-windows-msvc",
      "codex",
      "codex.exe",
    );
    assert.equal(
      windowsCodex(npm, arch, (x) => x === file),
      file,
    );
  }
  assert.throws(() => windowsCodex(npm, "x64", (x) => x.endsWith(".cmd")), /Windows/);
});

for (const kind of [
  "valid",
  "no account",
  "account error",
  "malformed account",
  "anonymous provider",
  "early",
  "item only",
  "other thread",
  "proxy",
  "sandbox",
  "network",
  "approval",
  "environment",
  "instructions",
  "model",
  "provider",
  "MCP",
  "approval event",
  "tool",
  "wrong turn",
  "no final",
  "stop",
])
  test("RC2 simulated app-server transport " + kind, async (t) => {
    const requests = [],
      abort = new AbortController();
    let dir;
    const extra = {
      HTTPS_PROXY: "http://127.0.0.1:8000",
      SSL_CERT_FILE: "/test/cert",
      WINDIR: "C:\\Windows",
      OPENAI_API_KEY: "DO_NOT_FORWARD",
    };
    const original = Object.fromEntries(Object.keys(extra).map((k) => [k, process.env[k]]));
    if (kind === "proxy") Object.assign(process.env, extra);
    t.mock.method(child, "spawn", (binary, args, options) => {
      dir = options.cwd;
      if (kind === "proxy") {
        assert.equal(options.env.HTTPS_PROXY, "http://127.0.0.1:8000");
        assert.equal(options.env.SSL_CERT_FILE, "/test/cert");
        assert.equal(options.env.WINDIR, "C:\\Windows");
      }
      assert.equal(options.shell, false);
      assert.ok(!args.join("").includes("PRIVATE_MARKER"));
      assert.ok(!Object.keys(options.env).some((k) => /KEY|TOKEN|SECRET/.test(k)));
      const proc = new EventEmitter();
      proc.stdin = new PassThrough();
      proc.stdout = new PassThrough();
      proc.exitCode = null;
      proc.kill = () => {
        proc.exitCode = 0;
        queueMicrotask(() => proc.emit("close", 0));
      };
      const emit = (obj) => proc.stdout.write(JSON.stringify(obj) + "\n");
      proc.stdin.on("data", (chunk) =>
        queueMicrotask(() => {
          const request = JSON.parse(String(chunk));
          requests.push(request);
          const { id, params } = request;
          if (id === undefined) return;
          if (id === 1) return emit({ id, result: {} });
          if (request.method === "account/read") {
            assert.deepEqual(params, { refreshToken: false });
            if (kind === "account error") return emit({ id, error: { message: "private failure" } });
            if (kind === "malformed account") return emit({ id, result: { account: null } });
            return emit({
              id,
              result: {
                account: kind === "no account" || kind === "anonymous provider" ? null : { type: "apiKey" },
                requiresOpenaiAuth: kind !== "anonymous provider",
              },
            });
          }
          if (id === 2 || id === 4)
            return emit({
              id,
              result: { data: kind === "MCP" && id === 4 ? [{ name: "foreign" }] : [], nextCursor: null },
            });
          if (id === 3) {
            assert.deepEqual(params.environments, []);
            assert.equal(params.sandbox, "read-only");
            assert.equal(params.approvalPolicy, "never");
            return emit({
              id,
              result: {
                model: kind === "model" ? "unexpected" : "gpt-test",
                modelProvider: kind === "provider" ? "custom" : "openai",
                sandbox: {
                  type: kind === "sandbox" ? "workspaceWrite" : "readOnly",
                  networkAccess: kind === "network",
                },
                cwd: dir,
                approvalPolicy: kind === "approval" ? "on-request" : "never",
                runtimeWorkspaceRoots: [],
                instructionSources: kind === "instructions" ? ["prompt"] : [],
                thread: {
                  id: "t",
                  model: "gpt-test",
                  modelProvider: "openai",
                  cwd: dir,
                  ephemeral: true,
                  environments: kind === "environment" ? [{}] : [],
                },
              },
            });
          }
          assert.equal(id, 5);
          assert.equal(JSON.parse(params.input[0].text).question, "PRIVATE_MARKER");
          const ack = () => emit({ id, result: { turn: { id: "new" } } });
          if (kind !== "early") ack();
          if (kind === "item only" || kind === "other thread") {
            const publish = (threadId, turnId, text) =>
              emit({
                method: "item/completed",
                params: {
                  threadId,
                  turnId,
                  item: { id: "a", type: "agentMessage", phase: "final_answer", text },
                },
              });
            if (kind === "item only") publish("t", "new", "fresh");
            publish("other", "new", "unrelated");
            publish("t", "old", "obsolete");
            emit({
              method: "turn/completed",
              params: { threadId: "t", turn: { id: "new", status: "completed", items: [] } },
            });
            return proc.kill();
          }
          if (kind === "stop") return abort.abort();
          if (kind === "tool")
            emit({ method: "item/started", params: { threadId: "t", item: { type: "commandExecution" } } });
          if (kind === "approval event")
            emit({ method: "item/commandExecution/requestApproval", id: 92, params: {} });
          const complete = (turnId, text) =>
            emit({
              method: "turn/completed",
              params: {
                threadId: "t",
                turn: {
                  id: turnId,
                  status: "completed",
                  items: [
                    {
                      type: "agentMessage",
                      phase: kind === "no final" ? "commentary" : "final_answer",
                      text,
                    },
                  ],
                },
              },
            });
          complete("old", "unrelated");
          if (kind === "wrong turn") return proc.kill();
          complete("new", "fresh");
          if (kind === "early") {
            ack();
            proc.kill();
          }
        }),
      );
      return proc;
    });
    syncBuiltinESMExports();
    try {
      const answer = restrictedChat({
        provider: "codex/gpt-test",
        text: "PRIVATE_MARKER",
        context: {},
        signal: abort.signal,
      });
      if (kind === "no account") await assert.rejects(answer, /尚未登录/);
      else if (["account error", "malformed account"].includes(kind))
        await assert.rejects(
          answer,
          (e) => /就绪/.test(e.message) && !/尚未登录|private failure/.test(e.message),
        );
      else if (["valid", "early", "item only", "proxy", "anonymous provider"].includes(kind))
        assert.equal(await answer, "fresh");
      else await assert.rejects(answer, /本机/);
      assert.equal(requests.filter((r) => r.method === "account/read").length, 1);
      if (["no account", "account error", "malformed account"].includes(kind))
        assert.ok(!requests.some((r) => r.method === "thread/start" || r.method === "turn/start"));
      const started = [
        "valid",
        "anonymous provider",
        "early",
        "item only",
        "other thread",
        "proxy",
        "approval event",
        "tool",
        "wrong turn",
        "no final",
        "stop",
      ].includes(kind);
      assert.equal(requests.filter((r) => r.method === "turn/start").length, Number(started));
      assert.equal(requests.filter((r) => r.id === 92).length, 0);
      if (!started) assert.doesNotMatch(JSON.stringify(requests), /PRIVATE_MARKER/);
      assert.ok(dir && !existsSync(dir));
    } finally {
      for (const [key, value] of Object.entries(original))
        if (value == null) delete process.env[key];
        else process.env[key] = value;
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
test("RC2 system paths and unauthenticated proxies only, no credential passthrough or error echo", () => {
  const env = cliEnvironment({
    HTTP_PROXY: "http://localhost:8080",
    no_proxy: "localhost",
    SSL_CERT_DIR: "certs",
    WINDIR: "Windows",
    PASSWORD: "PRIVATE_MARKER",
    CODEX_API_KEY: "PRIVATE_MARKER",
    OPENAI_API_KEY: "PRIVATE_MARKER",
    NODE_OPTIONS: "--require secret",
  });
  assert.deepEqual(env, {
    HTTP_PROXY: "http://localhost:8080",
    no_proxy: "localhost",
    SSL_CERT_DIR: "certs",
    WINDIR: "Windows",
  });
  for (const proxy of ["http://user:PRIVATE_MARKER@proxy:80", "http://proxy:8080/path?token=PRIVATE_MARKER"])
    assert.throws(
      () => cliEnvironment({ HTTPS_PROXY: proxy }),
      (e) => /代理/.test(e.message) && !e.message.includes("PRIVATE_MARKER"),
    );
});
