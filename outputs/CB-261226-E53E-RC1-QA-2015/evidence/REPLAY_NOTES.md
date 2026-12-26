# 证据读取说明

所有路径相对本包。records 每个编号一个 JSON，paths 列实际证据，testIds 指向本包 automation/tests.tsv 编号。title-map.tsv 仅作旧标题到 RC1 本次执行的映射。表内时间为北京时间，原始 ISO 尾缀 Z 表示 UTC，W 与 macOS 系统钟存在约十秒差，不直接相减。

- gate 保存真实用户目录范围、安装、运行、隔离和取样。closeout 是独立进程撤权、退出和日常进程不变的复核。初始空根备份仅保留在本地隔离目录。三机临时账户目录已移除。

- ui 保存真实客户端画面和同时的辅助功能文本，可能是截断片段。直接标识位置使用实色遮挡，姓名、用户目录和主机名用代号。截图有局部不可读时与相同编号文本和 API 交叉核对。没有补画或合成界面。

- api 保存真实宿主调用和 Worker 事件。links 保存三机网络、每方向和文件通道快照。D 系列同名两份文件都含本端发出和反向收取的内容。按来源的 sent.messageId 与执行端 task.message 关联，不能按文件排序或最近会话猜测。

- cli 保存真实独立 CLI 读写，不能代替 Worker。simulation 为桩与故障回放。copy 为物理系统上独立文件副本，W 为 Windows，A 为 Air，根级日志来自 mini。automation 单列干净源码，method 是去标识的 QA 操作脚本摘存，不含测试组密钥，不可直接在日常环境重放。

## 首次异常与复跑

- gate 的 cyclesgroup、restart、cycleshealthy 和 ui/M01-first.jpg 保留端口与初始连接异常。诊断与重载发生在同一窗口的失败见 method/diagnostic-first.log，稳定后再取 api 下 diagnose。

- automation/run.tsv、files/v3-inbox.log、hang.txt、v3.log 与 retest.tsv 保留首败和重复实验。ENOTEMPTY 后只取原始日志指出的五个目录做关闭检查，记录在 closeout/automation.json。

- replays.tsv 记录 本批独立回放启动和退出，混合文件按用例子项判读。simulation/cases01 的 P03 清理与 C05 断言分别对照 p03-drain 和 cases01b。cases03 原前提与 cases03b 的空闲和级联验证并存。cases04 与 t04c 比较预设限制。cases07、api 与对应 -sim 的安全边界不同。quota 的最后两项在未恢复前取数，按 cadence 中 afterRestore 可见集合判定。

- copy 下的 disk01 早期样例含依赖及断言不适配，disk02、identity 和 disk03、disk04 保留独立复核。Windows 的 H06-retest、M07-retest、F03-targeted 单列修正前提。recovery2 补充 q08，用新任务 ID 查 createDelta，旧会话权限不用于得出摘要新任务提权结论。
