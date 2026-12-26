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
    export const useRpc = () => () => {}, useSubscription = () => ({ status: "live" });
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
  "../shared/contracts": 'export const CORE_BOT_ROLE_KEY="coreBot.role", CORE_BOT_TASK_ID_KEY="coreBot.taskId", getBootstrapRpc={}, clarifyMessageRpc={}, recoveryRpc={},monitorSubscription={}',
  "./state": 'export const cachedSnapshot=()=>{}, rememberSnapshot=()=>{}, activityCounts=s=>({pending:s.activity?.decisions.length||0, running:s.activity?.sessions.length||0})',
  "./decision-card": 'export const DecisionMessage = "DecisionMessage"',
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
    if (id === "../shared/project-binding") return next(id + ".ts", ctx);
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

const task = {
  id: "task",botAgentId:"main",originServerId:"mini", title: "审查", targetHostLabel: "Windows", targetServerId: "pc",
  projectName: "buddy", workerAgentId: "child", workspaceId: "shared",
  steps: [{ id: "step", status: "in_progress", title: "检查" }],
};
const theme = { colors: {} };
for (const compact of [true, false]) {
  test("V3-02/03 only current sessions and pending attention, compact=" + compact, () => {
    const session = { ...task, projectId: "p", native: false, step: "检查" };
    const snapshot = { tasks: [task, { ...task, status: "queued" }], decisions: [],
      activity: { sessions: [session], decisions: [], recoveries: [] },
      syncInfo: { memoryVersion: 7, memoryPeers: [{ serverId: "pc" }] } };
    const state = [];
    let opened;
    const render = () => {
      begin(state);
      return elements(MonitorPanel({ snapshot, theme, compact, openWorker: t => opened = t }));
    };
    const content = () => render().filter(n => n.type === "Text").flatMap(n => n.props.children).join("");
    assert.match(content(), /正在运行的会话.*Windows.*buddy.*审查.*检查/);
    assert.doesNotMatch(content(), /需要我关注|同步|记忆|配对|交换|调度|目录|排队|历史/);
    render().find(e => e.props.accessibilityLabel?.startsWith("打开会话")).props.onPress();
    assert.equal(opened.workerAgentId, "child");
    render().find(e => e.props.accessibilityState).props.onPress();
    assert.doesNotMatch(content(), /检查/);
    snapshot.activity.decisions.push("d");
    snapshot.decisions.push({ id: "d" });
    assert.match(content(), /需要我关注/);
    assert.equal(render().filter(n => n.type === "DecisionMessage").length, 1);
    snapshot.activity.sessions = [];
    assert.match(content(), /暂无正在运行/);
  });
}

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
