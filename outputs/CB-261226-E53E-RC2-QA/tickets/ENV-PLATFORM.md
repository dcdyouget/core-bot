# ENV-PLATFORM　P1　跨平台补充回归异常

未测与阻塞 · 待补条件　CB-261226-E53E-RC2-f1723382de3e · 按关联记录逐设备。宿主 Paseo 0.22.4。W 和 A 为 Codex 0.179.0，M 为 0.177.1。仅本批隔离目录和合成输入，沿用受限权限。时间、消息、任务、执行端与轮次按下列证据和执行编号查找。未执行的环节无事件编号。

## 复现与影响

新隔离副本运行 tests/v3-inbox.test.mjs，W 另跑 tests/qa2-pause-write.test.mjs。

预期为满足逐行标准，具备可复核的分支证据。

实际为W 目录链接 EPERM、权限断言 0666 对 0600，A Git 2.39.5 不识别 --orphan，复跑仍现。不能据此推论 Windows ACL 暴露。　8 条关联记录，含参考项。对应分支无法确认，未归为产品失败。

## 交给开发及复测

建议由 平台与自动化 处理。依照解除条件补测，勿混用凭据、放权或改变日常环境。

验收条件为使用获准的目录联接对照，核 Windows 实际 ACL 与兼容 Git。逐平台重跑，保留首败，禁止放权。　 同方向、反向、相邻失败分支及全套回归均保留前后两套证据。修复版本待核准，未在本轮加载其他版本。

## 证据

- [run/checks/copies.tsv](../run/checks/copies.tsv)
- [run/logs/W-sim4.json](../run/logs/W-sim4.json)
- [run/logs/A-sim4.json](../run/logs/A-sim4.json)

用例 P08 Q06 Z02 XA09。执行编号 P08-01 P08-02 P08-03 Q06-01 Z02-12 Z02-20 XA09-01 XA09-03。
