import type { PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { dictationRpc, maxSamples } from "../shared/dictation";

const format = "audio/pcm;rate=16000;bits=16";
const seen = new Map<string, number>();
let occupied = false;

export function registerDictation(server: PluginServerContext, currentHostId: () => string | undefined) {
  let disposed = false;
  let abort: (() => void) | undefined;
  server.handle(dictationRpc, async ({ hostId, id, created, audio }) => {
    const selfId = currentHostId();
    const now = Date.now();
    for (const [key, expiry] of seen) if (expiry < now) seen.delete(key);
    if (disposed || !selfId || hostId !== selfId || occupied || seen.has(id) ||
        Math.abs(created - now) > 15000 || seen.size >= 30) throw new Error("听写请求不可用");
    const pcm = Buffer.from(audio, "base64");
    if (pcm.length < 3200 || pcm.length > maxSamples * 2 || pcm.length % 2 ||
        pcm.toString("base64") !== audio) throw new Error("音频无效");
    occupied = true;
    seen.set(id, now + 60000);
    const stream = randomUUID();
    let client: ReturnType<typeof import("@getpaseo/client/node")["createHostClient"]> | undefined;
    let stopped = false;
    let started = false;
    const check = () => {
      if (stopped || disposed || currentHostId() !== selfId) throw new Error("听写已取消");
    };
    const run = async () => {
      const entry = "@getpaseo/client/node";
      const sdk: typeof import("@getpaseo/client/node") = await import(entry);
      check();
      const port = process.env.CORE_BOT_LOCAL_PORT || "6767";
      if (!/^\d{1,5}$/.test(port)) throw new Error();
      client = sdk.createHostClient("127.0.0.1:" + port, {
        clientId: randomUUID(),
        capabilities: { projectless_workspaces: true, timeline_provider_switches: true },
        connectTimeoutMs: 5000,
        reconnect: { enabled: false },
      });
      await client.connect();
      const verifyHost = () => {
        check();
        if (client?.getLastServerInfoMessage()?.serverId !== selfId) throw new Error();
      };
      verifyHost();
      started = true;
      await client.startDictationStream(stream, format);
      verifyHost();
      let seq = 0;
      for (let offset = 0; offset < pcm.length; offset += 6400) {
        client.sendDictationStreamChunk(stream, seq++, pcm.subarray(offset, offset + 6400).toString("base64"), format);
      }
      verifyHost();
      const result = await client.finishDictationStream(stream, seq - 1);
      verifyHost();
      if (result.dictationId !== stream) throw new Error();
      started = false;
      return dictationRpc.output.parse({ text: result.text });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      abort = () => reject(new Error());
      timer = setTimeout(abort, 20000);
    });
    try {
      return await Promise.race([run(), deadline]);
    } catch {
      throw new Error("宿主听写失败，请使用系统听写");
    } finally {
      stopped = true;
      abort = undefined;
      clearTimeout(timer);
      pcm.fill(0);
      if (started) {
        try { client?.cancelDictationStream(stream); } catch { /* disconnected */ }
      }
      void client?.close().catch(() => {});
      occupied = false;
    }
  });
  return () => {
    disposed = true;
    abort?.();
  };
}
