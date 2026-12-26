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

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "core-bot-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sent = [];
  const changed = [];
  const messages = new MessageChannel(dir, (id) => changed.push(id));
  const paseo = {
    agents: {
      ref: (agentId) => ({
        send: async (text, options) => {
          sent.push({ agentId, text, options });
        },
      }),
    },
  };
  const tools = createCoreBotTools({ messages });
  async function run(agentId, name, params) {
    const tool = tools.find((t) => t.name === name);
    const result = await tool.execute(tool.input.parse(params), { agent: { id: agentId } });
    assert.ok(!result.isError, result.text);
    return JSON.parse(result.text);
  }
  return { dir, sent, changed, messages, paseo, run };
}

function connectedFixture(t) {
  const directory = { self: { serverId: "mini", label: "Mac mini" }, hosts: [] };
  const windows = {
    serverId: "desktop",
    label: "office",
    registrationId: "win-id",
    status: "online",
    metadata: { os: "windows" },
  };
  const offline = { serverId: null, registrationId: "air-id", label: "Air", status: "offline" };
  const project = {
    projectDisplayName: "econtrol",
    projectId: "remote-id",
    projectRootPath: "C:\\Projects\\econtrol",
    projectKind: "git",
  };
  const localProjects = [];
  const remote = { hosts:{list:async()=>({self:windows})},projects: { list: async () => ({ projects: [project] }) }, dispose: async () => {} };
  let reads = 0;
  const local = {
    hosts: {
      list: async () => directory,
      client: async (id) => {
        assert.equal(id, "desktop");
        reads++;
        return remote;
      },
    },
    projects: { list: async () => ({ projects: localProjects }) },
    providers: { snapshot: async () => ({ entries: [] }) },
  };
  const registry = new HostRegistry(local);
  t.after(() => registry.dispose());
  const tool = createCoreBotTools({ hostRegistry: registry }).find(
    (tool) => tool.name === "corebot_list_targets",
  );
  const search = async (projectQuery, refresh = true) =>
    JSON.parse((await tool.execute(tool.input.parse({ projectQuery, refresh }), {})).text);
  return {
    directory,
    windows,
    offline,
    project,
    localProjects,
    remote,
    local,
    registry,
    search,
    reads: () => reads,
  };
}

test("cold passive bootstrap, sessions and sidebar restore the persisted address without opening it", async (t) => {
  const { default: contribute } = await import("./index.server.ts");
  const { dir } = await fixture(t);
  t.mock.method(os, "homedir", () => dir);
  const { local: paseo, localProjects } = connectedFixture(t);
  localProjects.push({ projectId: "p", projectRootPath: dir, projectDisplayName: "Test" });
  const workspace = {
    id: "w", projectId: "p", name: "legacy name", background: true, workspaceDirectory: dir,
    metadata: { "coreBot.workspace": "main", "coreBot.activeSession": "primary" },
  };
  const agents = ["primary", "legacy", "removed"].map((id, i) => ({
    agent: { id, workspaceId: "w", background: true, metadata: { "coreBot.role": "main" },
      createdAt: "2026-01-0" + (i + 1), archivedAt: i === 2 ? "2026-02-01" : null,
      provider: "test", status: "idle",cwd:dir },
  }));
  const history = new MessageChannel(join(dir, ".paseo/core-bot/messages/mini"), () => {});
  for (const { agent } of agents) await history.publish(agent.id, agent.id);
  let present=true;const effects = t.mock.fn();
  paseo.hosts.observe = () => ({ subscribe() {}, async release() {} });
  paseo.workspaces = {
    list: async () => ({ entries: present?[workspace]:[], pageInfo: {} }),
    ref: () => ({ id: "w", refresh:async()=>present?workspace:null, setTitle: async()=>{}, setMetadata:async p=>Object.assign(workspace.metadata,p), agents: { create: effects } }),
    create: effects,
  };
  paseo.agents = {
    list: async () => ({ entries: agents, pageInfo: {} }),
    ref: id => ({current:()=>agents.find(x=>x.agent.id===id)?.agent,refresh:async()=>agents.find(x=>x.agent.id===id),subscribe: () => () => {},timeline:{subscribe:()=>({release:async()=>{}})},send:effects,respondToPermission: effects }),
  };
  for (const active of ["primary", "removed", "recovered"]) {
    workspace.metadata["coreBot.activeSession"] = active==="recovered"?"removed":active;
    if(active==="recovered")agents[1].agent.archivedAt="2026-02-01";
    const handlers = new Map();
    const stop = contribute({
      addHook: () => () => {},
      handle: (contract, fn) => handlers.set(contract.name, fn),
      registerSettings: () => ({
        read: async () => ({ status: "ready", values: {defaultBotProvider:"test", dataDir: dir, botWorkspacePath: dir } }),
        subscribe: () => () => {},
      }),
    });

    try{
      const call=(name,input={})=>handlers.get('core-bot.'+name)(input,{paseo})
      const ids=(await call('sessions')).map(x=>x.id)
      let errors=[]
      for(const agentId of ['legacy','removed']){
        try{const r=await call('select-session',{agentId});errors.push(r.botAgentId)}
        catch(e){errors.push(e.message)}
      }
      const res=[]
      for(const name of ['reset-session','bootstrap','refresh']){
        const s=await call(name)
        res.push([name,s.botAgentId,s.botInitError,s.messages.map(m=>m.text)])
      }
      console.log('L09',JSON.stringify({active,ids,errors,res,effects:effects.mock.callCount()}))
      assert.equal(effects.mock.callCount(),0)
      if(active==='removed'){for(const r of res){assert.equal(r[1],null);assert.match(r[2],/无法确认原绑定/)}continue}
      for(const r of res){assert.equal(r[1],'primary');assert.equal(r[2],null);assert.equal(r[3].length,3)}
      for(const e of errors)assert.match(e,/只使用一个主会话/)
      assert.equal((await call('select-session',{agentId:'primary'})).botAgentId,'primary')
    }finally{await stop()}
  }
})
