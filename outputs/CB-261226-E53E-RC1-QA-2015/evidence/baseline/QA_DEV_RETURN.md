# Core Bot 开发回交 · CB-261226-E53E

**可交 QA 复测，暂缓发布。** 构建 `CB-261226-E53E-RC1-6dbbf724f92c`，2026-12-26。开发侧完成独立副本修复和复验。正式三机准备、安装、复测和签核由 QA 执行。本次没有清理个人历史、连接或重载在用插件、部署、提交、推送或重放业务任务。

## 唯一候选

- [下载候选 ZIP](core-bot-CB-261226-E53E-RC1-6dbbf724f92c.zip) · [包校验文件](core-bot-CB-261226-E53E-RC1-6dbbf724f92c.zip.sha256) · [构建信息](candidate.json)
- 包 SHA-256 为 `d2e7d71cf76324e92af82e701922b240ac7cda47301796c8116d2bd0d88def2c`。
- 解压根为 `core-bot/`。[全部 100 个文件](files.sha256) 逐个核对，含 [96 个源码文件](source.sha256)、`BUILD.json`、`source.sha256`、`runtime.sha256`、`SHA256SUMS.txt`。包内总清单校验其余 99 项。[61 个运行文件](runtime.sha256) 含双入口、插件清单、所有 client / server / shared 模块、`package.json` 和 `package-lock.json`。测试源码、测试桩、手册与运行代码同包。依赖按锁文件在专用副本安装，不携带跨系统的 node_modules。
- macOS 可在本交付目录用 `shasum -a 256 -c core-bot-CB-261226-E53E-RC1-6dbbf724f92c.zip.sha256`，Windows 可用 `Get-FileHash -Algorithm SHA256 -LiteralPath .\core-bot-CB-261226-E53E-RC1-6dbbf724f92c.zip`。进入全新解压根，用 `shasum -a 256 -c SHA256SUMS.txt`，或在 Git Bash 用 `sha256sum -c SHA256SUMS.txt`。在同一根目录用外部 `files.sha256` 的绝对路径重复校验，覆盖内置清单本身。三端应记录实际校验结果、构建、路径和时间。
- [原批次](../e53e670c-5e76-4c06-a88f-4eefe1c931c4/QA_DEV_HANDOFF.md) 的 `WS-7d673f7ab72c` 是本轮源码基线。原 91 个源码、60 个运行文件在开工前全部匹配。`1711464d130096e3bd9678063ad9b83d86cc0798` 仅为提交对照。保留原工作树已修改、新增、删除状态及 QA 原始材料。回写前再核 91 项，回写后 [96 项源码一致](evidence/workspace-source-check.log)，[QA 原件 198 项](evidence/qa-after-return.log) 与 [QA 原包](evidence/qa-zip-preserved.log) 校验通过。原批次结果不改写。
- [相对 WS 的逐文件差异](evidence/source-delta.tsv) 包含 21 项修改、5 项新增、70 项未变。新增运行模块为 `shared/project-binding.ts`，另增 4 个回归文件。[新增文件核对](evidence/added-audit.log) 也覆盖快照中原有的 17 个未跟踪源码。

## 工单处理与证据

首败先在隔离副本记录，再改实现。为方便横向复核，另将完全相同的 4 个最终新增测试文件放入 [校验后的 WS 副本](evidence/replay-baseline.log)，保留原先 91 个文件。随后在候选 ZIP 的独立解压副本上执行相同测试。45 项中旧快照 42 项失败、3 项对照通过，候选 45 项通过。两组测试同名对应，见 [工单对账](evidence/ticket-checks.json)。日志中的身份、会话和项目均为合成值。

### CB-01 · P0 · 已修复，Windows 副本待验证

- [QA H07 首败](evidence/qa-identity-before.log) 三次均更换 ID，受理并产生一个模拟任务和会话。[同脚本复跑](evidence/verify-identity.log) 三次 ID 均不变，只读且零受理、零新增任务和会话。[初始断言](evidence/cb01-before.log) · [最终断言回放，13 败 1 过](evidence/red-01.log) · [候选 14 过](evidence/green-01.log)。
- 启动先核本机副本、日志顺序与变更、主机名、执行痕迹和私有进度。关闭共享仍读取本机证据。无法核实则保留现存身份、引用和可读历史，不写新头，不从副本导入任务。禁止新发号、派发、续问和恢复发送。包含全失、空文件、仅头、截断、损坏、改名、错误设备、运行时丢失、旧别名、可信恢复后续号、空白与纯旧版迁移。
- 新的 `identity-v3.log.checkpoint` 记录已落盘位置下限，不能独立发号。可信恢复应恢复同一时点的完整私有目录。若旧版私有日志、所有旁证和备份同时丢失，无法推断旧序号或复原丢失正文。未覆盖 Windows 落盘和物理断电。

### CB-04 · P1 · 已修复，原生宿主复测待 QA

- [QA U08 首败](evidence/qa-cards-before.log) 12 组中 6 败，集中在仅插件卡和工具完成记录晚到。[同脚本复跑](evidence/verify-cards3.log) 12 过。[初始断言](evidence/cb04-before.log) · [最终断言回放，5 败 1 过](evidence/red-04.log) · [候选 6 过](evidence/green-04.log)。
- 进入工具即绑定发卡会话和轮次。时间线追加成功后保存私有交付回执。并发完成等待在途发卡，重载按原轮查回执并核实时间线卡片来源。单有工具完成事件不能当成出卡成功。普通终答在串行写入处再去重。覆盖一张卡无附加文字、出卡失败仍反馈、无关卡片、并发、重载、换会话和下一轮。
- 远端追加已成功、确认丢失且本机回执和时间线都不可见的复合故障仍需宿主验证。待确认的决策保留在关注区。

### CB-03 · P0 · 防护已修复，真实 Worker 禁写待验证

- [QA A09 与 Q08 首轮](evidence/qa-03-before.log) 显示父会话本就拥有 full-access，子任务继承该模式。没有证实越权或真实写入。[A09 回放 8 过](evidence/verify-reviewTool.log) · [Q08 回放 1 过](evidence/verify-recovery2.log) · [初始断言](evidence/cb03-before.log) · [最终断言回放 9 败](evidence/red-03.log) · [候选 9 过](evidence/green-03.log)。
- 只读评审、排查、顾问、委员会、历史摘要以及受约束的交接、续问、决策回送和恢复换模都按执行边界处理。不能确认文件与工具隔离时明确提示，建单后保持 blocked，未自动创建 Worker。模型名、auto、提示词和工作树均不能解锁。普通获准实现继续使用原有权限，仍允许拒绝审批。生产入口目前没有可核验的只读启动通道，相关自动执行不可用。
- Q08 取消、归属冲突、确认解除归档和摘要独立建单保留。原回放脚本从 `sessions.at(-1)` 打印模式，暂停新单时该值仍属于先前任务。[按新任务 ID 独立核对](evidence/q08-creation-trace.log) 显示原任务 full-access，新单独立、只读、blocked、worker 为空、新创建调用 0。原历史未接管。
- [独立 CLI 写入探针](evidence/isolated-cli.log) 在 macOS 一次性 HOME、CODEX_HOME 和临时目录执行。普通写入控制成功，Codex 0.177.1 单独启用 read-only 沙箱后可读，追加被系统拒绝，哨兵摘要一致。没有通过在用 Paseo 插件运行，不能据此放行真实 Worker 或其他提供方。后续在获准隔离环境记录真实创建参数、实际工具、写入拒绝与文件前后摘要，并以获准普通实现为对照。

### CB-02 · P1 · 已修复，实际宿主及 Windows 待验证

- [真实入口首败](evidence/cb02-before.log) · [最终断言回放，15 败 1 过](evidence/red-02.log) · [候选 16 过](evidence/green-02.log)。使用实际 Conversation、Message 按钮和 WorkerChat 组件代码，从任务事件投影和 MonitorSnapshotSchema、WorkerLinkSchema、chatPage 和副本读取进入。React 钩子、界面容器、主机、项目和工作区接口用测试桩，包含第二页命中。没有以单改名称作为负例。
- 新链接携带可选项目 ID。旧链接保留兼容，核实原父会话、目标宿主、子会话、工作区和注册项目。当前项目目录与任务依据矛盾时不查询时间线。合法改名按核实名称展示。同名不同 ID、缺失工作区、宿主错配、入口冲突、陈旧缓存、切换和读中变更均有断言。请求期间出现变更则丢弃返回正文。路径大小写与分隔符仅做 Windows 拼写模拟。
- 无法取得权威工作区或项目时保留摘要，详情不可用。归档查询前后均校验，在多页工作区目录上增加查询成本。

### CB-05 · P2 · 无需修改交付逻辑，建议按需优化重试频率

- [QA O14 回放 6 过](evidence/verify-cadence.log)。持续断路的模拟窗口中，有订阅 19 次、无订阅 21 次尝试，同一交付键，恢复后各一份可见，编辑和撤回保护有效。保留待交付内容、补偿与幂等行为。后续如有实机负载证据，可独立评估退避。

## 开发复验

[环境](evidence/environment.log) 为 macOS 26.4 arm64、Node 24.17.0、npm 11.13.0、Git 2.50.1。所有测试和安装都在独立副本内完成。运行目录中的 Git 索引仅用来对照 WS，没有提交。[命令、UTC 时间及退出码](evidence/runs.tsv) · [专项统计](evidence/suites.json) · [测试清单](evidence/Z02-tests.json)。

- **Z01 通过。** 唯一 ZIP 验包后解至空目录，[逐文件](evidence/files-check.log) 和 [生产清单](evidence/runtime-check.log) 校验成功。按锁文件离线 `npm ci`、[npm run typecheck](evidence/z01-typecheck.log)、[git diff --check](evidence/z01-diff.log) 均为 0。空日志见命令表。新增文件用 intent-to-add 和逐文件空白检查双重覆盖。开发与解压副本的补丁逐字节相同。另一个空目录用 [npm ci --omit=dev](evidence/runtime-ci.log) 检查生产依赖，并 [导入实际 SDK 子路径](evidence/runtime-imports-verified.log)。未安装插件。
- **Z02 通过。** [npm test](evidence/z02-full.log) 在 25 个文件中通过 344 项，失败、取消、跳过、待办和遗漏均为 0。分别复跑每个文件，[逐文件数量](evidence/Z02-files.tsv) 与 [名称及出现次数](evidence/z02-audit.log) 完全一致。测试后 [包内文件未变](evidence/source-locked.log)。
- **Z03 通过。** 全量报告保存后按手册顺序运行 [V3 83 项](evidence/z03-v3.log)、[QA2 与编排串行 144 项](evidence/z03-serial.log)、[边界与记忆 27 项](evidence/z03-boundaries.log)。均与对应全量子集逐名相同，重复执行不累加。
- **复现方式。** 进入独立测试源码根，执行包内 `tests/V3_ACCEPTANCE.md` 的“开发测试人员的复核入口”。新测试使用 `node --experimental-strip-types --test tests/v3-*.test.mjs`。QA 原模拟脚本副本见 [scripts](evidence/scripts/)，按脚本原相对导入要求，仅在临时副本顶层运行。对应 [变更补丁](changes.patch) 用于从 WS 还原本轮改动。原件始终保留。
- **过程异常留档。** [早期身份断言](evidence/cb01-after-initial.log) 曾向搜索预览索取完整引用，后改为分别核对命中 ID 和会话引用。[交叉回归](evidence/cb04-after.log) 暴露简化桩缺消息对象。[只读首轮](evidence/cb03-after.log) 曾用更新事件修改不可变字段，后按创建事件构造旧任务。[编排交叉回归](evidence/cb03-cross.log) 和 [中间复跑](evidence/cb03-verified.log) 暴露只读桩与授权实现前提混用、异步答复先后假设等。普通实现样本改用 implement，需成功只读启动的编排业务测试显式选用 simulated-read-only 假模式，新增拒启测试走真实默认分支。Git 工作树测试使用临时孤立分支避免提交。保留 [补测首败](evidence/edge-before.log)、[附加边界首败](evidence/boundary-extra-before.log)、[取消接口类型](evidence/type02.log) 和 [可空刷新类型](evidence/last-types.log) 的失败记录。额外 [依赖探针](evidence/runtime-imports.log) 曾误用未导出的 protocol 根路径，改为仓库实际使用的 provider-manifest 后通过。没有改锁文件。

## QA 前置条件

[复测登记表](QA-RETEST.tsv) 依原批次保留 138 个用例和 340 个范围，另增 Z02-22 至 Z02-25。344 条均留待 QA 登记。范围行数恰与开发自动化子测试数相同，两个计数独立。每条正式记录填写实际构建、人员、时间、结果与证据。任何缺少设备或授权的范围保留阻塞。

- **G01**　确认 W、M、A 均为已授权的独立系统用户或专用快照。记录系统、账户、守护进程 home、不同 serverId、插件来源和所有数据与共享根。旧测试停收，运行、排队、审批、待领取逐项收尾移交。
- **G02**　G01 通过后关闭旧测试组文件分发、直连与所有旧写入。整套封存旧版、数据、配置和工程到同步根外并核实能恢复。
- **G03**　G02 完成后仅在专用空白环境操作。确认历史、记忆、队列、缓存、工作区、会话及终端均无旧测试残留，新共享根与个人数据隔离。
- **G04**　三端取同一获准 ZIP，先验包再解压，核构建、运行清单、锁文件、新模块及宿主兼容性。不得仅凭分支或版本号放行。
- **G05**　宿主满足 Paseo ≥0.22.4，插件开关已获授权。各自在独立运行目录按锁文件准备生产依赖。依手册安装或同路径重载，核对唯一 running 实例、实际路径、运行 ID、日志和清单。
- **G06**　保持通道断开。侧栏、首次打开前后分别取证，确认没有旧消息、审批、草稿、项目、待办、后台挂接或自动重派。留干净首启快照。
- **G07**　只连接本轮三机和新组，不复用旧共享路径或密钥。逐步开放新文件分发、加密交换和直连，重载并观察至少两个真实同步周期，确认无旧数据回流。
- **G08**　W、M 分别注册不同 ID 的 qa-shop。M 另建 qa-blue、qa-green、qa-four，A 先无项目。核本机 CLI、提供方、模式和默认值，按手册显式开启连续输入。先无授权后精确授予测试设备、项目及 view 或 control 权限。只在获准的独立测试目录验证写入。

## 复测顺序与回退

1. G01–G08 逐机取证。保留 A 无项目场景和干净首启快照。旧构建首败仅在相互隔离的合成数据副本复现，按同一输入切换本候选。
2. 顺序复测 CB-01 的 H07、H04–H06、F03、P03、D05，CB-04 的 U08 及 A01–A03，CB-03 的 A09、Q08、C03、C04、T07、O04、O11、Q07，CB-02 的 A05、A04、A06、R03、T04、O11，最后复核 CB-05 的 O14。Windows、macOS 分别验证身份中断与可信恢复，留任务数、Worker 数、消息和交付键。未取得真实禁写证据时记录阻塞。
3. S01–S08 按手册跑本机和双向场景。S04–S06 共用一次录制，核三条独立任务重叠与第四条原会话引用。S07 轮换三向。A 无项目场景完成后再补 W、A 的四个项目，轮换六方向。D01–D04 留每向发布者、交付键、消息 ID 和可见数量。补齐所有范围、真实手机与故障用例，复核 Z01–Z03。Z04 仅收尾本批资源并核账，Z05 最后签收。
4. 若需回退，先停止接收新任务、核实未决审批及待交付，不删除或重放。QA 在隔离环境中用 G02 的配套版本、配置与整套数据回退，保持新旧同步组断开。开发侧 [changes.patch](changes.patch) 仅覆盖 WS 之后的 26 个路径。在与本候选一致的独立源码副本先 `git apply -R --check /绝对路径/changes.patch`，再 `git apply -R /绝对路径/changes.patch`。若有后续编辑，先备份并逐项合并。已在另一解压副本 [实际反向应用](evidence/rollback-rehearsal.log)，[91 项基线](evidence/rollback-baseline.log) 全部匹配，5 个新增文件已按补丁撤回。保留当前开发树及 QA 原件，不回退到旧提交。
