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

const node=key=>({title:key,mandate:'check',projectId:scope.projectId})
for(const kind of ['accepted','unknown','queued','timeline'])for (const primary of [true, false]) {
  test(`Q04 ${kind} ${primary ? "accepted main" : "withdrawn worker queue"} requires a fresh, single-use receipt check`, async (t) => {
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
      resumeDelivery: kind==='unknown'?'sending':kind==='queued'?'queued':'accepted',
      resumeStarted: Date.now() - 121000,
      resumeProvider: "codex/gpt-5.4",
    };
    const requestId = primary ? "resume-" + pause.id : "worker-original-message";
    if (taskId) await h.eventStore.updateTask(taskId, { requestId, pause }, current());
    else await h.botSession.setPause(pause);
    const original = h.paseo.agents.ref;
    let queue = kind==='queued'?[{ id: requestId }]:[];let configured=0,providers=0,reads=0;const origSessions=h.sessions.length;h.hostRegistry.fetchProvidersForHost=async()=>{providers++;throw Error('models unavailable')}
    let busy = false, held=false, pendingPermissions=[], clock=pause.resumeStarted+59000;t.mock.method(Date,'now',()=>clock);
    let complete = true;
    const receipt={item:{type:'user_message',clientMessageId:requestId},turnId:'next',timestamp:new Date(pause.resumeStarted+1000).toISOString()}
    let history = kind==='timeline'?[receipt]:[];
    let queueReads = 0;
    let lateQueue = false;
    h.paseo.agents.ref = (id) => {
      const ref = original(id);
      return {
        ...ref, setModel:async()=>{configured++},setMode:async()=>{configured++},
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
        timeline: { refetch: async () => {reads++;return { entries: history, hasNewer: false, hasOlder: !complete }} },
      };
    };

    const check=()=>h.workerManager.recover({agentId:'bot-main',taskId,action:'receipt',pauseId:pause.id})
    for(const round of [1,2,3,4]){
     if(round===2){if(taskId)await h.eventStore.init();else{const p=await h.messages.loadPause('bot-main');if(p)await h.botSession.setPause(p)}}
     if(round===3){queue=[];history=[receipt]}
     let notice;try{notice=(await check()).notice}catch(e){notice=e.message}
     const row={primary,kind,round,requestId,taskId,notice,queueReads,reads,providers,configured,created:h.sessions.length-origSessions,sent:h.sentToBot.length+h.sentToWorkers.length,pending:!!current().pause?.pending}
     info('Q04',row)
     assert.equal(row.sent+row.created+configured+providers,0)
     if(round===4)assert.equal(row.pending,false)
    }
  })
}
