import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

test("the receiving entry loads without a local node_modules or the optional dialer", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "core-bot-receiver-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const file of ["server", "shared", "index.server.ts"])
    await cp(new URL("../" + file, import.meta.url), join(dir, file), { recursive: true });
  const root = pathToFileURL(await realpath(dir) + "/").href;
  const provided = new Set(["@getpaseo/plugin", "@getpaseo/plugin/server", "zod"]);
  const hook = registerHooks({
    resolve(id, context, next) {
      if (context.parentURL?.startsWith(root)) {
        if (provided.has(id)) return next(id, { ...context, parentURL: import.meta.url });
        if (id.startsWith(".")) return next(id.endsWith(".ts") ? id : id + ".ts", context);
        assert.ok(id.startsWith("node:"), "unexpected receiver dependency " + id);
      }
      return next(id, context);
    },
  });
  try {
    const entry = await import(root + "index.server.ts");
    assert.equal(typeof entry.default, "function");
    const { MemoryLinks } = await import(root + "server/memory-sync.ts");
    const receiver = new MemoryLinks("receiver", () => assert.fail("unexpected read"));
    await receiver.start(join(dir, "absent.json"));
    await assert.rejects(receiver.receive({ sender: "unknown", packet: "" }), /未授权/);
    receiver.dispose();
  } finally {
    hook.deregister();
  }
});

test("native client modules contain no HTML, DOM access or node imports", async () => {
  const dir = new URL("../client/", import.meta.url);
  for (const name of [...await readdir(dir, { recursive: true }), "../index.client.tsx"]) {
    if (!/\.tsx?$/.test(name)) continue;
    const webAdapter = name === "web.ts" || name === "web-dictation.ts";
    const source = await readFile(new URL(name, dir), "utf8");
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest);
    function inspect(node) {
      if (!webAdapter && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)))
        assert.doesNotMatch(node.tagName.getText(file), /^[a-z]+$/, name);
      if (!webAdapter && ts.isIdentifier(node))
        assert.doesNotMatch(node.text, /^(document|window|navigator|AudioContext|MediaStream|ScriptProcessorNode|HTMLElement|localStorage|className|onClick)$/, name);
      if (ts.isImportDeclaration(node)) assert.doesNotMatch(node.moduleSpecifier.text, /^node:/, name);
      ts.forEachChild(node, inspect);
    }
    inspect(file);
  }
});

test("iOS and Android load the dictation hook without accessing browser globals", async t => {
  const stub = "data:text/javascript," + encodeURIComponent(`
    export const Platform = { OS: "ios" };
    export const useLayoutEffect = effect => effect();
    export const useRef = current => ({ current });
    export const useState = initial => [initial, () => {}];
    export const useRpc = () => () => { throw new Error("unexpected upload"); };
  `);
  const hook = registerHooks({
    resolve(id, ctx, next) {
      if (/\/client\/(web-)?dictation\.ts$/.test(ctx.parentURL)) {
        if (["react", "react-native", "@getpaseo/plugin/client"].includes(id))
          return { shortCircuit: true, url: stub };
        if (id.startsWith(".")) return next(id + ".ts", ctx);
      }
      return next(id, ctx);
    },
  });
  t.after(() => hook.deregister());
  for (const name of ["window", "document", "navigator", "AudioContext"]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() { assert.fail("native accessed " + name); },
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  const { Platform } = await import(stub);
  const { useCoreDictation } = await import("../client/dictation.ts");
  for (Platform.OS of ["ios", "android"]) {
    const errors = [];
    const voice = useCoreDictation({ hostId: "local", onText: assert.fail, onError: x => errors.push(x) });
    assert.equal(voice.supported, false);
    voice.start();
    voice.finish();
    voice.cancel();
    assert.match(errors[0], /系统听写/);
  }
});
