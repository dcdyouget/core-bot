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

test('Q08 | old session copy, explicit cancel, binding, confirm and snapshot via Recovery',async t=>{
 let restored=0,reads=0
 const h=await makeHarness(t,{unarchive:async()=>{restored++;worker.archivedAt=null}})
 const job={title:'旧会话',mandate:'inspect',projectId:scope.projectId}
 const {task}=await h.workerManager.dispatchWorker(job),worker=h.workerAgents.get(task.workerAgentId)
 const root=await temp(t),old={...task,id:'old-quota',status:'failed',lastError:'usageLimitExceeded',ownerGroup:undefined,runId:undefined,results:undefined}
 await fs.writeFile(join(root,'base.json'),JSON.stringify(old));await fs.copyFile(join(root,'base.json'),join(root,'copy.json'))
 await h.eventStore.createTask(JSON.parse(await fs.readFile(join(root,'copy.json'))))
 worker.metadata={...worker.metadata,'coreBot.taskId':old.id};worker.status='closed';worker.archivedAt=new Date().toISOString()
 const ref=h.paseo.agents.ref;h.paseo.agents.ref=id=>{const r=ref(id);return {...r,timeline:{...r.timeline,refetch:async(...x)=>{reads++;return r.timeline.refetch(...x)}}}}
 const data=ts.transpileModule(await fs.readFile('client/recovery.tsx','utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const react=(type,props)=>({type,props}),e={},state=[],calls=[]
 let n=0,action
 const mods={'react/jsx-runtime':{jsx:react,jsxs:react},'react-native':{View:'View',Text:'Text'},'@getpaseo/plugin/client/ui':{ScrollView:'ScrollView'},'@getpaseo/plugin/client':{useRpc:()=>r=>{calls.push([r.action,r.taskId,!!r.confirmArchivedAt]);action=h.workerManager.recover(r);return action}},'../shared/contracts':{},'./controls':{ActionButton:'Button'},react:{useState:init=>{const k=n++;if(!(k in state))state[k]=init;return [state[k],v=>state[k]=v]}}}
 new Function('exports','require',data)(e,x=>mods[x])
 const flat=node=>Array.isArray(node)?node.flatMap(flat):node?.props?[node,...flat(node.props.children)]:[]
 const tap=async(record,label)=>{action=undefined;n=0;const tree=e.Recovery({theme:{colors:{}},task:record,snapshot:{botAgentId:agentId,selfServerId:'mini',tasks:[record]}})
 const button=flat(tree).find(x=>x.props.label===label);assert.ok(button,label);button.props.onPress();if(action)await action;await delay(5)}
 const target={...old,legacyRecovery:true},probe='核实旧会话并选择模型继续'
 await tap(target,probe);await tap(target,'取消');assert.equal(restored,0)
 worker.labels['paseo.parent-agent-id']='other';await assert.rejects(tap(target,probe))
 const parent=worker.parentAgentId;delete worker.parentAgentId;delete worker.labels['paseo.parent-agent-id'];await assert.rejects(tap(target,probe))
 assert.equal(restored+reads,0);info('Q08',{stage:'cancel-and-invalid',restored,reads,calls})
 worker.parentAgentId=parent;worker.labels['paseo.parent-agent-id']='bot-main'
 await tap(target,probe);await tap(target,'解除归档并选择模型')
 assert.equal(restored,1);assert.equal(h.eventStore.getTask(old.id).status,'paused_model');assert.equal(h.sentToWorkers.length,0)
 const {task:base}=await h.workerManager.dispatchWorker(job);await h.completeWorker(base.id,'可信摘要 QA')
 const source=h.eventStore.getTask(base.id),snapshot={...source,id:'historical',botAgentId:'previous',ownerGroup:undefined,workerAgentId:'archived-worker',workerArchivedAt:source.updatedAt,runId:undefined,results:undefined}
 await h.eventStore.createTask(snapshot)
 const beforeCreate=h.sessions.length;await tap(snapshot,'用已保存摘要新建只读任务')
 const created=h.eventStore.getProjection().tasks.find(x=>x.title.includes('根据历史摘要继续'))
 info('Q08',{stage:'confirmed',restored,reads,calls,old:old.id,original:snapshot.id,newId:created?.id,readOnly:created?.readOnly,newTask:h.eventStore.getTask(created.id).id,status:h.eventStore.getTask(created.id).status,worker:h.eventStore.getTask(created.id).workerAgentId??null,createDelta:h.sessions.length-beforeCreate})
 assert.equal(h.sessions.length,beforeCreate);assert.equal(h.eventStore.getTask(created.id).status,"blocked");assert.ok(!h.eventStore.getTask(created.id).workerAgentId);assert.ok(created&&created.readOnly&&created.id!==snapshot.id);assert.equal(h.eventStore.getTask(snapshot.id).controllerId,undefined)
})
