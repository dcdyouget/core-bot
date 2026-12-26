# Core Bot · CB-261226-E53E · 复测清单

**未完整，暂缓发布。** [交接报告](QA_DEV_HANDOFF.md) · [已填执行表](Core-Bot-Full-QA.xlsx) · [340 条复测底表](RETEST-340.tsv) · [298 条阻塞](BLOCKED.tsv)。每个组名进入按执行编号展开的完整记录。复测底表按范围预留构建、人员、时间、结果与证据列，请保留本批原件。

## 先决条件与顺序

- [ ] 环境负责人确认三台测试用户或快照、独立数据与共享边界和旧任务归属。交付负责人给出获准构建、原包及逐文件清单。仅在专用环境操作，按 G01 到 G08 逐步收齐三端证据。旧组保持隔离。

- [ ] 完成空白首启与 A 无项目用例。S04–S06 同录，比较三个脚本及 Worker 时间交集并验证第四条引用。再补 A 项目并独立轮换六方向。D01–D04 每个方向都要填实际发布者、交付键、消息 ID、数量、丢失与重复数。

- [ ] 修复验证先复现旧构建首败，再用修复包重复同一输入、交换角色和条件。保留卡片、交付键、调用次数和文件前后摘要。未复现时保留现场，不以一次绿灯关闭。

- [ ] 完整复跑 138 条用例对映的 340 个范围，核对各模块原始回归、两平台副本和真实手机。按交付时实际文件清单增补新增测试。对同一候选执行完整、专项和逐文件核对。旧工作树结果不结转。

- [ ] 保存证据后按 Z04 逐机核账，仅清本批资源并复核旧内容未回流。Z05 记录 QA 与开发接收、签收时间及下次复测日期。另行判断发布风险。

## 修复验收

- [ ] [CB-01 · P0 · 身份日志整份丢失后旧消息重新编号并允许派发](tickets/CB-01.md)　H07-02。Windows 和 macOS 分别复跑丢失、截断、改名。保持 ID 不变，新增任务与会话均为 0。恢复可信原件后序号继续，空白初始化与正常旧迁移可用。 H04–H06、F03、P03、D05，依次做改名、仅头部、整份缺失、恢复、纯空白对照，再验证双向合并。

- [ ] [CB-03 · P0 · 只读评审与历史摘要新任务请求完全访问模式](tickets/CB-03.md)　A09-01、Q08-01。两入口、两个工作区和摘要流程均无危险模式。错源 0 创建。由真实受限工具验证写入被拒且文件摘要不变，普通获准实现仍可工作。 互换受限和完全访问的主会话，交叉来源、工作区和提供方。回归 C03、C04、T07、O04、O11、Q07、Q08 和原自动化 #13、130、204、290、293。

- [ ] [CB-02 · P1 · 归档链接项目不符仍显示原项目回复](tickets/CB-02.md)　A05-01。本地和远端互换项目。ID 错配或无法核实时 0 读取，旧内容清除。名称变化须展示权威值。可信项只读，切换不串页。 互换 shop 和 blue，再交换来源与查看端。回归 A04、A06、R03、T04、O11 及归档切换时的缓存。

- [ ] [CB-04 · P1 · 决策卡已出，重复完成事件额外发布文字](tickets/CB-04.md)　U08-01。两种异常时序各 3 次，重复回调和重载后均 1 卡、0 额外文字。主动发言不重复，无卡仅终答恰好 1 份，后一轮正常。 交换工具回执和终态的先后顺序，补无卡、已发消息、仅叙述、重复事件、重载。回归 U09、A01、A03、O14、D05。

- [ ] [CB-05 · P2 · 普通任务汇报超时时逐周期重复尝试](tickets/CB-05.md)　O14-01。建议值待确认。相同 20 轮每组发送尝试不超过 6 次，恢复后一个维护周期内核对。最终仅一份且编辑、撤回不变。 订阅开关互换，涵盖已受理丢确认、未受理、恢复、用户撤回。回归 O01、O02、D05、F01、F02。

## 分组明细

| 分组与逐条证据 | 用例 | 执行记录 | 通过 | 失败 | 阻塞 | 失败用例 |
| --- | --- | --- | --- | --- | --- | --- |
| [G · 三机清场、安装和开测门禁](records/G.md) | 8 | 24 | 0 | 0 | 24 | — |
| [S · 跨机主流程与连续输入](records/S.md) | 8 | 10 | 0 | 0 | 10 | — |
| [L · 启动和设置](records/L.md) | 9 | 23 | 2 | 0 | 21 | — |
| [U · 消息、搜索与回复](records/U.md) | 10 | 29 | 1 | 1 | 27 | U08 |
| [T · 目标及工具授权](records/T.md) | 7 | 20 | 2 | 0 | 18 | — |
| [P · 并发、目录互斥与追问](records/P.md) | 10 | 24 | 2 | 0 | 22 | — |
| [H · 历史、身份与迁移](records/H.md) | 9 | 15 | 3 | 1 | 11 | H07 |
| [M · 共同记忆](records/M.md) | 11 | 20 | 6 | 0 | 14 | — |
| [R · 监控、待办和会话](records/R.md) | 4 | 12 | 0 | 0 | 12 | — |
| [D · 唯一终答与回执](records/D.md) | 6 | 28 | 1 | 0 | 27 | — |
| [C · 控制权和绑定](records/C.md) | 5 | 12 | 2 | 0 | 10 | — |
| [O · 计划、交接、委员会与顾问](records/O.md) | 15 | 33 | 6 | 0 | 27 | — |
| [Q · 模型与暂停恢复](records/Q.md) | 8 | 10 | 6 | 1 | 3 | Q08 |
| [A · 决策、权限与归档](records/A.md) | 9 | 15 | 3 | 2 | 10 | A05、A09 |
| [N · 原生输入与兼容回归](records/N.md) | 8 | 22 | 1 | 0 | 21 | — |
| [F · 可靠性与体验](records/F.md) | 6 | 14 | 2 | 0 | 12 | — |
| [Z · 自动化及收尾](records/Z.md) | 5 | 29 | 0 | 0 | 29 | — |

## 用例状态及执行编号

含失败优先于未完成。序号链接指向首轮实际、预期、阻塞原因与解阻步骤。没有通过和失败的范围均为阻塞。

| 用例 | 级别与方式 | 原需求 | 场景 | 本次状态 | 执行编号与范围 |
| --- | --- | --- | --- | --- | --- |
| G01 | P0 真机 | 准备 | 确认测试边界和停止旧任务 | 未完成 | [G01-01](records/G.md#g01-01) W / [G01-02](records/G.md#g01-02) M / [G01-03](records/G.md#g01-03) A |
| G02 | P0 真机 | 准备 | 关闭旧同步并保留回退副本 | 未完成 | [G02-01](records/G.md#g02-01) W / [G02-02](records/G.md#g02-02) M / [G02-03](records/G.md#g02-03) A |
| G03 | P0 真机 | 准备 | 清空旧消息、任务、记忆与会话 | 未完成 | [G03-01](records/G.md#g03-01) W / [G03-02](records/G.md#g03-02) M / [G03-03](records/G.md#g03-03) A |
| G04 | P0 真机 | 准备 | 确定最新交付包和版本 | 未完成 | [G04-01](records/G.md#g04-01) W / [G04-02](records/G.md#g04-02) M / [G04-03](records/G.md#g04-03) A |
| G05 | P0 真机 | 准备 | 三机安装并核实实际加载路径 | 未完成 | [G05-01](records/G.md#g05-01) W / [G05-02](records/G.md#g05-02) M / [G05-03](records/G.md#g05-03) A |
| G06 | P0 真机 | 准备 | 首次打开前与打开后都无旧数据 | 未完成 | [G06-01](records/G.md#g06-01) W / [G06-02](records/G.md#g06-02) M / [G06-03](records/G.md#g06-03) A |
| G07 | P0 真机 | 准备 | 仅连接本轮三机并防止旧数据回流 | 未完成 | [G07-01](records/G.md#g07-01) W / [G07-02](records/G.md#g07-02) M / [G07-03](records/G.md#g07-03) A |
| G08 | P0 真机 | 准备 | 创建隔离项目及初始授权 | 未完成 | [G08-01](records/G.md#g08-01) W / [G08-02](records/G.md#g08-02) M / [G08-03](records/G.md#g08-03) A |
| S01 | P0 真机 | V3-01 | 本机 CLI 与新旧输入入口 | 未完成 | [S01-01](records/S.md#s01-01) W→M |
| S02 | P0 真机 | V3-01 | Windows 操作 Mac mini | 未完成 | [S02-01](records/S.md#s02-01) W→M |
| S03 | P0 真机 | V3-01 | 反向操作且无需第三机 | 未完成 | [S03-01](records/S.md#s03-01) M→W |
| S04 | P0 真机 | V3-07 | 连发三条独立请求 | 未完成 | [S04-01](records/S.md#s04-01) W→M |
| S05 | P0 真机 | V3-07 | 第四条只补充第一条 | 未完成 | [S05-01](records/S.md#s05-01) W→M |
| S06 | P0 真机 | V3-03 | 监控栏能认出每条任务 | 未完成 | [S06-01](records/S.md#s06-01) W→M |
| S07 | P0 真机 | V3-06 | 换机后记住新约定 | 未完成 | [S07-01](records/S.md#s07-01) W→M / [S07-02](records/S.md#s07-02) M→A / [S07-03](records/S.md#s07-03) A→W |
| S08 | P0 真机 | V3-06 | 换设备接续和单独停止 | 未完成 | [S08-01](records/S.md#s08-01) 三机联测 |
| L01 | P0 真机 | TC-REG-01 | 无项目启动与后台复用 | 未完成 | [L01-01](records/L.md#l01-01) W / [L01-02](records/L.md#l01-02) M / [L01-03](records/L.md#l01-03) A |
| L02 | P1 真机 | 入口 | 注册、禁用与重载 | 未完成 | [L02-01](records/L.md#l02-01) W / [L02-02](records/L.md#l02-02) M / [L02-03](records/L.md#l02-03) A |
| L03 | P0 真机 | 设置 | 设置按主机保存及重置 | 未完成 | [L03-01](records/L.md#l03-01) W / [L03-02](records/L.md#l03-02) M / [L03-03](records/L.md#l03-03) A |
| L04 | P1 模拟 | 设置 | 设置读取失败和并发覆盖 | 通过 | [L04-01](records/L.md#l04-01) 隔离回放 |
| L05 | P0 真机 | TC-ORCH-03 | 主会话及 Worker 模型设置优先级 | 未完成 | [L05-01](records/L.md#l05-01) W / [L05-02](records/L.md#l05-02) M / [L05-03](records/L.md#l05-03) A |
| L06 | P1 真机 | 设置 | 四个内置预设和两种工作区 | 未完成 | [L06-01](records/L.md#l06-01) W / [L06-02](records/L.md#l06-02) M / [L06-03](records/L.md#l06-03) A |
| L07 | P1 真机 | 通知 | 决策和任务通知独立开关 | 未完成 | [L07-01](records/L.md#l07-01) W / [L07-02](records/L.md#l07-02) M / [L07-03](records/L.md#l07-03) A |
| L08 | P1 真机 | 设置 | 归档设置保存与范围 | 未完成 | [L08-01](records/L.md#l08-01) W / [L08-02](records/L.md#l08-02) M / [L08-03](records/L.md#l08-03) A |
| L09 | P0 模拟 | 会话 | 主会话丢失和旧工作区 | 通过 | [L09-01](records/L.md#l09-01) 隔离回放 |
| U01 | P1 真机 | 聊天 | 复制与整条或局部引用 | 未完成 | [U01-01](records/U.md#u01-01) W / [U01-02](records/U.md#u01-02) M / [U01-03](records/U.md#u01-03) A |
| U02 | P0 真机 | TC-REG-04 | 内容与项目搜索、历史分页 | 未完成 | [U02-01](records/U.md#u02-01) W / [U02-02](records/U.md#u02-02) M / [U02-03](records/U.md#u02-03) A |
| U03 | P1 真机 | 聊天 | 未读、自动滚动与消息预览 | 未完成 | [U03-01](records/U.md#u03-01) W / [U03-02](records/U.md#u03-02) M / [U03-03](records/U.md#u03-03) A |
| U04 | P0 真机 | 聊天 | 离线重试与新草稿相互隔离 | 未完成 | [U04-01](records/U.md#u04-01) W / [U04-02](records/U.md#u04-02) M / [U04-03](records/U.md#u04-03) A |
| U05 | P0 真机 | V3-12 | 快捷键、边界长度与空内容 | 未完成 | [U05-01](records/U.md#u05-01) W / [U05-02](records/U.md#u05-02) M / [U05-03](records/U.md#u05-03) A |
| U06 | P1 真机 | V3-12 | 桌面、Web 和手机适配 | 未完成 | [U06-01](records/U.md#u06-01) W 桌面 / [U06-02](records/U.md#u06-02) M 桌面 / [U06-03](records/U.md#u06-03) A 桌面 / [U06-04](records/U.md#u06-04) Web 宽屏 / [U06-05](records/U.md#u06-05) Web 窄屏 / [U06-06](records/U.md#u06-06) 手机 |
| U07 | P0 真机 | TC-REG-03 | 旧主会话和 Worker 同轮汇报 | 未完成 | [U07-01](records/U.md#u07-01) W / [U07-02](records/U.md#u07-02) M / [U07-03](records/U.md#u07-03) A |
| U08 | P0 模拟 | 原生消息 | 主动发布与兜底、编辑和撤回 | 失败 | [U08-01](records/U.md#u08-01) 隔离回放 |
| U09 | P0 模拟 | V3-12 | 原生合批与插话来源 | 通过 | [U09-01](records/U.md#u09-01) 隔离回放 |
| U10 | P1 真机 | 入口 | 待确认操作和关闭提醒 | 未完成 | [U10-01](records/U.md#u10-01) W / [U10-02](records/U.md#u10-02) M / [U10-03](records/U.md#u10-03) A |
| T01 | P0 真机 | 目标 | 切换自动、机器和精确项目 | 未完成 | [T01-01](records/T.md#t01-01) W / [T01-02](records/T.md#t01-02) M / [T01-03](records/T.md#t01-03) A |
| T02 | P0 真机 | 目标 | 三机六方向和断开第三机 | 未完成 | [T02-01](records/T.md#t02-01) W→M / [T02-02](records/T.md#t02-02) M→W / [T02-03](records/T.md#t02-03) W→A / [T02-04](records/T.md#t02-04) A→W / [T02-05](records/T.md#t02-05) M→A / [T02-06](records/T.md#t02-06) A→M |
| T03 | P0 真机 | 目标 | 目标动态增删、同名与脱机 | 未完成 | [T03-01](records/T.md#t03-01) W / [T03-02](records/T.md#t03-02) M / [T03-03](records/T.md#t03-03) A |
| T04 | P0 模拟 | 目标 | 根路径、分页和登记冲突 | 通过 | [T04-01](records/T.md#t04-01) 隔离回放 |
| T05 | P0 真机 | TC-ORCH-03 | 重复派发与工作区复用 | 未完成 | [T05-01](records/T.md#t05-01) W / [T05-02](records/T.md#t05-02) M / [T05-03](records/T.md#t05-03) A |
| T06 | P0 真机 | TC-REG-02 | 多会话精确跳转与折叠 | 未完成 | [T06-01](records/T.md#t06-01) W / [T06-02](records/T.md#t06-02) M / [T06-03](records/T.md#t06-03) A |
| T07 | P0 模拟 | TC-ORCH-09 | 查询工具与执行工具分权 | 通过 | [T07-01](records/T.md#t07-01) 隔离回放 |
| P01 | P0 真机 | V3-07 | 发送后立刻换目标 | 未完成 | [P01-01](records/P.md#p01-01) W→M / [P01-02](records/P.md#p01-02) M→A / [P01-03](records/P.md#p01-03) A→W |
| P02 | P0 真机 | V3-07 | 含糊的修改先问清楚 | 未完成 | [P02-01](records/P.md#p02-01) W / [P02-02](records/P.md#p02-02) M / [P02-03](records/P.md#p02-03) A |
| P03 | P0 模拟 | V3-07 | 重复提交与回执乱序 | 通过 | [P03-01](records/P.md#p03-01) 隔离回放 |
| P04 | P0 真机 | V3-08 | 任务满载仍能查记忆 | 未完成 | [P04-01](records/P.md#p04-01) 三机联测 |
| P05 | P0 真机 | V3-08 | 长终答不挤掉原生回复 | 未完成 | [P05-01](records/P.md#p05-01) W→M / [P05-02](records/P.md#p05-02) M→A / [P05-03](records/P.md#p05-03) A→W |
| P06 | P0 真机 | V3-09 | 第四项排队且可精准取消 | 未完成 | [P06-01](records/P.md#p06-01) W→M / [P06-02](records/P.md#p06-02) M→A / [P06-03](records/P.md#p06-03) A→W |
| P07 | P0 真机 | V3-09 | 跨机争用同一真实目录 | 未完成 | [P07-01](records/P.md#p07-01) W→M / [P07-02](records/P.md#p07-02) M→A / [P07-03](records/P.md#p07-03) A→W |
| P08 | P1 真机 | V3-09 | 隔离工作区互不阻塞 | 未完成 | [P08-01](records/P.md#p08-01) W / [P08-02](records/P.md#p08-02) M / [P08-03](records/P.md#p08-03) A |
| P09 | P0 模拟 | V3-09 | 等待审批释放计算资源 | 通过 | [P09-01](records/P.md#p09-01) 隔离回放 |
| P10 | P0 真机 | V3-09 | 旧入口与新入口同目录冲突 | 未完成 | [P10-01](records/P.md#p10-01) W→M / [P10-02](records/P.md#p10-02) M→A / [P10-03](records/P.md#p10-03) A→W |
| H01 | P0 真机 | V3-06 | 同名项目的约定不会串用 | 未完成 | [H01-01](records/H.md#h01-01) 三机联测 |
| H02 | P0 真机 | V3-04 | 只靠共享文件也能合并 | 未完成 | [H02-01](records/H.md#h02-01) 三机联测 |
| H03 | P0 真机 | V3-04 | 离线历史、引用和撤回 | 未完成 | [H03-01](records/H.md#h03-01) 三机联测 |
| H04 | P0 模拟 | V3-04 | 设备内全局递增且重启不撞号 | 通过 | [H04-01](records/H.md#h04-01) 隔离回放 |
| H05 | P0 模拟 | V3-04 | 乱序、缺口和损坏尾行 | 通过 | [H05-01](records/H.md#h05-01) 隔离回放 |
| H06 | P0 副本 | V3-05 | 旧记录迁移、中断与回退 | 未完成 | [H06-01](records/H.md#h06-01) Windows 副本 / [H06-02](records/H.md#h06-02) macOS 副本 |
| H07 | P0 副本 | V3-05 | 身份异常时安全停发 | 失败 | [H07-01](records/H.md#h07-01) Windows 副本 / [H07-02](records/H.md#h07-02) macOS 副本 |
| H08 | P1 真机 | V3-06 | 更正和遗忘传播 | 未完成 | [H08-01](records/H.md#h08-01) W→M / [H08-02](records/H.md#h08-02) M→A / [H08-03](records/H.md#h08-03) A→W |
| H09 | P1 真机 | V3-04 | 文件分发中断后自动补齐 | 未完成 | [H09-01](records/H.md#h09-01) W→M / [H09-02](records/H.md#h09-02) M→A / [H09-03](records/H.md#h09-03) A→W |
| M01 | P0 真机 | 记忆 | 新增、重复和近似偏好 | 未完成 | [M01-01](records/M.md#m01-01) W / [M01-02](records/M.md#m01-02) M / [M01-03](records/M.md#m01-03) A |
| M02 | P0 真机 | 记忆 | 确认结果与记忆分开保存 | 未完成 | [M02-01](records/M.md#m02-01) W / [M02-02](records/M.md#m02-02) M / [M02-03](records/M.md#m02-03) A |
| M03 | P1 真机 | 记忆 | 多语言检索与时间边界 | 未完成 | [M03-01](records/M.md#m03-01) W / [M03-02](records/M.md#m03-02) M / [M03-03](records/M.md#m03-03) A |
| M04 | P0 副本 | 记忆 | 合并、遗忘和不可恢复旧正文 | 通过 | [M04-01](records/M.md#m04-01) 隔离副本 |
| M05 | P0 模拟 | 记忆 | 敏感文本拦截 | 通过 | [M05-01](records/M.md#m05-01) 隔离回放 |
| M06 | P1 模拟 | 记忆 | 启动上下文容量和项目优先 | 通过 | [M06-01](records/M.md#m06-01) 隔离回放 |
| M07 | P0 副本 | 记忆 | 日志折叠、中断和损坏恢复 | 未完成 | [M07-01](records/M.md#m07-01) Windows 副本 / [M07-02](records/M.md#m07-02) macOS 副本 |
| M08 | P0 模拟 | 记忆 | 分页同步、混版与失败恢复 | 通过 | [M08-01](records/M.md#m08-01) 隔离回放 |
| M09 | P0 真机 | TC-REG-04 | 中继、单向连接与聊天授权 | 未完成 | [M09-01](records/M.md#m09-01) 三机联测 |
| M10 | P0 模拟 | 记忆 | 配对错误和私有数据隔离 | 通过 | [M10-01](records/M.md#m10-01) 隔离回放 |
| M11 | P0 真机 | V3-06 | 换机能复述上次任务并继续 | 未完成 | [M11-01](records/M.md#m11-01) W→M / [M11-02](records/M.md#m11-02) M→A / [M11-03](records/M.md#m11-03) A→W |
| R01 | P0 真机 | V3-02 | 弱网时不打扰用户 | 未完成 | [R01-01](records/R.md#r01-01) W→M / [R01-02](records/R.md#r01-02) M→A / [R01-03](records/R.md#r01-03) A→W |
| R02 | P0 真机 | V3-03 | 待办与运行数来自真实会话 | 未完成 | [R02-01](records/R.md#r02-01) W→M / [R02-02](records/R.md#r02-02) M→A / [R02-03](records/R.md#r02-03) A→W |
| R03 | P1 真机 | V3-03 | 自定义名称和返回现场 | 未完成 | [R03-01](records/R.md#r03-01) W / [R03-02](records/R.md#r03-02) M / [R03-03](records/R.md#r03-03) A |
| R04 | P0 真机 | V3-11 | 手动会话不能被 Bot 接管 | 未完成 | [R04-01](records/R.md#r04-01) W / [R04-02](records/R.md#r04-02) M / [R04-03](records/R.md#r04-03) A |
| D01 | P0 真机 | V3-10 | 允许执行端发布，发起端在线 | 未完成 | [D01-01](records/D.md#d01-01) W→M / [D01-02](records/D.md#d01-02) M→W / [D01-03](records/D.md#d01-03) W→A / [D01-04](records/D.md#d01-04) A→W / [D01-05](records/D.md#d01-05) M→A / [D01-06](records/D.md#d01-06) A→M |
| D02 | P0 真机 | V3-10 | 允许执行端发布，发起端离线 | 未完成 | [D02-01](records/D.md#d02-01) W→M / [D02-02](records/D.md#d02-02) M→W / [D02-03](records/D.md#d02-03) W→A / [D02-04](records/D.md#d02-04) A→W / [D02-05](records/D.md#d02-05) M→A / [D02-06](records/D.md#d02-06) A→M |
| D03 | P0 真机 | V3-10 | 由发起端领取，发起端在线 | 未完成 | [D03-01](records/D.md#d03-01) W→M / [D03-02](records/D.md#d03-02) M→W / [D03-03](records/D.md#d03-03) W→A / [D03-04](records/D.md#d03-04) A→W / [D03-05](records/D.md#d03-05) M→A / [D03-06](records/D.md#d03-06) A→M |
| D04 | P0 真机 | V3-10 | 由发起端领取，发起端离线 | 未完成 | [D04-01](records/D.md#d04-01) W→M / [D04-02](records/D.md#d04-02) M→W / [D04-03](records/D.md#d04-03) W→A / [D04-04](records/D.md#d04-04) A→W / [D04-05](records/D.md#d04-05) M→A / [D04-06](records/D.md#d04-06) A→M |
| D05 | P0 模拟 | V3-10 | 送达前丢包与回执丢失 | 通过 | [D05-01](records/D.md#d05-01) 隔离回放 |
| D06 | P0 真机 | V3-10 | 授权撤销与旧版目标 | 未完成 | [D06-01](records/D.md#d06-01) W→M / [D06-02](records/D.md#d06-02) M→A / [D06-03](records/D.md#d06-03) A→W |
| C01 | P0 真机 | V3-11 | 连接、查看与控制分级 | 未完成 | [C01-01](records/C.md#c01-01) W→M / [C01-02](records/C.md#c01-02) M→W / [C01-03](records/C.md#c01-03) W→A / [C01-04](records/C.md#c01-04) A→W / [C01-05](records/C.md#c01-05) M→A / [C01-06](records/C.md#c01-06) A→M |
| C02 | P0 真机 | V3-11 | 两台设备抢答同一许可 | 未完成 | [C02-01](records/C.md#c02-01) 三机联测 |
| C03 | P0 模拟 | V3-11 | 替换绑定与旧轮操作 | 通过 | [C03-01](records/C.md#c03-01) 隔离回放 |
| C04 | P0 真机 | V3-11 | 只读诉求和高权限防护 | 未完成 | [C04-01](records/C.md#c04-01) W / [C04-02](records/C.md#c04-02) M / [C04-03](records/C.md#c04-03) A |
| C05 | P0 模拟 | V3-06 | 历史里的命令不会被执行 | 通过 | [C05-01](records/C.md#c05-01) 隔离回放 |
| O01 | P0 真机 | TC-ORCH-01 | 原生订阅与重载后汇报 | 未完成 | [O01-01](records/O.md#o01-01) W→M / [O01-02](records/O.md#o01-02) M→A / [O01-03](records/O.md#o01-03) A→W |
| O02 | P0 真机 | TC-ORCH-02 | 未订阅时的完成和失败补偿 | 未完成 | [O02-01](records/O.md#o02-01) W→M / [O02-02](records/O.md#o02-02) M→A / [O02-03](records/O.md#o02-03) A→W |
| O03 | P0 真机 | TC-ORCH-03 | 按任务自动选模和显式选择 | 未完成 | [O03-01](records/O.md#o03-01) W→M / [O03-02](records/O.md#o03-02) M→A / [O03-03](records/O.md#o03-03) A→W |
| O04 | P0 真机 | TC-ORCH-04 | 并行根任务汇合再评审 | 未完成 | [O04-01](records/O.md#o04-01) W→M / [O04-02](records/O.md#o04-02) M→A / [O04-03](records/O.md#o04-03) A→W |
| O05 | P0 模拟 | TC-ORCH-05 | 依赖图校验先于创建 | 通过 | [O05-01](records/O.md#o05-01) 隔离回放 |
| O06 | P0 模拟 | TC-ORCH-05 | 失败传播、暂停与续跑 | 通过 | [O06-01](records/O.md#o06-01) 隔离回放 |
| O07 | P0 真机 | TC-ORCH-06 | 任务交接和源会话处理 | 未完成 | [O07-01](records/O.md#o07-01) W→M / [O07-02](records/O.md#o07-02) M→A / [O07-03](records/O.md#o07-03) A→W |
| O08 | P0 真机 | TC-ORCH-07 | 委员会双成员和一份共识 | 未完成 | [O08-01](records/O.md#o08-01) W→M / [O08-02](records/O.md#o08-02) M→A / [O08-03](records/O.md#o08-03) A→W |
| O09 | P0 模拟 | BUG-04 | 部分成员结束、过期互评与双发 | 通过 | [O09-01](records/O.md#o09-01) 隔离回放 |
| O10 | P0 真机 | TC-ORCH-08 | 独立顾问、技能与连续追问 | 未完成 | [O10-01](records/O.md#o10-01) W→M / [O10-02](records/O.md#o10-02) M→A / [O10-03](records/O.md#o10-03) A→W |
| O11 | P0 模拟 | TC-ORCH-09 | 禁止旧工具跨任务操作 | 通过 | [O11-01](records/O.md#o11-01) 隔离回放 |
| O12 | P1 真机 | 任务 | 步骤更新、状态筛选与真实进度 | 未完成 | [O12-01](records/O.md#o12-01) W / [O12-02](records/O.md#o12-02) M / [O12-03](records/O.md#o12-03) A |
| O13 | P0 真机 | BUG-02 | 停止后保留合法汇报 | 未完成 | [O13-01](records/O.md#o13-01) W / [O13-02](records/O.md#o13-02) M / [O13-03](records/O.md#o13-03) A |
| O14 | P0 模拟 | BUG-04 | 普通任务回执补偿与用户编辑保护 | 通过 | [O14-01](records/O.md#o14-01) 隔离回放 |
| O15 | P0 模拟 | TC-ORCH-01 | 快速结束和重连监听释放 | 通过 | [O15-01](records/O.md#o15-01) 隔离回放 |
| Q01 | P0 模拟 | BUG-01 | 主会话状态与缓存矛盾 | 通过 | [Q01-01](records/Q.md#q01-01) 隔离回放 |
| Q02 | P0 模拟 | BUG-01 | 真实额度问题与普通故障区分 | 通过 | [Q02-01](records/Q.md#q02-01) 隔离回放 |
| Q03 | P0 真机 | BUG-01 | 明确拒收后选择模型并继续 | 未完成 | [Q03-01](records/Q.md#q03-01) W / [Q03-02](records/Q.md#q03-02) M / [Q03-03](records/Q.md#q03-03) A |
| Q04 | P0 模拟 | BUG-01 | 未知派发状态只核对原请求 | 通过 | [Q04-01](records/Q.md#q04-01) 隔离回放 |
| Q05 | P0 模拟 | BUG-01 | 一分钟后的人工重试边界 | 通过 | [Q05-01](records/Q.md#q05-01) 隔离回放 |
| Q06 | P0 模拟 | BUG-01 | 写入途中旧回执与新暂停竞争 | 通过 | [Q06-01](records/Q.md#q06-01) 隔离回放 |
| Q07 | P0 模拟 | BUG-01 | 换模权限和同会话续跑 | 通过 | [Q07-01](records/Q.md#q07-01) 隔离回放 |
| Q08 | P0 副本 | BUG-01 | 旧模型暂停与已保存摘要 | 失败 | [Q08-01](records/Q.md#q08-01) 隔离副本 |
| A01 | P0 真机 | QA2-N4 | 运行中和结束后的决策卡 | 未完成 | [A01-01](records/A.md#a01-01) W / [A01-02](records/A.md#a01-02) M / [A01-03](records/A.md#a01-03) A |
| A02 | P0 真机 | 决策 | 真实许可、拒绝原因与多入口 | 未完成 | [A02-01](records/A.md#a02-01) W / [A02-02](records/A.md#a02-02) M / [A02-03](records/A.md#a02-03) A |
| A03 | P0 模拟 | QA2-N5 | 决策提交中断与状态变化 | 通过 | [A03-01](records/A.md#a03-01) 隔离回放 |
| A04 | P0 真机 | BUG-03 | 确认消息后补会话链接 | 未完成 | [A04-01](records/A.md#a04-01) 三机联测 |
| A05 | P0 副本 | BUG-03 | 归档记录只读与错链拦截 | 失败 | [A05-01](records/A.md#a05-01) 隔离副本 |
| A06 | P1 真机 | QA2-N7 | 临时会话与保留会话 | 未完成 | [A06-01](records/A.md#a06-01) W / [A06-02](records/A.md#a06-02) M / [A06-03](records/A.md#a06-03) A |
| A07 | P0 模拟 | QA2-N8 | 连续空闲归档边界 | 通过 | [A07-01](records/A.md#a07-01) 隔离回放 |
| A08 | P0 模拟 | QA2-N8 | 保护目录、永久任务和活跃会话 | 通过 | [A08-01](records/A.md#a08-01) 隔离回放 |
| A09 | P0 模拟 | QA2-N5 | 自动评审继承权限 | 失败 | [A09-01](records/A.md#a09-01) 隔离回放 |
| N01 | P0 真机 | V3-12 | 原生输入和连续输入切换 | 未完成 | [N01-01](records/N.md#n01-01) W / [N01-02](records/N.md#n01-02) M / [N01-03](records/N.md#n01-03) A |
| N02 | P1 真机 | V3-12 | 附件、听写和换模可用 | 未完成 | [N02-01](records/N.md#n02-01) W / [N02-02](records/N.md#n02-02) M / [N02-03](records/N.md#n02-03) A |
| N03 | P1 真机 | V3-12 | 中文输入法与移动端 | 未完成 | [N03-01](records/N.md#n03-01) W + 手机 / [N03-02](records/N.md#n03-02) M + 手机 / [N03-03](records/N.md#n03-03) A + 手机 |
| N04 | P0 真机 | V3-12 | 斜杠命令不会带走旧草稿 | 未完成 | [N04-01](records/N.md#n04-01) W / [N04-02](records/N.md#n04-02) M / [N04-03](records/N.md#n04-03) A |
| N05 | P0 真机 | V3-08 | 无项目问答有清晰边界 | 未完成 | [N05-01](records/N.md#n05-01) W / [N05-02](records/N.md#n05-02) M / [N05-03](records/N.md#n05-03) A |
| N06 | P0 真机 | V3-13 | 计划发起端下线无抢跑 | 未完成 | [N06-01](records/N.md#n06-01) W→M / [N06-02](records/N.md#n06-02) M→A / [N06-03](records/N.md#n06-03) A→W |
| N07 | P0 模拟 | V3-13 | 旧编排、归档与受限任务隔离 | 通过 | [N07-01](records/N.md#n07-01) 隔离回放 |
| N08 | P1 真机 | V3-13 | 关闭连续输入后保留在途结果 | 未完成 | [N08-01](records/N.md#n08-01) W / [N08-02](records/N.md#n08-02) M / [N08-03](records/N.md#n08-03) A |
| F01 | P1 真机 | 稳定性 | 三机连续使用和资源释放 | 未完成 | [F01-01](records/F.md#f01-01) W / [F01-02](records/F.md#f01-02) M / [F01-03](records/F.md#f01-03) A |
| F02 | P1 真机 | 体验 | 发送、可见、检索和终答耗时 | 未完成 | [F02-01](records/F.md#f02-01) W→M / [F02-02](records/F.md#f02-02) M→W / [F02-03](records/F.md#f02-03) W→A / [F02-04](records/F.md#f02-04) A→W / [F02-05](records/F.md#f02-05) M→A / [F02-06](records/F.md#f02-06) A→M |
| F03 | P0 副本 | 稳定性 | 落盘异常、断电与恢复 | 未完成 | [F03-01](records/F.md#f03-01) Windows 副本 / [F03-02](records/F.md#f03-02) macOS 副本 |
| F04 | P1 真机 | 体验 | 无指导完成一次多任务工作 | 未完成 | [F04-01](records/F.md#f04-01) 三机联测 |
| F05 | P0 真机 | V3-04 | 三端同时断网写入再重连 | 未完成 | [F05-01](records/F.md#f05-01) 三机联测 |
| F06 | P0 模拟 | 稳定性 | 订阅和文件事件缺失 | 通过 | [F06-01](records/F.md#f06-01) 隔离回放 |
| Z01 | P0 自动化 | 全量 | 完整候选源码类型与差异检查 | 未完成 | [Z01-01](records/Z.md#z01-01) 完整候选 |
| Z02 | P0 自动化 | 全量 | 全量套件逐文件对账 | 未完成 | [Z02-01](records/Z.md#z02-01) boundaries / [Z02-02](records/Z.md#z02-02) core-bot / [Z02-03](records/Z.md#z02-03) interaction / [Z02-04](records/Z.md#z02-04) memory-panel / [Z02-05](records/Z.md#z02-05) memory / [Z02-06](records/Z.md#z02-06) orchestration / [Z02-07](records/Z.md#z02-07) qa2-archived / [Z02-08](records/Z.md#z02-08) qa2-decisions / [Z02-09](records/Z.md#z02-09) qa2-delivery / [Z02-10](records/Z.md#z02-10) qa2-idle / [Z02-11](records/Z.md#z02-11) qa2-links / [Z02-12](records/Z.md#z02-12) qa2-pause-write / [Z02-13](records/Z.md#z02-13) qa2-primary-status / [Z02-14](records/Z.md#z02-14) qa2-quota / [Z02-15](records/Z.md#z02-15) qa2-snapshot / [Z02-16](records/Z.md#z02-16) qa2-source / [Z02-17](records/Z.md#z02-17) surface / [Z02-18](records/Z.md#z02-18) v3-execution / [Z02-19](records/Z.md#z02-19) v3-history / [Z02-20](records/Z.md#z02-20) v3-inbox / [Z02-21](records/Z.md#z02-21) v3-observer |
| Z03 | P0 自动化 | 全量 | V3、QA2、编排及边界复跑 | 未完成 | [Z03-01](records/Z.md#z03-01) V3 专项 / [Z03-02](records/Z.md#z03-02) QA2 与编排串行 / [Z03-03](records/Z.md#z03-03) 边界与记忆 |
| Z04 | P0 核对 | 交接 | 清理本轮临时资源并核对回执 | 未完成 | [Z04-01](records/Z.md#z04-01) W / [Z04-02](records/Z.md#z04-02) M / [Z04-03](records/Z.md#z04-03) A |
| Z05 | P0 核对 | 交接 | 交付全量结论与开发工单 | 未完成 | [Z05-01](records/Z.md#z05-01) 本批次 |
