# Core Bot RC1 全功能验收与开发交接

**未完整。暂缓发布。** 在 W 引用停止的场景，M 没有实际脚本记录，W 仍收到一条成功提示。真机 265 条中只有 17 条可给通过或失败结论，12 通过、5 失败。三机可互相建单，尚无成功执行、真实并行或正常终答唯一性的闭环证据。

## 批次和范围

CB-261226-E53E-RC1-QA-2015。2026-12-26 20:15:05 起，三机回收于 20:59 左右，记录汇总于 2026-12-26 21:02:38（北京时间）。执行人为 Codex QA。接收对象为 Core Bot 开发负责人和测试负责人，开发上下文 39a675fb-327f-41ff-8250-7e20f1535390。交接包本地备妥，未发送、未签收。

唯一获准包为 core-bot-CB-261226-E53E-RC1-6dbbf724f92c.zip。冻结来源 outputs/CB-261226-E53E-RC1。校验 SHA-256 为 d2e7d71cf76324e92af82e701922b240ac7cda47301796c8116d2bd0d88def2c。锁文件 640fffb6bf9561fdbca7a27cf9ba4153c143fd6af1fbd71d5ec6058a5732e221。runtime.sha256 文件摘要 5a0d6098c863ee0473838938af73ca3b2936291307e1b5f33456964fc35c09b5。按每端清单核对 100 个文件，其中 96 个源码、61 个运行文件。独立全量自动化另用干净源码副本。未改产品代码，未提交或推送。

以 [新版原件](evidence/baseline/QA-RETEST.tsv) 定义范围，采用旧表的布局，保留 138 个用例并展开 344 条记录。Z02 设为 25 项。开发结果和旧 340 条仅用来对照。[一致性校验](summary/verification.json)。

## 三机与清场

三端均为真实设备上的同账号独立测试实例，独立 HOME、USERPROFILE、PASEO_HOME、CODEX_HOME、数据根和 serverId。宿主 0.22.4。未获专用系统账号或快照，G01–G03 旧任务、审批、备份和清场条件不成立。仅进行获准的非破坏性共存验证。 已逐台核过系统主目录下的 .paseo/core-bot，原目录各有 4 个顶层条目。未读取个人聊天正文、未切换正式授权或同步组、未清理个人消息，也未覆盖在用插件。Web 画面来自 Mac mini 上打开的官方 Paseo 客户端，连接地址为本机回环测试入口。W、M、A 分别指真实后台主机，画面不代表在 Windows、Air 原生桌面或真手机操作。API 数据单独归档。

- **W**　win32 10.0.26300 x64，root (Windows)。日常 srv_F_2LjA89xLVt，原插件 C:\Users\<W-user>\PaseoPlugins\CoreBot-139c8decb58b。独立 srv_Yr01tZpbUj6d，运行来源 C:\Users\<W-user>\AppData\Local\Temp\CB-RC1-2015-W-P6SIKVmz\core-bot。CLI codex-cli 0.177.4。加载时 running。[包核验](evidence/gate/W-verify.json) · [运行](evidence/gate/W-load.json) · [收尾前](evidence/gate/W-preclose.json) · [回收](evidence/closeout/W-remove.json)。

- **M**　darwin 25.4.0 arm64，<mac-user>。日常 srv_rh9P8yFjcQL6，原插件 <HOME>/Project/core-bot。独立 srv_OQcrMyraKYne，运行来源 /private/tmp/CB-RC1-2015-M-P6SIKVmz/core-bot。CLI codex-cli 0.177.1。加载时 running。[包核验](evidence/gate/M-verify.json) · [运行](evidence/gate/M-load.json) · [收尾前](evidence/gate/M-preclose.json) · [回收](evidence/closeout/M-remove.json)。

- **A**　darwin 27.3.0 arm64，<mac-user>。日常 srv_JTc5OrjKLTwQ，原插件 <HOME>/PaseoPlugins/core-bot。独立 srv_oj9wenQO_lYT，运行来源 /private/tmp/CB-RC1-2015-A-P6SIKVmz/core-bot。CLI codex-cli 0.179.0。加载时 running。[包核验](evidence/gate/A-verify.json) · [运行](evidence/gate/A-load.json) · [收尾前](evidence/gate/A-preclose.json) · [回收](evidence/closeout/A-remove.json)。

三端分别解压并执行 npm ci --omit=dev，每个独立 daemon 只有一个目标插件。对应数据根为各自临时根内 test-home/.paseo/core-bot，文件共享只包含 data/history-v3 下本组有向增量。G04、G05 共 6 条有充分证据。G06 旧标记与首开屏幕不全，G07 新组三次采样双对端在线、旧消息与待办均未见，但无旧专用组标记，G08 项目已建且 A 先为空，模型不可用。其余 18 条门槛未通过。[设备、指纹和三次采样](summary/hosts.json)。

**个人历史与本轮清理**　未清空个人环境。新聊天只在临时测试身份和本组根内。核完状态、消息和回执后撤销每台 8 项临时授权，暂停测试同步并停止独立实例。W 20、M 24、A 19 个任务共 63 个，61 个取消、1 个失败、1 个错误完成，均有结果时间。50 个 Agent 空闲，活动轮次、待审批均为零。已清理测试工作区、临时文件与本组传输。三台日常 daemon 路径、启动时间、ID 未变。独立首启的空白身份与投影仅留本机同级 CB-261226-E53E-RC1-QA-2015-LOCAL-ONLY 目录，未含个人历史、登录材料或同步密钥，不进开发包。日常侧栏不会显示已回收的测试会话。此前批次不可见聊天的具体去向不能由本次证明。

## 完成度与放行

- 真机 265 条，12 通过、5 失败、18 未测、230 阻塞、0 待复测。

- 模拟 35 条，34 通过、0 失败、0 未测、1 阻塞、0 待复测。

- 副本 11 条，11 通过、0 失败、0 未测、0 阻塞、0 待复测。

- 自动化 29 条，26 通过、3 失败、0 未测、0 阻塞、0 待复测。

- 核对 4 条，4 通过、0 失败、0 未测、0 阻塞、0 待复测。

- 全部记录 344 条，87 通过、8 失败、18 未测、231 阻塞、0 待复测。

按记录计，95 条有通过或失败判定，其余 249 条没有完整通过证据。阻塞内含 110 条部分实测、29 条证据不足和 92 条前置受阻。真机 155 条有动作或子步骤证据，含 110 条部分实测与 28 条证据不足。真机有效判定 17/265。按用例计，101 个有执行或子步骤记录，52 个全部范围有通过或失败判定，48 个全通过，5 个含失败（部分方向仍缺证）。前置阻塞与未测时间是核对时间。

未关闭 P0 功能缺陷 1 项。按用例等级计 P0 有 8 条失败和 185 条未完成，含正式环境、只读可用性、真机派发与跨机状态。用例等级与工单优先级独立。没有正式放行依据。

## 对产品负责人的七项回答

### 1. 本机 CLI 和跨机控制　未完整

本机独立 codex exec --ephemeral 读取随机 QA_HOST.txt，三台均返回正确标记。与宿主分离，隔离 CODEX_HOME 在登录检查中未登录，M 原生输入还出现传输超时重试。不能仅凭登录状态断言网络超时根因。六个方向均做空授权和 view 的负对照，未新增任务。control 能匹配到具体项目和 Worker。缺所有权限档位的状态、追加、停止与越界组合。

- **W→M　未完整**　D01WM、D02WM、D03WM、D04WM，4 个绑定匹配，第三机不在线，脚本 START 0。[T02](evidence/records/T02-01.json) · [C01](evidence/records/C01-01.json)。

- **M→W　未完整**　D01MW、D02MW、D03MW、D04MW，4 个绑定匹配，第三机不在线，脚本 START 0。[T02](evidence/records/T02-02.json) · [C01](evidence/records/C01-02.json)。

- **W→A　未完整**　D01WA、D02WA、D03WA、D04WA，4 个绑定匹配，第三机不在线，脚本 START 0。[T02](evidence/records/T02-03.json) · [C01](evidence/records/C01-03.json)。

- **A→W　未完整**　D01AW、D02AW、D03AW、D04AW，4 个绑定匹配，第三机不在线，脚本 START 0。[T02](evidence/records/T02-04.json) · [C01](evidence/records/C01-04.json)。

- **M→A　未完整**　D01MA、D02MA、D03MA、D04MA，4 个绑定匹配，第三机不在线，脚本 START 0。[T02](evidence/records/T02-05.json) · [C01](evidence/records/C01-05.json)。

- **A→M　未完整**　D01AM、D02AM、D03AM、D04AM，4 个绑定匹配，第三机不在线，脚本 START 0。[T02](evidence/records/T02-06.json) · [C01](evidence/records/C01-06.json)。

**S02 首败**　W 侧真实聊天选择 RC1-M / qa-shop，预期 MINI-shop-RC1-2015。A 的测试连接已断。原消息 068473ff-a034-4ab8-bbe7-3e1b23726076_20261226T123251.860Z+0000_000001，任务 task_70e9a5e7-6384-4dd7-9c4a-7c7e3196106e，runId task_70e9a5e7-6384-4dd7-9c4a-7c7e3196106e，Worker 未创建，轮次 未创建。M 拒绝无法核验的受限权限，W 收到失败回复 dee64ca9-4fd6-44d3-a608-a2b38c664a48_20261226T123311.689Z+0000_000003，没有成功标记。[截图](evidence/ui/W07-S02-first-failure.jpg)。同为受限模式的对照请求 WM2 获得 原消息 068473ff-a034-4ab8-bbe7-3e1b23726076_20261226T123410.840Z+0000_000002，任务 task_dc63a21a-add1-47cc-988d-4c59c176f478，runId task_dc63a21a-add1-47cc-988d-4c59c176f478，Worker bd5f3a37-e620-4a0a-bd17-12c7261b7c83，轮次 codex-turn-a8ffb2ee-e5f0-472d-aeb9-8e5760f31a22-0，最终取消。没有把失败回执当成正常答复。S03 反向同样无 WIN 标记。

### 2. 三个任务和第四条引用　未完整

- qa-shop　原消息 068473ff-a034-4ab8-bbe7-3e1b23726076_20261226T123541.696Z+0001_000007，任务 task_a5f67521-2e6a-4af6-bd6d-1fe709ffe539，runId task_a5f67521-2e6a-4af6-bd6d-1fe709ffe539，Worker fd44ef2c-4eaa-4580-bafb-69b40b77a4a8，轮次 codex-turn-c4ed04c3-c48f-4b50-a290-d1d89bc946f1-0。

- qa-blue　原消息 068473ff-a034-4ab8-bbe7-3e1b23726076_20261226T123541.696Z+0002_000008，任务 task_98970a79-93cd-48a9-97ee-9d563eb0e32b，runId task_98970a79-93cd-48a9-97ee-9d563eb0e32b，Worker fc59eab0-fdb6-4451-9669-58b0422fb589，轮次 codex-turn-ad2b22c4-b0c0-4b7c-b259-f9447dc67e14-0。

- qa-green　原消息 068473ff-a034-4ab8-bbe7-3e1b23726076_20261226T123541.703Z+0000_000009，任务 task_8022b6cc-6b0b-406b-a2f0-52ee7a20325f，runId task_8022b6cc-6b0b-406b-a2f0-52ee7a20325f，Worker 33549e19-cac6-40c8-ba23-9b644cc7a61c，轮次 codex-turn-b9b32257-3aa9-4557-9123-bd00770864a8-0。

W 真实界面连发 T1、T2、T3，M 三个状态同时为 running，W 反向一项仍在运行。[右栏四项](evidence/ui/W13-parallel-active.jpg)。[第四条引用 T1](evidence/ui/W14-T1B-quote.jpg)，查询进度并单独停止。三项目实际日志只有 CHECK，不能计算脚本交集、证明独立下一轮或判定 T1B 唯一执行。W→M、M→A、A→W 补做 P06，第四项取消均无 Worker，重排释放后新项得到 Worker。同目录 P07 各端观察到运行与排队互斥，未覆盖别名、写入重叠或 P10 原生并发。另见 RC1-01。

### 3. 历史、共同记忆和接续　未完整

暂停直连及文件分发，各机两条新消息，同键重发返回同一编号，换正文遭拒。仅恢复三对端直传，临时双向认证的分发器按源、目的 serverId 摘要限定 history-v3 中的 .delta 文件，不分发其他根，也不读第三机缓存转发。RPC 对端离线。各机查到 6 条标记，46 条可见消息、引用和正文顺序摘要一致，无重复。同设备序号严格递增，详见 [设备、时间、序号和方向摘要](summary/files.json)。以下含之前离线积压，计量单位为文件，并非消息条数。

- M→W 6/6，A→W 6/6，均逐路径核对 SHA-256。

- W→M 6/6，A→M 6/6，均逐路径核对 SHA-256。

- W→A 62/62，M→A 26/26，均逐路径核对 SHA-256。

直连重开后已重核在线。F05 同一分钟三端断联各发 3 条含引用，错峰恢复，三机均见 9 条，最近 100 条有序窗口摘要一致。未证实模型只运行一次。真实乱序缺口修复和中继未独立跑全，模拟 H05 不能替代。S07 轮换 W→M、M→A、A→W 的随机偏好请求落入聊天，但未取得保存工具成功凭据，记忆数 0，盲问无匹配。不能声称遗忘、跨机复述、同名项目隔离或 S08/M11 接续可用。[Air 检索](evidence/ui/A02-six-results.jpg)。

### 4. 监控、待办和同步体验　未完整

W 右栏名称能区分 qa-shop、qa-blue、qa-green，运行状态与该时间点实际会话吻合。原回复可跳到对应 Worker。三端记录同一错误完成 ID。真实审批卡、会话折叠、自定义名称及手动会话保护缺完整对照。F05 曾真实显示离线。R01–R04、T06、F04 不作通过。测试人员设置了专用传输，未验证普通用户可免管理同步。

### 5. 每轮唯一终答　未完整

24 组均以新消息创建，同一时段仅保留一对设备。D01/D02 指定执行端，D03/D04 指定发起端，each direction 对照见 [24 组交付键、轮次与双端证据](D-24.tsv)。D01、D03 发起端保持在线。D02、D04 无 START，按手册未提前断发起端。24 组没有成功脚本结果，均取消，观测到的指定 DONE 为 0，实际发布方、成功终答份数、丢失和重复次数均不可判。另一个 P07 场景中错误完成 1 条，三机同 ID，未观察到三份独立发布。

### 6. 旧功能、原生入口与全量回归　未完整

W 中文草稿 Shift 换行可保留，切换原生仍显示草稿和附件、听写入口。三端 RPC 拒绝空白及 32001 字、受理 32000 字。未取得真手机、输入法组合态、语音转写、文件上传、长回复和全部弱网恢复证据。设置 RPC 保存、默认重置、主机隔离及归档策略 3×5 逐一重载成立。真实审批、受限工具、模型恢复、顾问、委员会、计划、交接和归档历史未完整。逐项缺口在 [未完成记录](BLOCKERS.tsv)。

独立副本 npm ci、类型、差异与清单通过。npm test 发现 25 个文件的 344 个自动化子测试，全套通过，0 取消、跳过、待办、遗漏。此数与验收记录数相同，仅属巧合。独立单跑和专项出现冲突，详见 RC1-05。Z02-19 以 V3 冲突保守记失败，Z02-20 单跑失败，Z03-01 专项失败。QA2 及编排串行 144/144，边界与记忆 27/27。Z02-22 至 25 依次 16、6、14、9 项均完成。[逐项日志行](evidence/automation/tests.tsv) · [全部套件及复跑](evidence/automation/results.json) · [首败后复跑](evidence/automation/retest.tsv)。

### 7. 体验改善和可量化成本

历史检索可直接定位跨端原文，三端相同消息窗口和 15 种设置持久性均有实测。M 本机原生请求从 12:30:00.992Z 到 12:31:57.199Z 出现回退 HTTPS 的重试记录，约 116 秒，最终人工停止。时钟未跨机校准，不给出 F02 成功链路中位数。复现无会话提示、受限模式与持久化的成本均已写入工单。没有录屏的分支只提供实拍截图和结构化日志。

## 上轮工单对照

- **CB-01　已修，限系统副本**　Windows 与 macOS 副本重放身份丢失，旧 ID、历史、引用保留，可信身份不足时拒绝发号与派发，可信恢复后续号。三次缺失对照及 14 条专项均过。无真实断电结论。 关联 H07、H04、H05、H06、F03、P03、D05。[证据一](evidence/copy/W/v3-identity-loss.test.log) · [证据二](evidence/automation/files/v3-identity-loss.log)。

- **CB-04　已修，限模拟。真实卡片证据不足**　模拟发卡、完成记录缺失和迟到共 12 项通过。新专项 6 项含重载和并发。真实 A01、A02 没有可触发的完整决策样本。 关联 U08、A01、A02、A03。[证据一](evidence/simulation/cards3.log) · [证据二](evidence/automation/files/v3-card-delivery.log)。

- **CB-03　旧提权归因误判。安全防护生效，可用性未达**　新 ID 的 Q08 状态 blocked，worker 为空，创建增量 0。A09 的 8 个模拟分支均执行，真实工具证据不足。三台对只读检查均明确拒绝、任务与 Agent 增量 0、哨兵摘要不变。未证明有真实 Worker 能禁写，读业务仍不可用。 关联 A09、Q08、C03、C04、T07、O04、O11、Q07。[证据一](evidence/copy/q08.log) · [证据二](evidence/links/M-proof-safe.json)。

- **CB-02　已修，限组件和 Windows/macOS 副本**　16 项沿实际入口组件、消息操作与归档读取链执行。合法改名可读，错误宿主、项目、工作区及身份拒绝。使用受控宿主，真实交付后的双端图形入口待复验。 关联 A05、A04、A06、R03、T04、O11。[证据一](evidence/copy/W/v3-archive-entry.test.log) · [证据二](evidence/automation/files/v3-archive-entry.log)。

- **CB-05　重复终答的判断属误判，重试频率保留优化**　20 个维护周期中观察到 19 和 21 次尝试。恢复后两个分支每键各可见一条。真实 D01–D04 仍未完成，不能把模拟结论外推。 关联 O14。[证据一](evidence/simulation/cadence.log) · [证据二](evidence/simulation/reporting.log)。

独立 CLI 哨兵对照单列。W 首次普通任务也拒写，使用限定在本批目录的 PowerShell 对照后，读模式拒写、写模式仅改变对应哨兵。A 取到工具拒写与普通写入。M 普通写入成功，但只读两次均无工具调用，只有拒绝文本和不变摘要，不能算工具拒写。见 evidence/cli 下的 contrast 和 repeat。所有结果均不替代 Paseo Worker。

## 按主因分派

优先复现 RC1-01，随后处理初启和拒绝引导、真实只读能力、自动化退出及 Air 重载。优化项可以独立排期。工单已按首败和用户后果归类，相关阻塞记录保留原判。

### 功能缺陷

- [RC1-01 · P0 · 停止时把无执行结果的任务报告为成功](tickets/RC1-01.md)　M 时间线只有 agent_message 指令。运行日志仅 CHECK。结果仍为 completed，W 界面检出 1 条「Worker 已完成本轮执行，请查看详细改动。」。未证明取消事件到达内部处理器的精确顺序。 建议由任务生命周期与交付负责人处理。

- [RC1-02 · P1 · 无项目首次启动选到不完整模型标识](tickets/RC1-02.md)　三台都返回 Expected config.provider in "provider/model" format，main 为空。完整模型加载后另测连续五次复用同一主会话。 建议由主会话与模型目录负责人处理。

- [RC1-03 · P1 · 未创建 Worker 却提示用户查看原会话](tickets/RC1-03.md)　M 明确记录无法核验受限权限，未建 Worker。W 只见「任务未能完成，请查看原会话。」且没有 Worker 链接。对齐受限模式后 WM2 有 Worker，无 MINI 结果。 建议由跨机派发与消息文案负责人处理。

- [RC1-05 · P1 · V3 和 inbox 退出时偶发目录未清空](tickets/RC1-05.md)　完整 npm test 通过。V3 首次 82/83，v3-history 清理 ENOTEMPTY。inbox 第 4 项 hookFailed，进程超过 106 秒，测试进程被终止。 建议由自动化与持久化负责人处理。

- [RC1-06 · P2 · Air 断线重连后重载出现订阅释放异常](tickets/RC1-06.md)　Air 提示 Plugin API cleanup failed 及 Failed to release API subscriptions，随后能重新 ready。未证实泄漏或重复回复。 建议由宿主生命周期与插件集成负责人处理。

### 未达要求

- [RC1-04 · P1 · 禁写不可证明时已停止，但只读业务仍不可用](tickets/RC1-04.md)　三机各返回无法隔离写入且未启动，任务及 Agent 无新增。摘要新 ID 为 blocked，createDelta 为 0。未取得真实工具拒写和普通 Worker 写入对照。 建议由宿主权限与安全评审负责人处理。

### 重点优化

- [RC1-07 · P2 · 持续断路时同键交付重试较频繁](tickets/RC1-07.md)　断路两组尝试 19 和 21 次。恢复后两组各可见 1 条，未见重复终答。 建议由结果交付负责人处理。

### 未测、阻塞与证据不足

[249 条未完成范围](BLOCKERS.tsv) 逐行附优先级、设备或方向、前置、实际尝试、判定、证据与补测标准。证据不足单列深度，结果归「阻塞」。已能确定失败但仍有缺口的分支另在失败工单与全量复测表标明。

- **ENV-01　P0 · 专用系统与旧组范围**　责任建议为测试环境与主机管理员。共 15 条关联。

- **ENV-02　P0 · 真实模型与执行结果**　责任建议为测试账户与 CLI 维护人。共 85 条关联。

- **ENV-03　P1 · 桌面、手机与交互条件**　责任建议为客户端 QA 与设备管理员。共 63 条关联。

- **ENV-04　P1 · 审批、权限与恢复前提**　责任建议为宿主集成与场景 QA。共 53 条关联。

- **ENV-05　P0 · 真实偏好保存与接续**　责任建议为记忆同步与场景 QA。共 26 条关联。

另有 7 条阻塞直接绑定具体 RC1 工单，不再重复计入环境组。优先恢复专用登录、三机旧测试范围与手机，再复测全方向。

## 首败与证据说明

首轮本地 SDK 端口未指向独立 daemon，M 界面连接失败。修正测试进程 CORE_BOT_LOCAL_PORT 并复核自报 ID，未改变正式 daemon。早期 W 临时传输进程随承载终端断开，保留失败采样。重建仅限测试组的连接后开始统计。运行中的重载曾使同时进行的诊断调用短暂不可用，等待插件 ready 后重新提取。上述搭建问题不计为产品失败。

首轮脚本和调整后的模拟均保留。disk01 与 disk02 分开，Windows 路径和旧读依赖分别看 H06-retest、M07-retest、F03-targeted。C05 由文本改按角色与 ID 核验，A07/O06 修正前提后见 cases03b，T04 另以普通预设核根路径。O09 和工具桩对不受支持的只读能力改用候选内模拟器，工具模拟不作真实验收。P03 首次清理失败和等待释放复验分别在 p03 与 p03-drain。首次结果没有被绿灯覆盖。详见 [测法和首败索引](evidence/REPLAY_NOTES.md)。

## 开发交付与复验

[工作簿](Core-Bot-Full-QA.xlsx) · [回填表](QA-RETEST.tsv) · [顺序清单](RETEST.md) · [逐条复测](RETEST.tsv) · [24 组交付键](D-24.tsv) · [修复提示词](DEV_PROMPT.md) · [校验清单](SHA256SUMS.txt)。

后续须用新批次保留本次原件，原方向、反方向、异常与相邻能力复测后再做完整回归。尚无接收签字、修复构建或发布授权。
