本机 Paseo 0.22.4 Resources/app-dist/_expo/static/js/web，静态取证。composer-attachment-tray 渲染 CompactAttachments，独立于 composer-track-scroll。context-window-meter 在触屏以 Pressable 打开 context-window-details，桌面以 HoverCard 展示窗口信息。voice-dictation 属于 SettingsCard，本地 @getpaseo/plugin 未检出 dictat 接口。采用系统键盘输入。尚未核实精确尺寸和原生排列。

## 补充取证与实现边界

本机 /Applications/Paseo.app/Contents/Resources/app-dist 下 index-dce8ff286672cf877bc45ef7a9c5ed08.js。按 Metro 模块切分检索，含 CombinedModelSelector、AgentModeControl 的模块返回 children:[te,ne,re,ie]，依次对应模型、ComposerControls、模式、更多选项。surface 分 toolbar 和 sheet。含 ContextWindowMeter 的模块传入 maxTokens、usedTokens、sessionMetrics 和 toolbarRing，另有独立的 realtimeVoiceButton。模块 783 中 sm 的 touch/pointer 为 32/28，md 指针为 32，图形通过 toolbarGlyphsFor 适配。Core Bot 使用 30 高、16 图标、独立紧凑滚动菜单。原版按模型与插件动态组合，八项按任务给出的顺序排列。图形按语义映射，未逐像素比对。SDK 检索范围限公开插件导出。

当前麦克风接入 useCoreDictation，系统键盘听写仅用于不支持的环境。语音发往本机宿主转写的说明显示在开始键上方。窗口上限来自目录，已用量缺少同一会话来源，历史开关独立。

## 预览

tests/rc23-composer-preview.cjs 使用真实 ComposerBar、ActionButton、React Native Web 和隔离临时 Chrome。插件图标以 Lucide 映射，模型目录、主题、草稿、附件选择、麦克风、发送回调为合成数据。dark.png / light.png 为工具栏，带 -context 的截图为上下文详情。测试包含模型与能力变化、权限、思考和加速、历史、附件和听写回调、发送选项、空草稿禁用、Escape 和页面宽度。未触及真实个人会话、麦克风、附件或模型服务。运行依赖在临时目录，NODE_PATH=/tmp/rc23ui/node_modules node tests/rc23-composer-preview.cjs。

## 最终对照与覆盖范围（优先于前述初版记录）

已阅读 ../CB-RC23-QA/baselines/source.json 和 native/{narrow,wide}.{png,json}、codex/{narrow,wide}-default.png。原版触屏顺序为 Plus、模型与思考摘要、窗口、听写、发送，独立桌面控件增加 Brain、Bot、速度。对照 390 与 1160 视口分别采用 36 和 28 高度。几何实测见 narrow-geometry.json 和 wide-geometry.json。速度依据 ../CB-RC23-QA/evidence/models/projection.json 的 desktopTrigger: icon、zap、priority 使用闪电，菜单提供模型默认、正常、快速，快速增加用量。权限选项只能切换仅问答与宿主已授权的实际项目模式。无写入权限时不能创建项目任务。

实际界面使用 SDK ProviderIcon，模型取当前目录。预览中用 Lucide Atom 模拟宿主图标，文本框为合成容器。没有声称与原版像素级相同。narrow.png 与 wide.png 为 QA-A 合成主图，codex-narrow.png 和 codex-wide.png 用与 QA 相同的展示名。-context 展示同源已完成问答，-private 和 -switch 分别验证附件与模型切换隐藏用量。-permission 是项目权限选择，-blocked 是受阻理由与禁用状态，-fast 是快速菜单。预览使用模拟主机数据与回调，未连接个人资料、网络发送、实际麦克风或附件。交互回归覆盖 Tab、Enter、Escape、鼠标悬停、窄屏分组、模型能力、正常和快速及回到默认、私密禁用与问答选项。送出断言检查合成回调内容。根会话消息分发与语音服务由各自负责人验证。

当前隔离依赖路径 /tmp/rc23ui/node_modules。运行 NODE_PATH=/tmp/rc23ui/node_modules node tests/rc23-composer-preview.cjs。类型检查与边界结果在 type.log 和 boundaries.log。
