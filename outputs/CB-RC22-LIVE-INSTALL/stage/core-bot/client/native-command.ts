import type { PluginAgentCommandContext } from "@getpaseo/plugin/client";
import { getBootstrapRpc, sendMessageRpc } from "../shared/contracts";
import { conversationState, deliver, takeSubmission } from "./state";

export const nativeCommand = "corebot";

export async function sendFromPaseo({
  agent,
  args,
  composers,
  openScreen,
  rpc,
}: PluginAgentCommandContext & { args: string }) {
  const text = args.trim();
  if (!text) return openScreen({ screenId: "core-bot" });
  let snapshot;
  try {
    if (composers?.({ agentId: agent.id })[0]?.attachments?.length)
      throw new Error("当前命令仅支持文字，附件未发送，请保留原草稿");
    if (text.length > 32000) throw new Error("消息过长，请分段发送");
    snapshot = await rpc(getBootstrapRpc, { ensureBot: true });
    if (snapshot.historyReadOnly) throw Error("本机身份待核对，暂时只能查看历史");
    if (snapshot.selfServerId !== agent.hostId || !snapshot.botAgentId || snapshot.botInitError)
      throw new Error(snapshot.botInitError || "本机 Core Bot 暂时无法连接，请重试");
  } catch (err) {
    // Paseo clears the originating composer before invoking a slash command.
    // Restore only when empty. Never edit a newer draft or another agent.
    const source = composers({ agentId: agent.id })[0];
    if (source && !source.prompt) source.setPrompt("/" + nativeCommand + " " + text);
    throw err;
  }
  const agentId = snapshot.botAgentId;
  const store = conversationState(snapshot.selfServerId, agentId);
  const mode = snapshot.botProvider ? { provider: snapshot.botProvider } : undefined;
  const outgoing = takeSubmission(store, false, text, mode);
  if (!outgoing) return;
  const pending = deliver(store, outgoing, () =>
    rpc(sendMessageRpc, { agentId, clientMessageId: outgoing.message.id, text, ...mode }),
  );
  openScreen({ screenId: "core-bot" });
  await pending;
}
