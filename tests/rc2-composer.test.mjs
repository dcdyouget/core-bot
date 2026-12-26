import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import "./orchestration-harness.mjs";
import { conversationState } from "../client/state.ts";
const awaitableAttachments = await import("../shared/attachments.ts");
const intent = await import("../shared/intent.ts");
const state = await import("../client/state.ts");
const contracts = await import("../shared/contracts.ts");
const source = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const flatten = (tree) =>
  Array.isArray(tree) ? tree.flatMap(flatten) : tree?.props ? [tree, ...flatten(tree.props.children)] : [];
function mount(platform, compact, dark, menu = false, handler) {
  const calls = [],
    notices = [];
  let focus = 0;
  const snapshot = {
    selfServerId: "test",
    botAgentId: randomUUID(),
    botProvider: "codex/first",
    botPause: { id: "old" },
    availableProviders: [{ provider: "codex", model: "first", id: "codex/first", label: "first" }],
    hosts: [],
    projects: [],
    messages: [],
  };
  const store = conversationState("test", snapshot.botAgentId);
  // Exercise the real child toolbar and its send/mic closures. Other children
  // remain shallow so that transcript callbacks can be inspected separately.
  const jsx = (type, props) =>
    type && type === deps["./composer-bar"]?.ComposerBar ? type(props) : { type, props };
  const noop = () => {};
  const deps = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      memo: (f) => f,
      useSyncExternalStore: (_, get) => get(),
      useState: (x) => [x === false && menu ? true : x, noop],
      useMemo: (f) => f(),
      useRef: (current) => ({ current }),
      useEffect: noop,
      useLayoutEffect: (effect) => effect(),
    },
    "react-native": { Platform: { OS: platform }, TextInput: "input", Text: "text", View: "view", Pressable: "pressable" },
    "@getpaseo/plugin/client": {
      useRpc: (rpc) => async (data) => {
        calls.push(data);
        if (handler) return handler(rpc, data);
        assert.equal(rpc, contracts.sendMessageRpc);
        return { messageId: data.clientMessageId };
      },
    },
    "@getpaseo/plugin/client/ui": {
      useToast: () => ({ error: (t) => notices.push(t), show: (t) => notices.push(t) }),
    },
    "../shared/contracts": contracts,
    "../shared/intent": intent,
    "./state": state,
    "./dictation": {
      useCoreDictation: () => ({ supported: false, active: false, busy: false, cancel: noop }),
    },
    "../shared/attachments": awaitableAttachments,
    "./web": { composerKeyPress: (fn) => fn, canAttach: () => platform === "web", pickFile: () => false },
    "./controls": { ActionButton: "button" },
    "./chat-motion": { useReducedMotion: () => true },
  };
  const compile = (name) => {
    const result = {};
    const code = ts.transpileModule(source("client/" + name + ".tsx"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    new Function("exports", "require", code)(result, (id) => deps[id] || {});
    return result;
  };
  deps["./composer-bar"] = compile("composer-bar");
  const exports = compile("conversation");
  const tree = () =>
    flatten(
      exports.Conversation({
        snapshot,
        theme: { colors: { surface1: dark ? "black" : "white" } },
        hidden: false,
        disabled: false,
        compact,
      }),
    );
  const input = () => {
    const x = tree().find((x) => x.type === "input").props;
    x.ref.current = { focus: () => focus++ };
    return x;
  };
  const press = (label) => {
    const target = tree().find((x) =>
      (x.type === "button" && x.props.label === label) ||
      (x.type === "pressable" && x.props.accessibilityRole === "button" && x.props.accessibilityLabel === label));
    assert.ok(target, "missing control: " + label);
    return target.props.onPress();
  };
  const send = () => press("发送");
  const renderMessage = (local, retry) => {
    const component = {};
    new Function(
      "exports",
      "require",
      ts.transpileModule(source("client/message.tsx"), {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
    )(component, (id) => deps[id] || {});
    return flatten(component.Message({ message: local.message, theme: { colors: {} }, local, retry }));
  };
  return { calls, store, snapshot, input, send, press, notices, focused: () => focus, tree, renderMessage };
}
test("RC2 no host composer, layout observer, hidden fallback, or send switch", () => {
  for (const file of [
    "client/conversation.tsx",
    "client/scope-composer-item.tsx",
    "client/web.ts",
    "client/settings-screen.tsx",
    "index.server.ts",
    "client/native-command.ts",
  ]) {
    assert.doesNotMatch(
      source(file),
      /\b(?:useComposers|AgentChat|parallelInput|inputMode|observeComposer|nativeComposerRpc|focusEmbeddedComposer)\b|\.messages\.send\(/,
      file,
    );
  }
});
for (const [platform, compact, dark] of [
  ["web", false, false],
  ["ios", true, true],
  ["android", true, false],
])
  test(
    "RC2 actual RN input " + platform + " clears synchronously, retains focus and freezes requests",
    () => {
      const ui = mount(platform, compact, dark);
      const x = ui.input();
      assert.equal(x.multiline, true);
      const texts = ["hi", "你好", "糯米好", "复制\n粘贴", "5", "6", "7", "8", "9", "10"];
      for (const text of texts) {
        x.onChangeText(text);
        x.onKeyPress();
        assert.equal(ui.store.get().draft, "");
      }
      assert.equal(ui.focused(), 10);
      assert.equal(new Set(ui.calls.map((c) => c.clientMessageId)).size, 10);
      assert.deepEqual(
        ui.calls.map((c) => c.text),
        texts,
      );
      ui.store.set({
        draft: "下一条",
        quote: { replyToMessageId: "a", quotedText: "snapshot", quotedRole: "bot" },
      });
      ui.send();
      assert.equal(ui.calls[10].replyToMessageId, "a");
      assert.equal(ui.calls[10].provider, "codex/first");
      ui.store.set({ draft: "a".repeat(32001) });
      ui.send();
      assert.equal(ui.calls.length, 11);
      assert.equal(ui.store.get().draft.length, 32001);
      ui.snapshot.historyReadOnly = true;
      ui.store.set({ draft: "保留" });
      ui.send();
      assert.equal(ui.store.get().draft, "保留");
    },
  );
test("RC2 UI tools are explicit and consumed on exactly one send", () => {
  const ui = mount("web", false, false, true);
  ui.snapshot.projectMode = "auto";
  ui.snapshot.hosts = [{ serverId: "test", status: "online" }];
  ui.snapshot.projects = [{ serverId: "test", projectId: "x", rootPath: "/sample" }];
  ui.store.set({ target: { serverId: "test", projectId: "x", rootPath: "/sample", label: "X" } });
  for (const [label, tool] of [
    ["保存项目约定", "corebot_save_memory"],
    ["执行项目任务", "corebot_dispatch_worker"],
    ["分步计划", "corebot_orchestrate_plan"],
  ]) {
    ui.store.set({ draft: "明确操作" });
    ui.press(label);
    assert.equal(ui.store.get().draft, "明确操作");
    ui.send();
    assert.equal(ui.calls.at(-1).tool, tool);
    ui.store.set({ draft: "普通消息" });
    ui.send();
    assert.equal(ui.calls.at(-1).tool, undefined);
  }
});
test("RC2 no project write still permits personal memory, review drafts are preserved before submission", () => {
  const ui = mount("web", true, true, true);
  ui.store.set({ forbidWrites: true, draft: "先给结论" });
  ui.press("保存共同记忆");
  ui.send();
  assert.equal(ui.calls[0]?.tool, "corebot_save_memory");
  ui.snapshot.hosts = [{ serverId: "test", status: "online" }];
  ui.snapshot.projects = [{ serverId: "test", projectId: "x", rootPath: "/sample" }];
  ui.store.set({
    forbidWrites: false,
    target: { serverId: "test", projectId: "x", rootPath: "/sample", label: "X" },
    draft: "仅分析此项目，禁止修改",
  });
  ui.send();
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.store.get().draft, "仅分析此项目，禁止修改");
  assert.match(ui.notices.at(-1), /只读/);
  assert.throws(() => ui.press("顾问"));
});
test("RC2 memory lookup stays reachable, private revisions are never displayed", () => {
  const ui = mount("web", true, false, true);
  ui.store.set({ draft: "保留草稿", forbidWrites: true });
  ui.press("查询、更正或遗忘记忆");
  assert.equal(ui.store.get().draft, "保留草稿");
  const code = source("client/memory-actions.tsx");
  assert.doesNotMatch(code, /版本|同步|revision\?*\.slice/);
  assert.match(code, /revision: record.revision|revision:record.revision/);
  assert.match(code, /确认更正/);
  assert.match(code, /确认遗忘/);
});

test("RC2.1 explicit peer-only model applies just to the unsent bubble, same ID even after ACK loss", async () => {
  const s = state.conversationState("here", randomUUID());
  s.set({
    draft: "执行任务",
    target: { label: "target", serverId: "there", projectId: "proj" },
    provider: "codex/here",
  });
  const item = state.takeSubmission(s, false, undefined, { provider: "codex/here", mode: "auto" });
  const id = item.message.id;
  const response = {
    kind: "remote-model",
    clientMessageId: id,
    serverId: "there",
    provider: item.provider,
    models: ["codex/there"],
  };
  s.set({ draft: "下一条", target: state.auto });
  await state.deliver(s, item, async () => response);
  const blocked = s.get().outbox[0];
  assert.deepEqual(blocked.models, response.models);
  assert.match(blocked.error, /未派发/);
  assert.equal(blocked.message.text, "执行任务");
  let sends = 0;
  const choose = (model) =>
    state.deliver(
      s,
      blocked,
      async () => {
        sends++;
        throw Error("ACK lost");
      },
      model,
    );
  await Promise.all([choose("codex/not-listed"), choose("codex/there"), choose("codex/there")]);
  assert.equal(sends, 1);
  const uncertain = s.get().outbox[0];
  assert.equal(uncertain.provider, "codex/there");
  assert.equal(uncertain.models, undefined);
  assert.equal(uncertain.target.serverId, "there");
  assert.equal(uncertain.message.id, id);
  await state.deliver(s, uncertain, async () => ({ messageId: id }));
  assert.equal(s.get().outbox[0].status, "accepted");
  assert.equal(s.get().provider, "codex/here");
  assert.equal(s.get().draft, "下一条");
});

test("RC2.1 confirm dictation independently, retain drafts on unsupported platforms or scoped sends", () => {
  const ui = mount("ios", true, true);
  ui.store.set({ draft: "保留" });
  ui.press("使用系统键盘听写");
  ui.input().onChangeText("口述草稿");
  ui.press("取消听写");
  assert.equal(ui.store.get().draft, "保留");
  ui.press("使用系统键盘听写");
  ui.input().onChangeText("可编辑口述");
  ui.input().onKeyPress?.();
  ui.send();
  assert.equal(ui.calls.length, 0);
  ui.press("确认写入草稿");
  assert.equal(ui.store.get().draft, "可编辑口述");
  assert.equal(ui.calls.length, 0);
  const pick = ui.tree().find((node) => node.type === "pressable" &&
    node.props.accessibilityRole === "button" && node.props.accessibilityLabel?.includes("附件"));
  assert.equal(pick.props.disabled, true);
  assert.match(pick.props.accessibilityLabel, /仅支持.*桌面|不支持|不可用/);
  // A stale press from before the capability change must still fail visibly.
  pick.props.onPress();
  assert.match(ui.notices.at(-1), /不支持|不可用/);
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.store.get().draft, "可编辑口述");
  ui.send();
  ui.send();
  assert.equal(ui.calls.length, 1);
  const web = mount("web", false, false);
  web.snapshot.hosts = [{ serverId: "peer", status: "online" }];
  const attachment = { kind: "text", text: "private data" };
  for (const extra of [
    { target: { serverId: "peer", label: "peer" } },
    { tool: "corebot_save_memory" },
    { quote: { replyToMessageId: "x" } },
    { target: { serverId: "test", projectId: "p", label: "p" } },
  ]) {
    web.store.set({
      draft: "执行脚本",
      target: state.auto,
      quote: undefined,
      tool: undefined,
      attachment,
      ...extra,
    });
    web.send();
    assert.equal(web.calls.length, 0);
    assert.equal(web.store.get().draft, "执行脚本");
    assert.equal(web.store.get().attachment, attachment);
  }
  web.press("移除附件");
  assert.equal(web.store.get().attachment, undefined);
});

test("RC2.1 private ACK loss uses only a read by original ID and unknown drafts are recoverable", async () => {
  const ui = mount("web", true, false),
    s = ui.store;
  const attachment = { kind: "text", text: "small" };
  const calls = [];
  const ask = async (input) => {
    calls.push(input);
    throw Error("connection lost");
  };
  s.set({ draft: "本机问题", attachment });
  await state.privateSend(s, "test", ui.snapshot.botAgentId, "codex/first", ask);
  const id = calls[0].clientMessageId;
  await state.privateSend(s, "test", ui.snapshot.botAgentId, "codex/first", ask, id);
  assert.deepEqual(
    calls.map((c) => c.op),
    ["submit", "read"],
  );
  assert.equal(calls[1].clientMessageId, id);
  assert.ok(!("attachment" in calls[1]) && !("text" in calls[1]));
  s.set({ draft: "新内容" });
  ui.press("取回草稿（上次可能已发送）");
  assert.equal(s.get().draft, "新内容");
  s.set({ draft: "" });
  ui.press("取回草稿（上次可能已发送）");
  assert.equal(s.get().draft, "本机问题");
  assert.equal(s.get().attachment, attachment);
  ui.send();
  assert.equal(ui.calls.length, 0);
  assert.equal(calls.length, 2);
  s.set({ reading: true });
  ui.press("使用系统键盘听写");
  assert.equal(s.get().dictation, undefined);
});

test("RC2.1 attachment refusal restores the real composer draft, never invokes ordinary send", async () => {
  const ui = mount("web", false, true, false, (rpc, data) => {
    assert.equal(rpc, awaitableAttachments.privateQuestionRpc);
    return { clientMessageId: data.clientMessageId, status: "rejected", error: "模型暂不可用" };
  });
  const attachment = { kind: "text", text: "small" };
  ui.store.set({ draft: "附件问题", attachment });
  ui.send();
  ui.send();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].op, "submit");
  assert.equal(ui.store.get().outbox.length, 0);
  ui.press("取回草稿");
  assert.equal(ui.store.get().draft, "附件问题");
  assert.equal(ui.store.get().attachment, attachment);
});
test("RC2.1 remote model action from the rendered bubble keeps frozen destination and original key", async () => {
  const ui = mount("web", false, false, false, (rpc, data) => {
    assert.equal(rpc, contracts.sendMessageRpc);
    return data.provider === "codex/first"
      ? {
          kind: "remote-model",
          clientMessageId: data.clientMessageId,
          serverId: "peer",
          provider: data.provider,
          models: ["codex/remote-only"],
        }
      : { messageId: data.clientMessageId };
  });
  ui.snapshot.hosts = [{ serverId: "peer", status: "online" }];
  ui.snapshot.projects = [{ serverId: "peer", projectId: "p", rootPath: "/original" }];
  ui.store.set({
    draft: "运行脚本",
    target: { serverId: "peer", projectId: "p", rootPath: "/original", label: "host P" },
  });
  ui.send();
  await new Promise((resolve) => setImmediate(resolve));
  ui.store.set({ draft: "下一条", target: state.auto });
  const local = ui.store.get().outbox[0];
  const retry = ui.tree().find((x) => x.props.retry).props.retry;
  const controls = ui.renderMessage(local, (model) => retry(local, model)).filter((x) => x.type === "button");
  const action = controls.find((b) => b.props.label === "用 codex/remote-only 发送原文");
  assert.ok(action);
  assert.ok(!controls.some((b) => b.props.label === "重试"));
  action.props.onPress();
  action.props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.calls.length, 2);
  assert.deepEqual(ui.calls[1], { ...ui.calls[0], provider: "codex/remote-only" });
  assert.equal(ui.store.get().outbox[0].status, "accepted");
  assert.equal(ui.store.get().draft, "下一条");
});

for (const [from, to] of [
  ["A", "B"],
  ["B", "A"],
]) {
  test(
    "UX04 visible quote conflict " + from + " to " + to + " preserves draft, same target sends once",
    async () => {
      const ui = mount("web", false, false);
      ui.snapshot.hosts = [{ serverId: "test", status: "online" }];
      ui.snapshot.projects = [from, to].map((projectId) => ({
        serverId: "test",
        projectId,
        rootPath: "/" + projectId,
      }));
      const project = (projectId) => ({
        serverId: "test",
        projectId,
        rootPath: "/" + projectId,
        label: "same",
      });
      const original = {
        id: "source",
        role: "user",
        text: "项目任务",
        projectId: from,
        targetServerId: "test",
        jobId: "job",
        taskId: "task_job",
      };
      ui.snapshot.messages = [original];
      const draft = "  只补充原来的任务\n第二行  ",
        quote = state.quoteOf(original);
      ui.store.set({ draft, quote, target: project(to) });
      ui.send();
      assert.equal(ui.calls.length, 0);
      assert.equal(ui.store.get().draft, draft);
      assert.deepEqual(ui.store.get().quote, quote);
      assert.deepEqual(ui.store.get().target, project(to));
      assert.match(ui.notices.at(-1), /回.*原项目/);
      ui.store.set({ target: project(from) });
      assert.equal(ui.calls.length, 0);
      ui.send();
      ui.send();
      assert.equal(ui.calls.length, 1);
      assert.equal(ui.calls[0].replyToMessageId, original.id);
      assert.equal(ui.calls[0].projectId, from);
    },
  );
}
for (const newer of [true, false])
  test("UX04 wrapped RPC project refusal, newer draft " + newer, async () => {
    const gate = Promise.withResolvers();
    const ui = mount("web", false, false, false, () => gate.promise);
    const quote = { replyToMessageId: "older-page", quotedText: "原始任务", quotedRole: "user" };
    const draft = "   补充原文\n  ";
    ui.store.set({ quote, draft });
    ui.send();
    assert.equal(ui.calls.length, 1);
    if (newer) ui.store.set({ draft: "下一条" });
    gate.reject(
      Error(
        "Request failed: 引用和当前项目不一致，请确认目标 requestType=plugin.rpc.invoke.request code=handler_error",
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const current = ui.store.get();
    assert.doesNotMatch(
      JSON.stringify([current.outbox, ui.notices]),
      /handler_error|requestType|Request failed/,
    );
    if (newer) {
      assert.equal(current.draft, "下一条");
      const old = current.outbox[0];
      assert.match(old.error, /回.*原项目/);
      const retry = ui.tree().find((x) => x.props.retry).props.retry;
      const btn = ui.renderMessage(old, () => retry(old)).find((x) => x.props.label === "取回原文");
      assert.ok(btn);
      btn.props.onPress();
      assert.equal(ui.store.get().draft, "下一条");
      ui.store.set({ draft: "" });
      btn.props.onPress();
    } else assert.match(ui.notices.at(-1), /回.*原项目/);
    assert.equal(ui.store.get().draft, draft);
    assert.deepEqual(ui.store.get().quote, quote);
    assert.equal(ui.store.get().outbox.length, 0);
    assert.equal(ui.calls.length, 1);
  });
test("UX04 unrelated quoted RPC failure stays uncertain and never reflects protocol strings", async () => {
  const ui = mount("web", false, false, false, () => {
    throw Error("Request failed: opaque requestType=plugin.rpc.invoke.request code=handler_error");
  });
  ui.store.set({
    draft: "补充",
    quote: { replyToMessageId: "other", quotedText: "old", quotedRole: "user" },
  });
  ui.send();
  await new Promise((resolve) => setImmediate(resolve));
  const old = ui.store.get().outbox[0];
  assert.equal(old.status, "failed");
  assert.doesNotMatch(old.error, /opaque|handler_error|requestType|原项目|未派发/);
  assert.equal(ui.calls.length, 1);
});
