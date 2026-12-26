import { randomUUID } from "node:crypto";
import type { PaseoAgentHandle } from "./paseo-types";
type SDK = typeof import("@getpaseo/client/node");
type Client = ReturnType<SDK["createHostClient"]>;

// High-level plugin handles don't expose configuration changes in 0.22.4.
// Dial only our own daemon. Remote connections use its registered host route.
async function withHost<T>(origin: string, target: string, fn: (client: Client) => Promise<T>) {
  const entry = "@getpaseo/client/node";
  const sdk: SDK = await import(entry);
  const port = process.env.CORE_BOT_LOCAL_PORT || "6767";
  if (!/^\d{1,5}$/.test(port)) throw new Error("本机端口无效");
  const address = "127.0.0.1:" + port;
  const opts = () => ({
    clientId: randomUUID(),
    capabilities: { projectless_workspaces: true, timeline_provider_switches: true },
    connectTimeoutMs: 5500,
    reconnect: { enabled: false },
  });
  const local = sdk.createHostClient(address, opts());
  const verify = async (client: Client, id: string) => {
    await client.connect();
    if (client.getLastServerInfoMessage()?.serverId !== id) throw new Error("Paseo 主机身份不符");
  };
  try {
    await verify(local, origin);
    if (target === origin) return await fn(local);
    const options = opts();
    const peer = sdk.createHostClient(address, {
      ...options,
      transportFactory: sdk.createHostChannelTransport(local, target, options.clientId, null),
    });
    try {
      await verify(peer, target);
      return await fn(peer);
    } finally {
      await peer.close().catch(() => {});
    }
  } finally {
    await local.close().catch(() => {});
  }
}

export const invokePeer = (origin: string, target: string, method: string, input: unknown) =>
  withHost(origin, target, client => client.invokePluginRpc("core-bot", method, input));

export const stopAgent = (
  origin: string,
  target: string,
  id: string,
  verified: (send: () => Promise<unknown>) => Promise<boolean>,
) => withHost(origin, target, (client) => verified(() => client.cancelAgent(id)));
export const restoreAgent = (origin: string, target: string, id: string) =>
  withHost(origin, target, (c) => c.unarchiveAgent(id));

export async function continueAgent(
  origin: string,
  target: string,
  ref: PaseoAgentHandle,
  providerSpec: string,
  modeId: string | undefined,
  text: string,
  messageId: string,
  connect = withHost,
  beforeSend = async (): Promise<void> => {},
  rejected = async (): Promise<void> => {},
) {
  const agent = (await ref.refresh())?.agent;
  if (
    !agent ||
    agent.archivedAt ||
    agent.activeTurn ||
    agent.nextTurnPending ||
    agent.pendingPermissions?.length
  )
    throw new Error("会话仍在运行、排队或等待授权，请稍后重试");
  const [provider, ...parts] = providerSpec.split("/");
  const model = parts.join("/") || null;
  const expectedProvider = agent.provider;
  if (provider !== expectedProvider) {
    return connect(origin, target, async (client) => {
      const info = client.getLastServerInfoMessage();
      if (!info?.features?.providerSwitching) throw new Error("宿主不支持跨提供方切换");
      await beforeSend();
      let result;
      try {
        result = await client.switchAgentProvider(agent.id, {
          provider,
          model,
          modeId,
          text,
          messageId,
          activeTurnBehavior: "queue",
        });
      } catch (error) {
        // The client gives accepted:false its own error type only for provider switches.
        if (
          error instanceof Error &&
          (error.name === "AgentProviderSwitchError" ||
            error.message === "Update the host to view or manage an agent's message queue.")
        )
          await rejected();
        throw error;
      }
      return result.deliveryStatus === "queued";
    });
  }
  if (modeId && agent.currentModeId !== modeId) {
    await connect(origin, target, (c) =>
      c.applyAgentConfig(agent.id, { modelId: model, modeId }, { expectedProvider }),
    );
  } else if (model && agent.model !== model) {
    await connect(origin, target, (c) => c.setAgentModel(agent.id, model, { expectedProvider }));
  }
  const now = (await ref.refresh())?.agent;
  if (
    !now ||
    now.archivedAt ||
    now.provider !== provider ||
    (modeId && modeId !== now.currentModeId) ||
    (model && now.model !== model)
  )
    throw new Error("无法确认切换后的模型和权限模式");
  await beforeSend();
  try {
    await ref.send(text, { messageId, activeTurnBehavior: "queue" });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "sendAgentMessage rejected" ||
        error.message ===
          "Update the Paseo host to queue a message behind a running turn without an agent sender.")
    )
      await rejected();
    throw error;
  }
  return false;
}
