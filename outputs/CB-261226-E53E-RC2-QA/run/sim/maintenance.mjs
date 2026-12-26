import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeHarness } from "/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/offline-sim2/core-bot/tests/orchestration-harness.mjs";
const { ExecutionRegistry } = await import("/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/offline-sim2/core-bot/server/execution-registry.ts");
const { MemoryLinks } = await import("/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/offline-sim2/core-bot/server/memory-sync.ts");
const { DecisionRouter } = await import("/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/offline-sim2/core-bot/server/decision-router.ts");
const { MessageIdentityLog } = await import("/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/offline-sim2/core-bot/server/message-identity.ts");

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


for(const broken of ['origin-offline','receipt-lost']){
test('RC2 I07 '+broken+' 20 cycles',async t=>{
 const {h,client,call,q,peers}=await fixture(t,false);
 const {MessageInbox}=await import("/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/offline-sim2/core-bot/server/message-inbox.ts");
 const {setTimeout:delay}=await import('node:timers/promises');
 const o=new ExecutionRegistry({workers:client.workerManager,bot:client.botSession,hosts:client.hostRegistry,store:client.eventStore,settings:()=>client.settings,links:peers.pc});
 const api=client.track(new MessageInbox(client.botSession,client.eventStore,client.workerManager,'pc',async()=>{throw Error('no model')}));
 const agentId='bot-main',log=[],attempts={},scope={serverId:'mini',projectId:q.project,projectPath:q.source.path,projectName:'sample'};
 let cut=false;
 o.call=async packet=>{attempts[packet.op]=(attempts[packet.op]||0)+1;
 if(cut&&broken==='origin-offline')throw Error('synthetic unreachable');
 let response=await call(packet);if(cut&&broken==='receipt-lost'&&packet.op==='receipt')throw Error('synthetic ack drop');
 return response};
 client.hostRegistry.getHosts=()=>[{serverId:'mini',status:'online'}];
 api.remote=o.route;t.after(()=>{api.dispose();o.dispose()});
 const wait=async()=>{for(let i=0;i<300;i++){await delay(8);if(!api.active.size)return}assert.fail('timeout')};
 const first=await api.submit({agentId,text:'run test',clientMessageId:randomUUID()},scope);await wait();
 let task=h.eventStore.getProjection().tasks[0];assert(task);cut=true;await h.completeWorker(task.id,'SYNTH-'+broken);
 for(let i=1;i<=20;i++){api.pump();await wait();log.push([i,{...attempts},client.messages.list(agentId).length,client.messages.local(agentId,first.messageId).delivery])}
 cut=false;for(let i=0;i<3;i++){api.pump();await wait()}
 const items=client.messages.list(agentId);let finals=items.filter(x=>x.role==='bot');console.log(JSON.stringify({broken,log,attempts,task:task.id,run:task.runId,origin:'pc',message:first.messageId,finals:finals.map(x=>x.id),sessions:h.sessions.length,state:client.messages.local(agentId,first.messageId).delivery}));
 assert.equal(h.sessions.length,1);assert.equal(finals.length,1);assert.equal(client.messages.local(agentId,first.messageId).delivery,'answered')
})
}
