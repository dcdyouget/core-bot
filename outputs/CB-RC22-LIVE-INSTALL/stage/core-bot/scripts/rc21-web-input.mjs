// Exercise the shipped web adapter with native File/Canvas/DataTransfer in
// a disposable Chromium profile. No access to the system clipboard or app.
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import ts from "typescript";
import assert from "node:assert/strict";
import { safeQuestionText, maxTextBytes, maxImageBytes, maxSide } from "../shared/attachments.ts";
export async function browserInputs(base, binary) {
  const src = await readFile(new URL("../client/web.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const route = "/" + randomUUID();
  const harness = async () => {
    const { pickFile, protectPaste, readAttachment } = exports;
    const area = document.createElement("textarea");
    document.body.appendChild(area);
    area.value = "original";
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "blue";
    ctx.fillRect(0, 0, 12, 12);
    const raw = (mime) => Uint8Array.from(atob(canvas.toDataURL(mime).split(",")[1]), (c) => c.charCodeAt(0));
    const files = [
      new File(["SYNTHETIC_ATTACHMENT_2189"], "private_filename.txt", { type: "text/plain" }),
      new File([raw("image/png")], "private_filename.png", { type: "image/png" }),
      new File([raw("image/jpeg")], "private_filename.jpg", { type: "image/jpeg" }),
    ];
    const check = (ok, reason) => {
      if (!ok) throw Error(reason);
    };
    let captured;
    const restore = protectPaste(area, (files) => {
      captured = files;
    });
    const paste = (...files) => {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      const event = new ClipboardEvent("paste", { clipboardData: transfer, cancelable: true });
      area.dispatchEvent(event);
      check(event.defaultPrevented && area.value === "original", "paste");
      return captured;
    };
    const plain = new ClipboardEvent("paste", { clipboardData: new DataTransfer(), cancelable: true });
    area.dispatchEvent(plain);
    check(!plain.defaultPrevented, "plain");
    const out = [];
    for (const file of files) {
      const value = await readAttachment(paste(file));
      check(value && value.kind === (file.type === "text/plain" ? "text" : "png"), "kind");
      check(!JSON.stringify(value).includes("private_filename"), "filename");
      out.push(value);
    }
    // Substitute only the OS selection step, on the adapter's detached picker.
    const click = HTMLInputElement.prototype.click;
    let selected;
    HTMLInputElement.prototype.click = function () {
      const dt = new DataTransfer();
      dt.items.add(files[1]);
      this.files = dt.files;
      this.dispatchEvent(new Event("change"));
    };
    try {
      check(
        pickFile((x) => (selected = x)),
        "selection",
      );
    } finally {
      HTMLInputElement.prototype.click = click;
    }
    check((await readAttachment(selected))?.data === out[1].data, "selection bytes");
    const invalid = [
      files,
      new File(["bad"], "hidden.png", { type: "image/png" }),
      new File([raw("image/png")], "x.jpg", { type: "image/jpeg" }),
      new File([raw("image/png")], "x.svg", { type: "image/png" }),
      new File([Uint8Array.of(255, 254)], "x.txt", { type: "text/plain" }),
      new File([new Uint8Array(16385)], "x.txt", { type: "text/plain" }),
      new File([new Uint8Array(196609)], "x.png", { type: "image/png" }),
      new File(["token=synthetic"], "x.txt", { type: "text/plain" }),
    ];
    canvas.width = 1025;
    invalid.push(new File([raw("image/png")], "x.png", { type: "image/png" }));
    for (const entry of invalid)
      check(!(await readAttachment(paste(...(Array.isArray(entry) ? entry : [entry])))), "rejection");
    restore();
    await fetch(location.pathname, { method: "POST", body: JSON.stringify(out) });
  };
  const pageScript =
    "const exports={};const require=()=>({Platform:{OS:'web'},safeQuestionText:" +
    safeQuestionText.toString() +
    ",maxSide:" +
    maxSide +
    ",maxImageBytes:" +
    maxImageBytes +
    ",maxTextBytes:" +
    maxTextBytes +
    "});\n" +
    code +
    "\n(" +
    harness.toString() +
    ")().catch(()=>fetch(location.pathname,{method:'POST',body:'[]'}))";
  // Keep page load pending until the asynchronous bitmap decodes complete.
  const page =
    '<!doctype html><body><img src="' + route + '/hold"><script>' + pageScript + "</script></body>";
  const { promise, resolve, reject } = Promise.withResolvers();
  let hold,
    finished = false;
  const server = createServer(async (req, res) => {
    if (req.url === route + "/hold" && !finished) {
      hold = res;
      return;
    }
    if (req.url !== route) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.method === "GET") {
      console.log("isolated browser page requested");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(page);
      return;
    }
    if (req.method !== "POST" || Number(req.headers["content-length"]) > 12000) {
      res.writeHead(400);
      res.end();
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    res.end();
    finished = true;
    hold?.end();
    try {
      resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      reject(Error("invalid probe response"));
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const chrome = spawn(
    binary,
    [
      "--user-data-dir=" + join(base, "qa-browser"),
      "--headless",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-component-update",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-gpu",
      "--host-resolver-rules=EXCLUDE 127.0.0.1, MAP * ~NOTFOUND",
      "--dump-dom",
      "http://127.0.0.1:" + server.address().port + route,
    ],
    { env: { HOME: base, PATH: process.env.PATH, TMPDIR: tmpdir() + "/" }, stdio: "ignore" },
  );
  const closed = new Promise((r) =>
    chrome.once("close", (code) => {
      if (!finished) reject(Error("Chromium exited early " + code));
      r();
    }),
  );
  const timeout = setTimeout(() => reject(Error("isolated browser timed out")), 20000);
  chrome.once("error", () => reject(Error("isolated Chromium unavailable")));
  try {
    const out = await promise;
    assert.equal(out.length, 3);
    console.log(
      "PASS isolated Chromium, synthetic picker change and paste, text/PNG/JPEG previews, nine rejections and plain paste",
    );
    return out;
  } finally {
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
    chrome.kill();
    const kill = setTimeout(() => chrome.kill("SIGKILL"), 3000);
    await closed;
    clearTimeout(kill);
  }
}
