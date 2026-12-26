import { test } from "node:test";
import assert from "node:assert/strict";
import { restrictedChat } from "../server/restricted-chat.ts";

for (const attachment of [undefined, { kind: "text", text: "synthetic" }]) {
  test("RC23 rejects malformed effort before spawn " + !!attachment, async t => {
    t.mock.method(child, "spawn", () => assert.fail("unexpected spawn"));
    syncBuiltinESMExports();
    t.after(() => {t.mock.restoreAll();syncBuiltinESMExports();});
    await assert.rejects(restrictedChat({
      provider: "codex/test", text: "synthetic", context: [], attachment,
      signal: new AbortController().signal, composer: { thinkingOptionId: "bad.effort" },
    }), /思考程度/);
  });
}

import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtempSync, mkdirSync, symlinkSync, existsSync, rmSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

function fixture(t, scenario) {
  const root = mkdtempSync(join(tmpdir(), "chat-test-"));
  const normal = join(root, "daily");
  const home = join(root, "private");
  mkdirSync(normal, {mode: 0o700});
  mkdirSync(home, {mode: 0o700});
  const original = process.env;
  process.env = { ...original, HOME: root, CODEX_HOME: normal, CORE_BOT_CHAT_CODEX_HOME: home };
  const requests = [];
  const controller = new AbortController();
  let cwd, killed = false;
  const spawn = child.spawn;
  t.after(() => {
    child.spawn = spawn;
    syncBuiltinESMExports();
    process.env = original;
    rmSync(root, {recursive:true, force:true});
  });
  child.spawn = (_, args, options) => {
    assert.equal(options.env.CODEX_HOME, realpathSync(home));
    cwd = options.cwd;
    const proc = new EventEmitter();
    proc.stdin = new PassThrough();
    proc.stdout = new PassThrough();
    proc.exitCode = null;
    proc.kill = () => {
      killed = true;
      queueMicrotask(() => proc.emit("close", 0));
    };
    const emit = msg => proc.stdout.write(JSON.stringify(msg) + "\n");
    proc.stdin.on("data", data => queueMicrotask(() => {
      const req = JSON.parse(String(data));
      requests.push(req);
      const { id, params } = req;
      if (id == null) return;
      if (id === 0) return emit({id,result:{account:scenario==="auth"?null:{type:"apiKey"},requiresOpenaiAuth:true}});
      if (id === 3 && scenario==="thread-error") return emit({id,error:{message:"synthetic"}});
      if (id === 2 || id === 4) return emit({id,result:{data:scenario==="MCP" || (scenario==="late-MCP" && id===4) ? [{}] : [],nextCursor:null}});
      if (id >= 7) {
        if (scenario === "cancel") return controller.abort();
        if (scenario === "order") return emit({id:3,result:{}});
        if (scenario === "error") return emit({id,error:{message:"synthetic"}});
        if (scenario === "cycle" || scenario === "bound" || id === 7)
          return emit({id,result:{data:[],nextCursor:scenario==="bound"?String(id):"next"}});
        return emit({id,result:{data:[{
          model:"test", supportedReasoningEfforts:[{reasoningEffort:"high"},{reasoningEffort:"max"},{reasoningEffort:"ultra"}],
          serviceTiers:[{id:scenario==="legacy"?"fast":"priority"}],
        }],nextCursor:null}});
      }
      if (id === 3) return emit({id,result:{
        model:"test",cwd,modelProvider:"openai",approvalPolicy:"never",
        sandbox:{type:"readOnly",networkAccess:false},runtimeWorkspaceRoots:[],instructionSources:[],
        reasoningEffort:scenario==="effort"?"low":params.config?.model_reasoning_effort,
        serviceTier:scenario==="tier"?"fast":params.serviceTier,
        thread:{id:"thread",model:"test",modelProvider:"openai",ephemeral:true,cwd,environments:[]},
      }});
      if (id === 5) {
        const counts = (threadId,turnId,tokens,maxTokens) => emit({
          method:"thread/tokenUsage/updated",params:{threadId,turnId,
            tokenUsage:{last:{totalTokens:tokens},total:{totalTokens:777},modelContextWindow:maxTokens}},
        });
        counts("other","turn",999,1000);
        counts("thread","other",888,1000);
        counts("thread","turn",1,0);
        counts("thread","turn",2,1.5);
        counts("thread","turn",Number.MAX_SAFE_INTEGER+1,999);
        if(scenario==="early-usage") counts("thread","turn",12,100);
        if(scenario==="cancel-usage") {
          counts("thread","turn",12,100);
          return controller.abort();
        }
        emit({id,result:{turn:{id:"turn"}}});
        if(scenario==="late-usage") counts("thread","turn",12,100);
        if(scenario==="failed-usage") {
          counts("thread","turn",12,100);
          return emit({method:"turn/completed",params:{threadId:"thread",turn:{id:"turn",status:"failed"}}});
        }
        return emit({method:"turn/completed",params:{threadId:"thread",turn:{
          id:"turn",status:"completed",items:[{type:"agentMessage",text:"ok"}],
        }}});
      }
      emit({id,result:{}});
    }));
    return proc;
  };
  syncBuiltinESMExports();
  const run = (input={}) => restrictedChat({
    provider:"codex/test",text:"synthetic",context:{},signal:controller.signal,
    composer:{thinkingOptionId:"high",fastMode:true},...input,
  });
  return {run,requests,root,normal,home,check(){
    assert.ok(killed && !existsSync(cwd));
  }};
}

for (const [scenario, pattern] of Object.entries({
  MCP:/MCP/,"late-MCP":/MCP/,"thread-error":/创建只读/,auth:/专用目录尚未登录/,order:/只读隔离/,cycle:/分页/,bound:/分页/,
  error:/模型列表读取失败/,legacy:/加速/,tier:/未采用/,effort:/未采用/,cancel:/终答/,
})) {
  test("RC23 preflight " + scenario, async t => {
    const f = fixture(t, scenario);
    await assert.rejects(f.run({attachment:{kind:"text",text:"test"}}),pattern);
    assert.ok(!f.requests.some(r=>r.method==="turn/start"));
    assert.ok(f.requests.filter(r=>r.method==="model/list").length<=8);
    f.check();
  });
}
for (const privateChat of [true,false]) {
  for (const includeContext of [true,false]) {
    test("RC23 filtered context and options " + JSON.stringify({privateChat,includeContext}), async t => {
      const f = fixture(t);
      const context = includeContext ? {recent:[{role:"user",text:"history"}],notes:["memory"]} : {quote:"explicit"};
      const attachment = privateChat ? {kind:"text",text:"test"} : undefined;
      assert.equal(await f.run({context,attachment,composer:{thinkingOptionId:"high",fastMode:privateChat,includeContext}}),"ok");
      assert.equal(f.requests.find(r=>r.id===8).params.cursor,"next");
      const turn = f.requests.find(r=>r.id===5).params;
      assert.equal(turn.effort,"high");
      assert.equal(turn.serviceTier,privateChat?"priority":"default");
      assert.deepEqual(JSON.parse(turn.input[0].text),{context,question:"synthetic",...(attachment && {attachment:attachment.text})});
      f.check();
    });
  }
}
test("RC23 rejects alias before spawn",async t=>{
  const f=fixture(t);
  const alias=join(f.root,"alias");
  symlinkSync(f.normal,alias,"junction");
  for(const path of [alias,f.normal,join(f.normal,"..","daily"),join(f.root,"missing")]){
    process.env.CORE_BOT_CHAT_CODEX_HOME=path;
    await assert.rejects(f.run(),/专用目录不可用/);
  }
  assert.equal(f.requests.length,0);
});

test("RC23 normal no overrides skips catalog and keeps defaults",async t=>{
  const f = fixture(t);
  assert.equal(await f.run({composer:undefined}),"ok");
  assert.ok(!f.requests.some(r=>r.method==="model/list"));
  const turn = f.requests.find(r=>r.id===5).params;
  assert.ok(!("effort" in turn) && !("serviceTier" in turn));
  f.check();
});

test("RC23 rejects unadvertised effort before thread creation",async t=>{
  const f = fixture(t);
  await assert.rejects(f.run({composer:{thinkingOptionId:"low"}}),/思考/);
  assert.ok(!f.requests.some(r=>r.method==="thread/start"));
  f.check();
});

for(const scenario of ["early-usage","late-usage","invalid","cancel-usage","failed-usage","attachment"]) {
  test("RC23 usage "+scenario,async t=>{
    const f=fixture(t,scenario==="attachment"?"early-usage":scenario);
    const counts=[];
    const answer=f.run({
      attachment:scenario==="attachment"?{kind:"text",text:"synthetic"}:undefined,
      onUsage: value=>{counts.push(value); throw Error("display");},
    });
    if (["cancel-usage","failed-usage"].includes(scenario)) await assert.rejects(answer);
    else assert.equal(await answer,"ok");
    assert.deepEqual(counts,["early-usage","late-usage"].includes(scenario)?[{tokens:12,maxTokens:100}]:[]);
    f.check();
  });
}
for (const thinkingOptionId of ["max","ultra"]) {
  test("RC23 catalog effort "+thinkingOptionId,async t=>{
    const f=fixture(t);
    assert.equal(await f.run({composer:{thinkingOptionId}}),"ok");
    assert.equal(f.requests.find(r=>r.id===5).params.effort,thinkingOptionId);
    f.check();
  });
}
