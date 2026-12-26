# RC2 环境交接与 RC1 归因

2026-12-26，时区为上海。下文证据均为准备或历史复核，不代表 RC2 产品结论。历史相对路径以 ../CB-261226-E53E-RC1-QA-2015 为根，新证据路径以本批输出为根。

## 可用范围

|设备|历史实例，均已删除|本轮观测|最小外部操作|
|---|---|---|---|
|W Windows|srv_Yr01tZpbUj6d|接入线索 srv_F_2LjA89xLVt 仍在线。未见单独授权测试终端、桌面或模型登录。未连接日常实例。|提供 W 测试账号或可恢复快照中的专属终端及可控桌面。测试账号持有人只在新批次根内登录，完成后报告可用即可。|
|M Mac mini|srv_OQcrMyraKYne|日常 ID srv_rh9P8yFjcQL6 仅用于排除。新根已空载核实 srv_MQbnvZmnUxNl，监听 127.0.0.1，relay 关闭，已正常停机。CLI 未登录。|正式 G01–G03 需专用系统用户或空白快照。若统筹采用同用户共存，保留门槛受阻并仅用本批根内测试账号，不降低权限要求。|
|A MacBook Air|srv_oj9wenQO_lYT|接入线索 srv_JTc5OrjKLTwQ 在线。未见新的隔离连接、可用测试桌面或账号。|提供测试账号或快照中的终端、桌面与测试登录。G08、S08 等空项目场景完成前不注册本地项目。|
|手机与 Web|无本批连接|M 可用本机 UI 自动化，未打开个人或产品窗口。未确认独立测试 Web 会话。USB 标签仅见 iPad，无确认的 iPhone/Android 测试机。没有 adb 或 idevice_id 命令。|提供可操控、可录制脱敏证据的真手机及专属测试连接。仅在该设备交互授权测试听写、图片选择和输入法。浏览器窄屏及平板不能代替手机。|

手机仅做了本地接入线索核对，不能推断其他位置没有设备。W 和 A 上轮系统及 CLI 版本可用于准备，当前版本及登录状态均待真机核查。现有宿主清单证明的是登记情况。不得在日常 daemon 新建终端作为跳板。需要测试项目临时最小查看、控制与独立共享路径，所有变更仅限本批组。双端文件分发、测试网络故障开关和真实审批均未接通。

证据见 [接入清单](../evidence/prep/roster.json)、[终端与手机](../evidence/prep/surfaces.json)、[M 空载](../evidence/prep/M.json)、[M 停机](../evidence/prep/M-stop.json)、[隔离登录](../evidence/prep/M-login.json) 和 [项目摘要](../evidence/prep/M-fixtures.json)。

## M 的实际边界

本批独立目录 `/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj`，权限 0700。`prep/M.root` 只保存地址。`test-home/.paseo`、`test-home/.codex`、`projects`、`neutral`、`tmp`、`unpaired-share/history-v3` 均位于此根，未注册新的插件、项目、配对、授权或同步。Paseo 0.22.4 的实际 home、PID 文件、独立 ID 与监听进程交叉一致。启动时仅提供最小环境变量。持有的 .paseo 和 .codex 文件路径快照未见越出本批目录，独立 home 此时无 Core Bot 数据或插件。此项不能证明实际登录用户主目录与插件加载后完全隔离。未打开个人目录、凭证、消息或历史。正式运行要在专用用户或快照中再次核实账户 home、程序实际选取的数据根、共享根及插件来源，若指向个人数据即停。

空载首次状态命令同时给了 --home 和 --host，CLI 拒绝目标歧义。后续只传 --home，返回 reachable。停机前核 PID、私有根及 ID，未强停。主管与 Worker 进程均已退出，端口释放。保留本批测试根等待核包，系统临时目录若回收则新建，不能回落到日常实例。四个合成项目 qa-shop、qa-blue、qa-green、qa-four 已离线准备，未注册。只运行 CHECK_ 标记的准备脚本，未通过产品或 Worker 执行。数据仅在 `evidence/prep/M-check-*.json`，不计入任何产品行。

## 登录与 START 的证据

历史封存清单 969 项校验一致。逐条提取结果与来源见 [rc1-review.json](../evidence/prep/rc1-review.json)。可用 `python3 -B tools/review-rc1.py` 只读复核。

- `evidence/method/base.cjs.txt` 第 8 行重设 HOME、USERPROFILE、PASEO_HOME、CODEX_HOME 并筛选继承变量。`verify.cjs.txt` 第 7 行做初始登录检查。W、M、A 各自 `gate/*-verify.json` 返回 Not logged in，退出 1。`gate/*-preclose.json` 登录仍为 false，`closeout/*-shutdown.json` 没有测试登录文件。独立测试环境没有建立模型身份。没有证据表明个人登录失效，也没有尝试查找个人登录。
- `evidence/method/native.cjs.txt` 第 7 行和 `contrast.cjs.txt` 第 10 行传入 process.env。`cli/*-native.json` 三端读标记成功证明的是另一进程环境。身份具体来自哪里未证明，不能复用该过程或把它当成宿主已登录。三机各四次 CHECK 起始记录仅验证脚本本身，非 CHECK 的启动均为零。
- `evidence/api/M-preroute.json` 同一主会话中，20:30:00.992 提问，20:31:51.966 传输超时并回退，20:31:57.199 返回 HTTP 401，缺少认证头。超时与鉴权是两种观测。配置中的 provider 可用或登录状态本身不足以证明真实请求已鉴权。
- `summary/directions.json` 及对应 `evidence/links/*-direction-*.json` 共 24 组。目标是 A 的 W→A 和 M→A 共 8 组在 Worker 快照中明确出现缺认证头的 401。另 16 组目标是 W 或 M，只到 agent_message 派发指令，未见可确认的真实 shell 执行或 401。`evidence/method/duo.cjs.txt` 第 43–53 行等待约 4.5 秒及 9 轮 3.2 秒，未见 START 即发停止。目标端各自时钟显示 33.17–33.51 秒后停止。该观察窗口比 M 主会话首次明确报错用时短，不能据此断言另 16 组都是鉴权故障、产品调度故障或模型未响应。没有一组证明真实 START。
- 首发 S02 另有未能核验受限权限导致没有 Worker 的独立路径，见 `evidence/api/M-s02.json`。RC1-01 是可单独复核的用户可见状态问题，`evidence/api/M-diagnose.json` 中 task_365ec2e0-fe14-415a-9a5c-c720b6e049d2 仅有任务指令却记录 completed，`tickets/RC1-01.md` 对应停止后可见成功。取消事件内部顺序未定。RC2 需保留首现失败及正常成功对照，不能因环境不通而撤销此项。
- `closeout/*-shutdown.json` 和 `*-remove.json` 三台均已停机、不可达、旧测试根删除核实通过。上轮的临时会话不再由原临时实例提供。这个结果不能推断个人聊天被清理。本轮没有对任何个人或旧测试范围作清除。

## 本批登录办法

只由获准测试账号持有人操作，整个登录阶段停止录屏。参考 [Codex 官方认证说明](https://developers.openai.com/codex/auth/) 与 [Codex CLI 命令参考](https://developers.openai.com/codex/cli/reference/)。官方浏览器登录或组织已开放的设备码登录可用。禁止把登录文件、授权头、API 密钥、设备码、配对二维码或会话 cookie 发给测试人员或存进报告。只报告成功或失败。授权界面若指向个人身份即退出。无获准测试身份时保留阻塞。

在本批输出目录运行以下辅助命令，`tools/lab.mjs` 为每次调用重新构造隔离环境，固定本批 marker、目录与文件型身份存储。它不读取个人凭证，不调用产品，也不启动模型。M 当前共存目录的状态已核，登录操作仅留给账号持有人。

```sh
node tools/lab.mjs M status
node tools/lab.mjs M login
node tools/lab.mjs M status
```

在已经核准的 W 或 A 测试系统内单独放置 `lab.mjs` 和 `qa-hold.mjs` 两个工具文件。不要分发 M 的私有数据目录。每端先执行一次 init，将输出 root 作为后续最后一个参数，替换示例占位符。Windows 用本机 Node，两个脚本所在目录不含凭证。M 改用专用账号时同样新建根，勿搬运现有身份。以下为 W 示例，A 把 W 替换为 A。

```sh
node lab.mjs W init
node lab.mjs W status "<该端新建的 root>"
node lab.mjs W login "<该端新建的 root>"
node lab.mjs W status "<该端新建的 root>"
```

如果专用桌面不能发起浏览器流程，且组织已允许设备码，账号持有人可选 `device-login` 替代 `login`，在自己的测试身份页面完成。否则保留阻塞，不更改账号策略。Windows 的 .cmd 路径和 Air 的实际 CLI 尚未实跑。不能将 M 的结果外推。

登录返回成功后仍要在同一隔离身份依次核对受限 CLI 盲读、真实宿主主聊天返回、获准 Worker 执行和脚本 START/END。首个模型响应和工具首事件分别计时，记录连接、鉴权、限流、审批、暂停与重试。准备期不触发这些请求。实际测试若需提前停，先记录截断原因、阶段、轮次及最后事件，保留首次证据。D02/D04 只允许在真实 START 后、END 前断开发起方测试实例。
