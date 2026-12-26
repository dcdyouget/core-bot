import type { PaseoApi } from "./paseo-types";

export type LocalSessionClient = PaseoApi & {
  connect(): Promise<unknown>;
  close(): Promise<void>;
};

// The 0.22.4 plugin connection filters projectless workspaces and their agents.
// Opt in on a local SDK connection and verify the daemon before doing any work.
export async function connectLocalSession(serverId: string): Promise<LocalSessionClient> {
  const port = process.env.CORE_BOT_LOCAL_PORT || "6767";
  if (!/^\d{1,5}$/.test(port)) throw new Error("Core Bot 本机端口无效");
  const entry = "@getpaseo/client";
  const sdk = await import(entry);
  const client: LocalSessionClient = sdk.createPaseoClient({
    url: `ws://127.0.0.1:${port}/ws`,
    capabilities: { projectless_workspaces: true },
    connectTimeoutMs: 5000,
    reconnect: { enabled: false },
  });
  try {
    await client.connect();
    if ((await client.hosts.list()).self.serverId !== serverId)
      throw new Error("本机 Paseo 主机标识不匹配");
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
}
