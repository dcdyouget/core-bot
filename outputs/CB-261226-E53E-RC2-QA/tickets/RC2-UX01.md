# RC2-UX01　P1　远端项目接受本机默认模型后才暂停，恢复入口需要换机确认

重点优化，CB-261226-E53E-RC2-f1723382de3e。关联 S02、L05、I02、Q03、Q07、X11。W Windows 0.179.0 → M Mac mini 0.177.1，Paseo 0.22.4 隔离项目，A 离线，最小 control 授权。

W 官方 Web 选择 RC2-QA-M / qa-shop，保留本机默认 gpt-6.3-astra，选执行项目任务，发「请只运行 node qa-hold.mjs RC2S02WM2 12 ，返回 HOST 和 DONE-RC2S02WM2，范围限该测试目录。」预期发前告知双方兼容性，并在 W 可明确选择目标机可用模型保持原请求。实际首发 1/1 在 M 暂停，W 显示等待恢复。本次需在 M 使用恢复入口选 gpt-6.2-sol，原任务才创建 Worker。未证明所有发起端均无法恢复。与登录受阻分开处理。

[W 操作](../run/logs/W-s02ui3.json)、[M 暂停](../run/logs/M-uicheck3.json)、[恢复](../run/logs/M-recover1.json)、run/logs/三端代号-common.json。任务 task_d4c00544-df98-4434-950c-cc10ae60161e。无 START，最终按测试控制停止。

建议 model-selector、recovery 和目标选择界面协同。验收覆盖异构目录、下架和重新上线，发前展示目标可用性，原端经确认选择，不静默换模，沿用原请求且仅一 Worker，重开不重复。在模型可用时检查 START、END 和一条真实终答。
