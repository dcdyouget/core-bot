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

for(let i=1;i<=3;i++)test('H07 | replica-v3 present, all identity records unavailable, local test inbox trial '+i,async t=>{
 const h=await makeHarness(t),root=await temp(t),src=join(root,'baseline'),dst=join(root,'working'),self={serverId:'mini',label:'M'}
 const path=d=>join(d,'messages','mini')
 await fs.mkdir(src);await fs.writeFile(join(src,'chat-peers.json'),JSON.stringify(['mini','air']))
 const boot=async d=>{const replica=await Replica.open(d,self,zero,true),id=await Identity.open(path(d),'mini')
 const ch=new Channel(path(d),zero,replica,k=>h.eventStore.getTask(k),id)
 await ch.attachHistory(agentId,[]);return ch}
 const prev=await boot(src);await prev.publish(agentId,'QA-old-1');await prev.publish(agentId,'QA-old-2');await prev.flushPublications()
 await fs.cp(src,dst,{recursive:true})
 const before=prev.list(agentId).map(x=>x.id),journal=d=>join(path(d),'identity-v3.log')
 const digest0=await digest(journal(src));await fs.rename(journal(dst),join(root,'offline-copy'))
 const preserved=await digest(join(path(dst),'replica-v3.log'))
 const current=await boot(dst);h.botSession.messages=current
 const api=new Inbox(h.botSession,h.eventStore,h.workerManager,'mini');t.after(()=>api.dispose())
 const after=current.list(agentId).map(x=>x.id)
 let err,queued
 const request={agentId,text:'核对合成文档',clientMessageId:randomUUID()}
 try{queued=await api.submit(request,scope)}catch(e){err=e.message}
 if(queued)await delay(250)
 api.dispose()
 const restored=await boot(src);assert.equal(await digest(journal(src)),digest0)
 assert.deepEqual(restored.list(agentId).map(x=>x.id),before);assert.equal(restored.jobs(agentId).length,0)
 const tasks=h.eventStore.getProjection().tasks.map(({id,jobId,workerAgentId,runId,status})=>({id,jobId,workerAgentId,runId,status}))
 info('H07',{i,time:new Date().toISOString(),preserved,digest0,before,after,readOnly:current.readOnly,request,error:err,accepted:queued?.messageId,jobs:current.jobs(agentId).length,sessions:h.sessions.length,tasks,restored:true})
 assert.deepEqual({readOnly:current.readOnly,jobs:current.jobs(agentId).length,sessions:h.sessions.length,accepted:!!queued},{readOnly:true,jobs:0,sessions:0,accepted:false})
})
