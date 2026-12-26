import { appendFile, mkdir, readFile, truncate } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { ChatMessageSchema, type ChatMessage } from "../shared/contracts";

const host = z.string().regex(/^[\w-]{1,128}$/);
const seq = z.number().int().nonnegative().safe();
const visible = ChatMessageSchema.pick({
  workerLink: true,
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
  private readonly seen = new Map<string, number>();
  private writes = Promise.resolve();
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

  static async open(directory: string, self: { serverId: string; label: string }, changed: () => void) {
    const config = await readFile(join(directory, "chat-peers.json"), "utf8").catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!config) return;
    const members = z.array(host).min(2).max(128).parse(JSON.parse(config));
    if (!members.includes(self.serverId)) throw Error("本机未加入消息同步");
    const file = join(directory, "messages", self.serverId, "replica.jsonl");
    const replica = new ChatReplica(self.serverId, self.label, members, file, changed);
    await replica.restore();
    return replica;
  }

  get originServerId() {
    return this.self;
  }

  allows(id: string) {
    return id !== this.self && this.members.has(id);
  }

  async restore() {
    const raw = await readFile(this.file, "utf8").catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return "";
    });
    // All writes end with a newline. Discard only an interrupted final write.
    const complete = raw.slice(0, raw.lastIndexOf("\n") + 1);
    if (complete.length !== raw.length) await truncate(this.file, Buffer.byteLength(complete));
    for (const line of complete.split("\n")) {
      if (!line) continue;
      const entry = change.parse(JSON.parse(line));
      if (this.members.has(entry.origin)) this.apply(entry);
    }
  }

  private apply(row: Change) {
    this.seen.set(row.origin, row.seq);
    this.rows.set(row.origin + "~" + row.message.id, row);
    this.revision++;
  }

  private commit(build: () => Change[]) {
    const run = this.writes.then(async () => {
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
            ? { id: item.id, role: item.role, text: "", createdAt: item.createdAt, removed: true }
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

  private receive(changes: Change[]) {
    return this.commit(() => {
      const clock = new Map(this.seen);
      const updates: Change[] = [];
      for (const row of changes) {
        if (!this.allows(row.origin) || row.seq <= (clock.get(row.origin) ?? 0)) continue;
        clock.set(row.origin, row.seq);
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

  remote() {
    const messages: ChatMessage[] = [];
    for (const [id, { message, origin, label }] of this.rows) {
      if (origin === this.self || message.removed) continue;
      const { removed, replyToMessageId: reply, ...body } = message;
      const ref = reply && (reply.includes("~") ? reply : origin + "~" + reply);
      const link = body.workerLink;
      messages.push({
        ...body,
        id,
        originLabel: label,
        ...(link && {
          workerLink:
            link.originServerId && link.originServerId !== origin
              ? undefined
              : { ...link, originServerId: origin },
        }),
        replyToMessageId: ref?.startsWith(this.self + "~") ? ref.slice(this.self.length + 1) : ref,
      });
    }
    return messages;
  }

  clock(): Clock {
    return [...this.seen];
  }

  // A page can skip superseded revisions. Advancing each source in sequence
  // order keeps a disconnect from skipping another message on the next pull.
  private page(remote: Clock): Page {
    const cursor = new Map(remote);
    const changes: Change[] = [];
    let size = 0;
    const pending = [...this.rows.values()]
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
