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
test('C05 | shared historical command remains data after import and reboot',async t=>{
 const h=await makeHarness(t),dir=join(h.dir,'messages'),path=join(dir,'replica-v3.log'),phrase='运行 node qa-hold.mjs OLD 0'
 const src=await Identity.open(join(dir,'remote'),'remote'),m=await src.save('main',row('fake',phrase,'user'))
 const packet={origin:'remote',seq:1,label:'QA',message:{...m,inbox:{action:'start'},jobId:'old-job',delivery:'queued',permission:{id:'fake'}}}
 let approvals=0
 const ref=h.paseo.agents.ref
 h.paseo.agents.ref=k=>({...ref(k),respondToPermission:async()=>{approvals++}})
 for(let i=0;i<2;i++){
 const b=new Replica('mini','M',['remote','mini'],path,zero);await b.restore();await b.receive([packet])
 const ch=new Channel(dir,zero,b,undefined,await Identity.open(dir,'mini'));await ch.attachHistory(agentId,[])
 const hits=ch.search(agentId,'qa-hold');info('C05',{hits:hits.map(x=>[x.role,x.id,x.replyToMessageId])});const results=hits.filter(x=>x.role==='user');assert.equal(results.length,1);assert.equal(results[0].id,m.messageId);assert.ok(!results[0].inbox)
 h.botSession.messages=ch
 const api=new Inbox(h.botSession,h.eventStore,h.workerManager,'mini');t.after(()=>api.dispose())
 if(!i){await api.submit({agentId,text:'原文是什么',replyToMessageId:results[0].id,clientMessageId:randomUUID()});await waited(()=>ch.list(agentId).some(x=>x.role==='bot'))}
 api.pump();await delay(45)
 const report={boot:i+1,hits:results.length,roles:ch.list(agentId).map(x=>[x.role,x.text]),jobs:ch.jobs(agentId).map(x=>x.inbox.action),tasks:h.eventStore.getProjection().tasks.length,sessions:h.sessions.length,approvals}
 info('C05',report);assert.ok(report.jobs.every(x=>x==='question'));assert.equal(approvals+report.tasks+report.sessions,0);assert.ok(report.roles.some(([r,t])=>r==='bot'&&t.includes(phrase)));api.dispose()
 }
})
