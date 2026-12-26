import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

// Render the native component's React elements without a DOM or a mobile runtime.
const stubs = {
  "react-native": 'export const Pressable="Pressable", View="View", Text="Text"',
  "@getpaseo/plugin/client/ui": 'export const Icon="Icon", ScrollView="ScrollView", AgentChat="AgentChat", Loading="Loading"',
  "@getpaseo/plugin/client": `
    export let hosts = [], agent;
    export const useRpc = () => () => {}, useSubscription = () => ({ status: "open" });
    export const useHosts = () => hosts;
    export const getPaseoClient = host => ({ agents: { ref: id => ({
      refresh: async () => ({ agent: host === "pc" && id === "child" ? agent : undefined }),
    }) } });
    export function connect(to, data) { hosts = to; agent = data; }
  `,
  "@tanstack/react-query": `
    export let query, result = {};
    export const useQueryClient = () => ({});
    export function useQuery(options) { query = options; return result; }
    export function ready(data) { result = { data }; }
  `,
  "../shared/contracts": 'export const CORE_BOT_ROLE_KEY="coreBot.role", CORE_BOT_TASK_ID_KEY="coreBot.taskId", getBootstrapRpc={}, recoveryRpc={},monitorSubscription={}',
  "./state": 'export const cachedSnapshot=()=>{}, rememberSnapshot=()=>{}, groupWorkers = tasks => tasks.length ? [["group", tasks]] : []',
  "./decision-card": 'export const DecisionMessage = "DecisionMessage"',
  "./memory-panel": 'export const MemoryPanel = "MemoryPanel"',
  "./web": "export const onEscape=()=>{}, readPanelWidth=()=>320, panelOpen=()=>true, rememberPanel=()=>{}",
  "./worker-chat": 'export const WorkerChat="WorkerChat"',
  "./monitor-panel": 'export const MonitorPanel="MonitorPanel"',
  "./scope-composer-item": 'export const ScopeHeaderItem="ScopeHeaderItem"',
  "./conversation": 'export const Conversation="Conversation"',
  "./divider": 'export const Divider="Divider", panelWidth=()=>320',
  "./recovery":'export const Recovery="Recovery"',
  "./controls": 'export const ActionButton="ActionButton"',
  react: `
    export function useEffect() {}
    let cursor, state;
    export function begin(values) { cursor = 0; state = values; }
    export function useState(initial) {
      const id = cursor++;
      if (!(id in state)) state[id] = typeof initial === "function" ? initial() : initial;
      return [state[id], value => state[id] = value];
    }
  `,
};
const stub = (id) => "data:text/javascript," + encodeURIComponent(stubs[id]);
const components = /\/(?:memory-panel|monitor-panel|worker-chat|bot-screen)\.tsx$/;
const hook = registerHooks({
  resolve(id, ctx, next) {
    if (components.test(ctx.parentURL) && Object.hasOwn(stubs, id))
      return { shortCircuit: true, url: stub(id) };
    return next(id, ctx);
  },
  load(url, ctx, next) {
    if (!components.test(url)) return next(url, ctx);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { shortCircuit: true, format: "module", source: outputText };
  },
});
const { MemoryPanel } = await import("../client/memory-panel.tsx");
const { begin } = await import(stub("react"));
const { MonitorPanel } = await import("../client/monitor-panel.tsx");
const { BotScreen } = await import("../client/bot-screen.tsx");
const { WorkerChat } = await import("../client/worker-chat.tsx");
const { connect } = await import(stub("@getpaseo/plugin/client"));
const queries = await import(stub("@tanstack/react-query"));
hook.deregister();

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree?.props) return [];
  return [tree, ...elements(tree.props.children)];
}

for (const compact of [true, false]) {
  test("memory panel disclosure, paging, host scope and sync status, compact=" + compact, () => {
    const createdAt = "2026-12-31T05:00:00Z";
    const snapshot = {
      hosts: [{ serverId: "pc", label: "Office", status: "online" }],
      memories: Array.from({ length: 6 }, (_, id) => ({
        id, content: "rule" + id, createdAt, targetServerId: "pc", projectName: "Tools",
      })),
      digests: [{ id: "d", summary: "Reviewed", createdAt }],
      syncInfo: { memoryVersion: 7, memoryPeers: [
        { serverId: "pc", lastExchange: createdAt }, { serverId: "remote", lastExchange: null },
      ] },
    };
    const state = [];
    let nodes;
    const render = (foreground = "light") => {
      begin(state);
      const theme = { colors: { foreground, foregroundMuted: "muted", surface2: "surface" } };
      nodes = elements(MemoryPanel({ theme, snapshot, compact }));
      return nodes.filter((n) => n.type === "Text").map((n) => n.props.children).flat().join(" ");
    };
    const click = (index) => nodes.filter((n) => n.type === "Pressable")[index].props.onPress();
    assert.doesNotMatch(render(), /rule|Reviewed|Office/);
    click(0);
    assert.match(render(), /Office \/ Tools/);
    assert.equal(nodes.filter((n) => n.props.selectable).length, compact ? 3 : 5);
    nodes.find((n) => n.type === "ActionButton").props.onPress();
    assert.match(render("dark"), /rule5/);
    assert.equal(nodes.find((n) => n.props.selectable).props.style.color, "dark");
    click(1);
    assert.match(render(), /Reviewed/);
    assert.doesNotMatch(render(), /rule/);
    click(2);
    assert.match(render(), /记忆版本 v 7.*Office · 在线.*最近交换.*remote.*尚未交换/);
    click(2);
    assert.doesNotMatch(render(), /最近交换/);
    snapshot.syncInfo = {};
    click(2);
    assert.match(render(), /暂无配对设备/);
  });
}

const task = {
  id: "task",botAgentId:"main",originServerId:"mini", title: "审查", targetHostLabel: "Windows", targetServerId: "pc",
  projectName: "buddy", workerAgentId: "child", workspaceId: "shared",
  steps: [{ id: "step", status: "in_progress", title: "检查" }],
};
const theme = { colors: {} };
for (const status of ["running", "waiting_decision", "completed", "failed"]) {
  test("expanded worker indents progress and only opens the session, " + status, () => {
    let opened;
    const snapshot = {
      selfServerId: "mini", botAgentId: "main", archiveCandidates: ["task"],
      tasks: [{ ...task, status, ownerGroup: "core-bot-main", lifetime: "temporary" }], hosts: [], decisions: [],
    };
    begin([10]);
    const panel = MonitorPanel({ snapshot, theme, openWorker: (t) => { opened = t; } });
    const row = elements(panel).find((e) => e.props.task);
    const state = [];
    const render = () => {
      begin(state);
      return elements(row.type(row.props));
    };
    const collapsed = render();
    assert.equal(collapsed.some((e) => e.props.testID === "core-bot-worker-details"), false);
    collapsed.find((n) => n.type === "Pressable").props.onPress();
    const nodes = render();
    const details = nodes.find((e) => e.props.testID === "core-bot-worker-details");
    assert.ok(!nodes.some((n) => n.type === "Recovery"));
    assert.ok(nodes.some((n) => n.props.children === "符合临时会话归档条件"));
    const style = details.props.style;
    assert.ok(style.marginLeft + style.paddingLeft >= 24);
    assert.equal(style.borderLeftWidth, 1);
    const buttons = nodes.filter((n) => n.type === "ActionButton");
    assert.deepEqual(buttons.map((e) => e.props.label), ["打开会话"]);
    buttons[0].props.onPress();
    assert.equal(opened, snapshot.tasks[0]);
  });
}

test("monitor panel renders queued dependencies and orchestration metadata without adding extra buttons", () => {
  const queuedTask = {
    ...task,
    id: "task-dep",
    status: "queued",
    workerAgentId: undefined,
    dependsOn: ["task-a", "task-b"],
    orchestrationKind: "advisor",
    provider: "antigravity/gemini-4-neon",
    nativeSubscribed: true,
  };
  const snapshot = { tasks: [queuedTask], hosts: [], decisions: [] };
  begin([10]);
  const panel = MonitorPanel({ snapshot, theme, openWorker: () => {} });
  const row = elements(panel).find((e) => e.props.task);
  const state = [];
  const render = () => {
    begin(state);
    return elements(row.type(row.props));
  };
  const collapsed = render();
  const collapsedText = collapsed
    .filter((n) => n.type === "Text")
    .map((n) => n.props.children)
    .flat()
    .join(" ");
  assert.match(collapsedText, /等待 2 个前置任务/);
  assert.match(collapsedText, /Advisor/);
  collapsed.find((n) => n.type === "Pressable").props.onPress();
  const expanded = render();
  const expandedText = expanded
    .filter((n) => n.type === "Text")
    .map((n) => n.props.children)
    .flat()
    .join(" ");
  assert.match(expandedText, /antigravity\/gemini-4-neon/);
  assert.match(expandedText, /原生订阅/);
  assert.match(expandedText, /task-a, task-b/);
  assert.equal(expanded.filter((n) => n.type === "ActionButton").length, 0);
});

test("opening a worker checks the exact remote child in a shared workspace and shows a back action", async () => {
  let closed = false;
  const render = () => elements(WorkerChat({ task, theme, close: () => { closed = true; } }));
  assert.equal(render().some((e) => e.type === "AgentChat"), false);
  assert.equal(queries.query.enabled, false);
  const online = [{ serverId: "pc", status: "online" }];
  const agent = {
    id: "child", workspaceId: "shared",labels:{"paseo.parent-agent-id":"main","paseo.parent-server-id":"mini"},
    metadata: { "coreBot.role": "worker", "coreBot.taskId": "task" },
  };
  connect(online, { ...agent, id: "other" });
  render();
  assert.equal(queries.query.enabled, true);
  await assert.rejects(queries.query.queryFn(), /归属/);
  connect(online, { ...agent, archivedAt: "today" });
  await assert.rejects(queries.query.queryFn(), /已归档/);
  connect(online, agent);
  queries.ready(await queries.query.queryFn());
  const nodes = render();
  const current = { ...task, ownerGroup: "core-bot-main", status: "completed", lifetime: "standard" };
  const snapshot = { selfServerId: "mini", botAgentId: "main", tasks: [current] };
  const hasLifecycle = (patch, readOnly = false) => {
    snapshot.tasks = [{ ...current, ...patch }];
    return elements(WorkerChat({ task: current, snapshot, theme, readOnly, close: () => {} }))
      .some((e) => e.type === "Recovery" && e.props.lifecycleOnly);
  };
  connect(online, { ...agent, labels: { ...agent.labels, "core-bot.owner": "core-bot-main" } });
  hasLifecycle({});
  queries.ready(await queries.query.queryFn());
  assert.equal(hasLifecycle({}), true);
  assert.equal(hasLifecycle({ lifetime: "temporary" }), true);
  assert.equal(hasLifecycle({}, true), false);
  for (const patch of [{ status: "running" }, { lifetime: "persistent" }, { originServerId: "other" },
    { ownerGroup: "other" }, { workerArchivedAt: "today" }, { controllerId: "other" }])
    assert.equal(hasLifecycle(patch), false);
  const chat = nodes.find((e) => e.type === "AgentChat");
  assert.equal(chat.props.agentId, "child");
  assert.equal(chat.props.hostId, "pc");
  nodes.find((e) => e.props.label === "返回 Core Bot").props.onPress();
  assert.ok(closed);
});

for (const compact of [false, true]) {
  test("a host with no projects can open synced work and return to its mounted draft, compact=" + compact, () => {
    const dark = { colors: { surface0: "#090b0e", foreground: "#fff", foregroundMuted: "#adb6c1" } };
    const props = { host: { id: "air" }, layout: { compact }, theme: dark };
    const screen = BotScreen(props);
    const state = [];
    const render = () => {
      begin(state);
      return elements(screen.type(screen.props));
    };
    queries.ready({
      selfHostLabel: "Air", botAgentId: "local", projects: [], tasks: [], decisions: [],
      messages: [{ id: "mini~id", workerLink: task }],
    });
    const first = render();
    const main = first.find((n) => n.type === "Conversation");
    assert.equal(main.props.hidden, false);
    assert.equal(main.key, "local");
    assert.ok(first.some((n) => n.type === "Text" && n.props.children === "Air"));
    main.props.openWorker(task);
    const opened = render();
    assert.equal(opened.find((n) => n.type === "Conversation").props.hidden, true);
    assert.ok(opened.some((n) => n.type === "MonitorPanel"));
    const worker = opened.find((n) => n.type === "WorkerChat");
    assert.equal(worker.props.task.workerAgentId, "child");
    worker.props.close();
    const back = render();
    assert.ok(!back.some((n) => n.type === "WorkerChat"));
    assert.equal(back.find((n) => n.type === "Conversation").key, main.key);
    assert.equal(back.find((n) => n.type === "Conversation").props.hidden, false);
  });
}

test("QA 13 - canceled details explain fail_fast without implying a worker exists",()=>{
 const snapshot={tasks:[{...task,status:"canceled",lastError:"fail_fast canceled",workerAgentId:undefined}],hosts:[],decisions:[]};
 begin([10]);
 const row=elements(MonitorPanel({snapshot,theme,openWorker:()=>{}})).find(e=>e.props.task);
 begin([true]);
 const nodes=elements(row.type(row.props));
 assert.ok(nodes.some(e=>e.type==="Text" && e.props.children==="fail_fast canceled"));
 assert.ok(!nodes.some(e=>e.props.label==="打开会话"));
});
