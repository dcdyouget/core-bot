# RC2-UR01a　P0　文件和图片无法在自定义输入提交

未达要求 · 已交开发，待新包复测　CB-261226-E53E-RC2-f1723382de3e · W/M/A Web，另有 M 回环。宿主 Paseo 0.22.4。W 和 A 为 Codex 0.179.0，M 为 0.177.1。仅本批隔离目录和合成输入，沿用受限权限。时间、消息、任务、执行端与轮次按下列证据和执行编号查找。未执行的环节无事件编号。

## 复现与影响

主输入写合成草稿，点击回形针，尝试选择 TXT、PNG 和 JPEG。

预期为有预览、移除和提交，正确回读并能取消和重试。

实际为回形针只有说明，无上传入口。合成粘贴受阻。未实发文件。　三机均见说明，M 回环复现。非文本主流程缺失。

## 交给开发及复测

建议由 client/conversation、宿主 SDK 处理。先明确本机临时附件边界，禁止路径、原始正文或文件跨机传播。

验收条件为TXT、PNG、JPEG 单发及图文各可预览、撤销和正确回读随机码。失败与重试不重发，无授权外附件残留。　旧范围的跨机展示和手机需单独复测。 同方向、反向、相邻失败分支及全套回归均保留前后两套证据。修复版本待核准，未在本轮加载其他版本。

## 证据

- [run/logs/W-cmdtest.json](../run/logs/W-cmdtest.json)
- [run/logs/M-cmdtest.json](../run/logs/M-cmdtest.json)
- [run/logs/A-cmdtest.json](../run/logs/A-cmdtest.json)
- [run/synthetic/desktop1/attachment.jpg](../run/synthetic/desktop1/attachment.jpg)

用例 N01 N02 X10。执行编号 N01-01 N01-02 N01-03 N02-01 N02-02 N02-03 X10-01 X10-02 X10-03。
