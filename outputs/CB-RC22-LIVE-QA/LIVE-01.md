# LIVE-01　P0　已登录的日常 CLI 无法完成普通问答

适用 CB-261226-E53E-RC2.2-d251c03346c7，三台日常 Paseo。W、A 使用 Codex 0.179.0，M 使用 0.177.1。

## 复现

保持已有登录及默认配置。按本机可选 Codex 模型向 Core Bot 普通 send-message 入口提交带本批标记的 hi、你好、糯米好和简单加法，各用独立请求键。独立诊断使用随包 server/restricted-chat.ts 的相同受限参数，只核握手阶段与数量，无模型轮次，不输出账户或配置。

## 结果与证据

预期为三条独立的真实计算结果，各自关联原消息。三端分别受理三条，每条只收到一条「无法核验本机 Codex 的只读隔离或工具限制」错误。9 条均无有效答案。临时附件问答单独复现相同提示。M 第一轮驱动校验过严，未发送。后续从本机可选目录显式传模型完成验证，未修改用户主会话。

独立对照中三端 account/read 均有登录，未刷新令牌。第一次 mcpServerStatus/list 报 W 1、M 9、A 2 项，均不符合随包空列表校验，未进入 thread/start。这是与插件提示一致的可复现条件。未观察到线程创建，不推定用户指令是否另有影响。没有证据表明用户未登录或安全拒绝本身有误。

原始收件见 evidence 下 W-normal.json、M-normal.json、A-normal.json。只读对照见 W-handshake.json、M-handshake.json、A-handshake.json。包内依据为 server/restricted-chat.ts 的 noServers 定义、进程启动参数和两次 mcpServerStatus/list 校验。

## 接收与关闭条件

建议由受限 CLI 适配器与主聊天错误提示模块接收。通过官方支持的隔离方式兼容三台现有登录与配置，保留工具禁用和非空拒绝策略。无需用户更改个人配置。能隔离时核验三问及长短交错均有各自唯一真实答案。不能隔离时准确定位失败阶段，不给出误导性登录建议，不将拒绝认作业务成功。
