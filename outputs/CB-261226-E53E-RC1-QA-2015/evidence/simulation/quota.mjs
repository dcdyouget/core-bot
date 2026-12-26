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


const node=key=>({key,title:key,mandate:'check',projectId:scope.projectId})
const {classifyFailure}=await import('./server/execution.ts')
const samples=['⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 20m55s.','model unavailable: provider offline','compile failed','Worker subscription failed: subscription expired','quota query failed: timeout']
for(const [index,text] of samples.entries())for(const role of ['last','failure','tool','diagnostic'])test('Q02 | sample '+index+' '+role,async t=>{
 const h=await makeHarness(t)
 const plan=await h.workerManager.orchestratePlan({name:'check',tasks:[node('x'),...['continue','fail_fast'].map(policy=>({...node(policy),dependsOnKeys:['x'],dependencyFailurePolicy:policy}))]})
 const id=plan.tasks[0].taskId,task=h.eventStore.getTask(id),wid=task.workerAgentId,turn='QA-quota'
 const entries=role==='failure'?[]:[{turnId:turn,item:{type:role==='tool'?'tool_result':'assistant_message',text:role==='diagnostic'?'诊断记录 '+text:text},seqEnd:1,timestamp:Date.now()}]
 h.timelineEntries.set(wid,entries);h.workerAgents.get(wid).status='idle'
 if(role==='failure')await h.workerManager.handleWorkerFailed(id,text,turn)
 else await h.workerManager.handleWorkerTurnSettled(id,h.paseo,wid)
 await delay(18);await h.workerManager.maintain()
 const states=plan.tasks.map(p=>h.eventStore.getTask(p.taskId).status)
 const main='bot-main'
 h.timelineEntries.set(main,entries)
 const warn=await h.messages.turnQuotaWarning(h.paseo,main,turn)
 const reason=role==='failure'?text:warn
 if(reason)await h.botSession.failure(reason,turn,undefined,true)
 const primary=!!h.botSession.getState().pause,logged=h.eventStore.getTask(id)
 const expected=(role==='failure'&&index<2)||(role==='last'&&index===0)
 info('Q02',{index,role,text,primary,expected,states,turn,reason,diagnostic:logged.quotaQueryError||logged.notificationError})
 assert.equal(primary,expected);assert.equal(states[0]==='paused_model',expected)
 if(expected)assert.deepEqual(states.slice(1),['queued','queued'])
 if(role==='failure'&&index===2)assert.deepEqual(states,['failed','running','canceled'])
 if(role==='failure'&&index>2)assert.ok(logged.quotaQueryError||logged.notificationError)
})
for(const native of [true,false])test('O14 | report timeout, native='+native,async t=>{
 const h=await makeHarness(t), {task}=await h.workerManager.dispatchWorker(node('once'))
 if(native)assert.ok(await h.workerManager.setNativeSubscribedByWorker(task.workerAgentId,true,'mini',43))
 const ref=h.paseo.agents.ref;let wakes=0
 h.paseo.agents.ref=id=>{const x=ref(id);if(id==='bot-main')x.send=async()=>{wakes++;throw Error('report timeout')};return x}
 await h.completeWorker(task.id,'preliminary')
 let clock=Date.now();t.mock.method(Date,'now',()=>clock)
 for(const seconds of [66,610,610]){clock+=seconds*1000;await h.workerManager.maintain()}
 const rows=()=>h.messages.list('bot-main').map(x=>[x.id,x.text,x.resultFallback])
 info('O14',{native,task:task.id,run:task.runId,wakes,rows:rows()})
 assert.equal(rows().length,1);const old=rows()[0][0]
 const publish=()=>h.messages.publish('bot-main','final',task.id,undefined,task.runId,'final')
 await publish();await publish()
 assert.equal(rows().length,1);assert.equal(rows()[0][0],old);assert.equal(rows()[0][1],'final')
 await h.messages.manage('bot-main',old,'edited');await publish();assert.equal(rows()[0][1],'edited')
 await h.messages.manage('bot-main',old);await publish();assert.equal(rows().length,0)
 info('O14',{native,unchangedId:old,afterRecall:rows()})
})
