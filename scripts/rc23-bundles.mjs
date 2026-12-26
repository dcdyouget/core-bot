// Offline build smoke. Load the public plugin entries with Paseo's own
// compiler and server evaluator. Never start Electron, a daemon or a session.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const app = process.argv[2] || "/Applications/Paseo.app/Contents/Resources";
const root = process.cwd();
const version = "0.22.4";
const digest = text => createHash("sha256").update(text).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "cb-compiler-"));
const sdk = createRequire(join(root, "package.json"));
const hashes = {};
const fd = openSync(join(app, "app.asar"), "r");
function read(offset, size) {
  const b = Buffer.alloc(size);
  assert.equal(readSync(fd, b, 0, size, offset), size);
  return b;
}
try {
  const header = read(0, 16);
  const base = 8 + header.readUInt32LE(4);
  const index = JSON.parse(read(16, header.readUInt32LE(12)));
  function asset(name) {
    const e = ("node_modules/" + name).split("/").reduce((p, k) => p.files[k], index);
    const bytes = e.unpacked ? readFileSync(join(app, "app.asar.unpacked/node_modules", name)) :
      read(base + Number(e.offset), e.size);
    hashes[name] = digest(bytes);
    assert.equal(e.integrity.algorithm, "SHA256");
    assert.equal(hashes[name], e.integrity.hash);
    return bytes;
  }
  assert.equal(JSON.parse(asset("@getpaseo/server/package.json")).version, version);
  assert.equal(JSON.parse(readFileSync("node_modules/@getpaseo/plugin/package.json")).version, version);
  assert.equal(JSON.parse(asset("typescript/package.json")).version, sdk("typescript").version);
  const esbuild = JSON.parse(asset("esbuild/package.json")).version;
  asset("esbuild/lib/main.js");
  // The native executable is signed after ASAR creation. Verify the final
  // signature and pin this release host's actual signed bytes.
  assert.equal(process.platform + "-" + process.arch, "darwin-arm64");
  const binary = "@esbuild/darwin-arm64/bin/esbuild";
  const executable = join(app, "app.asar.unpacked/node_modules", binary);
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", "-R=anchor apple generic and certificate leaf[subject.OU] = \"99ZMJMKU9Y\"", executable]);
  hashes[binary] = digest(readFileSync(executable));
  assert.equal(hashes[binary], "70eb084013c718fcbbd5414e77ec9035b727365ecf73263c1c0a8cf8ac1626fa");
  process.env.ESBUILD_BINARY_PATH = executable;
  // Only copy the compiler modules into throwaway storage. Their imports
  // resolve to the locked dependencies from the tree under test.
  for (const file of ["manifest", "plugin-sdk-specifiers", "compiler-build", "compiler-esbuild", "compiler-imports", "bundle-evaluator"]) {
    writeFileSync(join(dir, file + ".js"), asset("@getpaseo/server/dist/server/server/plugins/" + file + ".js"));
  }
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
  // NODE_PATH points exclusively to Paseo's unpacked build dependency.
  const fromTool = createRequire(join(dir, "compiler-build.js"));
  assert.equal(fromTool.resolve("esbuild"), join(app, "app.asar.unpacked/node_modules/esbuild/lib/main.js"));
  const { compileDirectoryPlugin } = await import(pathToFileURL(join(dir, "compiler-build.js")));
  const { evaluateBundle } = await import(pathToFileURL(join(dir, "bundle-evaluator.js")));
  const { clientBundle, serverBundle, manifest } = await compileDirectoryPlugin(root, version, "core-bot");
  assert.equal(manifest.id, "core-bot");
  assert.ok(clientBundle.includes("lastChatUsage") && serverBundle.includes("lastChatUsage"));
  const methods = new Map(), hooks = new Set();
  let subscribed = false;
  const serverDispose = evaluateBundle(serverBundle)({
    handle(rpc, fn) {
      assert.ok(!methods.has(rpc.name));
      methods.set(rpc.name, fn);
    },
    addHook(name) { hooks.add(name); return () => hooks.delete(name); },
    registerSettings() {
      return {
        read() { throw Error("unexpected live settings read"); },
        subscribe() { subscribed = true; return () => { subscribed = false; }; },
      };
    },
  });
  for (const id of ["bootstrap", "send-message", "dictation", "private-question"])
    assert.equal(typeof methods.get("core-bot." + id), "function");
  assert.ok(subscribed && hooks.has("agent.open.before"));
  const registrations = new Map();
  const runtime = (name) => {
    if (name === "react-native") return { Platform: { OS: "web" } };
    if (name === "@getpaseo/plugin/client/ui") return {};
    assert.ok(["@getpaseo/plugin", "@getpaseo/plugin/client", "@tanstack/react-query", "react",
      "react/jsx-runtime", "zod"].includes(name), "unknown client dependency " + name);
    return sdk(name);
  };
  const contribute = (0, eval)(clientBundle)(runtime).default;
  const host = {};
  for (const key of ["addScreen", "addSidebarHeaderItem", "addTimelineRenderer", "addSlashCommand",
    "addSettingsScreen", "addCommandCenterItem"]) {
    host[key] = entry => {
      assert.ok(!registrations.has(key));
      registrations.set(key, entry);
      return () => registrations.delete(key);
    };
  }
  const clientDispose = contribute(host);
  assert.equal(registrations.size, 6);
  assert.equal(registrations.get("addScreen").id, "core-bot");
  assert.equal(typeof registrations.get("addScreen").Component, "function");
  assert.equal(registrations.get("addSlashCommand").name, "corebot");
  const result = { version, esbuild, compilerAssets: hashes, manifest: manifest.id,
    server: { sha256: digest(serverBundle), registered: [...methods.keys()].sort() },
    client: { sha256: digest(clientBundle), registered: [...registrations.keys()].sort() },
    host: "in-memory registration only, React Native and UI shell simulated" };
  await clientDispose();
  await serverDispose();
  assert.equal(registrations.size + hooks.size, 0);
  assert.equal(subscribed, false);
  console.log(JSON.stringify({ ...result, disposed: true }, null, 2));
} finally {
  closeSync(fd);
  rmSync(dir, { recursive: true, force: true });
}
