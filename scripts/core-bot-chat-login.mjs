// Node 22.18+ or 24. Run locally from the deployment package.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { join, isAbsolute, win32 } from "node:path";
import { safeCliEnvironment, activeFile, activeStamp, ownerStamp, localHome, marker, optionalStat, ownerFile, privateHome, windowsPrivacy } from "../server/chat-isolation-home.ts";

function executable() {
  const windows = process.platform === "win32";
  for (const segment of (process.env.PATH || "").split(windows ? ";" : ":")) {
    const dir = segment.replace(/^"|"$/g, "");
    if (!isAbsolute(dir)) continue;
    const direct = join(dir, windows ? "codex.exe" : "codex");
    if (existsSync(direct)) return direct;
    if (!windows) continue;
    const target = (process.arch === "arm64" ? "aarch64" : "x86_64") + "-pc-windows-msvc";
    const native = win32.join("vendor", target, "codex", "codex.exe");
    const base = join(dir, "node_modules", "@openai", "codex");
    const pkg = "@openai/codex-win32-" + process.arch;
    for (const file of [join(base,native),join(base,"node_modules",pkg,native),join(dir,"node_modules",pkg,native)])
      if (existsSync(file)) return file;
  }
  throw Error();
}

async function initialize(home) {
  let temp, owned = false;
  try {
    temp = await mkdtemp(home + ".init-");
    if (process.platform === "win32") await windowsPrivacy(temp, true);
    await privateHome(temp);
    const owner = join(temp, ownerFile);
    await writeFile(owner, ownerStamp, {flag:"wx", mode:0o600});
    owned = true;
    if (await marker(owner) !== ownerStamp || await optionalStat(home)) throw Error();
    await rename(temp, home);
  } catch {
    console.error(process.platform === "win32"
      ? "Windows 无法建立问答专用目录，请检查本地磁盘、所有者和私有访问权限。"
      : "无法建立问答专用目录，请检查主目录权限。");
    if (temp) {
      const owner = join(temp, ownerFile);
      if (owned && await marker(owner) === ownerStamp) await unlink(owner);
      await rmdir(temp).catch(()=>{});
    }
    throw Error();
  }
}

async function login() {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) throw Error();
  if (process.env.CORE_BOT_CHAT_CODEX_HOME !== undefined) {
    console.error("管理员已指定问答目录，请联系管理员登录。");
    process.exitCode = 1;
    return;
  }
  const home = localHome();
  if (!(await optionalStat(home))) await initialize(home);
  const canonical = await privateHome(home);
  const owner = join(canonical, ownerFile);
  const active = join(canonical, activeFile);
  if (await marker(owner) !== ownerStamp) throw Error();
  const lock = join(canonical, ".core-bot-login-lock");
  const pidFile = join(lock,"pid");
  if (await optionalStat(lock)) {
    const existing = await optionalStat(lock);
    if (!existing?.isDirectory()) throw Error();
    const ownerPid = await marker(pidFile);
    if (ownerPid !== undefined) {
      if (!/^[1-9][0-9]{0,9}$/.test(ownerPid)) throw Error();
      try {
        process.kill(Number(ownerPid), 0);
        throw Error();
      } catch (error) {
        if (error.code !== "ESRCH") throw Error();
      }
    } else if (Date.now()-existing.mtimeMs < 5000) throw Error();
    await rm(lock,{recursive:true,force:true});
  }
  await mkdir(lock,{mode:0o700});
  try {
    await writeFile(pidFile,String(process.pid),{flag:"wx",mode:0o600});
    const prior = await marker(active);
    if (prior !== undefined && prior !== activeStamp && prior !== "inactive\n") throw Error();
    const publish = async value => {
      if (await marker(pidFile) !== String(process.pid)) throw Error();
      const temp = join(lock, "state");
      await writeFile(temp, value, {flag:"wx",mode:0o600});
      await rename(temp, active);
    };
    // An unsuccessful re-login must not switch questions to the daily account.
    if (prior !== undefined) await publish("inactive\n");
    const env = safeCliEnvironment(process.env);
    env.CODEX_HOME = canonical;
    const binary = executable();
    const ok = await new Promise(resolve => {
      const proc = spawn(binary, ["-c", 'cli_auth_credentials_store="file"', "login"], { cwd: canonical, env, stdio:"inherit",shell:false });
      proc.once("error",()=>resolve(false));
      proc.once("close",(code,signal)=>resolve(code===0 && signal===null));
    });
    if (!ok || await privateHome(home) !== canonical ||
        await marker(owner) !== ownerStamp) throw Error();
    await publish(activeStamp);
  } finally {
    if (await marker(pidFile) === String(process.pid)) await rm(lock,{recursive:true,force:true});
  }
  console.log("本机专用登录已完成，请发送一条普通消息验证。");
}

await login().catch(()=>{
  console.error("问答登录未完成。请检查目录权限和 Codex 安装后重试。");
  process.exitCode=1;
});
