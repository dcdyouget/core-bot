# RC2.3 离线准备

当前状态 WAITING_FOR_RELEASE。无包、无连接入口。工具仅供另行放行后逐机调用。

- 以 ../CB-RC22-LIVE-INSTALL/READY.json 的 hosts[M/W/A] 为旧版基线。放行单需独立提供 build、packageSha256、fingerprint（runtime.sha256 文件的 SHA-256）、lock（package-lock.json 的 SHA-256）、cliSha256。禁止从待安装包自行推定批准值。
- 各机在本人私有目录执行 python3 prepare.py ZIP SHA256 BUILD，Windows 可用 py -3。使用受控离线 npm 缓存和无凭据环境，Windows 预先确认 PaseoPlugins ACL 私有。准备器仅创建新目录，不覆盖已有路径。缺少缓存或清单不匹配立即停。要求 CLI 同时列入 SHA256SUMS.txt 与 source.sha256。prepared.json 中 manualCommand 仅供用户本人在对应电脑终端运行，安装及验收均禁止调用登录程序。
- 切换前在原机复核新旧文件清单、实际锁文件、CLI 哈希、私有备份、未终态私有执行日志与旧事件聚合，确认无在途及无并发配置修改。仅当 RC2.3 仍支持同一只读 bootstrap 契约时使用。宿主 SDK 无原子条件更新，需独占变更窗口。
- 向 switch.mjs 的 changePath 传入已核实身份的 SDK 客户端、旧版 hosts[设备]、该机 prepared.json、放行单和 install 或 rollback。始终传初始旧版记录。逐机核验成功后另存返回值。若自动恢复失败或路径出现第三值，停止并人工复核。保留旧目录和私有备份。禁止删除同名插件或重启宿主。
- 仅模拟测试可用 node --test offline.test.mjs。新包结构、依赖、CLI 可运行性及真实 SDK 行为待放行后核验。

## 三机差异和备份

- M/A 使用 prepare.py。W 未找到可信的 Python 启动器，使用 windows.ps1 -Archive ZIP -Sha SHA256 -Build BUILD 和 verify.mjs，使用系统 PowerShell、.NET 解包与 npm.cmd。保持 PowerShell 现有策略。若无法执行即停。W 原生目录为 %LOCALAPPDATA%\Programs\OpenAI\Codex\bin。需在本人终端确认该目录可从 PATH 找到，禁止修改配置或执行登录。唯一登录命令见各机 prepared.json。
- 放行后按机核对私有目录、数据路径、任务、消息与审批计数。安静窗口中 M/A 执行 node backup.mjs SHA256，W 使用 backup-windows.ps1 -Sha SHA256。仅原机保存插件专用设置及数据，保留原版插件目录和 READY 路径。非默认数据位置、链接、ACL 异常、同名目录、缺缓存或任何不一致均停。备份不自动恢复。切换异常仅改回原插件目录并热加载。
- 只读预检未调用会刷新会话的 bootstrap，仅依据本机执行日志与事件投影计数。消息与实时询问状态未知，切换需重新确认。Windows 仅验证 ACL 对象构造，实际写入与复核待放行。当前新 CLI 只读源码检查，未登录。
