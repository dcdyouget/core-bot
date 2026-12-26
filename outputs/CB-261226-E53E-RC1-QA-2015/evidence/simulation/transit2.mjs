import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeHarness } from "./tests/orchestration-harness.mjs";
const { ExecutionRegistry } = await import("./server/execution-registry.ts");
const { MemoryLinks } = await import("./server/memory-sync.ts");
const { DecisionRouter } = await import("./server/decision-router.ts");
const { MessageIdentityLog } = await import("./server/message-identity.ts");

async function fixture(t, share) {
  const h = await makeHarness(t, { privateStore: true });
  const project = h.hostRegistry.getProjects()[0];
  const client = await makeHarness(t, { selfId: "pc" });
  for (const [host, id] of [
    [h, "mini"],
    [client, "pc"],
  ]) {
    host.messages.identity = await MessageIdentityLog.open(join(host.dir, "messages"), id);
    await host.messages.attachHistory("bot-main", []);
  }
  const peers = {};
  for (const [id, other] of [
    ["mini", "pc"],
    ["pc", "mini"],
  ]) {
    const file = join(h.dir, id + ".json");
    await writeFile(
      file,
      JSON.stringify({ serverId: id, peers: [{ serverId: other, secret: "d".repeat(64) }] }),
    );
    const link = new MemoryLinks(
      id,
      () => h.eventStore.memory,
      undefined,
      share ? { allows: () => true } : undefined,
    );
    await link.start(file);
    peers[id] = link;
    t.after(() => link.dispose());
  }
  h.settings.executionGrants =
    "pc/" +
    project.projectId +
    "/control air/" +
    project.projectId +
    "/control viewer/" +
    project.projectId +
    "/view";
  h.settings.parallelInput = true;
  const decisions = new DecisionRouter({
    localPaseo: h.paseo,
    hostRegistry: h.hostRegistry,
    eventStore: h.eventStore,
    botSession: h.botSession,
    notifications: { send: async () => ({ status: "sent" }) },
    getSettings: () => h.settings,
  });
  const registry = new ExecutionRegistry({
    workers: h.workerManager,
    bot: h.botSession,
    hosts: h.hostRegistry,
    store: h.eventStore,
    settings: () => h.settings,
    links: peers.mini,
    decisions,
  });
  t.after(() => registry.dispose());
  const call = (q) =>
    peers.pc.execution("mini", q, (packet) =>
      peers.mini.receiveExecution(packet, (p, b) => registry.handle(p, b)),
    );
  const q = {
    version: 3,
    target: "mini",
    project: project.projectId,
    task: "task_" + randomUUID(),
    message: "source",
    op: "start",
    source: {
      text: "inspect",
      agentId: "caller",
      mode: "auto",
      provider: "codex/gpt-5.4",
      share,
      path: project.rootPath,
    },
  };
  return { h, client, call, q, registry, decisions, peers };
}
const {MessageInbox}=await import('./server/message-inbox.ts')
const {setTimeout:delay}=await import('node:timers/promises')
for(const target of ['start','follow'])for(const loss of ['before','accepted','published'])test('D05 | '+target+' '+loss,async t=>{
 const {h,client,q,call,peers}=await fixture(t,false),agentId='bot-main'
 const origin=new ExecutionRegistry({workers:client.workerManager,bot:client.botSession,hosts:client.hostRegistry,store:client.eventStore,settings:()=>client.settings,links:peers.pc})
 const api=new MessageInbox(client.botSession,client.eventStore,client.workerManager,'pc')
 t.after(()=>{api.dispose();origin.dispose()})
 const scope={serverId:'mini',projectId:q.project,projectPath:q.source.path,projectName:'sample'}
 let online=true,enabled=target==='start',dropped=0
 const ops=[],push=(stage)=>console.log('D05',JSON.stringify({target,loss,stage,ops,dropped,sessions:h.sessions.length,follow:h.sentToWorkers.length,originSessions:client.sessions.length,visible:client.messages.list(agentId).map(x=>[x.id,x.role,x.delivery,x.text,x.replyToMessageId]),tasks:h.eventStore.getProjection().tasks.map(x=>[x.id,x.runId,x.workerAgentId])}))
 client.hostRegistry.getHosts=()=>[{serverId:'mini',status:online?'online':'offline'}]
 origin.call=async p=>{
 if(!online)throw Error('offline')
 const cut=enabled&&!dropped&&p.op===(loss==='published'?'receipt':target)
 ops.push([p.op,p.task,p.report||null])
 if(cut&&loss==='before'){dropped++;throw Error('before acceptance')}
 const reply=await call(p)
 if(cut){dropped++;throw Error('lost ACK')}
 return reply}
 api.remote=origin.route
 const drain=async(pump=true)=>{if(pump)api.pump();for(let i=0;i<300;i++){await delay(5);if(!api.active.size)return}throw Error('timeout')}
 const req=text=>({agentId,clientMessageId:randomUUID(),text})
 let first=await api.submit(req('QA-start'),scope);await drain(false)
 if(target==='follow'){
 await h.completeWorker(h.eventStore.getProjection().tasks[0].id,'first');await drain();await drain()
 enabled=true;ops.length=0;first=await api.submit({...req('QA-follow'),replyToMessageId:first.messageId});await drain(false)}
 const text='result-'+target+'-'+loss
 if(loss==='before'){
 const n=Date.now();t.mock.method(Date,'now',()=>n+25000);await drain();push('before-check')
 const rechecks=[]
 for(let k=0;k<2;k++){const count=ops.length;try{await api.clarify(agentId,first.messageId,'check')}catch(e){rechecks.push(e.message)}await drain(false);rechecks.push(ops.slice(count).map(x=>x[0]))}
 console.log('checks',JSON.stringify(rechecks));assert.ok(rechecks.flat().every(x=>x==='read'||x==='该选项已过期'));assert.equal(rechecks.flat().filter(x=>x==='read').length,1);assert.deepEqual(rechecks[2],[])
 }else{
 await drain()
 await h.completeWorker(h.eventStore.getProjection().tasks[0].id,text);await drain()
 }
 online=false;await drain();online=true;await drain();await drain();push('settled')
 const finals=client.messages.list(agentId).filter(x=>x.role==='bot'&&x.replyToMessageId===first.messageId)
 assert.equal(dropped,1);assert.equal(ops.filter(x=>x[0]===target).length,1);assert.equal(client.sessions.length,0)
 assert.equal(h.sessions.length,target==='start'&&loss==='before'?0:1);assert.equal(h.sentToWorkers.length,target==='follow'&&loss!=='before'?1:0)
 assert.deepEqual(finals.map(x=>x.text),loss==='before'?[]:[text])
})
