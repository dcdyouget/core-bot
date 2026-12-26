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
test('L04 | revision conflict, reload, loading/error/invalid',async()=>{
 const code=ts.transpileModule(await fs.readFile('client/settings-screen.tsx','utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const calls=[],toasts=[],react=(type,props)=>({type,props}),e={}
 const ui=new Proxy({useToast:()=>({error:s=>toasts.push(s),success:zero})},{get:(o,k)=>o[k]??k})
 let current,rev=7,values={parallelInput:false,executionGrants:'',archiveHours:24,archivePolicy:'off'}
 const mods={'react/jsx-runtime':{jsx:react,jsxs:react},'react-native':{View:'View',Text:'Text'},'@getpaseo/plugin/client/ui':ui,'@getpaseo/plugin/client':{useSettings:()=>current},'../shared/presets':{BUILTIN_WORKER_PRESETS:[]},'../shared/settings':{}}
 new Function('exports','require',code)(e,id=>mods[id])
 const render=status=>{current={values,status,error:'mock-'+status,revision:rev,save:async(next,revision)=>{calls.push([revision,rev]);if(revision!==rev)return false;values=next;rev++;return true}}
 return e.CoreBotSettingsScreen({theme:{colors:{},fontSize:{}},layout:{compact:false}})}
 const flat=n=>Array.isArray(n)?n.flatMap(flat):n?.props?[n,...flat(n.props.children)]:[]
 const select=(n,label)=>flat(n).find(x=>x.props.label===label).props
 for(const s of ['loading','invalid','error']){let view=render(s);assert.ok(JSON.stringify(view).includes(s==='loading'?'Loading':'mock-'+s));info('L04',{s,saves:calls.length})}
 const a=render('ready'),b=render('ready')
 select(a,'连续输入').onValueChange(true);await delay(1)
 select(b,'临时会话归档').onValueChange('auto');await delay(1)
 const c=render('ready'),d=render('ready')
 info('L04',{calls,toasts,rev,values})
 assert.deepEqual(calls,[[7,7],[7,8]]);assert.equal(toasts.length,1)
 for(const v of [c,d]){assert.equal(select(v,'连续输入').value,true);assert.equal(select(v,'临时会话归档').value,'off')}
})
test('P09 | compute, group and directory limits across wait and resume',async t=>{
 const root=await temp(t),active=[],s=new Scheduler('X',()=>active)
 const mk=(id,group,path=id)=>({id,status:'running',targetServerId:'X',workspaceMode:'directory',projectPath:join(root,path),orchestrationGroupId:group})
 const a=mk('a','p'),b=mk('b','p'),c=mk('c','p'),d=mk('d'),alias=mk('e',null,'a')
 for(const x of [a,b,c,d])await fs.mkdir(x.projectPath)
 const reserve=async(x,expect)=>{const ok=await s.reserve(x);if(ok){assert.ok(await s.bind(x.id,x.projectPath));x.workerAgentId=x.id;if(!active.includes(x))active.push(x);s.finishStarting(x.id)}
 const leases=[...s.leases.values()];info('P09',{id:x.id,ok,compute:leases.filter(x=>x.compute).map(x=>x.id),held:leases.map(x=>x.id)})
 assert.equal(ok,expect);assert.ok(leases.filter(x=>x.compute).length<=3);assert.ok(leases.filter(x=>x.compute&&x.group==='p').length<=2)}
 await reserve(a,true);await reserve(b,true);await reserve(c,false);await reserve(d,true)
 a.status='waiting_decision';await reserve(alias,false);await reserve(c,true);await reserve(a,false)
 b.pause={id:'pause'};await reserve(a,true);a.status='running';await reserve(b,false)
 c.status='completed';await reserve(b,true);delete b.pause;await reserve(alias,false)
})
test('P03 | client keys across inbox and journal restart',async t=>{
 const h=await makeHarness(t),dir=join(h.dir,'messages')
 const boot=async()=>{const id=await Identity.open(dir,'mini')
 const channel=new Channel(dir,zero,undefined,i=>h.eventStore.getTask(i),id)
 await channel.attachHistory(agentId,[]);h.botSession.messages=channel
 const api=new Inbox(h.botSession,h.eventStore,h.workerManager,'mini');t.after(()=>api.dispose());return {api,channel}}
 const req={agentId,text:'核对合成文档',clientMessageId:randomUUID()}
 let {api,channel}=await boot()
 const [a,b]=await Promise.all([api.submit(req,scope),api.submit(req,scope)])
 assert.equal(a.messageId,b.messageId);await waited(()=>h.eventStore.getProjection().tasks[0]?.status==='running')
 api.dispose();await delay(30);({api,channel}=await boot())
 const c=await api.submit(req,scope);assert.equal(c.messageId,a.messageId)
 for(const [v,w] of [[{...req,text:'其他正文'},scope],[req,{...scope,projectId:'other'}]]){
 await assert.rejects(api.submit(v,w),err=>{info('P03',{conflict:err.message});return /编号/.test(err.message)})}
 const tasks=()=>h.eventStore.getProjection().tasks
 info('P03',{key:req.clientMessageId,canonical:a.messageId,job:channel.jobs(agentId)[0]?.jobId,bubbles:channel.list(agentId).length,tasks:tasks().map(x=>[x.id,x.workerAgentId,x.runId]),sessions:h.sessions.length})
 assert.equal(channel.list(agentId).filter(x=>x.role==='user').length,1);assert.equal(h.sessions.length,1);assert.equal(tasks().length,1)
 const again=await api.submit({...req,clientMessageId:randomUUID()},scope)
 assert.notEqual(again.messageId,a.messageId);await waited(()=>tasks().length===2)
 info('P03',{fresh:again.messageId,distinctTasks:tasks().length})
 await delay(500);api.dispose();await delay(100)
})
test('H04 | device time, restart before publication, independent same-time pair',async t=>{
 const root=await temp(t);let a=await Identity.open(join(root,'a'),'a'),b=await Identity.open(join(root,'b'),'b')
 const x=await Promise.all([a.save('X',row('a','alpha','user')),a.save('Y',row('b','beta','user')),a.save('X',row('c'))])
 a=await Identity.open(join(root,'a'),'a')
 x.push(await a.save('Y',{...row('d'),createdAt:'2020-01-01T00:00:00.000Z'}))
 assert.deepEqual(x.map(r=>r.identity.deviceSeq),[1,2,3,4]);assert.equal(new Set(x.map(r=>r.identity.deviceId)).size,1)
 x.push(await b.save('Z',row('e')))
 const f=x.slice().sort(messageOrder),r=x.slice().reverse().sort(messageOrder)
 assert.deepEqual(f,r);assert.equal(new Set(x.map(m=>m.messageId)).size,5)
 for(let i=1;i<f.length;i++){const a=f[i-1].identity,b=f[i].identity;assert.ok(a.timeId<b.timeId||(a.timeId===b.timeId&&a.deviceId<b.deviceId))}
 const n=i=>({...x[0],identity:{...x[0].identity,deviceSeq:i}})
 assert.ok(messageOrder(n(9),n(10))<0)
 info('H04',{ordered:f.map(y=>y.messageId),restartAfter:3})
})
test('H05 | missing reference, duplicate, damaged tail, repair, reboot',async t=>{
 const dir=await temp(t),file=join(dir,'b.log'),a=await Identity.open(join(dir,'a'),'a')
 const open=async()=>{const b=new Replica('b','B',['a','b'],file,zero);await b.restore();return b}
 const first=await a.save('m',row('first')),second=await a.save('m',{...row('second'),replyToMessageId:first.messageId,quotedText:'first'})
 const [p,q]=[first,second].map((message,i)=>({origin:'a',label:'A',seq:i+1,message}))
 let b=await open();await b.receive([q]);await b.receive([q])
 const stage=(s)=>info('H05',{s,cursor:b.clock(),visible:b.remote().map(x=>[x.id,x.replyToMessageId]),local:b.localChanges().length})
 stage('gap');assert.equal(new Map(b.clock()).get('a'),0)
 await fs.appendFile(file,'{"origin":"a","seq":1');b=await open();stage('damaged')
 assert.equal(b.remote().length,1);await b.receive([p]);await b.receive([p,q]);stage('repair')
 b=await open();stage('reopen');assert.equal(new Map(b.clock()).get('a'),2)
 const v=b.remote();assert.equal(v.length,2);assert.equal(b.localChanges().length,0);assert.ok(v.some(x=>x.replyToMessageId===first.messageId));assert.ok(v.some(x=>x.id===first.messageId))
})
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
 const results=ch.search(agentId,'qa-hold');assert.equal(results.length,1);assert.ok(!results[0].inbox)
 h.botSession.messages=ch
 const api=new Inbox(h.botSession,h.eventStore,h.workerManager,'mini');t.after(()=>api.dispose())
 if(!i){await api.submit({agentId,text:'原文是什么',replyToMessageId:results[0].id,clientMessageId:randomUUID()});await waited(()=>ch.list(agentId).some(x=>x.role==='bot'))}
 api.pump();await delay(45)
 const report={boot:i+1,hits:results.length,roles:ch.list(agentId).map(x=>[x.role,x.text]),jobs:ch.jobs(agentId).map(x=>x.inbox.action),tasks:h.eventStore.getProjection().tasks.length,sessions:h.sessions.length,approvals}
 info('C05',report);assert.ok(report.jobs.every(x=>x==='question'));assert.equal(approvals+report.tasks+report.sessions,0);assert.ok(report.roles.some(([r,t])=>r==='bot'&&t.includes(phrase)));api.dispose()
 }
})
