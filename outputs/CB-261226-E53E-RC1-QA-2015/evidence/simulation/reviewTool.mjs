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


for(const actor of ['bot-main','other'])for(const messageId of ['source','wrong'])for(const workspaceMode of ['directory','worktree'])test('A09 | '+[actor,messageId,workspaceMode].join('-'),async t=>{
 const h=await makeHarness(t,{mode:'full-access'}),ch=h.messages
 await ch.attachHistory(agentId,[]);ch.begin(agentId,'r')
 await ch.write(agentId,()=>({role:'user',id:'source',turnId:'r',text:'请只读评审',createdAt:now,delivery:'processing'}))
 const file=join(h.dir,'sentinel');await fs.writeFile(file,'original');const before=await digest(file)
 const node={key:'r',title:'review',mandate:'核对样例',projectId:scope.projectId,workspaceMode,taskKind:'review',presetId:'implement',readOnly:false}
 const tool=createCoreBotTools(h).find(x=>x.name==='corebot_orchestrate_plan')
 const result=await tool.execute(tool.input.parse({messageId,name:'review',tasks:[node]}),{agent:{id:actor}})
 const task=h.eventStore.getProjection().tasks[0],cfg=h.sessions[0]?.config
 info('A09',{actor,messageId,workspaceMode,error:result.isError?result.text:null,created:h.sessions.length,task:task?.id,worker:task?.workerAgentId,run:task?.runId,modeId:cfg?.modeId,sandbox:cfg?.sandbox,readOnly:task?.readOnly,before,after:await digest(file),realTools:false})
 if(messageId==='wrong'||actor!==agentId){assert.equal(h.sessions.length,0);assert.ok(result.isError)}
 else if(h.sessions.length)assert.notEqual(cfg.modeId,'full-access')
})
