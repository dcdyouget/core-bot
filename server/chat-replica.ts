import { appendFile, mkdir, readFile, stat, truncate } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { globalId } from "../shared/message-order";
import { ChatMessageSchema, type ChatMessage } from "../shared/contracts";

const host = z.string().regex(/^[\w-]{1,128}$/);
const seq = z.number().int().nonnegative().safe();
const visible = ChatMessageSchema.pick({
  workerLink: true, executionRef: true,
  identity: true, messageId: true, changeSeq: true, projectId: true, targetServerId: true,
  id: true,
  role: true,
  text: true,
  createdAt: true,
  editedAt: true,
  target: true,
  replyToMessageId: true,
  quotedText: true,
  quotedRole: true,
  quotedEditedAt: true,
}).extend({
  id: z.string().min(1).max(512),
  createdAt: z.string().datetime({ offset: true }),
  removed: z.boolean().optional(),
});
const change = z.object({
  origin: host,
  label: z.string().max(256),
  seq,
  message: visible,
});
type Change = z.infer<typeof change>;
export const clockSchema = z.array(z.tuple([host, seq])).max(128);
export const chatPage = z.object({
  op: z.literal("chat"),
  clock: clockSchema,
  changes: z.array(change).max(64),
});
type Page = z.infer<typeof chatPage>;
type Clock = Page["clock"];
type Local = ChatMessage & { removed?: boolean };

// A device is the sole writer of its own sequence. Forwarded rows are display
// data only. No provider turn, pending permission, attachment or task is replayed.
export class ChatReplica {
  private readonly rows = new Map<string, Change>();
  private readonly journal = new Map<string, Map<number, Change>>();
  private readonly devices = new Map<string, string>();
  private readonly sequences = new Map<string, string>();
  private highestTime = "";
  private readonly seen = new Map<string, number>();
  private writes = Promise.resolve();
  private interrupted = false;
  private readonly self: string;
  private readonly label: string;
  private readonly members: Set<string>;
  private readonly file: string;
  private readonly changed: () => void;
  revision = 0;

  constructor(self: string, label: string, members: string[], file: string, changed: () => void) {
    this.self = self;
    this.label = label;
    this.members = new Set(members);
    this.file = file;
    this.changed = changed;
  }

  static async open(directory: string, self: { serverId: string; label: string }, changed: () => void, v3 = false) {
    const config = await readFile(join(directory, "chat-peers.json"), "utf8").catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!config) return;
    const members = z.array(host).min(2).max(128).parse(JSON.parse(config));
    if (!members.includes(self.serverId)) throw Error("本机未加入消息同步");
    const file = join(directory, "messages", self.serverId, "replica.jsonl");
    const replica = new ChatReplica(self.serverId, self.label, members,
      v3 ? join(dirname(file), "replica-v3.log") : file, changed);
    if (v3) await replica.restore(file);
    await replica.restore();
    return replica;
  }

  // Pairing may be disabled or unavailable during recovery. Check only the
  // local writer's durable changes, never a peer's counter or a provider turn.
  static async localEvidence(directory: string, server: string) {
    const rows = new Map<string, Change>();
    let uncertain = false;
    for (const file of ["replica.jsonl", "replica-v3.log"]) {
      const raw = await readFile(join(directory, file), "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
        return "";
      });
      const complete = raw.slice(0, raw.lastIndexOf("\n") + 1);
      if (file === "replica-v3.log" && raw !== complete) uncertain = true;
      for (const line of complete.split("\n")) {
        if (!line) continue;
        try {
          const row = change.parse(JSON.parse(line));
          const { identity, messageId, id } = row.message;
          if (row.origin !== server || (!identity && !messageId)) continue;
          const prior = rows.get(id);
          if (!identity || globalId(identity) !== messageId ||
              (prior && prior.message.messageId !== messageId)) {
            uncertain = true;
            continue;
          }
          if (!prior || prior.seq < row.seq) rows.set(id, row);
        } catch {
          uncertain = true;
        }
      }
    }
    return { uncertain, messages: [...rows.values()].map(row => row.message) };
  }

  get originServerId() {
    return this.self;
  }

  allows(id: string) {
    return id !== this.self && this.members.has(id);
  }

  async restore(legacyFile?: string) {
    const raw = await readFile(legacyFile ?? this.file, "utf8").catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return "";
    });
    // All writes end with a newline. Discard only an interrupted final write.
    const complete = raw.slice(0, raw.lastIndexOf("\n") + 1);
    if (!legacyFile && complete.length !== raw.length) {
      // Do not erase the last evidence of V3 state before the identity check.
      if (this.file.endsWith("replica-v3.log")) {
        const identity = await stat(join(dirname(this.file), "identity-v3.log")).catch(e => {
          if (e.code !== "ENOENT") throw e;
        });
        this.interrupted = !identity?.size;
      }
      if (!this.interrupted) await truncate(this.file, Buffer.byteLength(complete));
    }
    for (const line of complete.split("\n")) {
      if (!line) continue;
      const entry = change.parse(JSON.parse(line));
      if (this.members.has(entry.origin)) this.apply(entry);
    }
  }

  private acceptable(row: Change) {
    const m = row.message, i = m.identity;
    if (!row.seq || this.journal.get(row.origin)?.has(row.seq)) return false;
    if (!!i !== !!m.messageId || (i && globalId(i) !== m.messageId)) return false;
    const latest = this.rows.get(row.origin + "~" + m.id);
    const previous = latest?.message;
    if (latest && previous?.identity) {
      if (previous.createdAt !== m.createdAt || previous.role !== m.role) return false;
      // A mapped row may arrive before its pre-migration alias. That earlier
      // change fills the journal gap without replacing the visible version.
      if (!i) return row.seq < latest.seq;
      if (previous.messageId !== m.messageId) return false;
      if (row.seq > latest.seq && ((previous.removed && !m.removed) ||
          (m.changeSeq ?? 0) < (previous.changeSeq ?? 0))) return false;
    }
    if (!i) return true;
    const owner = this.devices.get(i.deviceId);
    const alias = this.sequences.get(i.deviceId + ":" + i.deviceSeq);
    return (!owner || owner === row.origin) && (!alias || alias === m.id);
  }

  get observedTime() { return this.highestTime; }
  localChanges() { return [...(this.journal.get(this.self)?.values() ?? [])]; }
  hasDeviceConflict(device: string) {
    const owner = this.devices.get(device);
    return !!owner && owner !== this.self;
  }

  private apply(row: Change) {
    if (!this.acceptable(row)) return;
    const { origin, message } = row;
    const i = message.identity;
    if (i) {
      this.devices.set(i.deviceId, origin);
      this.sequences.set(i.deviceId + ":" + i.deviceSeq, message.id);
      if (i.timeId > this.highestTime) this.highestTime = i.timeId;
    }
    const log = this.journal.get(origin) ?? new Map<number, Change>();
    log.set(row.seq, row);
    this.journal.set(origin, log);
    let contiguous = this.seen.get(origin) ?? 0;
    while (log.has(contiguous + 1)) contiguous++;
    this.seen.set(origin, contiguous);
    const key = origin + "~" + message.id;
    if ((this.rows.get(key)?.seq ?? 0) < row.seq) this.rows.set(key, row);
    this.revision++;
  }

  private commit(build: () => Change[]) {
    const run = this.writes.then(async () => {
      if (this.interrupted) throw Error("本机身份或副本待核对");
      const rows = build();
      if (!rows.length) return;
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      await appendFile(this.file, rows.map((r) => JSON.stringify(r) + "\n").join(""), { mode: 0o600 });
      for (const entry of rows) this.apply(entry);
      this.changed();
    });
    this.writes = run.catch(() => {});
    return run;
  }

  publish(messages: Local[], retainLinks = false) {
    return this.commit(() => {
      let next = this.seen.get(this.self) ?? 0;
      const changes: Change[] = [];
      for (const item of messages) {
        // Removed user lines are private staged sends that Paseo never accepted.
        if (item.removed && item.role !== "bot") continue;
        const message = visible.parse(
          item.removed
            ? { id: item.id, role: item.role, text: "", createdAt: item.createdAt, removed: true,
                identity: item.identity, messageId: item.messageId, changeSeq: item.changeSeq }
            : { ...item, removed: undefined },
        );
        const old = this.rows.get(this.self + "~" + item.id);
        if (retainLinks && !message.removed && old?.message.workerLink && !message.workerLink)
          message.workerLink = old.message.workerLink;
        if (JSON.stringify(old?.message) === JSON.stringify(message)) continue;
        changes.push({ origin: this.self, label: this.label, seq: ++next, message });
      }
      return changes;
    });
  }

  localRow(id: string) {
    return this.rows.get(this.self + "~" + id)?.message;
  }

  async fillWorkerLinks(candidates: Map<string, () => ChatMessage["workerLink"] | null>) {
    const confirmed = new Set<string>();
    await this.commit(() => {
      let seq = this.seen.get(this.self) ?? 0;
      const updates: Change[] = [];
      for (const [id, resolve] of candidates) {
        const row = this.rows.get(this.self + "~" + id);
        if (!row) continue;
        if (row.message.removed) {
          confirmed.add(id);
          continue;
        }
        const link = resolve();
        if (link === undefined) continue;
        const previous = row.message.workerLink;
        if (link && previous && previous.id !== link.id) continue;
        confirmed.add(id);
        if (link ? previous : !previous) continue;
        const message = { ...row.message };
        if (link) message.workerLink = link;
        else delete message.workerLink;
        updates.push({ ...row, seq: ++seq, message });
      }
      return updates;
    });
    return confirmed;
  }

  receive(changes: Change[]) {
    return this.commit(() => {
      const accepted = new Set<string>();
      const updates: Change[] = [];
      for (const row of changes) {
        const key = row.origin + ":" + row.seq;
        if (!this.allows(row.origin) || !this.acceptable(row) || accepted.has(key)) continue;
        accepted.add(key);
        updates.push(row);
      }
      return updates;
    });
  }

  key(id: string) {
    return id.includes("~") ? id : this.self + "~" + id;
  }

  localHistory() {
    return [...this.rows.values()].filter((row) => row.origin === this.self).map((row) => row.message);
  }

  resolveId(id: string) {
    const key = this.key(id);
    return this.rows.get(key)?.message.messageId ?? id;
  }

  cursor(id: string) {
    const row = this.rows.get(this.key(id)) ??
      [...this.rows.values()].find(change => change.message.messageId === id);
    if (!row || row.origin === this.self) return;
    return { ...row.message, id: row.message.messageId ?? row.origin + "~" + row.message.id };
  }

  recalled(id: string) {
    return [...this.rows.values()].some(r => r.message.removed &&
      (r.message.messageId === id || r.origin + "~" + r.message.id === this.key(id)));
  }

  remote() {
    const messages: ChatMessage[] = [];
    for (const [id, { message, origin, label }] of this.rows) {
      if (origin === this.self || message.removed) continue;
      const { removed, replyToMessageId: reply, ...body } = message;
      const ref = reply && (reply.includes("~") || /^.+_\d{8}T\d{6}\.\d{3}Z\+\d{4}_\d+$/.test(reply)
        ? reply : origin + "~" + reply);
      const link = body.workerLink;
      messages.push({
        ...body,
        id: body.messageId ?? id,
        originLabel: label,
        ...(link && {
          workerLink:
            link.originServerId && link.originServerId !== origin
              ? undefined
              : { ...link, originServerId: origin },
        }),
        replyToMessageId: ref && this.resolveId(ref.startsWith(this.self + "~") ? ref.slice(this.self.length + 1) : ref),
      });
    }
    return messages;
  }

  clock(): Clock {
    return [...this.seen];
  }

  // Transfer intervening changes as well so gaps remain repairable.
  private page(remote: Clock): Page {
    const cursor = new Map(remote);
    const changes: Change[] = [];
    let size = 0;
    const pending = [...this.journal.values()].flatMap(rows => [...rows.values()])
      .filter((r) => r.seq > (cursor.get(r.origin) ?? 0))
      .sort((a, b) => a.seq - b.seq);
    for (const row of pending) {
      size += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (size > 1_600_000) {
        if (!changes.length) throw Error("单条同步消息过长");
        break;
      }
      changes.push(row);
      if (changes.length === 64) break;
    }
    return { op: "chat", clock: this.clock(), changes };
  }

  async exchange(page: Page) {
    await this.receive(page.changes);
    return this.page(page.clock);
  }

  async sync(remote: Clock, send: (page: Page) => Promise<Page>) {
    for (let i = 0; i < 32; i++) {
      const other = new Map(remote);
      if (this.clock().every(([id, n]) => other.get(id) === n) && other.size === this.seen.size) return;
      const previous = this.revision;
      const reply = await send(this.page(remote));
      await this.receive(reply.changes);
      if (
        previous === this.revision &&
        reply.clock.length === other.size &&
        reply.clock.every(([id, n]) => other.get(id) === n)
      )
        return;
      remote = reply.clock;
    }
  }
}
