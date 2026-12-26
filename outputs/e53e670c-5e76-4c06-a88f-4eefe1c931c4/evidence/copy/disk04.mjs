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

test('F03 | history-v3 file publication outage then repaired and reopened',async t=>{
 const root=await temp(t),shared=join(root,'share'),{MemoryLinks}=await import('./server/memory-sync.ts')
 const device=async(id,other)=>{
 const file=join(root,id+'.json'),dir=join(root,id)
 await fs.writeFile(file,JSON.stringify({serverId:id,peers:[{serverId:other,secret:'4'.repeat(64)}]}))
 const log=await Identity.open(dir,id),rep=new Replica(id,id,['a','b'],join(dir,'replica-v3.log'),zero);await rep.restore()
 const ch=new Channel(dir,zero,rep,undefined,log);await ch.attachHistory('main',[])
 const {j}=await memory(join(dir,'notes'),id),link=new MemoryLinks(id,()=>j,undefined,rep)
 t.after(()=>link.dispose());await link.start(file)
 const files=await link.useFiles(shared);return{files,ch,link}}
 await fs.mkdir(shared)
 const bad=join(shared,'history-v3')
 await fs.writeFile(bad,'read-only stand-in')
 const a=await device('a','b')
 await a.ch.publish('main','文件发布恢复');await a.files.flush().catch(zero);a.link.dispose()
 const id=a.ch.list('main')[0].id
 assert.equal(await fs.readFile(bad,'utf8'),'read-only stand-in')
 await fs.rename(bad,bad+'.offline')
 const b=await device('b','a')
 assert.equal(b.ch.list('main').length,0)
 const again=await device('a','b')
 for(let n=0;n<2;n++){await again.files.flush();await b.files.flush()}
 const v=b.ch.list('main')
 info('F03',{id,peer:v.map(m=>m.id),jobs:b.ch.jobs('main').length})
 assert.equal(v.length,1);assert.equal(v[0].id,id);assert.equal(b.ch.jobs('main').length,0)
})
