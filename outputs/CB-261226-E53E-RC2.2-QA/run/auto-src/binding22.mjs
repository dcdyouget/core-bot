// Read-only inputs in ./core-bot from the unmodified RC2.2 ZIP. Synthetic host only.
import {test} from "node:test";
import assert from "node:assert/strict";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {mkdir,readFile} from "node:fs/promises";
import {makeHarness} from "./core-bot/tests/orchestration-harness.mjs";
import {interceptStop} from "./core-bot/tests/stop-transport.mjs";
const {MessageInbox}=await import("./core-bot/server/message-inbox.ts");
const {MessageIdentityLog}=await import("./core-bot/server/message-identity.ts");
const {ParallelScheduler}=await import("./core-bot/server/parallel-scheduler.ts");
const {stopTarget,stopNotice,sourceOf,runOf}=await import("./core-bot/server/execution.ts");
const {sendMessageRpc}=await import("./core-bot/shared/contracts.ts");
const acceptance=process.env.EXPECT_CANCEL==="1";
const scenarios=acceptance?["late"]:["late","consume-first","bound-first","run","attempt","worker","workspace","late-run","late-attempt","late-worker","late-workspace"];
const wait=async(p,name)=>{
  let timer;try {return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("timeout "+name)),4000)})]);}
  finally {clearTimeout(timer);}
};
function fields(t) {
  return {id:t.id,jobId:t.jobId,run:runOf(t),attempt:t.attempt,source:sourceOf(t),worker:t.workerAgentId??null,
    workspace:t.workspaceId??null,bot:t.botAgentId,origin:t.originServerId,target:t.targetServerId,
    project:t.projectId,root:t.projectPath,launch:t.launchKey,request:t.requestId};
}
for (const phase of scenarios) for(let trial=1;trial<=(phase==="late"&&!acceptance?12:1);trial++)
test(phase+" #"+trial, {timeout:15000}, async t=>{
  const agentId="bot-main", self="mini", h=await makeHarness(t,{privateStore:true,mode:"auto"});
  const {messages:channel,workerManager:wm,eventStore:store}=h;
  const projectPath=join(h.dir,"repo");await mkdir(projectPath,{recursive:true});
  const scope={serverId:self,projectId:"proj-econtrol",projectPath,projectName:"econtrol"};
  const identity=channel.identity=await MessageIdentityLog.open(join(h.dir,"messages"),self,"fixture");
  await channel.attachHistory(agentId,[]);
  wm.scheduler=new ParallelScheduler(self,()=>store.getProjection().tasks);
  const inbox=h.track(new MessageInbox(h.botSession,store,wm,self));inbox.hosts=h.hostRegistry;
  const request=(text,replyToMessageId)=>sendMessageRpc.input.parse({agentId,text,clientMessageId:randomUUID(),
    serverId:self,projectId:scope.projectId,expectedRoot:projectPath,mode:"auto",provider:"codex/gpt-5.4",replyToMessageId});
  const submit=async req=>sendMessageRpc.output.parse(await inbox.submit(req,scope));
  const replies=a=>channel.list(agentId,Infinity).filter(m=>m.role==="bot"&&m.replyToMessageId===a.messageId);
  const started=Promise.withResolvers(),create=Promise.withResolvers(),saved=Promise.withResolvers(),consume=Promise.withResolvers();
  const dispatched=Promise.withResolvers(),calls=[],follow=[],trace=[];
  const originalDispatch=wm.dispatchWorker.bind(wm);
  t.mock.method(wm,"dispatchWorker",async(...args)=>{const result=await originalDispatch(...args);dispatched.resolve(result);return result});
  for(const method of ["ref","create"]){
    const old=h.paseo.workspaces[method].bind(h.paseo.workspaces);
    const wrap=handle=>{
      const original=handle.agents.create.bind(handle.agents);
      handle.agents.create=async(...args)=>{
        trace.push("creating");started.resolve();await create.promise;
        const worker=await original(...args);trace.push("create returned");return worker;
      };
      return handle;
    };
    t.mock.method(h.paseo.workspaces,method,(...args)=>{const result=old(...args);return result.then?result.then(wrap):wrap(result)});
  }
  // Use real append and checkpoint. Hold only the completion of this one identity write.
  const checkpoint=identity.checkpoint.bind(identity);
  t.mock.method(identity,"checkpoint",async entry=>{
    const result=await checkpoint(entry);
    if(entry.inbox?.action==="stop" && entry.delivery==="queued" && entry.changeSeq===1){
      trace.push("stop persisted");saved.resolve(entry);await consume.promise;trace.push("resume stop");
    }
    return result;
  });
  const originalFollow=wm.followupWorker.bind(wm);
  t.mock.method(wm,"followupWorker",async arg=>{
    if(arg.action==="cancel"){follow.push(arg);trace.push("followup cancel")}
    return originalFollow(arg);
  });
  let taskId;
  interceptStop(t,async id=>{
    calls.push(id);trace.push("SDK cancel");
    const worker=h.workerAgents.get(id);
    if(worker){worker.status="idle";worker.activeTurn=null;await wm.handleWorkerCanceled(taskId);}
  });
  const settled=()=>wait(Promise.all([...inbox.pending]),"inbox");
  const early=phase==="consume-first",late=phase.startsWith("late");
  let send;
  try{
    const a=await submit(request("运行脚本"));
    await wait(started.promise,"creating");
    const start=channel.local(agentId,a.messageId);
    taskId="task_"+start.jobId;
    const current=()=>store.getTask(taskId);
    const creating=current();
    assert.ok(creating.jobId&&creating.workspaceId&&creating.launchKey&&!creating.workerAgentId);
    assert.equal(creating.workerStatus,"creating");assert.equal(sourceOf(creating),a.messageId);
    assert.equal(await wm.registered(creating),true);
    if(!late&&!early){create.resolve();await settled();assert.ok(current().workerAgentId);}
    const before=current(),req=request("停止",a.messageId);
    send=submit(req);
    const frozen=await wait(saved.promise,"stop checkpoint");
    assert.equal(frozen.inbox.bound,taskId);assert.equal(frozen.inbox.stopTarget,stopTarget(before));
    const disk=(await readFile(join(h.dir,"messages","identity-v3.log"),"utf8")).trim().split("\n").map(s=>JSON.parse(s).entry).find(r=>r?.messageId===frozen.messageId);
    assert.equal(disk?.inbox?.stopTarget,stopTarget(before));assert.equal(disk.replyToMessageId,a.messageId);
    if(late){
      create.resolve();assert.ok((await wait(dispatched.promise,"first dispatch")).ok);
      assert.equal(current().workerAgentId,h.sessions[0].agentId);assert.ok(!wm.launchingQueued.has(taskId));
      assert.deepEqual(fields(current()),{...fields(creating),worker:h.sessions[0].agentId});
      trace.push("first Worker bound");
    }
    const actualGet=store.getTask.bind(store);
    if(phase.endsWith("run"))assert.ok(await store.updateTask(taskId,{runId:randomUUID()},current()));
    if(phase.endsWith("attempt"))assert.ok(await store.updateTask(taskId,{attempt:current().attempt+1},current()));
    if(phase.endsWith("worker")||phase.endsWith("workspace")){
      // Store pins both IDs, so force a *read* mismatch; do not mistake an ignored patch for drift.
      const prop=phase.endsWith("worker")?"workerAgentId":"workspaceId";
      t.mock.method(store,"getTask",id=>id===taskId?{...actualGet(id),[prop]:"other-"+phase}:actualGet(id));
    }
    const atRead=current(),changed=Object.keys(fields(before)).filter(k=>fields(before)[k]!==fields(atRead)[k]);
    const drift=phase.replace(/^late-/,"");
    const expected=[...new Set([...(late?["worker"]:[]),...(["run","attempt","worker","workspace"].includes(drift)?[drift]:[])])].sort();
    assert.deepEqual(changed.sort(),expected);
    assert.equal(await wm.registered(atRead),true);assert.equal(stopTarget(atRead)!==frozen.inbox.stopTarget,changed.length>0);
    // The hash comparison alone, ignoring the newly supplied ID, cannot prove first binding.
    const strippedMatches=stopTarget({...atRead,workerAgentId:undefined})===frozen.inbox.stopTarget;
    if(late)assert.equal(strippedMatches,phase==="late"||phase==="late-worker");
    if(phase==="late-worker")assert.notEqual(atRead.workerAgentId,h.sessions[0].agentId);
    consume.resolve();
    const b=await wait(send,"stop ACK");
    if(early){
      await wait(Promise.all([...inbox.pending].slice(1)),"creating intent");
      assert.equal(await wm.stopPending(current()),true);
      assert.equal(replies(b)[0]?.text,stopNotice.creating);
      create.resolve();
    }
    await settled();
    const again=await submit(req);assert.equal(again.messageId,b.messageId);inbox.pump();await settled();
    assert.equal(h.sessions.length,1);assert.equal(replies(b).length,1);
    const ack=replies(b)[0].text,result=actualGet(taskId),intent=await wm.stopPending(result);
    const message=channel.local(agentId,b.messageId);
    assert.equal(message.delivery,"answered");assert.equal(b.messageId,frozen.messageId);
    const row={phase,trial,source:a.messageId,stop:b.messageId,taskId,run:runOf(current()),when:new Date().toISOString(),changed,trace,ack,strippedMatches,cancelEntries:follow.length,sdkCalls:calls.length,
      attempted:!!message.inbox.attemptedAt,creatingIntent:intent,task:result.status,worker:h.workerAgents.get(result.workerAgentId)?.status,
      stopReplies:replies(b).length,taskReplies:replies(a).length,sameKeyReplay:true,registered:true};
    console.log("OBS "+JSON.stringify(row));
    if(early||phase==="bound-first"||phase==="late"||acceptance){
      assert.deepEqual(calls,[h.sessions[0].agentId],"same-run first Worker must receive exactly one stop");
      assert.equal(result.status,"canceled");assert.equal(replies(a).length,1);
      assert.equal(ack,early?stopNotice.creating:stopNotice.canceled);
    }else{
      assert.equal(ack,stopNotice.changed);assert.deepEqual(calls,[]);assert.deepEqual(follow,[]);
      assert.equal(intent,false);assert.equal(message.inbox.attemptedAt,undefined);
      assert.equal(result.status,"running");assert.equal(row.worker,"running");assert.equal(replies(a).length,0);
    }
  }finally{
    create.resolve();consume.resolve();await send?.catch(()=>{});await inbox.dispose();
  }
});
