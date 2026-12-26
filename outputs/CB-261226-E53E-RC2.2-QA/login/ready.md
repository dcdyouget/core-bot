# RC2.2-d251c03346c7 本机入口

三处隔离测试根均已获准。未确认独立系统用户或可直接使用的已登录专用账号。仅在对应机器本地用专用测试账号交互登录，勿发送凭据。CLI 使用保留的专用入口，运行副本和聊天数据均在新根。首检及第二次本机 status 均为未登录。服务地址限本机，不能从另一台设备打开。三台界面已实际试发，不需要改日常安装。合成回环在独立根，未加入这些入口。

## W Windows

http://127.0.0.1:19871 · srv_sxfRHHIE8PLg · not_logged_in · 2026-12-26T15:18:01.485Z

```
node "C:\Users\13763\AppData\Local\Temp\CB-261226-E53E-RC2-QA-W.5Mo1Fz\qa-tools\login.cjs" login
node "C:\Users\13763\AppData\Local\Temp\CB-261226-E53E-RC2-QA-W.5Mo1Fz\qa-tools\login.cjs" status
```

## M Mac mini

http://127.0.0.1:19872 · srv_R3JFOLOzPJot · not_logged_in · 2026-12-26T15:18:09.699Z

```
node "/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/qa-tools/login.cjs" login
node "/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/qa-tools/login.cjs" status
```

## A MacBook Air

http://127.0.0.1:19873 · srv__FxDDArynWEt · not_logged_in · 2026-12-26T15:18:12.661Z

```
node "/private/tmp/CB-261226-E53E-RC2-QA-A.JHM3xR/qa-tools/login.cjs" login
node "/private/tmp/CB-261226-E53E-RC2-QA-A.JHM3xR/qa-tools/login.cjs" status
```

## 试用边界
打开本机入口后选择 Core Bot。仅当插件提示中的服务器编号与本页本机编号一致时，才允许该测试插件。可先发 hi、你好、糯米好。三端实际试发均保留输入，并分别收到未登录提示。登录后须另验真实回答，项目任务也要核到脚本实际运行。
- 三机隔离 Web 均完成三问、长短输入、十连发与第十一条普通输入、附件选择、听写确认和重开检查。受限 CLI 在独立合成服务中三端均能分别答三条，不能据此判断模型已可用。
- QA 曾单独启用同批互联。三机六方向 18 条任务各有目标 Worker，尚无脚本 START。仅文件分发时三端 242 条历史顺序一致。偏好更正、遗忘六向到达。试验后撤回临时授权和连接，保留本机入口。
- W 选择 M 时默认模型不兼容。滚到提示气泡，显式选 codex/gpt-6.2-sol 之后 M 收到一条，原消息 ID 和 Worker 见 ../run/checks/UX01.json。引用异项目时须切回原项目，再手动发一次。
- 登录凭据仅在本机专用入口交互。请勿把令牌或回调地址发给测试方。没有迁移任何日常身份。
