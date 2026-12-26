// Opt-in, read-only SDK probe. Filter on a unique synthetic label. Never access
// message bodies or dispatch to existing sessions, even if a host ignores filters.
import { randomUUID } from "node:crypto";
import { createPaseoClient } from "@getpaseo/client";

const local = createPaseoClient({
  url: "ws://127.0.0.1:" + (process.env.CORE_BOT_LOCAL_PORT || 6767) + "/ws",
  reconnect: { enabled: false },
  connectTimeoutMs: 5000,
});
try {
  await local.connect();
  const { self, hosts } = await local.hosts.list();
  const targets = [self, ...hosts.filter((h) => h.status === "online" && h.enabled && h.serverId)];
  await Promise.all(
    targets.map(async (host, i) => {
      let api, sub;
      const platform = i === 0 ? process.platform : host.metadata?.os || "remote";
      try {
        api = i ? await local.hosts.client(host.serverId) : local;
        if ((await api.hosts.list()).self.serverId !== host.serverId) throw Error("identity");
        const page = await api.agents.list({
          filter: { labels: { "core-bot.probe": randomUUID() } },
          page: { limit: 1 },
          subscribe: {},
        });
        sub = page.subscription;
        console.log({ platform, identity: true, empty: !page.entries.length, subscribed: !!sub });
        if (process.argv.includes("--modes")) {
          const result = await api.providers.listModes("codex");
          const modes = (result.modes ?? []).map(({ id, permissionTier, isUnattended }) => ({
            id,
            permissionTier: permissionTier ?? null,
            unattended: !!isUnattended,
          }));
          const { permittedMode } = await import("../server/restricted-mode.ts");
          const permitted = [];
          for (const { id } of modes) if (await permittedMode(api, id)) permitted.push(id);
          console.log(
            JSON.stringify({ platform, provider: "codex", modes, available: !result.error, permitted }),
          );
        }
      } catch (e) {
        console.log({ platform, error: e.name, message: e.message.slice(0, 110) });
      } finally {
        await sub?.release().catch(() => {});
        if (api && i) await api.dispose().catch(() => {});
      }
    }),
  );
} finally {
  await local.close();
}
