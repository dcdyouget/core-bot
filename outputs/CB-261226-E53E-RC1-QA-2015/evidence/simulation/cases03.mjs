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
const node=key=>({key,title:key,mandate:key,projectId:'proj-econtrol'})
for (const primary of [true, false]) {
  test(`BUG01 ${primary ? "accepted main" : "withdrawn worker queue"} requires a fresh, single-use receipt check`, async (t) => {
    const h = await makeHarness(t);
    let taskId;
    if (primary) await h.botSession.failure("subscription expired", "old");
    else {
      const { task } = await h.workerManager.dispatchWorker({ ...node("x"), provider: "codex/gpt-5.4" });
      taskId = task.id;
      await h.workerManager.handleWorkerFailed(task.id, "subscription expired", "old");
      h.workerAgents.get(task.workerAgentId).status = "idle";
    }
    const current = () => (taskId ? h.eventStore.getTask(taskId) : h.botSession.getState());
    const pause = {
      ...current().pause,
      pending: true,
      resumeDelivery: primary ? "accepted" : "queued",
      resumeStarted: Date.now() - 121000,
      resumeProvider: "codex/gpt-5.4",
    };
    const requestId = primary ? "resume-" + pause.id : "worker-original-message";
    if (taskId) await h.eventStore.updateTask(taskId, { requestId, pause }, current());
    else await h.botSession.setPause(pause);
    const original = h.paseo.agents.ref;
    let queue = [{ id: requestId }];
    let busy = false, held=false, pendingPermissions=[], clock=pause.resumeStarted+59000;t.mock.method(Date,'now',()=>clock);
    let complete = true;
    let history = [];
    let queueReads = 0;
    let lateQueue = false;
    h.paseo.agents.ref = (id) => {
      const ref = original(id);
      return {
        ...ref,
        queue: {
          list: async () => {
            queueReads++;
            return { items: lateQueue && queueReads >= 3 ? [{ id: "other" }] : queue, held };
          },
        },
        refresh: async () => {
          const { agent } = await ref.refresh();
          return { agent: { ...agent, pendingPermissions, status: busy ? "running" : "idle" } };
        },
        timeline: { refetch: async () => ({ entries: history, hasNewer: false, hasOlder: !complete }) },
      };
    };
    const check = () =>
      h.workerManager.recover({ agentId: "bot-main", taskId, action: "receipt", pauseId: pause.id });
    const resume = (receiptToken, provider = pause.resumeProvider) =>
      h.workerManager.recover({
        agentId: "bot-main",
        taskId,
        action: "resume",
        provider,
        pauseId: pause.id,
        confirmRetry: true,
        receiptToken,
      });
    const sent = primary ? h.sentToBot : h.sentToWorkers;
    queue=[]
    const verify=async (sample,ms=61000)=>{clock=pause.resumeStarted+ms;const r=await check();console.log("Q05",JSON.stringify({primary,sample,ms,notice:r.notice,token:!!r.retryReceipt,sends:sent.length}));return r.retryReceipt}
    assert.ok(!await verify("before",59000));await verify("boundary",60000)
    held=true;assert.ok(!await verify("held"));held=false
    pendingPermissions=[{id:"approval"}];assert.ok(!await verify("approval"));pendingPermissions=[]
    queue=[{id:requestId}];queueReads=0
    await resume();
    assert.equal(sent.length, 0);
    assert.ok(!(await check()).retryReceipt);
    assert.equal(queueReads, 2);
    queue = [];
    busy = true;
    assert.ok(!(await check()).retryReceipt);
    busy = false;
    complete = false;
    assert.ok(!(await check()).retryReceipt);
    complete = true;
    history = [
      {
        item: { type: "assistant_message", text: "already working" },
        timestamp: new Date(pause.resumeStarted + 1000).toISOString(),
      },
    ];
    assert.ok(!(await check()).retryReceipt);
    history = [];
    const checked = await verify('all-clear');
    assert.equal(checked.requestId, requestId);
    await resume(checked.token, "codex/gpt-5-mini");
    await resume("fake");
    assert.equal(sent.length, 0);
    queueReads = 0;
    lateQueue = true;
    await assert.rejects(resume(checked.token), /状态已变更/);
    assert.equal(sent.length, 0);
    lateQueue = false;
    await resume(checked.token);
    assert.equal(sent.length, 0);
    const next = (await check()).retryReceipt;
    const pair = await Promise.allSettled([resume(next.token), resume(next.token)]);
    assert.equal(pair.filter((r) => r.status === "fulfilled").length, 1);
    await resume(next.token);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].sendOpts.messageId, requestId);
    assert.equal(current().pause.resumeProvider, pause.resumeProvider);
    assert.equal(current().pause.resumeDelivery, "accepted");
    assert.ok(!(await check()).retryReceipt);
    assert.equal(sent.length, 1);
  });
}
test('O05 | graph validation',async t=>{
 const h=await makeHarness(t),tool=createCoreBotTools(h).find(x=>x.name==='corebot_orchestrate_plan')
 const a=node('a'),b=node('b')
 for(const [reason,tasks] of Object.entries({both:[a,{...b,dependsOn:['a'],dependsOnKeys:['a']}],duplicate:[a,a],unknown:[a,{...b,dependsOn:['c']}],double:[a,{...b,dependsOn:['a','a']}],self:[a,{...b,dependsOn:['b']}],cycle:[{...a,dependsOn:['b']},{...b,dependsOn:['a']}],field:[{...a,unknown:1}],empty:[]})){
 const p=tool.input.safeParse({name:'test',tasks}),out=p.success?await h.workerManager.orchestratePlan(p.data):{ok:false,error:p.error.issues.map(e=>e.code)}
 info('O05',{reason,out,sessions:h.sessions.length,tasks:h.eventStore.getProjection().tasks.length});assert.equal(out.ok,false);assert.equal(h.sessions.length+h.eventStore.getProjection().tasks.length,0)
 }
 for(const field of ['dependsOnKeys','dependsOn']){
 const out=await h.workerManager.orchestratePlan({name:field,tasks:[a,{...b,[field]:['a']}]})
 info('O05',{field,launched:out.launchedCount,pending:out.queuedCount});assert.equal(out.launchedCount,1);assert.equal(out.queuedCount,1)
 }
})
for(const hours of [24,48])test('A07 | continuous idle '+hours,async t=>{
 const h=await makeHarness(t);h.settings.archiveHours=hours;h.settings.archivePolicy='off'
 const {task}=await h.workerManager.dispatchWorker({...node('hold'),lifetime:'temporary'})
 await h.completeWorker(task.id,'complete');await h.eventStore.receipt(task.id,task.runId,'deliveredAt')
 const live=h.workerAgents.get(task.workerAgentId);live.updatedAt=new Date().toISOString()
 const ref=h.paseo.agents.ref
 h.paseo.agents.ref=id=>({...ref(id),queue:{list:async()=>({items:[],held:false})},backgroundWork:{list:async()=>[]}})
 const start=Date.now();let current=start
 t.mock.method(Date,'now',()=>current)
 async function step(n,policy){current=start+n*3600000;h.settings.archivePolicy=policy;await h.workerManager.maintain()
 info('A07',{hours,n,policy,candidates:h.workerManager.archiveCandidates().length,archived:h.archivedWorkers.length})}
 await step(24.5,'off');assert.equal(h.archivedWorkers.length,0)
 await step(hours-0.01,'preview');assert.equal(h.workerManager.archiveCandidates().length,0)
 await step(hours+0.1,'preview');assert.equal(h.workerManager.archiveCandidates().length,1);assert.equal(h.archivedWorkers.length,0)
 current=start+(hours+1)*3600000;await h.workerManager.recover({agentId,taskId:task.id,action:'opened'})
 await h.eventStore.init();await step(hours+2,'auto');assert.equal(h.archivedWorkers.length,0)
 await step(hours*2+2,'auto');assert.equal(h.archivedWorkers.length,1)
})
for(const kind of ['failed','canceled','blocked','paused_model'])test('O06 | cascade '+kind,async t=>{
 const h=await makeHarness(t)
 const {task:x}=await h.workerManager.dispatchWorker(node('x'))
 const child=async(parent,key,policy)=>(await h.workerManager.dispatchWorker({...node(key),dependsOn:[parent.id],dependencyFailurePolicy:policy})).task
 const y=await child(x,'y','fail_fast'),z=await child(x,'z','continue'),w=await child(y,'w','fail_fast')
 const states=()=>[x,y,z,w].map(r=>h.eventStore.getTask(r.id).status)
 if(kind==='failed')await h.failWorker(x.id,'compile error')
 if(kind==='paused_model')await h.workerManager.handleWorkerFailed(x.id,'subscription expired','old')
 if(kind==='blocked'||kind==='canceled'){await h.eventStore.updateTask(x.id,{status:kind,workerStatus:kind==='canceled'?'canceled':'running',lastError:'test '+kind},h.eventStore.getTask(x.id));await h.workerManager.maintain()}
 await delay(40);info('O06',{kind,states:states(),sessions:h.sessions.length,diagnostics:[y,z,w].map(r=>h.eventStore.getTask(r.id).lastError)})
 if(['failed','canceled'].includes(kind))assert.deepEqual(states().slice(1),['canceled','running','canceled'])
 else assert.deepEqual(states().slice(1),['queued','queued','queued'])
})
