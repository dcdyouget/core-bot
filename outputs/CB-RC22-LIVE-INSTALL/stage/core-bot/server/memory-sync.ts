import { SharedHistory, type Delta } from "./shared-history";
import { chatPage, clockSchema, type ChatReplica } from "./chat-replica";
import { readFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID, createCipheriv, createDecipheriv } from "node:crypto";
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { FrameSchema, MemoryJournal, type Frame, type MemoryRecord } from "./memory-journal";

const PeerId = z.string().regex(/^[\w-]{1,128}$/);
const Peer = z.object({
  serverId: PeerId,
  secret: z.string().regex(/^[a-f0-9]{64}$/),
  // Only the initiating side needs a direct Paseo endpoint. Never take a URL
  // from wire data, a tool argument or a shared directory.
  address: z
    .string()
    .regex(/^[\w.-]+:[0-9]{1,5}$/)
    .optional(),
});
type Peer = z.infer<typeof Peer>;
const Config = z.object({ serverId: PeerId, peers: z.array(Peer) });
export const Wire = z.object({ sender: PeerId, packet: z.string().max(2_500_000) });
export type Wire = z.infer<typeof Wire>;
const method = "core-bot.memory.exchange";
export const memoryExchangeRpc = defineRpc({ name: method, input: Wire, output: Wire });
const legacyPage = 8;
const maxPage = 128;
const boundedFrame = FrameSchema.extend({ records: FrameSchema.shape.records.max(maxPage) });
const request = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("pull"),
    fingerprint: z.string().max(64),
    after: z.string().max(512),
    pullId: z.string().uuid().optional(),
  }),
  z.object({
    op: z.literal("push"),
    frame: boundedFrame,
    batch: z
      .object({
        id: z.string().uuid(),
        offset: z.number().int().nonnegative(),
        more: z.boolean(),
      })
      .optional(),
  }),
]);
const response = z.object({
  chatClock: clockSchema.optional(),
  fingerprint: z.string(),
  frame: boundedFrame.optional(),
  more: z.boolean(),
  pageSize: z.number().int().min(1).max(maxPage).optional(),
  stale: z.boolean().optional(),
});
type Query = z.infer<typeof request>;
type Reply = z.infer<typeof response>;

// Each private link has its own random key. Bind peer identities, direction
// and the reply to this specific request. The public handler has no plaintext mode.
function seal(sender: string, peer: Peer, data: unknown, direction: string): Wire {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(peer.secret, "hex"), iv);
  cipher.setAAD(Buffer.from([method, sender, peer.serverId, direction].join("|")));
  const content = Buffer.concat([
    iv,
    cipher.update(JSON.stringify(data)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return { sender, packet: content.toString("base64") };
}
function unseal(receiver: string, peer: Peer, wire: Wire, direction: string): unknown {
  if (wire.sender !== peer.serverId) throw Error("unexpected peer");
  const packet = Buffer.from(wire.packet, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(peer.secret, "hex"),
    packet.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from([method, wire.sender, receiver, direction].join("|")));
  cipher.setAuthTag(packet.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(packet.subarray(12, -16)), cipher.final()]).toString());
}

// A dropped connection must not expose half a consolidated generation. Keep
// at most one partial batch per authenticated peer, outside the durable state.
type Staging = {
  id: string;
  version: number;
  records: MemoryRecord[];
  expiry: ReturnType<typeof setTimeout>;
};
const incomplete = new WeakMap<MemoryJournal, Map<string, Staging>>();

// Leave room for the envelope, authentication tag and base64 expansion
// under the existing 2.5M-character wire limit, even for escaped JSON.
function page(records: MemoryRecord[], offset: number, limit: number) {
  let end = offset, bytes = 0;
  while (end < records.length && end - offset < limit) {
    bytes += Buffer.byteLength(JSON.stringify(records[end])) + 1;
    if (bytes > 1_600_000) break;
    end++;
  }
  return records.slice(offset, end);
}

// Journal writes replace records. Keeping an ordered array of references
// therefore pins a complete generation without copying the record bodies.
type Pull = {
  id: string;
  fingerprint: string;
  frame: Frame;
  offset: number;
  expiry: ReturnType<typeof setTimeout>;
};
const pulls = new WeakMap<MemoryJournal, Map<string, Pull>>();

export async function exchange(journal: MemoryJournal, q: Query, peer = "local"): Promise<Reply> {
  if (q.op === "push") {
    const batches = incomplete.get(journal) ?? new Map<string, Staging>();
    const previous = batches.get(peer);
    if (!q.batch || q.batch.offset === 0) {
      if (previous) clearTimeout(previous.expiry);
      batches.delete(peer);
    }
    if (!q.batch) await journal.import(q.frame);
    else {
      const { id, offset, more } = q.batch;
      if (offset === 0) {
        const expiry = setTimeout(() => batches.delete(peer), 120000);
        expiry.unref();
        batches.set(peer, { id, version: q.frame.version, records: [], expiry });
        incomplete.set(journal, batches);
      }
      const stage = batches.get(peer);
      if (
        !stage ||
        !q.frame.records.length ||
        stage.id !== id ||
        offset !== stage.records.length ||
        stage.version !== q.frame.version ||
        offset + q.frame.records.length > 100000
      )
        throw Error("记忆分片不连续，请重试");
      stage.records.push(...q.frame.records);
      if (more) return { fingerprint: journal.fingerprint, more: true };
      clearTimeout(stage.expiry);
      batches.delete(peer);
      await journal.import({ records: stage.records, version: stage.version });
    }
    return { fingerprint: journal.fingerprint, more: false };
  }
  // Old readers accept at most eight records. Old writers strip pullId and
  // never advertise pageSize, so pushes to them also stay within that limit.
  if (!q.pullId) {
    const fingerprint = journal.fingerprint;
    if (q.fingerprint === fingerprint) return { fingerprint, more: false };
    const { version, records } = journal.export();
    const next = records.filter((row) => row.id > q.after);
    const chunk = page(next, 0, legacyPage);
    return { fingerprint, frame: { version, records: chunk }, more: chunk.length < next.length };
  }
  const readers = pulls.get(journal) ?? new Map<string, Pull>();
  let pull = readers.get(peer);
  if (!q.after) {
    if (pull) clearTimeout(pull.expiry);
    readers.delete(peer);
    const fingerprint = journal.fingerprint;
    if (q.fingerprint === fingerprint) return { fingerprint, more: false };
    const expiry = setTimeout(() => readers.delete(peer), 120000);
    expiry.unref();
    pull = { id: q.pullId, frame: journal.export(), fingerprint, offset: 0, expiry };
    readers.set(peer, pull);
    pulls.set(journal, readers);
  }
  if (!pull || pull.id !== q.pullId || (pull.frame.records[pull.offset - 1]?.id ?? "") !== q.after)
    throw Error("记忆快照已过期或分片不连续，请重试");
  const records = page(pull.frame.records, pull.offset, maxPage);
  pull.offset += records.length;
  const more = pull.offset < pull.frame.records.length;
  if (!more) {
    clearTimeout(pull.expiry);
    readers.delete(peer);
  }
  return {
    fingerprint: pull.fingerprint,
    frame: { version: pull.frame.version, records },
    more,
    pageSize: maxPage,
    stale: !more && journal.fingerprint !== pull.fingerprint,
  };
}

// Receive the latest checkpoint before publishing anything from an offline
// replica. Merge records by revision, including concurrent snapshots at Vn.
// Never acknowledge half a page as a complete generation.
export async function reconcileMemory(journal: MemoryJournal, send: (q: Query) => Promise<Reply>) {
  const original = journal.fingerprint;
  const pullId = randomUUID();
  let pageSize = legacyPage;
  let stale = false;
  let after = "",
    remote = "",
    version = 1;
  const incoming: MemoryRecord[] = [];
  do {
    const r = await send({ op: "pull", after, fingerprint: original, pullId });
    if (!r.frame) return !after && r.fingerprint === journal.fingerprint;
    if (remote && (remote !== r.fingerprint || version !== r.frame.version)) return false;
    pageSize = r.pageSize ?? legacyPage;
    stale = !!r.stale;
    remote = r.fingerprint;
    version = r.frame.version;
    for (const row of r.frame.records) {
      if (row.id <= after) throw Error("non-monotonic memory page");
      after = row.id;
      incoming.push(row);
    }
    if (!r.more) break;
    if (!r.frame.records.length) throw Error("empty memory page");
  } while (true);
  await journal.import({ version, records: incoming });
  // A newer write schedules another exchange, but never discards a complete
  // pinned snapshot. Do not claim convergence until fingerprints match.
  if (journal.fingerprint === remote) return !stale;
  const seen = new Map(incoming.map((r) => [r.id, r.revision]));
  const frame = journal.export();
  const changed = frame.records.filter((r) => seen.get(r.id) !== r.revision);
  const batchId = randomUUID();
  let i = 0;
  do {
    const records = page(changed, i, pageSize);
    const more = i + records.length < changed.length;
    const batch = i || more ? { id: batchId, offset: i, more } : undefined;
    const reply = await send({
      op: "push",
      batch,
      frame: { version: frame.version, records },
    });
    remote = reply.fingerprint;
    i += records.length;
  } while (i < changed.length);
  return journal.fingerprint === remote;
}

// Paseo resolves static type imports even on receiving hosts where the
// optional dialer SDK is not installed. Keep only the transport surface here.
interface Connection {
  connect(): Promise<unknown>;
  close(): Promise<unknown>;
  getLastServerInfoMessage(): { serverId: string } | null | undefined;
  invokePluginRpc(pluginId: string, method: string, input: unknown): Promise<unknown>;
}
interface Dialer {
  createLeanHostClient(
    address: string,
    options: {
      clientId: string;
      clientType: "cli";
      connectTimeoutMs: number;
      reconnect: { enabled: false };
    },
  ): Connection;
}

export class MemoryLinks {
  private files?: SharedHistory;
  private peers = new Map<string, Peer>();
  private online = new Set<string>();
  private connections = new Map<string, Connection>();
  private last = new Map<string, string>();
  private busy = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;
  private wake?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private warned = new Set<string>();
  private readonly self: string;
  private readonly journal: () => MemoryJournal;
  private readonly onStatus?: () => void;
  private readonly chat?: ChatReplica;
  constructor(self: string, journal: () => MemoryJournal, onStatus?: () => void, chat?: ChatReplica) {
    this.chat = chat;
    this.self = self;
    this.journal = journal;
    this.onStatus = onStatus;
  }
  async start(file = join(os.homedir(), ".paseo", "core-bot", "memory-peers.json")) {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw Error("无法读取记忆配对配置");
    }
    const config = Config.safeParse(JSON.parse(raw));
    if (!config.success || config.data.serverId !== this.self) throw Error("记忆配对配置与本机不匹配");
    const peers = new Map(config.data.peers.map((p) => [p.serverId, p]));
    if (peers.has(this.self) || peers.size !== config.data.peers.length) throw Error("记忆配对主机重复");
    this.peers = peers;
  }

  paired(peer: string) { return !this.stopped && this.peers.has(peer); }
  sharesChat(peer: string) {
    return !!this.chat?.allows(peer) && this.peers.has(peer) && !this.stopped;
  }
  async execution(peerId: string, body: unknown, call: (wire: Wire) => Promise<unknown>) {
    const peer = this.peers.get(peerId);
    if (!peer || this.stopped) throw Error("该机器尚未获准接续");
    const packet = seal(this.self, peer, { body, at: Date.now() }, "v3-execution-request");
    const response = Wire.parse(await call(packet));
    if (this.stopped || this.peers.get(peerId) !== peer) throw Error("连接已变更");
    return unseal(this.self, peer, response, "v3-execution-response:" + packet.packet.slice(0, 16));
  }
  async receiveExecution(wire: Wire, handle: (peer: string, body: unknown) => Promise<unknown>) {
    const peer = this.peers.get(wire.sender);
    if (this.stopped || !peer) throw Error("未授权的设备");
    const envelope = z.object({ at: z.number(), body: z.unknown() })
      .parse(unseal(this.self, peer, wire, "v3-execution-request"));
    if (Math.abs(Date.now() - envelope.at) > 60000) throw Error("请求已过期");
    const result = await handle(peer.serverId, envelope.body);
    return seal(this.self, peer, result, "v3-execution-response:" + wire.packet.slice(0, 16));
  }
  async useFiles(base: string) {
    await this.files?.dispose();
    const channels = [...this.peers.values()].map(peer => ({
      peer: peer.serverId,
      outgoing: () => {
        const changes: Delta[] = [];
        if (this.chat?.allows(peer.serverId)) {
          for (const row of this.chat.localChanges())
            changes.push({ key: "chat:" + row.seq, value: { op: "chat", changes: [row], clock: [] } });
        }
        const frame = this.journal().export();
        for (const row of frame.records) {
          if (row.originServerId === this.self)
            changes.push({ key: "memory:" + row.revision, value: { version: frame.version, records: [row] } });
        }
        return changes;
      },
      seal: (key: string, value: unknown) => seal(this.self, peer, value, "delta:" + key),
      accept: async (key: string, value: unknown) => {
        const data = z.union([chatPage, boundedFrame]).parse(
          unseal(this.self, peer, Wire.parse(value), "delta:" + key));
        if ("changes" in data) {
          if (this.chat?.allows(peer.serverId) && data.changes.every(c => c.origin === peer.serverId))
            await this.chat.receive(data.changes);
        } else if (data.records.every(r => r.originServerId === peer.serverId))
          await this.journal().import(data);
      },
    }));
    this.files = new SharedHistory(base, this.self, channels);
    await this.files.start();
    return this.files;
  }

  // The local daemon owns reachability. Do not probe offline peers on a timer.
  // A recipient can still accept an authenticated RPC on a one-way Paseo link.
  setOnlineHosts(hosts: ReadonlyArray<{ serverId: string; status: string }>) {
    if (this.stopped) return;
    const online = new Set(
      hosts
        .filter((h) => h.status === "online" && this.peers.get(h.serverId)?.address)
        .map((h) => h.serverId),
    );
    const joined = [...online].some((id) => !this.online.has(id));
    this.online = online;
    for (const [id, link] of this.connections) {
      if (online.has(id)) continue;
      this.connections.delete(id);
      void link.close().catch(() => {});
    }
    if (!online.size) {
      clearTimeout(this.wake);
      clearInterval(this.timer);
      this.wake = undefined;
      this.timer = undefined;
      return;
    }
    if (!this.timer) {
      this.timer = setInterval(() => this.request(), this.chat ? 2500 : 15000);
      this.timer.unref();
    }
    if (joined) this.request();
  }

  status() {
    return [...this.peers.keys()].map((serverId) => ({
      serverId,
      lastExchange: this.last.get(serverId) ?? null,
    }));
  }
  request() {
    this.files?.request();
    if (this.stopped || this.wake || !this.timer) return;
    this.wake = setTimeout(() => {
      this.wake = undefined;
      for (const id of this.online) void this.connect(this.peers.get(id)!);
    }, 450);
    this.wake.unref();
  }
  async receive(input: Wire) {
    const peer = this.peers.get(input.sender);
    if (this.stopped || !peer) throw Error("未授权的记忆同步请求");
    let query: Query | ReturnType<typeof chatPage.parse>;
    try {
      query = z.union([request, chatPage]).parse(unseal(this.self, peer, input, "request"));
    } catch {
      throw Error("无效的记忆同步请求");
    }
    if (query.op === "chat") {
      if (!this.chat?.allows(peer.serverId)) throw Error("未启用消息同步");
      return seal(this.self, peer, await this.chat.exchange(query), input.packet.slice(0, 16));
    }
    const result = await exchange(this.journal(), query, peer.serverId);
    if (this.chat?.allows(peer.serverId)) result.chatClock = this.chat.clock();
    if (!result.more) {
      this.last.set(peer.serverId, new Date().toISOString());
      this.onStatus?.();
    }
    return seal(this.self, peer, result, input.packet.slice(0, 16));
  }
  async sync(peerId: string, call: (wire: Wire) => Promise<unknown>) {
    const peer = this.peers.get(peerId);
    if (!peer || this.stopped) throw Error("未配对");
    const journal = this.journal();
    const send = async (query: unknown) => {
      const wire = seal(this.self, peer, query, "request");
      const data = Wire.parse(await call(wire));
      if (this.stopped || journal !== this.journal()) throw Error("同步目录已切换");
      return unseal(this.self, peer, data, wire.packet.slice(0, 16));
    };
    let chatClock: Reply["chatClock"];
    const ok = await reconcileMemory(journal, async (query) => {
      const reply = response.parse(await send(query));
      chatClock = reply.chatClock;
      return reply;
    });
    if (chatClock && this.chat?.allows(peerId)) {
      await this.chat.sync(chatClock, async (page) => chatPage.parse(await send(page)));
    }
    if (ok) {
      this.last.set(peerId, new Date().toISOString());
      this.onStatus?.();
    }
    return ok;
  }
  private async connect(peer: Peer) {
    const id = peer.serverId;
    if (this.stopped || !this.online.has(id) || !peer.address || this.busy.has(id)) return;
    this.busy.add(id);
    try {
      let link = this.connections.get(id);
      if (!link) {
        // Only dialers need the public Node SDK. Pure receivers can still
        // run from a source directory with no installed dependencies.
        const entry = "@getpaseo/client/node/lean";
        const sdk: Dialer = await import(entry);
        if (this.stopped || !this.online.has(id)) return;
        link = sdk.createLeanHostClient(peer.address, {
          clientId: randomUUID(),
          clientType: "cli",
          connectTimeoutMs: 5000,
          reconnect: { enabled: false },
        });
        this.connections.set(id, link);
        await link.connect();
      }
      if (link.getLastServerInfoMessage()?.serverId !== id) throw Error("主机 ID 不匹配");
      const ok = await this.sync(id, async (w) => {
        if (this.connections.get(id) !== link) throw Error("主机已离线");
        const reply = await link!.invokePluginRpc("core-bot", method, w);
        if (this.connections.get(id) !== link) throw Error("连接已切换");
        return reply;
      });
      if (ok) this.warned.delete(id);
      else this.request();
    } catch (e) {
      const link = this.connections.get(id);
      this.connections.delete(id);
      void link?.close().catch(() => {});
      if (!this.stopped && this.online.has(id) && !this.warned.has(id)) {
        console.warn(
          "[core-bot] memory peer unavailable, will retry",
          id,
          (e as NodeJS.ErrnoException)?.code ?? "connection",
        );
        this.warned.add(id);
      }
    } finally {
      this.busy.delete(id);
    }
  }
  dispose() {
    this.stopped = true;
    const files = this.files?.dispose();
    clearInterval(this.timer);
    clearTimeout(this.wake);
    const closing = [...this.connections.values()].map(link => link.close());
    this.connections.clear();
    return Promise.allSettled([files, ...closing]);
  }
}
