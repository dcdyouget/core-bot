# CB-261226-E53E-RC2.1-6df05f15992e · 中间验收简报
协调人改发 RC2.2 后停止追加本构建测试。全量未测完，暂缓发布。此前 RC2 另见同级 CB-261226-E53E-RC2-QA/QA_DEV_HANDOFF.md。余项全部在新批建账，旧通过不结转。执行人 Codex QA，三端均属隔离共存，缺独立系统身份及空白认证。
- 发布阻塞 RC2.1-B03 已按协调人定级升为 P0。原单保留初判。固定首绑竞态 12/12，首次未取消，W 一条和 M 两条真机观察相符，后续停止单列。详见 tickets/RC2.1-B03.md、run/sim/bind1.log、bind0.log 及 run/logs/*-bind21.json。
- 三台运行路径及摘要见 run/logs/*-install.json，A 首装另见 A-inst21.json。独立源码类型检查及 30 文件全套 444 项均通过，54 条命令返回零。W 的符号链接权限和 0666 对 0600 断言、A 的 Git worktree --orphan 不支持，记录在 *-off21.json、*-trace21.json。独立副本部分不通过，未定性为功能回归。
- B01 原五链及两条补充分支未再观察到矛盾回执，见 run/checks/stop-chains.json。B02 三机 1/2/12 步登记、13 拒绝、双组停止、重载核对见 *-plan21.json 和 *-planslocal.json。Web 首次定位及结构重载干扰保留，后续 run/real/plan3、run/synthetic/plan2 分列。UX01 保持 W 默认，明确选择 M 模型后同一原文仅一单，见 W-ux21、WM 两端 uxcheck。
- 三端未登录，*-original.json 为问候与十连发加第十一项的快速拒因。真实生成、项目脚本 START、真实终答不能判通过。六向 24 组逐键见 run/checks/24.tsv，收到的是停止相关回复，无法替代真实完成。独立合成问答、满载定向取消与重开见 run/synthetic/burst2 和 events-18979.jsonl。
- 仅 history-v3 分发时三端 767 条，摘要及顺序一致，无重复，*-pageEnd、*-pagedWM/MA/WA、*-reEdits、*-reForget 各自为证。真实模型盲答未证实。U03 三端加载旧页与未读跳转，W 瞬时滚动位置误判见 run/ui/W-soloScroll-8.jpg，非缺陷。M02/M03 三端独立副本 19 项检查各通过，*-newmemory。A06 三端受保护入口隐藏，普通任务和 Q08 新任务 ID 分列 run/sim/native21.tap。只读拒绝保持零 Worker、哨兵不变，业务未实现，见 *-readOnly、*-roCheck。
- UR01 本机 Web 文件和听写确认见 *-attach2。M 合成回环 TXT、PNG、JPEG 转码并收到答复，确实断开和恢复后的单次回执见 run/synthetic/files4、rct-18979.jsonl。首轮 files3 回执未取回与恢复时点保留。*-private2 和 M-privloop2 未检出标记。独立录音未提供，未验证系统口述、手机及真实模型理解。
- 三台授权、连接、桥接与在途核清见 run/checks/closure.log、*-final21、*-haltmesh。回环末次独立审计命令不支持，保留失败；最终页面和网络事件见 files4。已停合成服务，见 run/checks/loopstate.log。保留根和登录入口。无产品修改、日常实例变更、提交、推送。
- run/checks/host-index.tsv 记录取证状态，不等于用例通过。SHA256SUMS.txt 包含脱敏记录和脚本，排除设备连接材料、临时依赖、缓存、临时环境及原始传输分片。绝不转发 netkeys.json。
