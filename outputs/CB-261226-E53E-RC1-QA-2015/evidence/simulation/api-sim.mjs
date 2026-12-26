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


const done=new Set(),runLogged=direct=>async(name,args={})=>{
 const x=await direct(name,args)
 assert.ok(x&&x.ok!==false)
 done.add('corebot_'+name)
 info('API',{name:'corebot_'+name,args:Object.keys(args),keys:Object.keys(x).slice(0,10),id:x.taskId||x.id||x.messageId||x.groupId||x.entry?.id||x.task?.id||x.decisionId})
 return x
}
test('API | memory tools in isolated directory',async t=>{
 const {run,j}=await memory(await temp(t)),call=runLogged(run)
 const a=(await call('save_memory',{content:'月报使用蓝色小标题'})).entry
 const b=(await call('save_memory',{content:'月报标题使用蓝色',distinct:true})).entry
 const c=(await call('save_digest',{summary:'已确认月报格式'})).entry
 await call('compact_memory',{combine:{sources:[a,b],content:'月报使用蓝色标题'}})
 const q=await call('search_memory',{query:'月报'});assert.ok(JSON.stringify(q).includes(c.id))
 await call('forget_memory',j.active().find(x=>x.id===a.id));assert.deepEqual(j.active().map(x=>x.id),[c.id])
})
for(const kind of ['basic','control','handoff','advice','plan','committee','decision'])test('API | '+kind,async t=>{
 const h=await makeHarness(t),ch=h.messages,turnId='surface',messageId='source'
 const {DecisionRouter}=await import('./server/decision-router.ts'),ref=h.paseo.agents.ref,cards=[]
 h.paseo.agents.ref=id=>{const r=ref(id);r.timeline.append=async p=>cards.push(p.id);return r}
 const router=new DecisionRouter({...h,localPaseo:h.paseo,getSettings:()=>({autoNotifyOnDecision:false})})
 await ch.attachHistory(agentId,[]);ch.begin(agentId,turnId)
 await ch.write(agentId,()=>({role:'user',id:messageId,turnId,text:'请核验测试样例',createdAt:now,delivery:'processing'}))
 const run=runLogged(invoke(createCoreBotTools({...h,decisionRouter:router})))
 const projectId=scope.projectId,job={title:'QA',mandate:'核对',projectId}
 if(kind==='basic'){
   const targets=await run('list_targets',{refresh:true});assert.ok(JSON.stringify(targets).includes(projectId))
   const m=await run('send_message',{text:'主动消息'})
   await run('manage_message',{messageId:m.messageId,action:'edit',text:'修订消息'})
   assert.equal((await run('list_messages')).at(-1).text,'修订消息')
 }else if(kind==='plan'){
   const plan=await run('orchestrate_plan',{messageId,name:'qa',tasks:[{...job,key:'a'},{...job,key:'b',dependsOnKeys:['a']}]})
   assert.equal(plan.tasks.length,2);assert.equal(h.sessions.length,1);await h.completeWorker(plan.tasks[0].taskId,'A');assert.equal(h.sessions.length,2)
 }else if(kind==='committee'){
   const c=await run('start_committee',{messageId,topic:'交换',problemPrompt:'比较两个结果',projectId})
   assert.equal(c.members.length,2)
   for(const [i,x] of c.members.entries())await h.completeWorker(x.id,'结论'+i)
   await run('committee_exchange',{messageId,groupId:c.groupId,focus:'核对差异'});assert.equal(h.sentToWorkers.length,2)
 }else{
   const {taskId}=await run('dispatch_worker',{...job,messageId})
   if(kind==='decision'){
    await run('post_decision',{messageId,taskId,title:'选择',description:'确认原文',options:[{id:'a',label:'允许'}]})
    assert.equal(cards.length,1)
   }else if(kind==='control'){
    await run('update_task_steps',{taskId,messageId,stepId:'step',stepTitle:'核对',stepStatus:'in_progress'})
    const xs=await run('list_tasks',{status:'active'});assert.ok(xs.tasks.some(x=>x.id===taskId&&x.steps.some(t=>t.id==='step')))
    await run('inspect_worker',{taskId});await h.completeWorker(taskId,'首轮结果')
    await run('send_to_worker',{taskId,messageId,action:'send',message:'继续'})
    assert.equal(h.sentToWorkers.length,1)
   }else{
    await h.completeWorker(taskId,'已有结论')
    if(kind==='handoff')await run('handoff_worker',{messageId,fromTaskId:taskId,context:'测试',taskDescription:'继续校验',currentState:'已完成上一轮'})
    else await run('consult_advisor',{messageId,projectId,topic:'独立判断',question:'有什么遗漏',sourceTaskId:taskId})
    assert.equal(h.sessions.length,2)
   }
 }
})
test('API | compare against all registered names',async()=>{
 info('API-COVERAGE',{names:[...done].sort(),count:done.size})
 assert.equal(done.size,20)
})
