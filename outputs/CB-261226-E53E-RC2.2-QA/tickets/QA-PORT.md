# QA-PORT · 平台副本失败 · 产品归因待核

**优先级**　P1

**构建**　CB-261226-E53E-RC2.2-d251c03346c7

**范围**　W、A 独立源码副本

**复现**　用 run/tools/copy22.cjs 在独立依赖目录运行相同 20 文件，复现失败行。

**预期**　支持环境关键断言全绿。

**实际**　W 符号链接 EPERM，文件模式读回 438，断言要求 384。A 的 Git 不识别 worktree add --orphan。M 20/20。首次参数分词失误也保留。

**证据**　run/checks/copy.log run/logs/W-traceReal.json run/logs/A-traceReal.json run/logs/M-copy22.json

**负责模块**　测试平台、存储权限

**复测标准**　在支持的 Git 与目录能力下复跑。Windows 用实际访问控制验证文件隔离，不关闭断言或提升日常权限。
