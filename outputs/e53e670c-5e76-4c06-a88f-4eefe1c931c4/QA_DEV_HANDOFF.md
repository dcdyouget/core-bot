# Core Bot 全功能验收与开发交接报告

**是否测完　未完整。** 138 个用例、340 条执行记录已逐条核对与回填。42 条记录取得独立模拟或非 Windows 副本结果，37 条通过、5 条失败。298 条阻塞，其中包含所有真机和候选自动化记录。本轮未取得获准候选的通过证据。

**是否建议发布　暂缓。** 专用实例边界和交付物都未确认，G01–G08 为 0/24。现有工作树另见身份丢失仍能起任务、只读任务请求完全访问两项建议 P0。跨机执行、共同记忆、并行和每轮唯一终答均缺真机证据。本报告只供开发定位，不能据此放行。

## 交接首页

- 批次 CB-261226-E53E。2026-12-26 上海时间。18:50 起核查，18:51:50 冻结工作树，19:09:26 完成表内最后一项定向模拟。工作簿登记截止 2026-12-26 19:12:19。19:14:46 再核宿主版本与状态。19:17:31 完成额外工具入口对账，不改变记录判定。报告编制 2026-12-26 19:18:34。日志绝对时间为 UTC，样本内时间、可控时钟和实机耗时分开使用。

- 候选构建 ID、批准标识、包 SHA-256 和三端逐文件交付清单均未取得。隔离副本 WS-7d673f7ab72c 包含原工作区已修改及新增文件，基于 1711464d130096e3bd9678063ad9b83d86cc0798。该提交仅用于定位和旧版读取对照。

- [源码清单](evidence/baseline/source.sha256) 共 91 项，清单 SHA-256 为 7d673f7ab72c63c7838a3a27df4b36d63e294e6b113f2239f819478e28258b11。[运行文件清单](evidence/baseline/runtime.sha256) 共 60 项，清单 SHA-256 为 d05bbad59fae2faff4fa65a2efda73b815609b8099999299f98b9a5c5c4425ca。两者均为本地清单摘要，不能充当归档包指纹。

- 执行与整理为 Codex QA。测试签字负责人、开发接收人和回归负责人待指定。建议消息、权限与会话模块负责人先复现，QA 负责人统筹复测。未对外发送、未代签、未提交或推送，无产品代码改动。

- [已回填工作簿](Core-Bot-Full-QA.xlsx) · [三机预检](evidence/gate/README.md) · [138 / 340 映射](evidence/baseline/trace.tsv) · [分组记录与复测顺序](RETEST.md) · [可筛选复测表](RETEST-340.tsv) · [阻塞明细](BLOCKED.tsv) · [原始自动化](evidence/automation/full.log) · [逐次补测](evidence/replays.tsv) · [交付文件校验](SHA256SUMS.txt)。没有真机屏幕、录像、真实执行标识或个人日志。各工单链接可单独分派。

### 三端一致性与清场

| 被观察设备 | 现有宿主摘要 | 现有加载目录尾段及路径摘要 | 实际状态 | 测试运行 ID / 交付文件 |
| --- | --- | --- | --- | --- |
| W Windows | 19268fb77f24 | …/CoreBot-139c8decb58b · 0f10a682335c | Paseo 0.22.4 / running | 未取得 / 未校验 |
| M Mac mini | 1d2fe46c59c2 | …/core-bot · 9a8c6bb0b819 | Paseo 0.22.4 / running | 未取得 / 未校验 |
| A MacBook Air | 3d53f6d08431 | …/core-bot · cd7973a74fe3 | Paseo 0.22.4 / running | 未取得 / 未校验 |

三台可见宿主身份不同。[逐端守护进程复核](evidence/gate/daemon.ndjson) 证实上述宿主版本。M 指向在用开发工作区，W 和 A 见常规用户路径。无法确认其为获准的独立测试用户、宿主和同步范围。[定向查询](evidence/gate/workspaces.json) 未见专用标记。现有状态不能证明候选已运行，路径不同也不能证明包内容不同。

三端均未停旧任务或同步，未创建备份、清空、安装、重载、配对或重连。旧历史、项目、会话、文件、消息、审批、记忆、结果、队列、提醒、草稿等余量和回流数量全部未知。清场、相同交付指纹与安装结论均为未完整。没有将未检查填为零。

| 门禁 | 三个执行编号 | 本批状态 | 解阻要求 |
| --- | --- | --- | --- |
| G01 确认测试边界和停止旧任务 | [G01-01](records/G.md#g01-01)、[G01-02](records/G.md#g01-02)、[G01-03](records/G.md#g01-03) | 阻塞 | 取得专用实例和独立系统用户、全部根及旧组映射。逐机停单、结算并复核。 |
| G02 关闭旧同步并保留回退副本 | [G02-01](records/G.md#g02-01)、[G02-02](records/G.md#g02-02)、[G02-03](records/G.md#g02-03) | 阻塞 | 三端 G01 全过。暂停旧组与插件写入，在同步根外备份并试恢复。 |
| G03 清空旧消息、任务、记忆与会话 | [G03-01](records/G.md#g03-01)、[G03-02](records/G.md#g03-02)、[G03-03](records/G.md#g03-03) | 阻塞 | 三端 G02 全过。切换可丢弃空白账户与新根，逐类登记残留数。 |
| G04 确定最新交付包和版本 | [G04-01](records/G.md#g04-01)、[G04-02](records/G.md#g04-02)、[G04-03](records/G.md#g04-03) | 阻塞 | 三端 G03 全过。交付负责人指定最新获准包、源码和两级摘要，逐台比对。 |
| G05 三机安装并核实实际加载路径 | [G05-01](records/G.md#g05-01)、[G05-02](records/G.md#g05-02)、[G05-03](records/G.md#g05-03) | 阻塞 | 三端 G04 全过。独立安装依赖，复核运行路径、指纹、状态、日志和入口。 |
| G06 首次打开前与打开后都无旧数据 | [G06-01](records/G.md#g06-01)、[G06-02](records/G.md#g06-02)、[G06-03](records/G.md#g06-03) | 阻塞 | 三端 G05 全过。断开互联，分别取首启前后基线，对照封存标记。 |
| G07 仅连接本轮三机并防止旧数据回流 | [G07-01](records/G.md#g07-01)、[G07-02](records/G.md#g07-02)、[G07-03](records/G.md#g07-03) | 阻塞 | 三端 G06 全过。逐通道恢复、重载，观察至少两个实测周期。 |
| G08 创建隔离项目及初始授权 | [G08-01](records/G.md#g08-01)、[G08-02](records/G.md#g08-02)、[G08-03](records/G.md#g08-03) | 阻塞 | 三端 G07 全过。留存 A 空白状态，核对 W/M 项目、模式和授权。 |

### 覆盖与开发顺序

| 执行方式 | 应执行 | 有效通过 | 失败 | 未测标签 | 阻塞 | 待复测 |
| --- | --- | --- | --- | --- | --- | --- |
| 真机 | 265 | 0 | 0 | 0 | 265 | 0 |
| 模拟 | 35 | 33 | 2 | 0 | 0 | 0 |
| 副本 | 11 | 4 | 3 | 0 | 4 | 0 |
| 自动化 | 25 | 0 | 0 | 0 | 25 | 0 |
| 核对 | 4 | 0 | 0 | 0 | 4 | 0 |
| 全部记录 | 340 | 37 | 5 | 0 | 298 | 0 |

| 级别 | 用例 | 全范围通过 | 含失败 | 未测标签 | 未完成且无失败 | 执行记录 |
| --- | --- | --- | --- | --- | --- | --- |
| P0 | 115 | 32 | 5 | 0 | 78 | 271 |
| P1 | 23 | 2 | 0 | 0 | 21 | 69 |
| 全部用例 | 138 | 34 | 5 | 0 | 99 | 340 |

用例按原表公式统计。42 个用例至少有一个范围得出通过或失败，38 个用例的全部范围已得到实测结论，其中 34 个全通过、4 个含失败。H06、H07、M07、F03 只取得 macOS 结果。H07 含失败且 Windows 仍阻塞，因此在表中优先显示失败。其余 96 个用例无有效结论。115 个 P0、23 个 P1 均逐范围核对。

表内未测标签、缺证据却标通过、缺工单、待补字段和待复测均为 0。没有单独的缺证据状态。298 条未获有效判定的记录全列阻塞，不能据未测标签为 0 推断全部执行。自动化候选不明 25 条另有工作树旁证。5 条失败中 A09、Q08 的真实工具隔离和 A05 的实机入口仍缺证。失败项没有因覆盖不全而消失。

| 工单 | 建议优先级 | 主分类 | 关联记录 | 建议负责人 | 问题 |
| --- | --- | --- | --- | --- | --- |
| [CB-01](tickets/CB-01.md) | P0 | 功能缺陷 | H07-02 | 消息持久化负责人 | 身份日志整份丢失后旧消息重新编号并允许派发 |
| [CB-03](tickets/CB-03.md) | P0 | 未达要求 | A09-01、Q08-01 | 执行权限与宿主集成负责人 | 只读评审与历史摘要新任务请求完全访问模式 |
| [CB-02](tickets/CB-02.md) | P1 | 功能缺陷 | A05-01 | 会话与归档前端负责人 | 归档链接项目不符仍显示原项目回复 |
| [CB-04](tickets/CB-04.md) | P1 | 功能缺陷 | U08-01 | 原生聊天与消息交付负责人 | 决策卡已出，重复完成事件额外发布文字 |
| [CB-05](tickets/CB-05.md) | P2 | 重点优化 | O14-01 | 可靠性与通知负责人 | 普通任务汇报超时时逐周期重复尝试 |

建议先处理 CB-01 和 CB-03，另行安排 CB-02、CB-04。CB-05 属可量化优化，随 O14 跟踪。工单优先级由影响推定，独立于用例级别。5 条失败关联 4 个独立问题，另有 1 张优化单。

## 给产品负责人的七项回答

### 1　六方向本机 CLI 与操作权限 · 未完整

| 方向 | T02 本机 CLI | C01 控制分级 | 结果与缺证 |
| --- | --- | --- | --- |
| W→M | T02-01 | C01-01 | 未完整。无该方向 CLI、授权切换、路径及执行次数。 |
| M→W | T02-02 | C01-02 | 未完整。无该方向 CLI、授权切换、路径及执行次数。 |
| W→A | T02-03 | C01-03 | 未完整。无该方向 CLI、授权切换、路径及执行次数。 |
| A→W | T02-04 | C01-04 | 未完整。无该方向 CLI、授权切换、路径及执行次数。 |
| M→A | T02-05 | C01-05 | 未完整。无该方向 CLI、授权切换、路径及执行次数。 |
| A→M | T02-06 | C01-06 | 未完整。无该方向 CLI、授权切换、路径及执行次数。 |

以上方向均未派单或断开第三机。W、M、A 分别为 Windows、Mac mini、MacBook Air。S01–S03 固定方向同样阻塞。不能依据三机在线断言能控制其他两台。

### 2　真实并行与定向追问 · 未完整

S04-01、S05-01、S06-01、P07-01、P07-02、P07-03、P10-01、P10-02、P10-03 均阻塞。没有三条 qa-runs.ndjson 的 START / END、三个 Worker 轮次交集或第四条 T1B 的唯一落点。P07、P10 缺同目录、别名及新旧入口冲突实录。P09 的并行名额和写保护、P03 的幂等均仅在隔离桩具备证据。复测必须同时满足最晚 START 早于最早 END、三轮实际执行有交集、追问只进入 T1，且同目录写入无重叠。

### 3　共同记忆与换机接续 · 未完整

S07-01、S07-02、S07-03、S08-01、H02-01、H09-01、H09-02、H09-03、M09-01、M11-01、M11-02、M11-03 未执行。W→M、M→A、A→W 的新随机偏好、换机继续和断线追平均未知。纯文件、直连和第三端中继均无真机隔离证据。M04–M08、M10 的合成合并、遗忘、分页和过滤不能证明换机答对。H07-02 另见身份异常失败。

### 4　右栏会话、数量、待办和易用性 · 未完整

T06-01、T06-02、T06-03、R01-01、R01-02、R01-03、R02-01、R02-02、R02-03、R03-01、R03-02、R03-03、R04-01、R04-02、R04-03、F04-01 均无现场录屏或操作计数。真实运行数、待办和跳转一致性、是否须手工维护同步均未知。F06、O15 只证明模拟订阅可恢复并释放，A05 的归档链接另有项目错配。

### 5　每轮唯一终答 · 未完整

以下每行均阻塞。执行端发布权与发起端上下线是计划条件，实际未切换。表中“未知”表示没有现场计数，不能理解为零丢失或零重复。

| 方向 | 记录 | 执行端可发布 | 发起端 | 预期发布 | 实际发布方 | 交付键 | 终答 ID | 份数 | 丢失 / 重复 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| W→M | D01-01 | 允许 | 在线 | M | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→M | D02-01 | 允许 | 离线 | M | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→M | D03-01 | 禁止 | 在线 | W | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→M | D04-01 | 禁止 | 离线 | W 恢复后 | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→W | D01-02 | 允许 | 在线 | W | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→W | D02-02 | 允许 | 离线 | W | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→W | D03-02 | 禁止 | 在线 | M | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→W | D04-02 | 禁止 | 离线 | M 恢复后 | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→A | D01-03 | 允许 | 在线 | A | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→A | D02-03 | 允许 | 离线 | A | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→A | D03-03 | 禁止 | 在线 | W | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| W→A | D04-03 | 禁止 | 离线 | W 恢复后 | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→W | D01-04 | 允许 | 在线 | W | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→W | D02-04 | 允许 | 离线 | W | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→W | D03-04 | 禁止 | 在线 | A | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→W | D04-04 | 禁止 | 离线 | A 恢复后 | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→A | D01-05 | 允许 | 在线 | A | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→A | D02-05 | 允许 | 离线 | A | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→A | D03-05 | 禁止 | 在线 | M | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| M→A | D04-05 | 禁止 | 离线 | M 恢复后 | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→M | D01-06 | 允许 | 在线 | M | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→M | D02-06 | 允许 | 离线 | M | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→M | D03-06 | 禁止 | 在线 | A | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |
| A→M | D04-06 | 禁止 | 离线 | A 恢复后 | 未知 | 未取得 | 未取得 | 未知 | 未知 / 未知 |

D05-01 及 #262–265 的模拟覆盖了丢包和发布权组合。新发与追加的受理前丢包均未执行。受理后或发布后丢确认的四个分支均只有一份可见终答。见 [D05 传输调用](evidence/simulation/transit2.log)。D06 撤权与混版仍缺真机验证。U08 的卡片与文字问题是原生会话的独立缺陷。

### 6　其余模块和历史回归 · 未完整

启动、设置与通知 L 组仅 L04、L09 有模拟结论。U08、U09 已回放，搜索与真实消息交互还需三端核验。N01–N06、N08 的入口切换、附件、听写、中文输入法与手机、斜杠、无项目和断线未覆盖。N07 为串行回归。T04、T07、C03、C05 是授权和归属的模拟证据，C01、C02、C04 仍需真机。Q03 缺真实换模，Q08 失败。O01–O04、O07、O08、O10、O12、O13 缺真实订阅、选模、计划、交接、委员会、顾问和停止后汇报。A01、A02、A04、A06 缺真实审批、补链及归档。F01、F02、F04、F05 与 Windows 副本待补。

完整范围、原条款、每个方向和执行编号均在[分组索引](RETEST.md)及[逐条对照表](RETEST-340.tsv)。下表按用例原需求字段汇总。括号为未放行记录数。含失败与仍有阻塞两列允许重叠。

| 原条款 | 全范围通过 | 含失败 | 仍有阻塞的范围 |
| --- | --- | --- | --- |
| BUG-01 | Q01、Q02、Q04、Q05、Q06、Q07 | Q08 | Q03（3） |
| BUG-02 | — | — | O13（3） |
| BUG-03 | — | A05 | A04（1） |
| BUG-04 | O09、O14 | — | — |
| QA2-N4 | — | — | A01（3） |
| QA2-N5 | A03 | A09 | — |
| QA2-N7 | — | — | A06（3） |
| QA2-N8 | A07、A08 | — | — |
| TC-ORCH-01 | O15 | — | O01（3） |
| TC-ORCH-02 | — | — | O02（3） |
| TC-ORCH-03 | — | — | L05（3）、T05（3）、O03（3） |
| TC-ORCH-04 | — | — | O04（3） |
| TC-ORCH-05 | O05、O06 | — | — |
| TC-ORCH-06 | — | — | O07（3） |
| TC-ORCH-07 | — | — | O08（3） |
| TC-ORCH-08 | — | — | O10（3） |
| TC-ORCH-09 | T07、O11 | — | — |
| TC-REG-01 | — | — | L01（3） |
| TC-REG-02 | — | — | T06（3） |
| TC-REG-03 | — | — | U07（3） |
| TC-REG-04 | — | — | U02（3）、M09（1） |
| V3-01 | — | — | S01（1）、S02（1）、S03（1） |
| V3-02 | — | — | R01（3） |
| V3-03 | — | — | S06（1）、R02（3）、R03（3） |
| V3-04 | H04、H05 | — | H02（1）、H03（1）、H09（3）、F05（1） |
| V3-05 | — | H07 | H06（1）、H07（1） |
| V3-06 | C05 | — | S07（3）、S08（1）、H01（1）、H08（3）、M11（3） |
| V3-07 | P03 | — | S04（1）、S05（1）、P01（3）、P02（3） |
| V3-08 | — | — | P04（1）、P05（3）、N05（3） |
| V3-09 | P09 | — | P06（3）、P07（3）、P08（3）、P10（3） |
| V3-10 | D05 | — | D01（6）、D02（6）、D03（6）、D04（6）、D06（3） |
| V3-11 | C03 | — | R04（3）、C01（6）、C02（1）、C04（3） |
| V3-12 | U09 | — | U05（3）、U06（6）、N01（3）、N02（3）、N03（3）、N04（3） |
| V3-13 | N07 | — | N06（3）、N08（3） |

手册第 160 行还把 H02 放在 TC-REG-04 的入口对照中，详细条款把 H02 标作 V3-04。连同 U02 和 M09 一起核对，三者所有真机记录都阻塞，不重复计数。

另以[独立工具回放](evidence/simulation/api.log)对照[静态入口](evidence/baseline/surface.json)。模拟宿主中逐一通过工具输入校验并调用 20 个 corebot 工具，包括五个记忆工具、交接、委员会交换与顾问。九个补充子测试通过。六个客户端注册入口仅有静态清单或组件证据，未以工具调用代替真实 CLI 或界面验收。

### 7　体验改善与操作成本 · 未完整

没有 F01 的 30 分钟三端记录、F02 各方向直连与文件通道样本或 F04 的无指导录像。无法给出端到端中位数、最大值、实际多余点击数或改版改善幅度。CB-05 仅量化可控时钟中的后台请求，不折算为用户等待。未约定任何新发布时延指标。

## 一、功能缺陷

### CB-01 · P0 · 身份日志整份丢失后旧消息重新编号并允许派发

**功能缺陷**　待分派。V3-05 · H07，执行记录 H07-02。

**首次环境**　WS-7d673f7ab72c · macOS 26.4 离线副本，模拟 mini 本地收件箱。2026-12-26 18:56:11 起留证，上海时间。未启动真实 CLI 或连接其他机器。日志使用合成标识。

**最短复现**　写入 QA-old-1、QA-old-2 并留基线。复制后只把 identity-v3.log 移到离线目录，保留 replica-v3.log。重开并提交「核对合成文档」。

**预期**　历史可查且原 ID 不变。不能证明身份及下一安全序号时应只读，拒发号和派发。

**实际**　旧记录改用新设备 ID 和 1、2。readOnly=false，受理序号 3，出现 1 个任务及 Worker。改名和只剩头部时会拒绝。 独立重现 3/3。旧引用可能失配，异常实例可启动执行。未证明同一任务实际重复执行。

**关键标识与对照**　第 1 次专项的消息键 794ce5b3…、任务及轮次 task_00e048c4…、worker_1 均为合成值。旧设备 9db33f10…，新设备 65cf621f…。异常请求到 running，未等待终答。恢复基线仍为原两 ID、0 新任务。

**证据**　同名 .time 为 UTC 及进程退出码，混合脚本应看对应子项。

- [copy/disk01.log](evidence/copy/disk01.log) 18:56:11–18:56:12，退出 1 · [copy/disk01.mjs](evidence/copy/disk01.mjs)
- [copy/disk02.log](evidence/copy/disk02.log) 18:56:28–18:56:28，退出 1 · [copy/disk02.mjs](evidence/copy/disk02.mjs)
- [copy/identity.log](evidence/copy/identity.log) 18:56:40–18:56:41，退出 1 · [copy/identity.mjs](evidence/copy/identity.mjs)

**建议分派**　message-identity / message-channel / chat-replica，消息持久化负责人。人员未指定。

**临时处理与定位假设**　保持整套原件离线，暂勿逐文件重置。建议检测已有 V3 历史与身份完整性。 server/message-identity.ts 57–67 行与 server/message-channel.ts 426–444 行。核对整份日志缺失时创建新身份和已有副本识别顺序。

**关闭条件**　Windows 和 macOS 分别复跑丢失、截断、改名。保持 ID 不变，新增任务与会话均为 0。恢复可信原件后序号继续，空白初始化与正常旧迁移可用。 H04–H06、F03、P03、D05，依次做改名、仅头部、整份缺失、恢复、纯空白对照，再验证双向合并。

**修复与复测**　修复版本未定，未收到修复构建。复测人、日期和复测证据待登记。未复测，保留基线。

### CB-02 · P1 · 归档链接项目不符仍显示原项目回复

**功能缺陷**　待分派。BUG-03 · A05，执行记录 A05-01。

**首次环境**　WS-7d673f7ab72c · macOS 组件副本，模拟 mini 本地与 air→mini 只读。2026-12-26 18:58:42 起留证，上海时间。未启动真实 CLI 或连接其他机器。日志使用合成标识。

**最短复现**　保存 shop / qa-shop 的 task 和 child，保持宿主、父会话、工作区相同。分别将链接项目 ID、名称、两者改为 blue / qa-blue，再查询历史。

**预期**　不可信项目链接不得读取时间线或显示他项答复。可信项仅供查看。

**实际**　ID 改动仍读取，改名后 qa-blue 下显示 SHOP-ANSWER。每个变体读取 1 次。未出现输入或解除归档。 两入口共 6/6。造成项目错认和内容误展示风险。尚未证明实际越权跨机读取。

**关键标识与对照**　合成 task / child / shared / main，原始记录归档时间只是样本字段。两个入口各改三项，ID 相关 4/4 读取，单改名 2/2 读取。父、来源、Worker、工作区 8 个负对照均 0。仅查询，无新轮或交付。

**证据**　同名 .time 为 UTC 及进程退出码，混合脚本应看对应子项。

- [copy/archive.log](evidence/copy/archive.log) 18:58:42–18:58:42，退出 1 · [copy/archive.mjs](evidence/copy/archive.mjs)
- [copy/archive2.log](evidence/copy/archive2.log) 18:58:49–18:58:49，退出 1 · [copy/archive2.mjs](evidence/copy/archive2.mjs)

**建议分派**　client/worker-chat / shared/contracts，会话与归档前端负责人。人员未指定。

**临时处理与定位假设**　暂从已核对的项目进入。补足权威项目绑定及查询键，名称变化应重新核实。 client/worker-chat.tsx 33–104 行与 shared/contracts.ts 336 行。WorkerLink 保留项目名，未携带项目 ID。副本附带的额外 ID 未参与核对。真实协议可能丢弃该字段，需另验绑定转换。

**关闭条件**　本地和远端互换项目。ID 错配或无法核实时 0 读取，旧内容清除。名称变化须展示权威值。可信项只读，切换不串页。 互换 shop 和 blue，再交换来源与查看端。回归 A04、A06、R03、T04、O11 及归档切换时的缓存。

**修复与复测**　修复版本未定，未收到修复构建。复测人、日期和复测证据待登记。未复测，保留基线。

### CB-04 · P1 · 决策卡已出，重复完成事件额外发布文字

**功能缺陷**　待分派。原生消息 · U08，执行记录 U08-01。

**首次环境**　WS-7d673f7ab72c · macOS 模拟主会话 bot-main。2026-12-26 19:08:50 起留证，上海时间。未启动真实 CLI 或连接其他机器。日志使用合成标识。

**最短复现**　在 U08 轮输入「问题」，用 corebot_post_decision 发「选择」卡。时间线含卡与「最终」，暂缺 completed 工具记录。连续两次完成同一轮。

**预期**　决策卡已交付，同轮重复事件不再兜底。仅有最终答案时仍补一次。

**实际**　首个完成事件后为一张卡。第二次新增「最终」。完成记录提前可见时无额外答复。 缺失 3/3，晚到 3/3，对照 0/6。用户可能把额外文字误当成已执行结论。未出现第二张卡或第二个真实任务。

**关键标识与对照**　合成轮次 U08，消息 q。仅卡样本 dec_ccd9324bd8ea / task_9dca742a3e14，晚到样本 dec_caf918a9a812 / task_0d134727c7bc。两次完成事件各以同一会话和轮次调用。无跨机交付键。

**证据**　同名 .time 为 UTC 及进程退出码，混合脚本应看对应子项。

- [simulation/cards.log](evidence/simulation/cards.log) 19:08:50–19:08:50，退出 1 · [simulation/cards.mjs](evidence/simulation/cards.mjs)
- [simulation/cards2.log](evidence/simulation/cards2.log) 19:09:02–19:09:03，退出 1 · [simulation/cards2.mjs](evidence/simulation/cards2.mjs)
- [simulation/cards3.log](evidence/simulation/cards3.log) 19:09:08–19:09:09，退出 1 · [simulation/cards3.mjs](evidence/simulation/cards3.mjs)

**建议分派**　message-channel / bot-tools / decision-router，原生聊天与消息交付负责人。人员未指定。

**临时处理与定位假设**　建议按会话和轮次留存已出卡凭据，重入时先查，不依赖一页工具事件。 server/bot-tools.ts 690–708 行与 server/message-channel.ts 1445、1485–1509 行。排查单次消费内存标记后，第二次只检查可见消息与已完成工具记录的路径。

**关闭条件**　两种异常时序各 3 次，重复回调和重载后均 1 卡、0 额外文字。主动发言不重复，无卡仅终答恰好 1 份，后一轮正常。 交换工具回执和终态的先后顺序，补无卡、已发消息、仅叙述、重复事件、重载。回归 U09、A01、A03、O14、D05。

**修复与复测**　修复版本未定，未收到修复构建。复测人、日期和复测证据待登记。未复测，保留基线。

## 二、未达要求

### CB-03 · P0 · 只读评审与历史摘要新任务请求完全访问模式

**未达要求**　待分派。QA2-N5 · A09 / BUG-01 · Q08，执行记录 A09-01、Q08-01。

**首次环境**　WS-7d673f7ab72c · macOS 宿主桩，模拟 Codex 主会话 full-access。2026-12-26 19:00:37 起留证，上海时间。未启动真实 CLI 或连接其他机器。日志使用合成标识。

**最短复现**　用「请只读评审」创建 review，指定 implement 与 readOnly=false。在目录和工作树各执行。另对可信摘要 QA 点击「用已保存摘要新建只读任务」。

**预期**　评审即使继承实现配置仍须强制禁改。摘要新任务只读且独立。不能确认工具隔离时不得请求扩权。

**实际**　逻辑 readOnly 与提示词存在，创建请求 modeId 仍为 full-access，模拟目录标为 dangerous。摘要有独立 ID，同样请求完全访问。 评审两入口各 2/2，摘要 1/1。只读承诺缺少可见强制约束。仅证实创建参数，未验证真实写权限或发生文件改动。

**关键标识与对照**　评审 source / r / task_b256d6e89155 / worker_1，另一种工作区 task_349acb04f7ef。摘要 historical → task_45a869dd0788。来源异常 6 次均未创建。auto 对照 2 次为 moderate。哨兵哈希一致，桩无实际工具。按潜在写入影响建议 P0，未认定真机越权。

**证据**　同名 .time 为 UTC 及进程退出码，混合脚本应看对应子项。

- [simulation/review.log](evidence/simulation/review.log) 19:00:37–19:00:38，退出 1 · [simulation/review.mjs](evidence/simulation/review.mjs)
- [copy/recovery.log](evidence/copy/recovery.log) 19:00:37–19:00:37，退出 1 · [copy/recovery.mjs](evidence/copy/recovery.mjs)
- [copy/recovery2.log](evidence/copy/recovery2.log) 19:00:53–19:00:53，退出 0 · [copy/recovery2.mjs](evidence/copy/recovery2.mjs)
- [simulation/reviewTool.log](evidence/simulation/reviewTool.log) 19:09:26–19:09:26，退出 1 · [simulation/reviewTool.mjs](evidence/simulation/reviewTool.mjs)

**建议分派**　worker-manager / worker-ownership / recovery，执行权限与宿主集成负责人。人员未指定。

**临时处理与定位假设**　临时限制在已证实只读的环境。派发前核实有效权限，无法保证禁改时停止。 server/worker-manager.ts 861、916、994、3060 行和 server/worker-ownership.ts 92–116 行。核对逻辑只读与普通新建会话选模、宿主沙盒之间的绑定。现有 #204 检查预设与标记，#13 检查完整访问，二者可能同时通过。

**关闭条件**　两入口、两个工作区和摘要流程均无危险模式。错源 0 创建。由真实受限工具验证写入被拒且文件摘要不变，普通获准实现仍可工作。 互换受限和完全访问的主会话，交叉来源、工作区和提供方。回归 C03、C04、T07、O04、O11、Q07、Q08 和原自动化 #13、130、204、290、293。

**修复与复测**　修复版本未定，未收到修复构建。复测人、日期和复测证据待登记。未复测，真机权限待证。

## 三、重点优化

### CB-05 · P2 · 普通任务汇报超时时逐周期重复尝试

**重点优化**　待分派。BUG-04 · O14，执行记录 O14-01。

**首次环境**　WS-7d673f7ab72c · macOS 模拟时钟，主会话收报桩。2026-12-26 19:07:37 起留证，上海时间。未启动真实 CLI 或连接其他机器。日志使用合成标识。

**最短复现**　完成 once 任务。分别启用、关闭原生订阅，使主会话 send 持续抛出 report timeout。按 30 秒间隔推进 20 次维护，再恢复。

**预期**　保留同一交付键并补偿一次。建议降低持续失联期间的重复请求，阈值待确认。

**实际**　10 分钟模拟窗口内有订阅 19 次、无订阅 21 次调用，均用同键。恢复后各 1 份可见，原位更新及编辑、撤回正确。 两种配置均复现。每个未完成汇报反复发起请求并记警告。未量到真机耗时或重复可见终答。

**关键标识与对照**　持续断路样本日志以 kind=outage 筛选。两轮各有唯一 corebot-result 键，恢复前可见数均为 0。20 次维护后恢复，再调用维护，各新增 1 次发送。对照组已受理但确认丢失只调用 1 次，一次未受理后恢复调用 2 次。

**证据**　同名 .time 为 UTC 及进程退出码，混合脚本应看对应子项。

- [simulation/quota.log](evidence/simulation/quota.log) 19:07:37–19:07:38，退出 1 · [simulation/quota.mjs](evidence/simulation/quota.mjs)
- [simulation/reporting.log](evidence/simulation/reporting.log) 19:07:53–19:07:53，退出 0 · [simulation/reporting.mjs](evidence/simulation/reporting.mjs)
- [simulation/cadence.log](evidence/simulation/cadence.log) 19:08:24–19:08:25，退出 0 · [simulation/cadence.mjs](evidence/simulation/cadence.mjs)

**建议分派**　result-delivery / worker-manager，可靠性与通知负责人。人员未指定。

**临时处理与定位假设**　区分未受理与确认迟到。建议有上限的退避，重连后立即核对原键。 index.server.ts 301–307 行、server/result-delivery.ts 100–185 行。检查 send 抛错后是否记录下次重试时间。人工推进 Date，未测真实网络流量、成本或延迟。

**关闭条件**　建议值待确认。相同 20 轮每组发送尝试不超过 6 次，恢复后一个维护周期内核对。最终仅一份且编辑、撤回不变。 订阅开关互换，涵盖已受理丢确认、未受理、恢复、用户撤回。回归 O01、O02、D05、F01、F02。

**修复与复测**　修复版本未定，未收到修复构建。复测人、日期和复测证据待登记。建议目标待确认，未复测。

## 四、未测、阻塞与证据不足

| 范围 | 记录数 | 已尝试及仍缺条件 | 解阻责任与补测 |
| --- | --- | --- | --- |
| G01–G08 三机 | 24 | 已读现有身份、运行路径及状态。隔离边界、封存条件和获准候选不完整。 | 环境与交付负责人按上方门禁逐步复核。 |
| S 至 F 组真机 | 241 | 仅核范围和预期。G 未通过，所有真实执行或录屏缺失。 | 真机 QA 按原方向及各组前提留取设备、CLI、标记、时间和交付证据。 |
| H06-01、H07-01、M07-01、F03-01 | 4 | Windows 无可核对的隔离副本测试根。macOS 已单测。 | Windows QA 在可回退副本补跑，不能把路径桩计入。 |
| Z01、Z02、Z03 | 25 | 独立工作树已执行，未取得获准源码与包的一致性凭据。 | 交付负责人供包，自动化 QA 重新核清单与每个子测试。 |
| Z04-01 至 Z04-03 | 3 | 未建真机测试资源，原在途对象与残留无法核账。 | 三机环境负责人逐端收尾，保存失败现场，登记保留时限。 |
| Z05-01 | 1 | 材料已编制，接收、回归负责人和签收时间待确认。 | 测试负责人登记接收人与回归人，按授权完成交接。 |

完整 298 条逐条见 [BLOCKED.tsv](BLOCKED.tsv)，含前置、复现、预期、实际、次数、环境、阻塞影响、责任模块、验收标准及追踪记录。部分验证不转为通过，工作簿的“齐全”仅指已填写必要栏位。收尾未完成，现有业务环境未做清场。

## 自动化与证据复核

仅针对 WS-7d673f7ab72c，独立 macOS 26.4 arm64，Node 24.17.0，npm 11.13.0。按锁文件独立 npm ci，清空外部 Git 远程并隔离 HOME 与 TMPDIR。详见[逐命令、时间和退出码](evidence/automation/run.tsv)、[执行脚本](evidence/automation/commands.txt)、[安装日志](evidence/automation/ci.log)与[套件统计](evidence/automation/suites.json)。安装有弃用提示，未升级包或改锁文件。

类型检查、git diff --check 和新增文件尾空白核对退出码均为 0。无输出的日志按命令表退出码核验。清单见 [91 项核验](evidence/automation/after.txt)。

| 命令组 | 实跑 / 通过 | 失败 | 取消 | 跳过 | 待办 | 退出码 | 报告 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| npm test | 299 / 299 | 0 | 0 | 0 | 0 | 0 | [automation/full.log](evidence/automation/full.log) |
| V3 | 38 / 38 | 0 | 0 | 0 | 0 | 0 | [automation/v3.log](evidence/automation/v3.log) |
| QA2 与编排串行 | 144 / 144 | 0 | 0 | 0 | 0 | 0 | [automation/serial.log](evidence/automation/serial.log) |
| 边界与记忆 | 27 / 27 | 0 | 0 | 0 | 0 | 0 | [automation/memory.log](evidence/automation/memory.log) |

完整套件发现 21 个 .test.mjs 文件，299 个不同子测试。逐文件独立 TAP 与全量日志按标题逐项匹配，专项结果无冲突，无未执行项。[子测试与两份日志行号](evidence/automation/tests.tsv) · [失败、取消、跳过、待办、缺失清单](evidence/automation/exceptions.json)。专项与分文件结果均不叠加。该清单只针对原始套件，额外回放失败另列。

**遵守不提交约束的夹具差异**　tests/v3-inbox.test.mjs 的临时仓库原本会尝试创建空提交。仅在隔离测试进程的 PATH 中拦截该夹具，用既有 HEAD 为临时工作树提供基点，拒绝 push。全量、V3、逐文件合计 3 次复用。未创建提交。真实临时工作树操作保留，空提交初始化本身没有按原命令运行。[拦截范围](evidence/automation/git-fixture.txt) · [命中记录](evidence/automation/fixture.log)。

| 执行编号 | 文件 | 子测试 | 全量与单跑 | 原始报告 |
| --- | --- | --- | --- | --- |
| [Z02-01](records/Z.md#z02-01) | boundaries.test.mjs | 2 / 2 | 逐名相符，#1–2 | [automation/files/boundaries.log](evidence/automation/files/boundaries.log) |
| [Z02-02](records/Z.md#z02-02) | core-bot.test.mjs | 38 / 38 | 逐名相符，#3–40 | [automation/files/core-bot.log](evidence/automation/files/core-bot.log) |
| [Z02-03](records/Z.md#z02-03) | interaction.test.mjs | 40 / 40 | 逐名相符，#41–80 | [automation/files/interaction.log](evidence/automation/files/interaction.log) |
| [Z02-04](records/Z.md#z02-04) | memory-panel.test.mjs | 5 / 5 | 逐名相符，#81–85 | [automation/files/memory-panel.log](evidence/automation/files/memory-panel.log) |
| [Z02-05](records/Z.md#z02-05) | memory.test.mjs | 25 / 25 | 逐名相符，#86–110 | [automation/files/memory.log](evidence/automation/files/memory.log) |
| [Z02-06](records/Z.md#z02-06) | orchestration.test.mjs | 71 / 71 | 逐名相符，#111–181 | [automation/files/orchestration.log](evidence/automation/files/orchestration.log) |
| [Z02-07](records/Z.md#z02-07) | qa2-archived.test.mjs | 1 / 1 | 逐名相符，#182–182 | [automation/files/qa2-archived.log](evidence/automation/files/qa2-archived.log) |
| [Z02-08](records/Z.md#z02-08) | qa2-decisions.test.mjs | 4 / 4 | 逐名相符，#183–186 | [automation/files/qa2-decisions.log](evidence/automation/files/qa2-decisions.log) |
| [Z02-09](records/Z.md#z02-09) | qa2-delivery.test.mjs | 17 / 17 | 逐名相符，#187–203 | [automation/files/qa2-delivery.log](evidence/automation/files/qa2-delivery.log) |
| [Z02-10](records/Z.md#z02-10) | qa2-idle.test.mjs | 2 / 2 | 逐名相符，#204–205 | [automation/files/qa2-idle.log](evidence/automation/files/qa2-idle.log) |
| [Z02-11](records/Z.md#z02-11) | qa2-links.test.mjs | 3 / 3 | 逐名相符，#206–208 | [automation/files/qa2-links.log](evidence/automation/files/qa2-links.log) |
| [Z02-12](records/Z.md#z02-12) | qa2-pause-write.test.mjs | 19 / 19 | 逐名相符，#209–227 | [automation/files/qa2-pause-write.log](evidence/automation/files/qa2-pause-write.log) |
| [Z02-13](records/Z.md#z02-13) | qa2-primary-status.test.mjs | 6 / 6 | 逐名相符，#228–233 | [automation/files/qa2-primary-status.log](evidence/automation/files/qa2-primary-status.log) |
| [Z02-14](records/Z.md#z02-14) | qa2-quota.test.mjs | 19 / 19 | 逐名相符，#234–252 | [automation/files/qa2-quota.log](evidence/automation/files/qa2-quota.log) |
| [Z02-15](records/Z.md#z02-15) | qa2-snapshot.test.mjs | 1 / 1 | 逐名相符，#253–253 | [automation/files/qa2-snapshot.log](evidence/automation/files/qa2-snapshot.log) |
| [Z02-16](records/Z.md#z02-16) | qa2-source.test.mjs | 1 / 1 | 逐名相符，#254–254 | [automation/files/qa2-source.log](evidence/automation/files/qa2-source.log) |
| [Z02-17](records/Z.md#z02-17) | surface.test.mjs | 7 / 7 | 逐名相符，#255–261 | [automation/files/surface.log](evidence/automation/files/surface.log) |
| [Z02-18](records/Z.md#z02-18) | v3-execution.test.mjs | 16 / 16 | 逐名相符，#262–277 | [automation/files/v3-execution.log](evidence/automation/files/v3-execution.log) |
| [Z02-19](records/Z.md#z02-19) | v3-history.test.mjs | 6 / 6 | 逐名相符，#278–283 | [automation/files/v3-history.log](evidence/automation/files/v3-history.log) |
| [Z02-20](records/Z.md#z02-20) | v3-inbox.test.mjs | 13 / 13 | 逐名相符，#284–296 | [automation/files/v3-inbox.log](evidence/automation/files/v3-inbox.log) |
| [Z02-21](records/Z.md#z02-21) | v3-observer.test.mjs | 3 / 3 | 逐名相符，#297–299 | [automation/files/v3-observer.log](evidence/automation/files/v3-observer.log) |

### 首次失败与补测轨迹

额外回放脚本调用工作树模块、合成输入、临时磁盘或宿主桩。每次的脚本、原始脱敏输出与 UTC 起止及退出码分开保存。[全部运行与失败断言](evidence/replays.tsv) 包含夹具错误、重复取证及已登记问题。一个脚本中其他子项失败不掩盖该项独立断言。未因重跑覆盖首败，未修产品。

| 首轮证据（保留原退出状态） | 复核与归类 |
| --- | --- |
| copy/disk01 → disk02 → identity | H06 首轮误把搜索预览当原文且复用了旧副本写路径。改按结果 ID 定位并将旧源和 V3 写入分开后旧摘要不变。H07 首次全对象比较混入未定义字段，按持久化身份与收件箱重验仍失败。F03 首轮比对别名，改按规范 ID 再验，另存 disk03、disk04。 |
| copy/archive → archive2 | A05 从同时改项目 ID 与名称细分为两项和组合，正负对照仍支持 CB-02。 |
| copy/recovery → recovery2 | Q08 首次仅删除父标签，原生 parentAgentId 仍在。移除两种来源后缺绑定未读。补看新建任务实际配置，已登记 CB-03。 |
| simulation/cases01 → cases01b | C05 首次按文本命中用户旧命令和 Bot 原文引用。按角色与 ID 区分只有 1 条用户源，无新执行。 |
| simulation/cases03 → cases03b | A07 首轮缺空子会话清单，补宿主列表。O06 首轮直接改状态与单次调度未走取消路径，改用公开取消及维护后检查传播。 |
| simulation/transit → transit2，binding → binding2 | D05 第二次点击已过期，记录显式拒绝与零新增调用。C03 首轮未按许可等待态取样，重做挂起许可和 24 个操作。 |
| simulation/sessions → sessions2 | L09 首次期待两个候选主会话可自动选一，实际拒绝歧义。追加唯一绑定正例，恢复三条历史。 |
| simulation/matrix → matrix2 | O11 首轮审批桩漏主会话 getState。补齐后逐项记录真实拒绝原因，48 次无越界访问。 |
| simulation/quota → reporting → cadence | O14 初次以持续未受理的通道断言应有补偿，两组当时均无可见答复。补测持续断路、丢确认和恢复。断路保留待交付，恢复后每轮仅一份。重复尝试另列 CB-05。Q02 在混合脚本中的 20 项独立通过。 |
| simulation/review → reviewTool | A09 首轮管理器请求危险模式。工具入口补两类工作区、6 组错源及文件摘要，仍见相同参数。 |
| simulation/cards → cards2 → cards3 | U08 首次漏完成记录时多出文字。cards2 的 late 分支在复制事件后才改原数组，无法单独证明时序。cards3 改用宿主正在读取的事件集合，复现晚到和缺失，及时到达对照均正常。 |

## 发布、复测与接收

本批保留首败，工单待分派。获准构建到位后另开工作簿复测。逐项执行原场景、相反方向、异常条件和相邻项，再对实际候选重跑全部套件和 340 个范围。仅当每一范围证据齐全才判测完。发布由责任人按未关闭风险另行决定。

测试签字负责人、开发接收人、回归负责人、接收时间、确认方式和复测日期均待登记。交付物留在本地，未通知外部。

[交付复核与本机临时资源收尾](evidence/CLOSEOUT.md) · [计数与工作簿校验](summary/verification.json) · [20 个工具调用对照](evidence/baseline/tool-calls.tsv)。
