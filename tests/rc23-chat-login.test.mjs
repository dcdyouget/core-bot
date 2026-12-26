import fs from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import os, { tmpdir, homedir } from "node:os";
import { chatDirectory, activeFile, activeStamp, localHome } from "../server/chat-isolation-home.ts";

test("RC23 isolated terminal login, cancellation, retry and private directory selection", {skip:process.platform==="win32"}, async t=>{
  const root = await mkdtemp(join(tmpdir(),"chat-local-"));
  const env = process.env;
  const argv = process.argv;
  const exit = process.exitCode;
  const tty = [process.stdin,process.stdout].map(s=>Object.getOwnPropertyDescriptor(s,"isTTY"));
  t.after(async()=>{
    process.env=env;
    process.argv=argv;
    process.exitCode=exit;
    [process.stdin,process.stdout].forEach((s,i)=>{
      if(tty[i])Object.defineProperty(s,"isTTY",tty[i]);
      else delete s.isTTY;
    });
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(root,{recursive:true,force:true});
  });
  process.env={HOME:root,USERPROFILE:root,PATH:root,CODEX_HOME:join(root,"normal")};
  t.mock.method(os,"homedir",()=>root);
  syncBuiltinESMExports();
  assert.equal(homedir(),root);
  Object.assign(process.env,{
    HTTPS_PROXY:"https://proxy.invalid:8899", http_proxy:"localhost:3128",
    SSL_CERT_FILE:"synthetic-ca.pem", CURL_CA_BUNDLE:"synthetic-bundle.pem",
    OPENAI_API_KEY:"synthetic",CODEX_API_KEY:"synthetic",PRIVATE_TOKEN:"synthetic",
  });
  process.argv=[process.execPath,"core-bot-chat-login.mjs"];
  for (const stream of [process.stdin,process.stdout]) Object.defineProperty(stream,"isTTY",{value:true,configurable:true});
  const home=localHome();
  const token=join(home,activeFile);
  await writeFile(join(root,"codex"),"synthetic-non-executable");
  await mkdir(process.env.CODEX_HOME,{mode:0o700});
  let code=1, runs=0, serial=0;
  const notices=[];
  t.mock.method(console,"log",msg=>notices.push(msg));
  t.mock.method(console,"error",msg=>notices.push(msg));
  t.mock.method(child,"spawn",(file,args,options)=>{
    runs++;
    assert.equal(file,join(root,"codex"));
    assert.equal(args.at(-1),"login");
    assert.equal(options.cwd,options.env.CODEX_HOME);
    for(const name of ["HTTPS_PROXY","http_proxy","SSL_CERT_FILE","CURL_CA_BUNDLE"])
      assert.equal(options.env[name],process.env[name]);
    for (const name of ["CODEX_API_KEY","OPENAI_API_KEY","PRIVATE_TOKEN"]) assert.ok(!(name in options.env));
    assert.equal(options.shell,false);
    assert.equal(options.stdio,"inherit");
    const proc=new EventEmitter();
    queueMicrotask(()=>proc.emit("close",code,code===null?"SIGINT":null));
    return proc;
  });
  syncBuiltinESMExports();
  const login=async result=>{
    code=result;
    process.exitCode=0;
    await import("../scripts/core-bot-chat-login.mjs?attempt="+(++serial));
    assert.equal(process.exitCode,result===0?0:1);
  };
  assert.equal(await chatDirectory(),undefined);
  await mkdir(home,{mode:0o700});
  await login(1);
  assert.equal(runs,0);
  assert.equal(await chatDirectory(),undefined);
  await rm(home,{recursive:true});
  const ownerFailure = t.mock.method(fs,"writeFile",async()=>{throw Error("synthetic interrupted initialization")});
  syncBuiltinESMExports();
  await login(1);
  assert.equal(runs,0);
  assert.equal(await chatDirectory(),undefined);
  assert.ok(!(await fs.readdir(root)).some(path=>path.startsWith(".core-bot-chat")));
  ownerFailure.mock.restore();
  syncBuiltinESMExports();
  for(const bad of ["https://x:y@proxy.invalid","http://proxy.invalid/a","http://proxy.invalid/?secret=x","http://proxy.invalid/#secret","http://proxy.invalid/a/.."]) {
    process.env.ALL_PROXY=bad;
    await login(1);
    assert.equal(runs,0);
    assert.equal(await chatDirectory(),undefined);
  }
  delete process.env.ALL_PROXY;
  await login(null);
  assert.equal(runs,1);
  assert.equal(await chatDirectory(),undefined);
  const lock=join(home,".core-bot-login-lock");
  await mkdir(lock,{mode:0o700});
  await writeFile(join(lock,"pid"),"2147483600",{mode:0o600});
  await login(0);
  assert.equal(await chatDirectory(),await realpath(home));
  await login(1);
  await assert.rejects(chatDirectory());
  await login(0);
  assert.equal(await chatDirectory(),await realpath(home));
  assert.equal(process.env.CODEX_HOME,join(root,"normal"));
  await chmod(home,0o755);
  await assert.rejects(chatDirectory());
  await chmod(home,0o700);
  await writeFile(token,activeStamp+"extra");
  await assert.rejects(chatDirectory());
  const explicit=join(root,"explicit");
  await mkdir(explicit,{mode:0o700});
  process.env.CORE_BOT_CHAT_CODEX_HOME=explicit;
  assert.equal(await chatDirectory(),await realpath(explicit));
  delete process.env.CORE_BOT_CHAT_CODEX_HOME;
  await rm(token);
  await symlink(join(root,"missing"),token);
  await assert.rejects(chatDirectory());
  assert.ok(notices.every(m=>!m.includes(root)));
});
