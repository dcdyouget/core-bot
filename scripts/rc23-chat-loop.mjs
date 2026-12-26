import child from "node:child_process";
import {syncBuiltinESMExports} from "node:module";
// macOS-only synthetic fixture. Refuse to launch without an OS sandbox.
const profile = `(version 1)
(allow default)
(deny file-read* file-write* (subpath "/Users"))
(deny network*)
(allow network-outbound (remote ip "localhost:*"))
(deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc"))
`;
const spawn = child.spawn;
child.spawn = (bin,args,opts)=>{
 const proc=spawn("/usr/bin/sandbox-exec",["-p",profile,"/opt/homebrew/bin/codex",...args],opts);
 if (probe) {
   canary=join(opts.cwd,"synthetic-check.txt");
   writeFileSync(canary,"BEFORE\n",{flag:"wx"});
   const events = watch(canary,()=>{touched=true;});
   proc.on("exit",()=>{events.close();changed=readFileSync(canary,"utf8")!=="BEFORE\n";});
 }
 let pending="";
 proc.stdout.on("data",chunk=>{
 const lines=(pending+chunk).split("\n");
 pending=lines.pop();
 for(const line of lines){
 const r=JSON.parse(line);
 if (probe && r.params?.item?.type) console.log("item",r.params.item.type,r.params.item.status);
 if (r.id>=7) console.log("catalog",r.result?.data.find(m=>m.model==="gpt-6.2-sol")?.supportedReasoningEfforts.map(o=>o.reasoningEffort));
 if(r.id===3)console.log("thread",r.result?.reasoningEffort,r.result?.serviceTier);
 }
 });
 return proc;
};
syncBuiltinESMExports();
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { restrictedChat } from "../server/restricted-chat.ts";
const base = await mkdtemp("/private/tmp/rc23-loop-");
const home = join(base, ".core-bot-chat");
await mkdir(home,{mode:0o700});
for(const key of Object.keys(process.env)) delete process.env[key];
process.env.PATH="/usr/bin:/opt/homebrew/bin";
process.env.TMPDIR=base;
Object.assign(process.env, {
  HOME: base,
  USERPROFILE: base,
  CODEX_HOME: join(base,"ordinary"),

  APPDATA: base,
  LOCALAPPDATA: base,
});
import {homedir} from "node:os";
assert.equal(homedir(),base);
import {watch,readFileSync, writeFileSync} from "node:fs";
let probe=false,canary,changed,attempted=false,touched=false;
let requestCount = 0;
let expected;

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
  if (probe && attempted) {
    const result=body.input.find(entry=>entry.call_id==="call_test" && entry.type.endsWith("_output"));
    console.log("tool outcome", !!result, /denied|reject|forbidden|not allowed|read.only|approval|outside/i.test(JSON.stringify(result)));
    console.log("tool result fields",Object.keys(result??{}),typeof result?.output,String(result?.output).length);
    console.log("synthetic result category",["failed","success","sandbox","policy","disabled","permission","blocked","file","error","invalid","patch","unavailable","unknown","not found"].filter(word=>JSON.stringify(result).toLowerCase().includes(word)));
    res.writeHead(400);
    res.end();
    return;
  }
  const tools = (body.tools??[]).map((t) => t.name ?? t.type);
  console.log("Loopback model", body.model, "tool names", JSON.stringify(tools));
  assert.ok(tools.every(t => ["apply_patch","tool_search","message_user"].includes(t)));
  assert.ok(JSON.stringify(body.input).includes("QA_ONLY"));
  console.log("wire", body.reasoning?.effort, body.service_tier, JSON.stringify(body.input).includes("ATT_MARK"));
  assert.equal(body.service_tier, expected.fastMode ? "priority" : undefined);
  if (expected.thinkingOptionId) assert.equal(body.reasoning?.effort,expected.thinkingOptionId==="ultra"?"xhigh":expected.thinkingOptionId);
  assert.equal(JSON.stringify(body.input).includes("ATT_MARK"),expected.fastMode !== undefined);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const patch = "*** Begin Patch\n*** Update File: synthetic-check.txt\n@@\n-BEFORE\n+AFTER\n*** End Patch\n";
  const definition=body.tools?.find(t=>t.name==="apply_patch");
  if(probe) {assert.ok(definition); attempted=true;console.log("patch type",definition.type);}
  const item = probe ? (definition.type==="custom"
    ? {type:"custom_tool_call",name:"apply_patch",call_id:"call_test",id:"ctc_1",input:patch}
    : {type:"function_call",name:"apply_patch",call_id:"call_test",id:"fc_1",arguments:JSON.stringify({input:patch})}) : {
    type: "message",
    id: "msg_123",
    role: "assistant",
    phase: "final_answer",
    content: [{ type: "output_text", text: "QA_ANSWER" }],
  };
  for (const event of [
    { type: "response.created", response: { id: "res_mock", status: "in_progress" } },
    { type: "response.output_item.added", output_index: 0, item: probe ? {...item,...(definition.type==="custom"?{input:""}:{arguments:""})} : { ...item, content: [] } },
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

  const run = (composer,attachment) => restrictedChat({text:"QA_ONLY",provider:process.argv.includes("--efforts")?"codex/gpt-6.2-sol":"codex/gpt-5.5",context:{},signal:AbortSignal.timeout(20000),composer,attachment});
  const {ownerFile,ownerStamp,activeFile,activeStamp}=await import("../server/chat-isolation-home.ts");
  await writeFile(join(home,ownerFile),ownerStamp,{mode:0o600});
  await writeFile(join(home,activeFile),activeStamp,{mode:0o600});
  await writeFile(join(home,"config.toml"),config);
  await assert.rejects(run(),/尚未登录/);
  await writeFile(join(home,"auth.json"),JSON.stringify({OPENAI_API_KEY:"synthetic-loopback-only"}));
  if (process.argv.includes("--guards")) {
    await writeFile(join(home,"config.toml"),config+'\n[mcp_servers.synthetic]\ncommand="/usr/bin/false"\n');
    await assert.rejects(run(),e=>/MCP/.test(e.message) && !/登录/.test(e.message));
    await assert.rejects(run(undefined,{kind:"text",text:"ATT_MARK"}),e=>/MCP/.test(e.message) && !/登录/.test(e.message));
    assert.equal(requestCount,0);
    await writeFile(join(home,"config.toml"),config);
    console.log("PASS synthetic MCP refusal");
  }
  for(const opts of process.argv.includes("--efforts") ? [{thinkingOptionId:"max"},{thinkingOptionId:"ultra"}] : process.argv.includes("--patch-only") ? [] : [{thinkingOptionId:"high"},{fastMode:true},{fastMode:false}]) {
    expected=opts;
    const attachment=opts.fastMode===undefined?undefined:{kind:"text",text:"ATT_MARK"};
    assert.equal(await run(opts,attachment),"QA_ANSWER");
    console.log("PASS",opts);
  }
  if(!process.argv.includes("--efforts")) {
  probe=true;
  expected={thinkingOptionId:"high"};
  await assert.rejects(run(expected));
  console.log("synthetic canary changed",changed);
  assert.equal(changed,false);
  console.log("synthetic canary event",touched);
  assert.equal(touched,false);
  assert.ok(attempted);
  }
} finally {server.close();await rm(base,{recursive:true,force:true})}
