import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

const modules = {
  "@getpaseo/plugin/client": `
    export const useHosts=()=>[{serverId:"mini",status:"online"}];
    export const useRpc=()=>()=>{throw Error("unexpected RPC")};
    export const getPaseoClient=host=>({agents:{ref:id=>globalThis.fixture.ref(host,id)}});
  `,
  "@getpaseo/plugin/client/ui":
    'export const Loading="Loading",ScrollView="ScrollView",AgentChat="AgentChat"',
  "@tanstack/react-query":
    "export function useQuery(q){globalThis.fixture.query=q;return globalThis.fixture.result}",
  "react-native": 'export const View="View",Text="Text"',
  react: "export const useEffect=fn=>fn()",
  "./controls": 'export const ActionButton="ActionButton"',
  "./recovery": 'export const Recovery="Recovery"',
  "./web": "export const onEscape=()=>{}",
  "../shared/contracts":
    'export const CORE_BOT_ROLE_KEY="coreBot.role",CORE_BOT_TASK_ID_KEY="coreBot.taskId",recoveryRpc={}',
};
const url = new URL("./client/worker-chat.tsx", import.meta.url);
const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL === url.href && Object.hasOwn(modules, id))
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(modules[id]) };
    return next(id, ctx);
  },
  load(path, ctx, next) {
    if (path !== url.href) return next(path, ctx);
    const { outputText } = ts.transpileModule(readFileSync(url, "utf8"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    return { shortCircuit: true, format: "module", source: outputText };
  },
});
const { WorkerChat } = await import(url);
hook.deregister();

function flatten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(flatten);
  if (!tree?.props) return [tree];
  return [tree.type, ...flatten(tree.props.children)];
}


import {mkdtemp,writeFile,readFile,copyFile,rm} from "node:fs/promises"
import {createHash} from "node:crypto"
import {tmpdir} from "node:os"
import {join} from "node:path"
for(const remote of [false,true])test("A05 | saved worker link vs actual project, remote="+remote,async t=>{
 const dir=await mkdtemp(join(tmpdir(),'qa-archive-'));t.after(()=>rm(dir,{force:true,recursive:true}))
 const task={id:'task',title:'同名会话',workerAgentId:'child',targetServerId:'mini',originServerId:'mini',botAgentId:'main',workspaceId:'shared',ownerGroup:'core-bot-main',status:'completed',lifetime:'temporary',projectName:'qa-shop',projectId:'shop',workerArchivedAt:'2026-12-26T07:17:43Z'}
 const native={id:'child',workspaceId:'shared',projectId:'shop',archivedAt:task.workerArchivedAt,parentAgentId:'main',labels:{'paseo.parent-agent-id':'main','paseo.parent-server-id':'mini','core-bot.owner':'core-bot-main'},metadata:{'coreBot.role':'worker','coreBot.taskId':'task'}}
 let reads=0,wake=0
 const fixture=globalThis.fixture={result:{},ref(host,id){return {refresh:async()=>({agent:native}),timeline:{refetch:async()=>{reads++;return {entries:[{item:{type:'assistant_message',text:'SHOP-ANSWER'}}]}}},unarchive:()=>{wake++}}}}
 t.after(()=>delete globalThis.fixture)
 const source=join(dir,'known.json'),copy=join(dir,'copy.json')
 await writeFile(source,JSON.stringify(task));await copyFile(source,copy)
 const snapshot=JSON.parse(await readFile(copy))
 const render=link=>flatten(WorkerChat({task:link,readOnly:remote,theme:{colors:{}},close:()=>{},snapshot:{botAgentId:'main',selfServerId:remote?'air':'mini',tasks:[snapshot]}}))
 const outcomes=[]
 for(const [key,patch] of Object.entries({control:{},parent:{botAgentId:'wrong'},origin:{originServerId:'wrong'},worker:{workerAgentId:'wrong'},workspace:{workspaceId:'wrong'},projectId:{projectId:'blue'},projectName:{projectName:'qa-blue'},project:{projectId:'blue',projectName:'qa-blue'}})){
 const link={...task,...patch};await writeFile(copy,JSON.stringify(link));const record=JSON.parse(await readFile(copy))
 fixture.result={};render(record);const start=reads
 let error,view=[]
 try{fixture.result={data:await fixture.query.queryFn()};view=render(record)}catch(e){error=e.message}
 outcomes.push({key,queryKey:fixture.query.queryKey,delta:reads-start,answer:view.includes('SHOP-ANSWER'),showsBlue:view.includes('qa-blue'),input:view.includes('AgentChat'),error})
 }
 console.log('A05',JSON.stringify({remote,snapshot:createHash('sha256').update(await readFile(source)).digest('hex'),outcomes,wake}))
 assert.ok(outcomes[0].answer);assert.equal(wake,0);assert.ok(outcomes.every(x=>!x.input));assert.deepEqual(outcomes.slice(1).filter(x=>x.delta).map(x=>x.key),[])
})
