import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Match the extensionless relative imports resolved by Paseo's plugin bundler.
registerHooks({
  resolve(id, context, next) {
    return next(
      /^\.\.?\//.test(id) && !/\.[a-z]+$/.test(id) && context.parentURL?.endsWith(".ts")
        ? id + ".ts"
        : id,
      context,
    );
  },
});
const { MessageChannel } = await import("./server/message-channel.ts");
const { createCoreBotTools } = await import("./server/bot-tools.ts");
const { BotSessionManager } = await import("./server/bot-session.ts");
const { HostRegistry } = await import("./server/host-registry.ts");
const { WorkerManager } = await import("./server/worker-manager.ts");
const { mainToolPolicy } = await import("./server/tool-policy.ts");

function workerFixture(t) {
  const task = {
    id: "task",
    originServerId: "mac",
    targetServerId: "remote",
    botAgentId: "old",controllerId:"primary",
    workspaceId: "workspace",
    workerAgentId: "child",
    workerStatus: "running",
    status: "running",
    steps: [],
  };
  const agent = {
    id: "child",provider:"codex",currentModeId:"full-access",
    workspaceId: "workspace",
    status: "running",
    metadata: { "coreBot.role": "worker", "coreBot.taskId": "task" },
    labels: { "paseo.parent-agent-id": "old", "paseo.parent-server-id": "mac" },
  };
  const calls = [],
    reports = [];
  let onAgent, onTimeline;
  const ref = {
    current: () => agent,
    refresh: async () => ({ agent: { ...agent } }),
    subscribe: (fn) => {
      calls.push("subscribe");
      onAgent = fn;
      return () => calls.push("unsubscribe");
    },
    send: async () => calls.push("send"),
    archive: async () => calls.push("archive"),
    respondToPermission: async () => calls.push("permission"),
    timeline: {
      subscribe: (fn) => {
        calls.push("timeline");
        onTimeline = fn;
        return { release: async () => calls.push("release") };
      },
      refetch: async () => {
        calls.push("read");
        return { entries: [{ item: { type: "assistant_message", text: "ok" } }] };
      },
    },
  };
  const api = {
    hosts:{list:async()=>({self:{serverId:"remote"}})},
    providers:{listModes:async()=>({modes:[{id:"full-access"}]})},
    agents: {
      ref: (id) => {
        assert.equal(id, "child");
        return ref;
      },
    },
  };
  const hostRegistry = {
    getSelf: () => ({ serverId: "mac" }),
    getClient: async (id) => {
      assert.equal(id, "remote");
      return api;
    },
  };
  const eventStore = {
    getTask: (id) => (id === task.id ? task : undefined),
    getProjection: () => ({ tasks: [task], decisions: [] }),
    updateTask: async (id, patch) => Object.assign(task, patch),
  };
  const manager = new WorkerManager({
    hostRegistry,
    eventStore,
    botSession: { getState: () => ({ agentId: "primary" }),messages:{savePrompt:async()=>{},hasMessage:()=>false} },
    localPaseo: {
      agents: { ref: (id) => ({refresh:async()=>({agent:{id,provider:"codex",currentModeId:"full-access"}}), send: async (text, options) => reports.push({ id, text, options }) }) },
    },
    decisionRouter: {
      createFromPermissionRequest: async () => calls.push("decision"),
      publishDecisionCard: async () => calls.push("card"),
    },
    getSettings: () => ({ autoNotifyOnFinish: false }),
  });
  t.after(() => manager.dispose());
  return {
    manager,
    api,
    task,
    agent,
    calls,
    hostRegistry,
    eventStore,
    reports,
    emit: (event) => onTimeline({ event }),
    update: (patch) => onAgent({ kind: "upsert", agent: { ...agent, ...patch } }),
  };
}


const {DecisionRouter}=await import("./server/decision-router.ts")
for (const variant of ['manual','foreign','parent','archived','host','V3','valid'])test('O11 | '+variant,async t=>{
 const report=[]
 for(const op of ['inspect','steps','handoff','follow','advisor','subscribe','approve','archive']){
  const {manager,api,hostRegistry,eventStore,agent,calls,task}=workerFixture(t)
  if(variant==='manual'){agent.labels={};agent.metadata={}}
  if(variant==='foreign')task.originServerId='other'
  if(variant==='parent')agent.labels['paseo.parent-agent-id']='other'
  if(variant==='archived')agent.archivedAt='2026-01-01'
  if(variant==='host')api.hosts.list=async()=>({self:{serverId:'different'}})
  if(variant==='V3'){task.jobId='sample';task.execution={publisher:'other'}}
  if(['follow','archive'].includes(op)){agent.status='idle';task.status='completed'}
  const router=new DecisionRouter({eventStore,hostRegistry,botSession:{getState:()=>({agentId:"primary"})}})
  eventStore.getDecision=()=>({id:'d',taskId:task.id,originServerId:'mac',targetServerId:'remote',workerAgentId:'child',sourceType:'permission',permissionRequestId:'simulated',options:[{id:'allow'}],status:'pending'})
  eventStore.upsertTaskStep=async()=>calls.push('step')
  const tool=createCoreBotTools({eventStore,workerManager:manager,messages:{permitsTask:async()=>true}}).find(x=>x.name==='corebot_update_task_steps')
  const attempts={
   inspect:()=>manager.inspectWorker(task.id),
   steps:()=>tool.execute({taskId:task.id,stepId:'1',stepTitle:'QA',stepStatus:'completed'},{agent:{id:'primary'}}),
   handoff:()=>manager.handoffWorker({fromTaskId:task.id,title:'handoff',mandate:'read'}),
   follow:()=>manager.followupWorker({taskId:task.id,message:'read',action:'send'}),
   advisor:()=>manager.consultAdvisor({sourceTaskId:task.id,question:'status'}),
   subscribe:()=>manager.setNativeSubscribedByWorker('child',true,'remote',7),
   approve:()=>router.resolveDecision({decisionId:'d',optionId:'allow'}),
   archive:()=>manager.followupWorker({taskId:task.id,action:'archive'})
  }
  if(variant==='valid'&&!['inspect','steps','subscribe'].includes(op))continue
  let success,error
  try {const r=await attempts[op]();success=(r===true||r?.ok===true||op==='steps'&&!r.isError);error=r?.error||(r?.isError?r.text:'')}catch(e){success=false;error=e.message}
  const item={variant,op,success,error,calls,subscribed:!!task.nativeSubscribed}
  report.push(item);console.log('O11',JSON.stringify(item))
 }
 for(const r of report){assert.equal(r.success,variant==='valid',r.op);if(variant!=='valid'){assert.deepEqual(r.calls,[]);assert.equal(r.subscribed,false);assert.doesNotMatch(r.error??'',/is not a function|Cannot read/)}}
})
