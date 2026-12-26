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


for(const variant of ['completed','pluginOnly','arrivedBeforeRetry','arrivedAfterRetry'])for(const trial of [1,2,3])test('U08 | '+variant+' '+trial,async t=>{
 const kind="card";const h=await makeHarness(t),ch=h.messages,turnId='U08'
 const {DecisionRouter}=await import('./server/decision-router.ts')
 const cards=[],appended=[],ref=h.paseo.agents.ref
 h.paseo.agents.ref=id=>{const r=ref(id);r.timeline.append=async payload=>{cards.push(payload.id);appended.push(payload)};return r}
 const router=new DecisionRouter({...h,localPaseo:h.paseo,getSettings:()=>({autoNotifyOnDecision:false})})
 await ch.attachHistory(agentId,[]);ch.begin(agentId,turnId)
 await ch.write(agentId,()=>({role:'user',id:'q',turnId,text:'问题',createdAt:now,delivery:'processing'}))
 const {task}=await h.workerManager.dispatchWorker({title:'sample',mandate:'q',sourceMessageId:'q',projectId:scope.projectId})
 const run=invoke(createCoreBotTools({...h,decisionRouter:router}))
 if(kind==='card')await run('post_decision',{taskId:task.id,title:'选择',description:'确认原文',options:[{id:'a',label:'确认'}]})
 if(kind==='active')await run('send_message',{text:'主动可见'})
 const items=[{type:'user_message',text:'问题',clientMessageId:'q'},{type:'assistant_message',text:'过程'},{type:'tool_call',name:'private'}]
 if(kind!=='intermediate')items.push({type:'assistant_message',text:'最终'})
 items.splice(2,1,...(variant==='completed'?[{type:'tool_call',name:'paseo.corebot_post_decision',status:'completed'}]:[]),...appended)
 if(variant==='olderPage'){items.splice(0,items.length-1,...Array.from({length:49},()=>({type:'usage_updated'})))}
 h.timelineEntries.set(agentId,items.map((item,i)=>({item,turnId,seqEnd:i+1,timestamp:Date.now()})))
 for(const i of [1,2]){await ch.finish(h.paseo,agentId,turnId,{kind:'completed'})
 if((variant==='arrivedBeforeRetry'&&i===1)||(variant==='arrivedAfterRetry'&&i===2)){
   const tail=h.timelineEntries.get(agentId)
   tail.splice(2,0,{turnId,item:{type:'tool_call',name:'paseo.corebot_post_decision',status:'completed'}})
 }
 const visible=ch.list(agentId).filter(x=>x.role==='bot').map(x=>x.text)
 info('U08',{variant,trial,kind,i,cards,visible,turnId,task:task.id,hasCompletedNow:h.timelineEntries.get(agentId).some(x=>x.item.status==='completed'),time:new Date().toISOString()});assert.deepEqual(visible,kind==='active'?['主动可见']:kind==='final'?['最终']:[])
 assert.equal(cards.length,kind==='card'?1:0)}
})
