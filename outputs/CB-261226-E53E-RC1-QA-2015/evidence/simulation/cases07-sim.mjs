import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import ts from 'typescript'
import {makeReadOnlySimulation as makeHarness} from './tests/orchestration-harness.mjs'
const {MessageIdentityLog:Identity}=await import('./server/message-identity.ts')
const {MessageChannel:Channel}=await import('./server/message-channel.ts')
const {MessageInbox:Inbox}=await import('./server/message-inbox.ts')
const {ChatReplica:Replica}=await import('./server/chat-replica.ts')
const {ParallelScheduler:Scheduler}=await import('./server/parallel-scheduler.ts')
const {messageOrder}=await import('./shared/message-order.ts')
const {MemoryJournal:Journal}=await import('./server/memory-journal.ts')
const {exchange,reconcileMemory}=await import('./server/memory-sync.ts')
const {createMemoryTools}=await import('./server/memory-tools.ts')
const {createCoreBotTools}=await import('./server/bot-tools.ts')
const {BotSessionManager}=await import('./server/bot-session.ts')
const {CORE_BOT_SCOPE_KEY:scopeKey}=await import('./shared/contracts.ts')
const {visibleUnread,readAnchor}=await import('./client/state.ts')
const agentId='bot-main',scope={serverId:'mini',projectId:'proj-econtrol',projectName:'Sample'}
const info=(id,x)=>console.log(id,JSON.stringify(x))
const temp=async t=>{const dir=await fs.mkdtemp(join(tmpdir(),'cb-check-'));t.after(()=>fs.rm(dir,{force:true,recursive:true}));return dir}
const zero=()=>{}
const now='2026-12-26T00:00:00.000Z'
const row=(id,text=id,role='bot')=>({id,role,text,createdAt:now})
const sha=b=>createHash('sha256').update(b).digest('hex')
const digest=async p=>sha(await fs.readFile(p))
const waited=async f=>{for(let n=0;n<250;n++){if(f())return;await delay(10)}throw Error('limit reached')}
const invoke=(tools,agent=agentId)=>async(name,input={})=>{const tool=tools.find(x=>x.name==='corebot_'+name);const r=await tool.execute(tool.input.parse(input),{agent:{id:agent}});if(r.isError)throw Error(r.text);return JSON.parse(r.text)}
async function memory(dir,owner='test'){
 const j=new Journal(dir,owner);await j.refresh()
 const registry={getSelf:()=>({label:'Mac',serverId:'mac'}),getHosts:()=>[],getAgentProfiles:()=>[],getProjects:()=>['pc','mac'].map(serverId=>({serverId,projectId:'same',projectName:'Control'}))}
 const eventStore={memory:j,getProjection:()=>({tasks:[],decisions:[],...j.visible()})}
 const run=invoke(createMemoryTools(eventStore,registry))
 const prompt=serverId=>BotSessionManager.prototype.buildSystemPrompt.call({hostRegistry:registry,eventStore},{workspaceMode:'directory'},{[scopeKey]:serverId?{serverId,projectId:'same'}:undefined})
 return {j,run,prompt}
}

test('L09 | isolated local SDK wrong endpoint, timeout and retry',async t=>{
 const {registerHooks}=await import('node:module')
 const opts=[],p={mode:'wrong',closed:0}
 globalThis.qaSDK=o=>{opts.push([o.connectTimeoutMs,o.reconnect.enabled]);return{connect:async()=>{if(p.mode==='timeout')throw Error('mock timeout')},hosts:{list:async()=>({self:{serverId:p.mode}})},close:async()=>p.closed++}}
 const hook=registerHooks({resolve(id,context,next){if(id==='@getpaseo/client')return {shortCircuit:true,url:'data:text/javascript,export%20const%20createPaseoClient%3DglobalThis.qaSDK'};return next(id,context)}})
 t.after(()=>{hook.deregister();delete globalThis.qaSDK})
 const {connectLocalSession}=await import('./server/local-session.ts')
 process.env.CORE_BOT_LOCAL_PORT='invalid';await assert.rejects(connectLocalSession('X'),/端口/)
 process.env.CORE_BOT_LOCAL_PORT='23456'
 await assert.rejects(connectLocalSession('X'),/不匹配/)
 p.mode='timeout';await assert.rejects(connectLocalSession('X'),/timeout/)
 p.mode='X';const client=await connectLocalSession('X');await client.close()
 assert.equal(p.closed,3);info('L09',{opts,closed:p.closed})
})
test('O09 | single family and timeout, no partial report',async t=>{
 const h=await makeHarness(t,{providers:[{enabled:true,provider:'codex',status:'available',models:[{id:'gpt-5.4',isDefault:true},{id:'gpt-5-mini'}]}]})
 const res=await h.workerManager.startCommittee({sourceMessageId:'QA',topic:'同系列',problemPrompt:'复核',projectId:scope.projectId})
 assert.equal(res.ok,true);assert.equal(res.contrastingProviders,false);info('O09',{group:res.groupId,note:res.contrastNote})
 assert.match(res.contrastNote,/一个|同一/)
 const [a,b]=res.members
 await h.completeWorker(a.id,'only A')
 t.mock.timers.enable({apis:['Date'],now:Date.now()+660000})
 const x=h.eventStore.getTask(a.id)
 for(const r of x.results)await h.workerManager.deliver(x,r.runId)
 const early=await createCoreBotTools(h).find(t=>t.name==='corebot_send_message').execute({taskId:a.id,runId:x.runId,text:'early',phase:'final'},{agent:{id:agentId}})
 info('O09',{memberA:a.id,memberB:b.id,early:early.isError,visible:h.messages.list(agentId).length})
 assert.ok(early.isError);assert.equal(h.messages.list(agentId).filter(m=>m.taskId).length,0)
})
test('Q07 | readback disagreement and timeout must not send',async t=>{
 const {continueAgent}=await import('./server/native-session.ts')
 for(const outcome of ['mode','model','timeout']){
 const agent={id:'agent',provider:'codex',model:'first',currentModeId:'auto'}
 let sent=0;const ref={refresh:async()=>({agent}),send:async()=>{sent++}}
 const connect=async(a,b,run)=>run({setAgentModel:async(id,next)=>{if(outcome==='mode'){agent.currentModeId='full-access';agent.model=next}if(outcome==='timeout')throw Error('timeout')}})
 await assert.rejects(continueAgent('one','two',ref,'codex/next','auto','continue','source',connect),e=>{info('Q07',{outcome,error:e.message,sent});return true})
 assert.equal(sent,0)
 }
})
