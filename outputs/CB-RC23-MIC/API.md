shared/dictation.ts 导出 dictationRpc。index.server.ts 调用 registerDictation(server, selfId)，卸载调用返回的清理函数。
client/dictation.ts 导出 useCoreDictation({hostId,onText,onError})，返回 supported,active,atLimit,limitSeconds,busy,start(),finish(),cancel()。按钮点击前展示“结束后语音将发往所选 Core Bot 主机转写”。草稿变更调用 cancel()，onText 仅插入草稿。不可用时提示使用系统听写。

useRpc 使用当前插件宿主，hostId 必须等于 selfId，跨宿主直接拒绝。PluginHandlerContext 仅暴露 paseo，依赖宿主 RPC 访问控制，无法额外验证个人身份。仅可信安全窗口且 userActivation 激活时可开始，网页隐藏、换宿主、卸载、超时均取消。切换会话或修改草稿时 UI 须主动 cancel，使用最新 onText 前再次核对草稿版本。finish 才上传，已提交的 RPC 无 abort 信号，取消会丢弃迟到结果，宿主最多运行 20 秒。busy 包括申请权限和等待结果。
单次最多 15 秒、480000 字节 PCM16LE 单声道 16000 Hz，6400 字节一片，序号 0 至 N-1。请求时间偏差最多 15 秒，进程内 UUID 保留 60 秒，最多 30 次，单并发。宿主既有服务决定语言和提供商，适配器不传语言、不更改设置。仅模拟 SDK 验证，未测试真实权限、传输帧上限或转写。

UI 提示“最多 15 秒，到时停止采集，点结束才上传到所选主机转写”。atLimit 为真时 active 仍为真，busy 为假，展示“已停止采集，点结束转写或取消”。录音仅在内存中保留，隐藏页面时清除。申请权限另限 15 秒。取消已发送的请求仅忽略结果，宿主卸载或超时取消 SDK 流并关闭连接。

本机 app-dist 的 getFinalSeq() 返回 segments.length-1，sendSeq 从 0 开始，格式 audio/pcm;rate=16000;bits=16。@getpaseo/client/dist/daemon-client-core.js 的 invokePluginRpc 对对象采用 JSON，protocol/dist/messages.js 的 PluginRpcInvokeRequestSchema 未限定 input 大小。protocol/dist/binary-frames/host-route.js 的 MAX_HOST_CHANNEL_FRAME_BYTES 为 5592362 字节。binary-frames/plugin.js 的 MAX_PLUGIN_PAYLOAD_BYTES 为 104791547 字节，仅适用于 Uint8Array。本实现限制 base64 为 640000 字节，另加 JSON 封装。未验证部署端额外限制。
