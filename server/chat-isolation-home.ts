import { spawn } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, parse, relative, win32 } from "node:path";

export const ownerFile = ".core-bot-owner-v1";
export const activeFile = ".core-bot-enabled-v1";

export function localHome() {
  const parent = homedir();
  if (!isAbsolute(parent) || !relative(parent, parse(parent).root)) throw Error();
  return join(parent, ".core-bot-chat");
}

export async function optionalStat(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

// Share the verifier process, never its ACL decisions. A fixed "check" on
// stdin checks one fixed path and EOF closes it when the host exits.
let verifier: ReturnType<typeof spawn> | undefined;
let previous = Promise.resolve();
let target = "";

// Fixed code, never interpolate configuration into the PowerShell program.
export function windowsPrivacy(path: string, create = false) {
  const check = previous.then(() => checkPrivacy(path, create));
  previous = check.catch(() => {});
  return check;
}

async function checkPrivacy(path: string, create: boolean) {
  const shell = win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = `
    $ErrorActionPreference = 'Stop'
    $p = $env:CORE_CHAT_PRIVATE_PATH
    if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($p)).DriveType -ne 'Fixed') {exit 1}
    while ([Console]::ReadLine() -eq 'check') {
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = Get-Acl -LiteralPath $p
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $me.Value) {exit 1}
    if ($env:CORE_CHAT_INITIALIZE -eq '1') {
      $acl.SetAccessRuleProtection($true,$false)
      $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
      Set-Acl -LiteralPath $p -AclObject $acl
      $acl = Get-Acl -LiteralPath $p
    }
    $rules = $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
    if (!$rules.Count) {exit 1}
    foreach ($r in $rules) {
      if ($r.IdentityReference.Value -ne $me.Value -or $r.AccessControlType -ne 'Allow') {exit 1}
    }
    [Console]::WriteLine('ok')
    if ($env:CORE_CHAT_INITIALIZE -eq '1') {break}
    }
  `;
  if (!verifier || create || target !== path) {
    verifier?.kill();
    target = path;
    const proc = spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { SystemRoot: process.env.SystemRoot, CORE_CHAT_PRIVATE_PATH: path, CORE_CHAT_INITIALIZE: create ? "1" : "0" },
      windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    });
    proc.on("error", () => {});
    proc.stdin.on("error", () => proc.kill());
    proc.stdout.on("error", () => proc.kill());
    proc.once("close", () => {
      if (verifier === proc) verifier = undefined;
    });
    proc.unref();
    for (const stream of [proc.stdin, proc.stdout]) {
      if ("unref" in stream && typeof stream.unref === "function") stream.unref();
    }
    verifier = proc;
  }
  const proc = verifier;
  if (create) verifier = undefined;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(fail, 8000);
    let output = "";
    function cleanup() {
      clearTimeout(timer);
      proc.off("close", fail);
      proc.stdout?.off("data", reply);
    }
    function fail() {
      cleanup();
      if (verifier === proc) verifier = undefined;
      proc.kill();
      reject(Error());
    }
    function reply(chunk: Buffer) {
      output += chunk.toString();
      if (output.length > 8) return fail();
      if (!output.endsWith("\n")) return;
      if (output.trim() !== "ok") return fail();
      cleanup();
      if (create) proc.stdin?.end();
      resolve();
    }
    proc.once("close", fail);
    proc.stdout?.on("data", reply);
    proc.stdin?.write("check\n");
  });
}

export async function privateHome(path: string) {
  if (!isAbsolute(path) || (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(path))) throw Error();
  const info = await lstat(path);
  const canonical = await realpath(path);
  const normal = process.env.CODEX_HOME || join(homedir(), ".codex");
  if (!info.isDirectory() || !relative(canonical, parse(canonical).root) ||
      !relative(await realpath(normal).catch(() => normal), canonical)) throw Error();
  if (process.platform === "win32") await windowsPrivacy(canonical);
  else if (info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o700) throw Error();
  return canonical;
}

// Only these two bounded, non-secret markers belong to the adapter.
export async function marker(path: string) {
  const info = await optionalStat(path);
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1 || info.size > 128 ||
      (process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o077)))) throw Error();
  return readFile(path, "utf8");
}

export const ownerStamp = "core-bot-chat:private:v1\n";
export const activeStamp = "core-bot-chat:enabled:v1\n";

export async function chatDirectory() {
  const explicit = process.env.CORE_BOT_CHAT_CODEX_HOME;
  if (explicit !== undefined) return privateHome(explicit);
  const path = localHome();
  const info = await optionalStat(path);
  if (!info) return;
  if (!info.isDirectory()) throw Error();
  if (!await optionalStat(join(path, activeFile))) return;
  const enabled = await marker(join(path, activeFile));
  if (enabled === undefined) throw Error();
  const canonical = await privateHome(path);
  if (enabled !== activeStamp || await marker(join(path, ownerFile)) !== ownerStamp) throw Error();
  return canonical;
}

// Only system paths, CA bundles and unauthenticated proxy endpoints. Never
// forward credentials embedded in proxy URLs, cloud keys or provider tokens.
export function safeCliEnvironment(source: NodeJS.ProcessEnv) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "PATH",
    "HOME",
    "CODEX_HOME",
    "TMP",
    "TEMP",
    "TMPDIR",
    "USERPROFILE",
    "SystemRoot",
    "WINDIR",
    "SystemDrive",
    "PATHEXT",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "HOMEDRIVE",
    "HOMEPATH",
    "LOCALAPPDATA",
    "APPDATA",
    "LANG",
    "LC_ALL",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
    "NO_PROXY",
    "no_proxy",
  ]) {
    const value = source[key];
    if (!value) continue;
    if (key.toLowerCase() === "no_proxy" && /[@?#\\]/.test(value)) continue;
    env[key] = value;
  }
  for (const key of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "https_proxy", "http_proxy", "all_proxy"]) {
    const raw = source[key];
    if (!raw) continue;
    try {
      if (/[?#@\\\s]/.test(raw) || !/^(?:[a-z0-9]+:\/\/)?[^/]+\/?$/i.test(raw)) throw Error();
      const url = new URL(raw.includes("://") ? raw : "http://" + raw);
      if (
        !["http:", "https:", "socks5:", "socks5h:", "socks4:"].includes(url.protocol) ||
        !url.hostname ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (url.pathname && url.pathname !== "/")
      )
        throw Error();
      env[key] = raw;
    } catch {
      throw new Error("本机代理配置无法安全传递，请配置不含凭据的系统代理。");
    }
  }
  return env;
}
