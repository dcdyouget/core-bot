# RC2 证据导航

相对路径以当前批次为根。记录级索引见 [原始执行表](RC2-EXECUTION.tsv)，首次与追加分列。三端各自日志使用 W、M、A 前缀，时间以原始 UTC 为准。raw 记录仅限本地复核，外发前应再隐去测试机标签和路径。

- 构建与加载见 [指纹](run/gate/zip.json)、[独立索引](run/checks/checkout.json)、[三机目录](run/checks/gates.tsv)、[握手](run/checks/handshake.tsv)。首次 [W 激活](run/logs/W-active.json) 与 [复查](run/logs/W-diag2.json) 均保留。
- [首链](run/checks/first-route.json)、[并行](run/checks/parallel6.json)、[逐键交付](run/checks/delivery24.tsv)、[同目录](run/checks/rc1-01.tsv)、[只读](run/checks/readonly.tsv)、[计划](run/checks/plans.tsv)、[矛盾停止](run/checks/stop-chains.json)。
- [真实 Web](run/real/stage1/index.json)、[三端图像](run/ui/)、[问候](run/checks/greeting-delay.tsv)、[连发](run/checks/real-cap.tsv)、[合成回环](run/checks/synthetic-burst.tsv)。真实消息和控制均为本批合成输入，回环文本无模型语义结论。
- [历史分页](run/checks/convergence.tsv)、[记忆轨迹](run/checks/history6.tsv)、[回放](run/checks/maintenance.json)、[跨平台](run/checks/copies.tsv)、[全量运行](run/checks/automation.tsv)、[旧问题](run/checks/regression.tsv)。
- 保留 [首次浏览器定位超时](run/synthetic/burst1/index.json)、[复跑](run/synthetic/burst2/index.json)、[真实第二组定位超时](run/real/stage2/index.json) 与 [收尾](run/logs/M-exceptionstop.json)。M 引用误选补停见 [capfix](run/logs/M-capfix.json)。错误生成标记与后续新值分别见 [首批](run/logs/W-f05a.json) 和 [重做](run/logs/W-f5c.json)。首批测试依赖和平台异常见各端 copies、copyfull、rc2sim、simfull，重试另列。
- [停用核对](run/checks/shutdown.json) 和 [完整性校验](run/checks/integrity.json)。SHA256SUMS.txt 封存台账、报告、本批运行证据和脚本，排除安装依赖、测试根、登录、配对材料及可变中间文件。本地不打包任何专用账号目录。
