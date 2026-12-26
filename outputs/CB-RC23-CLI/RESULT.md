合成 HOME 与 CODEX_HOME 下执行 codex --version、app-server --help、app-server generate-ts。0.177.1 未列出跳过用户配置且复用认证的开关。RC22 CHECK 的空表覆盖仍可能合并 MCP，不能放行。未连接外部模型或验证日常登录复用。
v2 Model.supportedReasoningEfforts[].reasoningEffort 与 serviceTiers[].id 表示模型能力。ThreadStartParams.serviceTier、TurnStartParams.effort/serviceTier，ThreadStartResponse.reasoningEffort/serviceTier 可核对。仅协议证据，实际加速权益未验证。

## 0.177.1 实际回环（以下更新覆盖上文协议推断）
合成 HOME/CODEX_HOME，清空进程环境，macOS sandbox-exec 禁止读写 /Users、禁止系统凭据服务、禁止非回环网络，合成文件登录与 127.0.0.1 Responses SSE。无认证时阻断。gpt-5.4 默认普通请求收到 QA_ANSWER，但不在此次可见模型目录中。gpt-5.5 目录的 serviceTiers 为 id=priority、name=Fast，additionalSpeedTiers 的 fast 不用作 serviceTier。实际观测如下：
- high → thread.reasoningEffort=high，HTTP reasoning.effort=high。
- 开启 → thread.serviceTier=priority，HTTP service_tier=priority。
- 关闭 → thread.serviceTier=default，HTTP 不含 service_tier。传 null 时线程回显 default，改用显式 default。以上三次均有合成附件标志、合成终答。
- 请求声明 gpt-5.4 的 message_user，gpt-5.5 的 apply_patch/tool_search。无工具调用，模拟服务只回文字。现有拒绝工具事件机制无法证明 CLI 在声明后绝不执行内置工具，需继续核实禁用能力。此证据仅为隔离协议实验。
- 管理员可为宿主进程显式指定 CORE_BOT_CHAT_CODEX_HOME 指向独立登录、无 MCP 和额外指令的现有私有绝对目录（POSIX 本人所有，0700），无回退。未验证日常登录复用、真实账户或加速权益。

## 固化回归
scripts/rc23-chat-loop.mjs 的独立复跑退出 0，问答专用目录通过进程变量显式指定，缺认证时拒绝。第二轮 high 为普通问题，开启和关闭为文本附件，3 次合成响应全部通过请求体断言。回环脚本将 sandbox-exec 策略内置，环境与目录均临时生成。禁用加速的断言以回读 default 和 HTTP 无 service_tier 为准。无外部消息。
node --experimental-strip-types --test tests/rc2-cli.test.mjs tests/rc23-chat.test.mjs tests/rc23-options.test.mjs 共 53 项通过。模拟协议覆盖首次与线程后 MCP、目录缺认证和路径别名、模型查找（至多 8 页，每页请求 100 项，重复游标拒绝）、乱序、线程错误、能力缺失、回读冲突、上下文和取消清理。上游负责筛选历史，适配只序列化传入的 context。模拟不能替代三个日常环境验收。

## 本机问答专用登录（最终使用说明）

每台设备在部署包根目录的交互式终端执行一次，Node 22.18+ 或 24，已安装官方 Codex CLI。

- macOS 终端运行 `node ./scripts/core-bot-chat-login.mjs`
- Windows PowerShell 运行 `node .\scripts\core-bot-chat-login.mjs`

脚本与 server/chat-isolation-home.ts 须随包保留相对位置。较早 Node 22.6–22.17 在 node 后追加 --experimental-strip-types。宿主每次提问检查标记，无需重启、同步账号、编辑日常配置或设置新环境变量。完成 CLI 登录后请发送普通问题并单测私密附件。请勿把专用目录放入同步盘或复制到其它终端。

显式 CORE_BOT_CHAT_CODEX_HOME 优先，设置时本脚本拒绝自动创建。显式与自动专用目录均限定官方文件凭据存储 cli_auth_credentials_store="file"，已有显式目录须已在该目录使用同一存储独立登录。禁止借用日常认证。任一已启用目录无效、缺登录、存在 MCP、指令或隔离核验失败均拒绝，不降级到日常。首次未运行脚本或未启用沿用正常路径。专用目录仍有 MCP 时应检查该目录或系统强制配置，重复登录无法消除配置。

自动目录固定为本机主目录下 .core-bot-chat。临时同级私有目录写入 owner 后再重命名，未知现有目录拒绝复用。成功发布精确启用标记，重登前停用，失败保留拒绝态，退出后可重试。只核验非敏感标记和权限，未读取或搬运认证。无设备标识、无遥测。Windows 通过异步本地 ACL 进程复用检查，每次重新核验，创建私有目录失败明确提示。本轮没有 Windows 实机。登录进程和问答共用环境白名单，含系统 CA 与无认证代理，含路径、认证或参数的代理拒绝。脚本只给交互子进程设置专用 CODEX_HOME，登录子进程使用官方 login。仅在本地终端手工触发。

## 补充验证

- 本机 CLI 0.177.1，macOS 禁外联 sandbox-exec，合成回环 --guards。临时默认专用路径和两个合成标记生效，未登录受阻，普通与文本附件存在合成 MCP 时都在模型请求前拒绝。普通与附件空 MCP 得到合成终答。
- 同版本 --efforts：gpt-6.2-sol 目录显示 max、ultra。max 线程和 HTTP 均为 max。ultra 线程回读 ultra，但 CLI 发往回环的 reasoning.effort 为 xhigh。界面选项依据格式、目录、线程回读，适配未自行降级，不能据此声称服务端执行了 ultra。未复验 Windows 或 0.179.0。
- gpt-5.5 合成自定义 apply_patch 调用仅针对临时 cwd 的合成普通文件，第二次 HTTP 收到同调用 ID 的工具回传，随即 400 中止。首次探针持续返回相同补丁而重复请求，已改成仅返回一次。文件观察无事件，进程退出内容未变。受控实验未观察到写入。声明仍可见，本机 features list 的 apply_patch_freeform 和 tool_search 已移除，未发现可验证禁用这两项声明的现成开关。保持仅审批 never、只读、无网络、双重空 MCP、空额外指令、拒绝所有工具事件及服务端请求。不能用声明推导已实际执行，也不能将此例扩大到其他版本。
- 计量仅在匹配线程和轮次成功普通终答前取 last.totalTokens 与 modelContextWindow 正安全整数。合成 ACK 前后、其他轮次、取消、失败、异常回调和附件均已验证。没有输出该数据。
- 合成登录以模拟交互子进程测试，无实机登录。定向 CLI、脚本、选项测试 67 通过，类型检查通过。合并套件存在其它事件目录观察器 EMFILE 重试提示。首次修改努力档格式后，旧 turbo 测试意外尝试从默认环境启动 CLI，日志无法确认日常配置是否被 CLI 读取。已将该测试改为强制拦截 spawn 并用畸形输入验证，未知档另用模拟协议。全部回环均使用合成认证和禁外联沙箱。
