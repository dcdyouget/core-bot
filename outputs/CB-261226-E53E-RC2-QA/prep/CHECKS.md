# 可执行检查与取证数据约定

从本批输出目录执行。所有 Python 命令使用 -B，工具仅需标准库。统一保存带时区的 ISO 时间。命令行自检记录在 [checked-tools.json](../evidence/prep/checked-tools.json)，全部为准备工具自身的检查。

|命令|用途与边界|
|---|---|
|`python3 -B tools/selftest.py`|准备期只读自检，含历史封存核对、矩阵、三轮/十轮、并行和重发反例。未签收包时才运行此版。|
|`python3 -B tools/review-rc1.py`|仅复核历史封存，输出脱敏 JSON，不读取产品开发树。|
|`node tools/lab.mjs M status`|同一批次 HOME 的登录状态，未登录退出 1。交互登录仅由测试账号持有人进行。|
|`python3 -B tools/preflight.py`|仅 M 本批四个未注册项目的准备脚本自检。每次写新 CHECK_ 事件，不生成产品结果。|
|`python3 -B tools/verify-candidate.py`|只有统筹核包后才允许准备签收文件，程序核对唯一 ZIP 的摘要和文件索引，不安装。|
|`python3 -B tools/check-evidence.py X02-02/try01`|示例参数。只针对签收后的本批真实样本，缺证或不符退出 2，结构核对完成仍需人工判断。|

`build-matrix.py` 是首次生成脚本。已使用独占写入，不要在有表的目录重复生成。核包后另存差异及正式结果。预检不需要登录、打开产品或调用模型。

## 证据目录

每次真机操作建 `evidence/real/<记录>/<attempt>/`，不使用符号链接。`index.json` 含 rid、attempt、mode 为 real、scope 与矩阵完全相同、build、zipSha256、operator、observedAt、loadedPathVerified 和 files。files 为按下表键名索引的对象，每个值含相对路径 path 和小写 sha256。保留只含合成内容的原始来源及脱敏过程，给出定位到日志、收件事件与 UI 帧的索引。工具消费脱敏后的结构化数据，不从历史或自述生成真机证据。

|键|内容|
|---|---|
|ui|裁剪脱敏的 PNG、JPEG、MOV、MP4 或 WebM，覆盖必要点击、目标、引用、实际可见终态和重开。|
|runtime|本批运行态、实际加载路径和指纹、执行身份、项目、授权快照及同环境宿主预检。|
|transport|连接与队列证据。方向检查还需 thirdOffline 为真，otherStarts 为 0。附各实际端和离线区间、撤销和恢复时间。|
|requests|按用户提交顺序的 JSON 数组。每项有 windowId、originServerId、executorServerId、clientMessageId、messageId、inboxId、turnId、model、submittedAt、firstFinalAt、replyTo、finalId、outputSha256、composer 为 custom 和 nativeEnqueues。replyTo 为最终回复所指原消息。问候保留原样 prompt，十连发另核 challengeMatched 与各自短码。|
|models|只计正式完成的模型出站，每项 kind 为 model_completed、messageId、turnId、model、executorServerId 和 outputSha256。流式片段独立保存。规范化正文摘要须保留原文与摘要算法对照，转述与截断不能静默归一。|
|inbox|每条为实际持久收件实体的 clientMessageId、messageId、inboxId。网络重试、重连收到同一实体、以及首次落地分别保留。|
|visible|每端完成 settled 及重开 reopened 两阶段可见终答逐条记录 phase、viewer、replyTo、finalId、outputSha256。交付检查另带 originServerId、taskId、runId。不得先去重或仅过滤期望终答。|
|script|执行端 `.qa-events/*.jsonl` 中本样本所有调用的实际事件，按 invocation 内顺序汇成 JSON 数组。保留原文件并核完整覆盖。CHECK_ 属准备，不导入真实记录。|
|receipt|D01–D04 的 originServerId、taskId、runId、publisher、acknowledged。离线两组另带 offlineAfterStartBeforeEnd、originRestarts、publishedWhileOffline 及可追溯时间原件。|
|state|I01 的 uiSuccess、executionSuccess、completeCoverage、auth401、cutShort。证据不全不能声称未执行，必须复核操作录像和停止事件。|

项目请求另带 taskId、runId、workerId、projectId、marker、invocation、hostHash、dirHash、device 和真实 Worker 轮次 workerStartAt、workerEndAt。脚本输出的 invocation、目录摘要、设备随机码摘要与任务回执逐项对应。X05 第四项用 quote 关联第一条并查 submittedWhileFirstActive。X04 顺序为长问、短问、项目，第三项 startObservedAt 用发起端同一时钟。X06、P07 自动检查覆盖同机同目录两次成功写的互斥分支，取消或启动前拒绝另按矩阵观察，不能拿空区间推断互斥。

工具覆盖 X02–X07、X15、S02、S03、T02、P07、D01–D04 和 I01 的部分必要条件。多种模型事件、重新渲染或数据结构与上述规范不匹配时，保持证据不足，查清真实映射再复核。实际模型可用性、工具调用是否真实、UI 内容完整性、DOM 调用路径、凭证隔离、权限和文件分发须人工交叉验证。其余行按各自矩阵证据逐项判定。

其他渠道分别存入 `evidence/api`、`evidence/simulation`、`evidence/copy`、`evidence/automation`、`evidence/review`。共存仅另建 `evidence/coexistence`。准备证据留在 `evidence/prep`，严禁抵扣产品执行条数。
