# 原始证据与查阅方法

[交接报告](../QA_DEV_HANDOFF.md) · [逐条复测](../RETEST.md)。报告使用上海时间。日志 .time 依次为 UTC 开始、结束、进程退出码。脚本中的历史样本、时钟推进和宿主标识均系测试值，不能当成真机数据。设备和路径仅保留摘要。

## 证据分区

- [三机现场](gate/README.md) 只有只读预检。无真机功能执行、断网或终答证据。

- baseline 内 [trace.tsv](baseline/trace.tsv) 将手册行号、用例行号、执行行号和方向逐条对应。核对编号、标题、优先级、方式、需求、前置、步骤、标准、留证要求和每条范围。原表与手册未发现差异。[surface.json](baseline/surface.json) 是静态工具与入口清单，不能用作功能通过证据。[工具调用对照](baseline/tool-calls.tsv) 将每个名称关联到 [模拟调用日志](simulation/api.log)。audit.mjs 为去路径的核对脚本，仅供复查逻辑。

- automation 内 [run.tsv](automation/run.tsv) 与 [tests.tsv](automation/tests.tsv) 分别追踪命令和单项。# 后数字为 tests.tsv 的序号。未看到用户批准的候选，不对 Z01–Z03 计通过。

- [replays.tsv](replays.tsv) 列出每次独立补测及非通过断言。simulation 为模拟宿主或传输，copy 为人工副本。每个前缀附 .mjs、.log 和 .time。脚本多含共享夹具，按子项编号和日志标题核验。数字为实际注入的结果，不能换算成线上故障率。

## 重现条件

从获准的独立源码副本核对清单。使用专用临时用户，隔离 HOME、TMPDIR、网络及宿主配置。按锁安装开发依赖。将相应 .mjs 放在一次性隔离检出的根目录，与 server、client、tests 同级。使用 node --experimental-strip-types --test --test-reporter=tap 加脚本文件名。disk01、disk02 另要求同级相邻目录 old 内具备 1711464 的旧版读取模块及其正常依赖。禁止将脚本放入在用插件或指向个人数据。执行完整套件要注意交接报告中的 Git 夹具差异。

脚本与日志对照使用合成 ID 及相对路径。再次执行会产生新 ID。研发复现看不变量和次数，不能要求随机值相同。未保留用户数据、凭据或真实消息正文。报告文档引用的源码行号依照工作树清单。

## 隔离项目逐项证据

| 执行编号 | 方式与平台 | 结论 | 实测或缺口 | 原始索引 |
| --- | --- | --- | --- | --- |
| [L04-01](../records/L.md#l04-01) | 模拟 / 隔离回放 | 通过 | 加载、无效与出错时均未保存。同一修订 7 连存两次，第一次升至 8，第二次被拒有提示。刷新后两端一致。 | [simulation/cases01.log](../evidence/simulation/cases01.log) |
| [L09-01](../records/L.md#l09-01) | 模拟 / 隔离回放 | 通过 | 旧会话及归档会话不能选中，五种 RPC 未派发。多主绑定不明时停用，唯一有效主会话恢复三段历史。端口、身份、超时及重试按预期。 | [simulation/sessions2.log](../evidence/simulation/sessions2.log) · [simulation/cases07.log](../evidence/simulation/cases07.log) · [simulation/sessions.log](../evidence/simulation/sessions.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 6–7,39,49 |
| [U08-01](../records/U.md#u08-01) | 模拟 / 隔离回放 | 失败 | 已出决策卡后重复完成事件，在工具完成记录缺失或晚到时又出现「最终」。两组共 6/6。完成记录及时到达时 0/6。 | [simulation/cards3.log](../evidence/simulation/cards3.log) · [simulation/cards.log](../evidence/simulation/cards.log) · [simulation/cards2.log](../evidence/simulation/cards2.log) · [simulation/cases02.log](../evidence/simulation/cases02.log) · [simulation/cases05.log](../evidence/simulation/cases05.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 3–5,9–10,67 |
| [U09-01](../records/U.md#u09-01) | 模拟 / 隔离回放 | 通过 | 逆序回复各归原请求。伪造或跨轮引用未绑定，插话和纯图片来源保留，早晚与重复确认未重建气泡。 | [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 42–48,55–56,62–64,67,286,292 |
| [T04-01](../records/T.md#t04-01) | 模拟 / 隔离回放 | 通过 | 含空格和中文的 Windows 根目录按宿主拼写复用，子目录无新增。后页复用，重名、冲突、移除、分页故障未创建。 | [simulation/cases04.log](../evidence/simulation/cases04.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 17–23,31–32 |
| [T07-01](../records/T.md#t07-01) | 模拟 / 隔离回放 | 通过 | 主会话只免审 8 个精确身份。同名伪工具、建会话、工作区和 shell 未免审。越界任务无读写。 | [simulation/tools.log](../evidence/simulation/tools.log) · [simulation/matrix2.log](../evidence/simulation/matrix2.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 11,18,22,24,36,117 |
| [P03-01](../records/P.md#p03-01) | 模拟 / 隔离回放 | 通过 | 同键同载荷重试及重启仍为 1 气泡、1 任务、1 Worker。替换正文与目标各被拒。新键产生独立任务。 | [simulation/cases01.log](../evidence/simulation/cases01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 43,284,286,292 |
| [P09-01](../records/P.md#p09-01) | 模拟 / 隔离回放 | 通过 | 计划最多 2，执行端最多 3。审批及暂停释放计算名额，目录仍受保护，恢复重新申请。 | [simulation/cases01.log](../evidence/simulation/cases01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 285,287,289 |
| [H04-01](../records/H.md#h04-01) | 模拟 / 隔离回放 | 通过 | 跨会话同刻、回拨及发布前重启后设备序号 1 至 4 递增。双设备同刻按时间、设备、数值序号排序。 | [simulation/cases01.log](../evidence/simulation/cases01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 278,299 |
| [H05-01](../records/H.md#h05-01) | 模拟 / 隔离回放 | 通过 | 先交第二段及截断尾行时连续游标为 0，补齐变 2。重开仍为 2，引用可定位，接收端未冒充源发布。 | [simulation/cases01.log](../evidence/simulation/cases01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 280,282 |
| [H06-01](../records/H.md#h06-01) | 副本 / Windows 副本 | 阻塞 | 无可核实的 Windows 隔离用户或可丢弃磁盘。未在 Windows 执行「旧记录迁移、中断与回退」。 | [gate/README.md](../evidence/gate/README.md) · [gate/hosts.ndjson](../evidence/gate/hosts.ndjson) |
| [H06-02](../records/H.md#h06-02) | 副本 / macOS 副本 | 通过 | 写首条后中断，重开两次均 3 条可见、未读 1、任务 0。搜索、引用和任务 ID 对应。原两文件摘要未变，旧读及再升级成功。 | [copy/disk02.log](../evidence/copy/disk02.log) · [copy/disk01.log](../evidence/copy/disk01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 279,281–282 |
| [H07-01](../records/H.md#h07-01) | 副本 / Windows 副本 | 阻塞 | 无可核实的 Windows 隔离用户或可丢弃磁盘。未在 Windows 执行「身份异常时安全停发」。 | [gate/README.md](../evidence/gate/README.md) · [gate/hosts.ndjson](../evidence/gate/hosts.ndjson) |
| [H07-02](../records/H.md#h07-02) | 副本 / macOS 副本 | 失败 | 身份日志整份缺失时旧 ID 改写，新设备从 1 起号，仍受理第 3 条并建 1 个 Worker。独立复现 3/3。 | [copy/identity.log](../evidence/copy/identity.log) · [copy/disk02.log](../evidence/copy/disk02.log) · [copy/disk01.log](../evidence/copy/disk01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 278 |
| [M04-01](../records/M.md#m04-01) | 副本 / 隔离副本 | 通过 | 同范围合并保留首 ID。重复、错版、跨范围拒绝。遗忘标记无正文，重启与补旧页后未复活。 | [copy/disk01.log](../evidence/copy/disk01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 91,94 |
| [M05-01](../records/M.md#m05-01) | 模拟 / 隔离回放 | 通过 | 8 类内置假样本在正文、主题、结果、合并共 32 次拒绝。对照可存，检索及导出无敏感值。 | [simulation/cases02.log](../evidence/simulation/cases02.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 99 |
| [M06-01](../records/M.md#m06-01) | 模拟 / 隔离回放 | 通过 | 无项目及选中项目均限 12 条偏好和 5 条结果。项目优先 8 和 4，双向补空位，同名隔离，更新后可查。 | [simulation/cases02.log](../evidence/simulation/cases02.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 93,98 |
| [M07-01](../records/M.md#m07-01) | 副本 / Windows 副本 | 阻塞 | 无可核实的 Windows 隔离用户或可丢弃磁盘。未在 Windows 执行「日志折叠、中断和损坏恢复」。 | [gate/README.md](../evidence/gate/README.md) · [gate/hosts.ndjson](../evidence/gate/hosts.ndjson) |
| [M07-02](../records/M.md#m07-02) | 副本 / macOS 副本 | 通过 | 分别超过 64 次和 128 KiB 触发折叠。无通知替换、断尾恢复、损坏快照拒写，旧删除项未复活。 | [copy/disk01.log](../evidence/copy/disk01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 90 |
| [M08-01](../records/M.md#m08-01) | 模拟 / 隔离回放 | 通过 | 300 条双向第二页中断未发布半页。跨页新增、更新、删除后再同步，三端摘要相同。旧版每页上限 8，离线停止拨号。 | [simulation/cases02.log](../evidence/simulation/cases02.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 95,97,100–102 |
| [M10-01](../records/M.md#m10-01) | 模拟 / 隔离回放 | 通过 | 缺配置、第三端及配对不符均无未授权写入。可见样本字段受限，旧可执行字段丢弃，重放未派发。 | [simulation/cases05.log](../evidence/simulation/cases05.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 92,96,109–110,269,280–281 |
| [D05-01](../records/D.md#d05-01) | 模拟 / 隔离回放 | 通过 | 新请求和追加各 3 个断点。受理前掉包未执行，双击只查 1 次。受理后及发布后丢确认各 1 份终答，重连无新增。 | [simulation/transit2.log](../evidence/simulation/transit2.log) · [simulation/transit.log](../evidence/simulation/transit.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 262–265,268,273 |
| [C03-01](../records/C.md#c03-01) | 模拟 / 隔离回放 | 通过 | 8 种绑定变更 × 批准、停止、追加共 24 次均拦截。许可正文变化拒批，模式漂移仅保留安全拒绝或停止。 | [simulation/binding2.log](../evidence/simulation/binding2.log) · [simulation/binding.log](../evidence/simulation/binding.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 266,272,277 |
| [C05-01](../records/C.md#c05-01) | 模拟 / 隔离回放 | 通过 | 重复导入旧命令、检索和引用后，原文与引用回复各有 ID。只有询问入队，任务、会话和审批均为 0。 | [simulation/cases01b.log](../evidence/simulation/cases01b.log) · [simulation/cases01.log](../evidence/simulation/cases01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 269,281 |
| [O05-01](../records/O.md#o05-01) | 模拟 / 隔离回放 | 通过 | 两种依赖别名均启动一根并等待下游。双填、同名、缺节点、重复边、自环、循环、未知字段、空图均未建任务。 | [simulation/cases03.log](../evidence/simulation/cases03.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 113,118,125 |
| [O06-01](../records/O.md#o06-01) | 模拟 / 隔离回放 | 通过 | 失败与取消均使快停分支和下一级取消，继续分支启动。阻塞与模型暂停使 3 个下游等待。恢复只启动一次。 | [simulation/cases03b.log](../evidence/simulation/cases03b.log) · [simulation/cases03.log](../evidence/simulation/cases03.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 113,119–122,126,150–152 |
| [O09-01](../records/O.md#o09-01) | 模拟 / 隔离回放 | 通过 | 先完成一人、另一人超时未发单方终报。异源、跨组、过期和失败不混用。并发终报共用一份，单家族有提示。 | [simulation/cases07.log](../evidence/simulation/cases07.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 133,187–199,201 |
| [O11-01](../records/O.md#o11-01) | 模拟 / 隔离回放 | 通过 | 手动、外来、父冲突、归档、错宿主、V3 各试 8 操作。48 次均无时间线读写、订阅或批准。正例检查、步骤和订阅可用。 | [simulation/matrix2.log](../evidence/simulation/matrix2.log) · [simulation/matrix.log](../evidence/simulation/matrix.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 24,123,271 |
| [O14-01](../records/O.md#o14-01) | 模拟 / 隔离回放 | 通过 | 超时后恢复仅 1 份可见补偿，正式内容原位替换，人工编辑和撤回保留。持续断路的 20 个维护周期内尝试 19 或 21 次。 | [simulation/cadence.log](../evidence/simulation/cadence.log) · [simulation/reporting.log](../evidence/simulation/reporting.log) · [simulation/quota.log](../evidence/simulation/quota.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 112,124,135,139,188,200,202–203 |
| [O15-01](../records/O.md#o15-01) | 模拟 / 隔离回放 | 通过 | 重连两次各一组监听，轮间未误结算。终态归零，追问恢复一组，取消归零，跳过首帧仍可捞回。 | [simulation/cases04.log](../evidence/simulation/cases04.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 25–26,28–29 |
| [Q01-01](../records/Q.md#q01-01) | 模拟 / 隔离回放 | 通过 | 主会话 closed 与 idle 双向校正。脱机、错身份、更新竞争及权限变化均保留最新可信状态，未额外唤醒。 | [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 216–233 |
| [Q02-01](../records/Q.md#q02-01) | 模拟 / 隔离回放 | 通过 | 5 类样本 × 4 类来源，主会话及 Worker 同步核对。模型故障暂停两分支，编译失败按策略分流，通知和查询单列，工具引文不误停。 | [simulation/quota.log](../evidence/simulation/quota.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 119–122,137,150–153,175–181,234–252 |
| [Q04-01](../records/Q.md#q04-01) | 模拟 / 隔离回放 | 通过 | 主会话和 Worker 各 4 状态，每种核对 4 次。迟到回执沿用原请求，未调用模型发现、配置、创建或重发。另核对创建回执异常。 | [simulation/confirm.log](../evidence/simulation/confirm.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 127,140,144–149,156,159,163–174,268,273 |
| [Q05-01](../records/Q.md#q05-01) | 模拟 / 隔离回放 | 通过 | 59 秒和整 60 秒未获重发凭据。61 秒仍需足够历史、空闲、无审批且队列可用。双击仅原模型一次，V3 只查。 | [simulation/cases03.log](../evidence/simulation/cases03.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 173–174,273 |
| [Q06-01](../records/Q.md#q06-01) | 模拟 / 隔离回放 | 通过 | 同次暂停替换、临时写、旧回执及创建竞态均保留新暂停。绑定一次，损坏写入拒绝并可诊断。 | [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 160–165,209–227 |
| [Q07-01](../records/Q.md#q07-01) | 模拟 / 隔离回放 | 通过 | 同会话恢复最多追加一次。跨提供方等价性不明、模式或模型回读不符、超时均未发送。明确拒绝可重选。 | [simulation/cases07.log](../evidence/simulation/cases07.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 126,129–130,147–148,157–158 |
| [Q08-01](../records/Q.md#q08-01) | 副本 / 隔离副本 | 失败 | 无确认及缺绑定未读历史，确认后仅恢复 1 次。摘要另建新任务，但 readOnly 为真仍向宿主请求 full-access。 | [copy/recovery2.log](../evidence/copy/recovery2.log) · [copy/recovery.log](../evidence/copy/recovery.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 143,253 |
| [A03-01](../records/A.md#a03-01) | 模拟 / 隔离回放 | 通过 | 传输、日志异常及换轮均无重复投递。提交前归档、改权限或父绑定后两次均拒。提交后变更再试仍只投递一次。 | [simulation/decisions.log](../evidence/simulation/decisions.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 50–55,58,183–186 |
| [A05-01](../records/A.md#a05-01) | 副本 / 隔离副本 | 失败 | 本地和远端只读组件的三种项目变体共 6 次均读原项目历史。项目名变化时新标签下出现旧答案。负对照 8 次未读。 | [copy/archive2.log](../evidence/copy/archive2.log) · [copy/archive.log](../evidence/copy/archive.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 182 |
| [A07-01](../records/A.md#a07-01) | 模拟 / 隔离回放 | 通过 | 关闭不归档，24 和 48 小时预览只列候选。活动后重建计时，审批、排队或后台结束均重新计算，满期各归档一次。 | [simulation/cases03b.log](../evidence/simulation/cases03b.log) · [simulation/cases03.log](../evidence/simulation/cases03.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 134,205 |
| [A08-01](../records/A.md#a08-01) | 模拟 / 隔离回放 | 通过 | 8 个样本自动及重建只归档闲置项。显式归档拦截运行、忙碌和归属不明项。摘要、链接及标记文件摘要保留。 | [simulation/decisions.log](../evidence/simulation/decisions.log) · [simulation/cases06.log](../evidence/simulation/cases06.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 24,134,205 |
| [A09-01](../records/A.md#a09-01) | 模拟 / 隔离回放 | 失败 | 评审预设与只读标志生效，目录与工作树仍收到 full-access。两个入口各 2/2。6 次错源无创建。 | [simulation/reviewTool.log](../evidence/simulation/reviewTool.log) · [simulation/review.log](../evidence/simulation/review.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 13,130,204 |
| [N07-01](../records/N.md#n07-01) | 模拟 / 隔离回放 | 通过 | QA2 与编排串行 144 项均通过、跳过 0。另验旧工具不能重挂 V3、注入决策或复用 Worker。 | [automation/serial.log](../evidence/automation/serial.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 111–254,271 |
| [F03-01](../records/F.md#f03-01) | 副本 / Windows 副本 | 阻塞 | 无可核实的 Windows 隔离用户或可丢弃磁盘。未在 Windows 执行「落盘异常、断电与恢复」。 | [gate/README.md](../evidence/gate/README.md) · [gate/hosts.ndjson](../evidence/gate/hosts.ndjson) |
| [F03-02](../records/F.md#f03-02) | 副本 / macOS 副本 | 通过 | 私有写入报 EISDIR，发布中断恢复仅 1 条。受理、终答持久化及确认前重开后仍 1 会话、同键 1 份 3508 字符终答。 | [copy/disk02.log](../evidence/copy/disk02.log) · [copy/disk03.log](../evidence/copy/disk03.log) · [copy/disk04.log](../evidence/copy/disk04.log) · [copy/disk01.log](../evidence/copy/disk01.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 274,276,283 |
| [F06-01](../records/F.md#f06-01) | 模拟 / 隔离回放 | 通过 | 缺首帧、旧快照晚至时保留最新值。目录丢失恢复后静默更新可见。重建后会话订阅释放 3/3，文件监听释放 2/2。 | [simulation/cases05.log](../evidence/simulation/cases05.log) · [simulation/cases06.log](../evidence/simulation/cases06.log) · [automation/tests.tsv](../evidence/automation/tests.tsv)，序号 68,71,274,297–298 |
