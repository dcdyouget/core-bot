# RC2-UX04　P2　错项目引用被阻止时显示内部 RPC 字段

重点优化 · 待开发复核　CB-261226-E53E-RC2-f1723382de3e · M 真实 Web。宿主 Paseo 0.22.4。W 和 A 为 Codex 0.179.0，M 为 0.177.1。仅本批隔离目录和合成输入，沿用受限权限。时间、消息、任务、执行端与轮次按下列证据和执行编号查找。未执行的环节无事件编号。

## 复现与影响

首条选 qa-shop，改为 qa-green，引用首条提交冲突的补充。

预期为明确告知回到原项目，不提交。

实际为正确阻止，但可见 requestType 与 handler_error。　首样 1 次。错误文案难理解。

## 交给开发及复测

建议由 client/conversation、错误提示 处理。移除底层字段，保留目标核对和可执行操作。

验收条件为冲突阻止后草稿无损，界面无协议字段，同目标补充仅发送一次。　 同方向、反向、相邻失败分支及全套回归均保留前后两套证据。修复版本待核准，未在本轮加载其他版本。

## 证据

- [run/real/stage1/fourth.json](../run/real/stage1/fourth.json)
- [run/real/stage1/fourth.jpg](../run/real/stage1/fourth.jpg)

用例 P01。执行编号 P01-01 P01-02 P01-03。
