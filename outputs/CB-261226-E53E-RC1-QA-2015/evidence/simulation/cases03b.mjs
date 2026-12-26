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
const node=key=>({key,title:key,mandate:key,projectId:'proj-econtrol'})
for(const hours of [24,48])test('A07 | continuous idle '+hours,async t=>{
 const h=await makeHarness(t);h.settings.archiveHours=hours;h.settings.archivePolicy='off'
 const {task}=await h.workerManager.dispatchWorker({...node('hold'),lifetime:'temporary'})
 await h.completeWorker(task.id,'complete');await h.eventStore.receipt(task.id,task.runId,'deliveredAt')
 const live=h.workerAgents.get(task.workerAgentId);live.updatedAt=new Date().toISOString()
 h.paseo.agents.list=async()=>({entries:[],pageInfo:{}});const ref=h.paseo.agents.ref
 h.paseo.agents.ref=id=>({...ref(id),queue:{list:async()=>({items:[],held:false})},backgroundWork:{list:async()=>[]}})
 const start=Date.now();let current=start
 t.mock.method(Date,'now',()=>current)
 async function step(n,policy){current=start+n*3600000;h.settings.archivePolicy=policy;await h.workerManager.maintain()
 info('A07',{hours,n,policy,candidates:h.workerManager.archiveCandidates().length,archived:h.archivedWorkers.length})}
 await step(20,'off');assert.equal(h.archivedWorkers.length,0)
 await step(hours-0.01,'preview');assert.equal(h.workerManager.archiveCandidates().length,0)
 await step(hours+0.1,'preview');assert.equal(h.workerManager.archiveCandidates().length,1);assert.equal(h.archivedWorkers.length,0)
 current=start+(hours+1)*3600000;await h.workerManager.recover({agentId,taskId:task.id,action:'opened'})
 await h.eventStore.init();await step(hours+2,'auto');assert.equal(h.archivedWorkers.length,0)
 await step(hours*2+2,'auto');assert.equal(h.archivedWorkers.length,1)
})
for(const kind of ['failed','canceled','blocked','paused_model'])test('O06 | cascade '+kind,async t=>{
 const h=await makeHarness(t)
 const {task:x}=await h.workerManager.dispatchWorker(node('x'))
 const child=async(parent,key,policy)=>(await h.workerManager.dispatchWorker({...node(key),dependsOn:[parent.id],dependencyFailurePolicy:policy})).task
 const y=await child(x,'y','fail_fast'),z=await child(x,'z','continue'),w=await child(y,'w','fail_fast')
 const states=()=>[x,y,z,w].map(r=>h.eventStore.getTask(r.id).status)
 if(kind==='failed')await h.failWorker(x.id,'compile error')
 if(kind==='paused_model')await h.workerManager.handleWorkerFailed(x.id,'subscription expired','old')
 if(kind==='canceled')await h.workerManager.handleWorkerCanceled(x.id)
 if(kind==='blocked'){await h.eventStore.updateTask(x.id,{status:kind,workerStatus:kind==='canceled'?'canceled':'running',lastError:'test '+kind},h.eventStore.getTask(x.id));await h.workerManager.maintain()}
 await delay(40);await h.workerManager.maintain();info('O06',{kind,states:states(),sessions:h.sessions.length,diagnostics:[y,z,w].map(r=>h.eventStore.getTask(r.id).lastError)})
 if(['failed','canceled'].includes(kind))assert.deepEqual(states().slice(1),['canceled','running','canceled'])
 else assert.deepEqual(states().slice(1),['queued','queued','queued'])
})
