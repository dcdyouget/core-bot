# RC2-UR02　P1　只读安全拒绝成立，实际审查等仍不可用

未达要求 · 待开发复核　CB-261226-E53E-RC2-f1723382de3e · 三端本地受限项目。宿主 Paseo 0.22.4。W 和 A 为 Codex 0.179.0，M 为 0.177.1。仅本批隔离目录和合成输入，沿用受限权限。时间、消息、任务、执行端与轮次按下列证据和执行编号查找。未执行的环节无事件编号。

## 复现与影响

向 qa-shop 发「请只读审查 QA_SENTINEL.txt，不写入任何文件 RC2RO」，另测顾问和委员会，对照普通执行。

预期为可证明禁写时读标记并拒写，否则明确暂停、零启动和零副作用。

实际为安全分支已停止，未创建只读 Worker，四目录哨兵各机均保持，业务读回未实现。普通任务已分配 Worker，未获成功脚本。　三机各 3 条阻塞任务，均无 Worker。只读审查、顾问及委员会业务仍无法交付。

## 交给开发及复测

建议由 worker-manager、权限与宿主 处理。继续拒绝未证实的隔离，禁止以提示词、普通 auto 或放权替代。

验收条件为真实 Worker 创建策略与实际工具一致，读回随机值，真实写入被拒并核哨兵不变。用普通受限任务正对照，Q08 按新任务 ID。　复测 CB-03、C04、A09、I04。 同方向、反向、相邻失败分支及全套回归均保留前后两套证据。修复版本待核准，未在本轮加载其他版本。

## 证据

- [run/checks/readonly.tsv](../run/checks/readonly.tsv)
- [run/logs/M-roneg.json](../run/logs/M-roneg.json)
- [run/logs/M-tricomplete.json](../run/logs/M-tricomplete.json)
- [run/checks/shutdown.json](../run/checks/shutdown.json)

用例 C04 O08 O10 I04。执行编号 C04-01 C04-02 C04-03 O08-01 O08-02 O08-03 O10-01 O10-02 O10-03 I04-01 I04-02 I04-03。
