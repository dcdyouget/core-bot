import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

const modules = {
  "@getpaseo/plugin/client": `
    export const useHosts=()=>[{serverId:"mini",status:"online"}];
    export const useRpc=()=>()=>{throw Error("unexpected RPC")};
    export const getPaseoClient=host=>({
      agents:{ref:id=>globalThis.fixture.ref(host,id)},
      hosts:{list:async()=>({self:{serverId:host}})},
      workspaces:{list:async()=>({entries:[{id:"shared",projectId:"shop",workspaceDirectory:"/shop"}],pageInfo:{}})},
      projects:{list:async()=>({projects:[{projectId:"shop",projectDisplayName:"Shop",projectRootPath:"/shop"}]})},
    });
  `,
  "@getpaseo/plugin/client/ui":
    'export const Loading="Loading",ScrollView="ScrollView",AgentChat="AgentChat"',
  "@tanstack/react-query":
    "export function useQuery(q){globalThis.fixture.query=q;return globalThis.fixture.result}",
  "react-native": 'export const View="View",Text="Text"',
  react: "export const useEffect=fn=>fn()",
  "./controls": 'export const ActionButton="ActionButton"',
  "./recovery": 'export const Recovery="Recovery"',
  "./web": "export const onEscape=()=>{}",
  "../shared/contracts":
    'export const CORE_BOT_ROLE_KEY="coreBot.role",CORE_BOT_TASK_ID_KEY="coreBot.taskId",recoveryRpc={}',
};
const url = new URL("../client/worker-chat.tsx", import.meta.url);
const hook = registerHooks({
  resolve(id, ctx, next) {
    if (id === "../shared/project-binding") return next(id + ".ts", ctx);
    if (ctx.parentURL === url.href && Object.hasOwn(modules, id))
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(modules[id]) };
    return next(id, ctx);
  },
  load(path, ctx, next) {
    if (path !== url.href) return next(path, ctx);
    const { outputText } = ts.transpileModule(readFileSync(url, "utf8"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    return { shortCircuit: true, format: "module", source: outputText };
  },
});
const { WorkerChat } = await import(url);
hook.deregister();

function flatten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(flatten);
  if (!tree?.props) return [tree];
  return [tree.type, ...flatten(tree.props.children)];
}

test("BUG-03 validates the exact archived child before reading assistant replies", async (t) => {
  const task = {
    id: "task",
    workerAgentId: "child",
    targetServerId: "mini",
    originServerId: "mini",
    botAgentId: "main",
    workspaceId: "shared",
    ownerGroup: "core-bot-main",
    status: "completed",
    lifetime: "temporary",
  };
  const native = {
    id: "child",
    workspaceId: "shared",
    archivedAt: "2026-12-26T07:17:43Z",
    parentAgentId: "main",
    labels: {
      "paseo.parent-agent-id": "main",
      "paseo.parent-server-id": "mini",
      "core-bot.owner": "core-bot-main",
    },
    metadata: { "coreBot.role": "worker", "coreBot.taskId": "task" },
  };
  let agent = native;
  let reads = 0;
  let items = ["user_message", "reasoning", "tool_call", "notification", "error"].map((type) => ({
    type,
    text: "internal",
  }));
  items.push({ type: "assistant_message", text: "answer" }, { type: "assistant_message", text: "NO_REPLY" });
  const fixture = (globalThis.fixture = {
    result: {},
    ref(host, id) {
      assert.deepEqual([host, id], ["mini", "child"]);
      return {
        refresh: async () => ({ agent }),
        timeline: {
          refetch: async (opts) => {
            reads++;
            assert.equal(opts.direction, "tail");
            return { entries: items.map((item) => ({ item })) };
          },
        },
      };
    },
  });
  t.after(() => delete globalThis.fixture);
  const render = (link = task, readOnly = false) =>
    flatten(
      WorkerChat({
        task: link,
        readOnly,
        theme: { colors: {} },
        close: () => {},
        snapshot: { botAgentId: "main", selfServerId: readOnly ? "air" : "mini", tasks: [link] },
      }),
    );
  render();
  const key = fixture.query.queryKey;
  for (const patch of [
    { id: "other" },
    { workspaceId: "other" },
    { parentAgentId: "other" },
    ...Object.keys(native.labels).map((k) => ({ labels: { ...native.labels, [k]: "other" } })),
    ...Object.keys(native.metadata).map((k) => ({ metadata: { ...native.metadata, [k]: "other" } })),
  ]) {
    agent = { ...native, ...patch };
    await assert.rejects(fixture.query.queryFn(), /归属/);
  }
  agent = { ...native, labels: { ...native.labels, "core-bot.owner": "core-bot-other" } };
  render({ ...task, ownerGroup: "core-bot-other" }, true);
  await assert.rejects(fixture.query.queryFn(), /归属/);
  assert.equal(reads, 0);
  for (const ownerGroup of ["core-bot-main", undefined]) {
    const link = { ...task, ownerGroup };
    agent = { ...native, labels: { ...native.labels, "core-bot.owner": ownerGroup } };
    render(link, true);
    fixture.result = { data: await fixture.query.queryFn() };
    assert.ok(render(link, true).includes("answer"));
  }
  assert.equal(reads, 2);
  render();
  agent = native;
  fixture.result = { data: await fixture.query.queryFn() };
  const nodes = render();
  assert.equal(reads, 3);
  assert.ok(nodes.includes("answer"));
  assert.match(nodes.join(" "), /已归档.*只读/);
  for (const value of ["internal", "NO_REPLY", "AgentChat", "Recovery"]) assert.ok(!nodes.includes(value));
  fixture.result.isPlaceholderData = true;
  assert.ok(!render({ ...task, id: "other" }).includes("answer"));
  assert.notDeepEqual(fixture.query.queryKey, key);
  render();
  items = [];
  fixture.result = { data: await fixture.query.queryFn() };
  assert.match(render().join(" "), /没有可显示/);
  items = null;
  await assert.rejects(fixture.query.queryFn(), /读取失败/);
  agent = { ...native, archivedAt: null };
  const active = { ...task, lifetime: "standard" };
  fixture.result = { data: await fixture.query.queryFn() };
  assert.ok(render(active).includes("AgentChat"));
  assert.equal(reads, 5);
});
