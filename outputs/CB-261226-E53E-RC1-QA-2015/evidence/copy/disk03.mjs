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
import {cp,rename,mkdir,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const {CoreBotEventStore:Store}=await import('./server/event-store.ts')
const {MessageChannel:Channel}=await import('./server/message-channel.ts')
const {setTimeout:delay}=await import('node:timers/promises')
test("F03 | reload accepted registration, full result, local delivery and missing receipt",async t=>{
 const {h,client,call,q}=await fixture(t,false)
 const start=await call(q)
 const task=h.eventStore.getTask(q.task),worker=task.workerAgentId
 const path=join(h.dir,'messages','execution-v3.log')
 const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex')
 async function reload(phase){
 const copy=join(h.dir,'disposable-'+phase);await mkdir(copy)
 for(const name of ['data','messages'])await cp(join(h.dir,name),join(copy,name),{recursive:true})
 const store=new Store({serverId:'mini',dataDir:join(copy,'data'),botWorkspacePath:join(copy,'bot'),privateDir:join(copy,'messages')})
 t.after(()=>store.dispose());await store.init()
 const saved=store.getTask(q.task)
 console.log('F03',JSON.stringify({phase,source:await digest(path),copy:await digest(join(copy,'messages','execution-v3.log')),worker:saved.workerAgentId,task:saved.id,run:saved.runId,status:saved.status,results:saved.results?.length,sessions:h.sessions.length}))
 assert.equal(saved.workerAgentId,worker);assert.equal(saved.id,task.id);assert.equal(saved.runId,task.runId)
 return saved}
 assert.equal((await reload('accepted')).status,'running');assert.equal(h.sessions.length,1)
 const answer='BEGIN'+'证'.repeat(3500)+'END'
 await h.completeWorker(q.task,answer)
 assert.equal((await reload('saved')).status,'completed')
 const read=()=>call({...q,op:'read'}),result=(await read()).result
 assert.equal(result.body,answer);assert.equal(result.published,false)
 await client.messages.independentReply('bot-main',result.key,'source',result.body,undefined,start.link,'inspect')
 const dir=join(client.dir,'messages')
 const restore=async()=>{const ch=new Channel(dir,()=>{},undefined,undefined,await MessageIdentityLog.open(dir,'pc'));await ch.attachHistory('bot-main',[]);return ch}
 const ch=await restore(),retry=(await read()).result
 await ch.independentReply('bot-main',retry.key,'source',retry.body,undefined,start.link,'inspect')
 const items=(await restore()).list('bot-main')
 console.log('F03',JSON.stringify({phase:'before-receipt',key:retry.key,visible:items.map(x=>[x.id,x.text.length]),sessions:h.sessions.length}))
 assert.equal(items.length,1);assert.equal(items[0].text,answer);assert.equal(result.key,retry.key)
 await call({...q,op:'receipt',report:retry.key})
 assert.equal((await read()).result.published,true)
 assert.equal(h.sessions.length,1);assert.equal((await reload('after-receipt')).results.length,1)
})
