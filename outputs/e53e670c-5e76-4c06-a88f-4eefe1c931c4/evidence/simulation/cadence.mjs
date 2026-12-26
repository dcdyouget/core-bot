import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import ts from 'typescript'
import {makeHarness} from './tests/orchestration-harness.mjs'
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

const node=key=>({title:key,mandate:'check',projectId:scope.projectId})
for(const kind of ['accepted-timeout','one-timeout','outage'])for(const native of [true,false])test('O14 | '+kind+' native='+native,async t=>{
 const h=await makeHarness(t,{ack:true}), {task}=await h.workerManager.dispatchWorker(node('once'))
 if(native)assert.ok(await h.workerManager.setNativeSubscribedByWorker(task.workerAgentId,true,'mini',43))
 const ref=h.paseo.agents.ref;let wakes=0;const keys=[];let down=true;const times=[]
 h.paseo.agents.ref=id=>{const x=ref(id);if(id==='bot-main'){const send=x.send;x.send=async(txt,opts)=>{wakes++;times.push(Date.now());keys.push(opts.messageId);if(kind==='accepted-timeout'||!down||kind==='one-timeout'&&wakes>1)await send(txt,opts);if(down&&(kind==='outage'||wakes===1))throw Error('report timeout')}};return x}
 await h.completeWorker(task.id,'preliminary')
 let clock=Date.now()+10;t.mock.timers.enable({apis:["Date"],now:clock})
 for(let i=1;i<=20;i++){t.mock.timers.tick(30000);await h.workerManager.maintain()}
 const rows=()=>h.messages.list('bot-main').map(x=>[x.id,x.text,x.resultFallback])
 info('O14',{kind,times,keys,beforeRestore:rows(),native,task:task.id,run:task.runId,wakes,rows:rows()})
 down=false;for(const ms of [610000,610000,610000]){t.mock.timers.tick(ms);await h.workerManager.maintain()}
 info('O14',{kind,keys,afterRestore:rows(),native,wakes})
 assert.equal(new Set(keys).size,1)
 assert.equal(rows().length,1);const old=rows()[0][0]
 const publish=()=>h.messages.publish('bot-main','final',task.id,undefined,task.runId,'final')
 await publish();await publish()
 assert.equal(rows().length,1);assert.equal(rows()[0][0],old);assert.equal(rows()[0][1],'final')
 await h.messages.manage('bot-main',old,'edited');await publish();assert.equal(rows()[0][1],'edited')
 await h.messages.manage('bot-main',old);await publish();assert.equal(rows().length,0)
 info('O14',{native,unchangedId:old,afterRecall:rows()})
})
