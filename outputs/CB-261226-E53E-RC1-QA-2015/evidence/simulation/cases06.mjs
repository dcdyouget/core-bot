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

test("F06 | missing first frame, superseded snapshot, rebuilt subscriptions",async t=>{
 const {SessionObserver}=await import('./server/session-observer.ts')
 let clock=100000,requested=0,allocated=0,freed=0,old=Promise.withResolvers()
 t.mock.method(Date,'now',()=>clock)
 const agent={id:'a',title:'latest',status:'running',workspaceId:'w'}
 const list=async()=>{const n=++requested;if(n===1)await old.promise
 allocated++
 return {entries:[{agent:{...agent,title:n===1?'obsolete':'latest'}}],pageInfo:{},subscription:{release:async()=>{freed++},subscribe:()=>zero}}}
 const api={hosts:{list:async()=>({self:{serverId:'local'}})},agents:{list},workspaces:{list:async()=>({entries:[{id:'w',projectId:'p'}],pageInfo:{}})}}
 const registry={getSelf:()=>({serverId:'local'}),currentConnection:()=>true,getClient:async()=>api,getHosts:()=>[{serverId:'local',label:'l',status:'online'}],getProjects:()=>[{projectId:'p',serverId:'local',projectName:'qa'}]}
 const create=()=>new SessionObserver(registry,zero)
 let o=create();t.after(()=>o.dispose())
 const rows=()=>o.summary([],[],null,false).sessions
 o.refresh();await delay(8);assert.equal(rows().length,0)
 clock+=21000;o.refresh(false);await delay(8);assert.equal(rows()[0].title,'latest')
 old.resolve();await delay(10);assert.equal(rows()[0].title,'latest')
 info('F06',{requested,allocated,freed,visible:rows().map(r=>r.title)})
 o.dispose();o=create();o.refresh();await delay(8);assert.equal(rows().length,1);o.dispose();await delay(10)
 info('F06',{requested,allocated,freed});assert.equal(allocated,freed)
})
test('A08 | auto-maintenance reopens protected records with project files intact',async t=>{
 const h=await makeHarness(t);h.settings.archivePolicy='auto';h.settings.archiveHours=24
 const keys=['idle','unknown','persist','active','tree','unowned','pending','busy']
 const file=join(h.dir,'project-marker');await fs.writeFile(file,'must stay');const hash=await digest(file),tasks=[]
 for(const key of keys){
 const {task}=await h.workerManager.dispatchWorker({title:key,mandate:'read',projectId:scope.projectId,lifetime:key==='persist'?'persistent':'temporary',workspaceMode:key==='tree'?'worktree':'directory'})
 if(key!=='active'){await h.completeWorker(task.id,'done-'+key);if(key!=='pending')await h.eventStore.receipt(task.id,task.runId,'deliveredAt')}
 const live=h.workerAgents.get(task.workerAgentId);live.title=key;live.updatedAt=new Date().toISOString()
 if(key==='unowned')delete live.metadata['coreBot.role'];if(key==='busy')live.nextTurnPending=true
 tasks.push(task)}
 const ref=h.paseo.agents.ref
 h.paseo.agents.list=async()=>({entries:[],pageInfo:{}})
 h.paseo.agents.ref=id=>({...ref(id),queue:{list:async()=>({items:[],held:false})},backgroundWork:{list:async()=>{if(h.workerAgents.get(id)?.title==='unknown')throw Error('unknown');return []}}})
 const tick=Date.now()+25*3600000;t.mock.method(Date,'now',()=>tick)
 for(const phase of ['first','reopen']){
 if(phase==='reopen')await h.eventStore.init()
 await h.workerManager.maintain()
 const saved=tasks.map(x=>h.eventStore.getTask(x.id))
 info('A08',{phase,archived:h.archivedWorkers,states:saved.map(x=>[x.title,x.workerAgentId,x.status,!!x.results?.at(-1)?.deliveredAt,x.autoArchived]),file:await digest(file)})
 assert.deepEqual(h.archivedWorkers,[tasks[0].workerAgentId]);assert.equal(await digest(file),hash);assert.equal(saved[0].summary,'done-idle')
 }
})
