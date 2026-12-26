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

function dispatchFixture(defaultWorkerProvider = "codex") {
  const root = "/registered/econtrol-v1.34.0";
  const projects = [
    { projectId: "p1", projectDisplayName: "E 控制台", projectRootPath: root, projectKind: "non_git" },
  ];
  const calls = { opened: 0, created: [], sessions: [], tasks: [] };
  const handle = (id, projectId) => ({
    id,
    projectId,
    agents: {
      create: async (input) => {
        calls.sessions.push({ id, config: input.config });
        return { id: "worker" };
      },
    },
  });
  const api = {
    hosts: { list: async () => ({ self: { serverId: "local-id", label: "Mac" }, hosts: [] }) },
    agents: {ref: id=>({refresh:async()=>({agent:{id,provider:"codex",currentModeId:"full-access"}})})},
    projects: { list: async () => ({ projects }) },
    providers: {
      snapshot: async () => ({ entries: ["codex","other","pi"].map(provider=>({provider,enabled:true,status:"ready",models:provider==="pi"?[]:[{id:provider==="codex"?"gpt-5.4":"model"}]})) }),
      listModes: async () => ({ modes: [{ id: "auto" }, { id: "full-access" }] }),
    },
    workspaces: {
      open: async () => {
        calls.opened++;
        throw Error("must never open an arbitrary directory");
      },
      list: async () => ({ entries: [], pageInfo: {} }),
      ref: (w) => handle(w.id, w.projectId),
      create: async ({ source }) => {
        calls.created.push(source);
        return handle("new", source.projectId);
      },
    },
  };
  const registry = new HostRegistry(api);
  const manager = new WorkerManager({
    hostRegistry: registry,
    localPaseo:api,
    botSession: { getState: () => ({ agentId: "main" }) },
    eventStore: {
      getTask:id=>calls.tasks.find(t=>t.id===id),
      createTask: async (task) => calls.tasks.push(task),
      updateTask: async (id, patch) =>
        Object.assign(
          calls.tasks.find((t) => t.id === id),
          patch,
        ),
    },
    getSettings: () => ({
      defaultPresetId: "implement",
      defaultWorkerProvider,
      workspaceMode: "directory",
    }),
  });
  manager.startTracking = async () => {};
  const dispatch = (opts = {}) =>
    manager.dispatchWorker({ title: "了解项目", mandate: "在试验目录实现 QA 标记", ...opts });
  return { api, registry, calls, dispatch, projects, root, manager };
}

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

test('T04 | registered root with spaces and Chinese text',async t=>{
 const {registry,dispatch,calls,projects,manager}=dispatchFixture()
 t.after(()=>{manager.dispose();registry.dispose()})
 projects[0].projectRootPath="D:\\试验 样本\\QA 四"
 await registry.refreshAll()
 for(const [projectPath,ok] of [["d:/试验 样本/qa 四/",true],["D:/试验 样本/QA 四/子",false]]){
 const v=await dispatch({projectPath});console.log('T04',JSON.stringify({projectPath,ok:v.ok,error:v.error,created:calls.created.map(x=>x.path),sessions:calls.sessions.length}));assert.equal(v.ok,ok)}
 assert.equal(calls.created.length,1);assert.equal(calls.created[0].path,projects[0].projectRootPath);assert.equal(calls.sessions.length,1)
})
test('O15 | two reconnects, turn boundary, completion and follow-up',async t=>{
 const {manager,task,calls,api,emit,update,reports}=workerFixture(t)
 const wait=()=>new Promise(resolve=>setImmediate(resolve))
 const check=(stage,want)=>{
 const count=k=>calls.filter(x=>x===k).length
 const n=count("subscribe")-count("unsubscribe"),m=count("timeline")-count("release")
 console.log("O15",JSON.stringify({stage,n,m,status:task.status,reports:reports.length,calls}));assert.deepEqual([n,m],[want,want])}
 await manager.startTracking(task)
 for(let i=0;i<2;i++){await manager.recoverActiveWatchers(true);await wait();check("reconnect"+i,1)}
 emit({type:"turn_completed",nextTurnPending:true});await wait();assert.equal(task.status,"running")
 emit({type:"turn_completed"});update({status:'idle'});await manager.handleWorkerTurnSettled(task.id,api,"child");await wait()
 check('done',0);assert.equal(reports.length,1)
 assert.ok((await manager.followupWorker({taskId:task.id,action:'send',message:'再检查'})).ok)
 await wait();check('follow',1);emit({type:'turn_canceled'});await wait();check('canceled',0)
})
