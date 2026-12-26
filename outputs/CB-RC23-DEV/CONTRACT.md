# RC2.3 输入框对接约定

本轮接线接口，供 UI、请求和 CLI 适配并行开发。验证状态另见 docs/RC2.3.md。

## UI 调用

- 从 `shared/contracts.ts` 导入类型 `ComposerOptions`。三个字段均可省略，类型为 `{ thinkingOptionId?: string, fastMode?: boolean, includeContext?: boolean }`。无自定义值时省略 composer。勿发送空字符串、null、全量默认值或任何权限字段。
- `client/state.ts` 导出 `selectChatModel(s, provider?)`，返回 `ProviderOption | undefined`。有显式选择时只认该 ID，有效本机 Codex 主模型优先，否则用本机可选 Codex 默认或首项。显式选择失效须提示重选，不改主会话。切模型时重置不兼容项并提示。
- 会话 store 用 `store.set({composer: {...current.composer, ...patch}})`。草稿、Outgoing、PrivateCard 均含可选 composer。`takeSubmission(store, false, undefined, {provider, mode, composer: latest.composer})` 会复制冻结，省略时取当前 store。首次发送和重试的 `sendMessageRpc` **均传 composer: o.composer**，不得读最新草稿。外部命令不继承草稿。
- `privateSend(store, hostId, agentId, provider, rpc, lookupId?)` 原签名不变，自动取 store.composer。取回卡片时恢复 card.composer；read 只查 ID，不带附件或 composer。
- `MonitorSnapshot.projectBlockedReason?: string` 仅用于提示新项目执行与计划受限。不要据此禁用普通发送、记忆、引用控制。保留项目 mode 及 forbidWrites，禁止提升权限。服务端在入箱前判定真实路由，拒绝返回 `{kind:"not-dispatched",clientMessageId,reason}`。deliver 自动安全恢复原文，已有新草稿时留在失败气泡，复用 projectConflict、recoverQuote 的“取回原文”，提示请用 o.error，勿一律提示引用冲突。未知回执不自动重发。

## 能力、默认与边界

- `ProviderOption` 增加可选 `thinkingOptions?: {id:string,label:string}[]`、`defaultThinkingOptionId?: string`、`fastModeSupported?: boolean`、`contextWindowMaxTokens?: number`。仅展示模型目录支持的思考档，默认不发覆盖项。仅 fastModeSupported === true 时允许显式开或关，缺能力就禁用并说明；绝不从型号猜测。CLI 适配接收 `ChatInput.composer?: ComposerOptions`，显式值须实际生效或在向模型发问前明确拒绝。
- 普通问答默认带可选上下文，false 只保留已核实的显式引用。**私密附件固定关闭历史与记忆**，UI 禁用并显示关闭，privateSend 自动固定 false，后端拒绝直接要求 true 的私密提交。附件及问题不写入共享历史。CLI 不自行加载其它上下文。
- SDK 0.22.4 的 PluginComposer.context 是入口位置。仅对同主会话、同模型最近完成的普通问答使用 MonitorSnapshot.lastChatUsage，来自 CLI 匹配轮次的 last.totalTokens 和 modelContextWindow。私密附件、取消与失败不记录，成功缺失数据清空。没有有效数据只显示目录窗口上限或暂无数据。“附带历史与记忆”独立控制。
- Q12 的普通明确拒绝只在模型、选择和草稿均未另改时自动恢复。手动取回恢复发送时模型及选项，模型失效提示重选。权限、项目不变，不自动重发。
- 本机新建独立项目 Worker 支持目录确认的思考档及可验证的加速，不修改主会话。项目不使用问答历史开关。跨机新任务、计划、绑定补充和其他工具不支持自定义选项；有非空定制时提示恢复默认，后端会在入箱前明确拒绝不支持的组合。状态和停止不生成模型请求，不因选项被阻断。选中远端项目的普通提问仍由本机回答。
