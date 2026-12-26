import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { normalize, searchMemory, terms, type SearchFilter } from "./memory-search";
import { z } from "zod";
import type { ConversationDigest, MemoryEntry } from "../shared/contracts";

// An operation ID is not a topic ID. Edits to the same topic replace a register.
// The generation only describes compaction, never the priority of an edit.
const identity = z.string().min(1).max(512);
const stamp = z.object({
  id: identity,
  revision: identity,
  originServerId: identity,
  updatedAt: z.string().datetime(),
  kind: z.enum(["memory", "result"]),
});
export const RecordSchema = z.discriminatedUnion("removed", [
  stamp.extend({ removed: z.literal(true) }),
  stamp.extend({
    removed: z.literal(false),
    content: z.string().min(1).max(32000),
    scope: z.enum(["global", "project"]),
    projectName: identity.optional(),
    projectId: identity.optional(),
    targetServerId: identity.optional(),
    topic: identity.optional(),
    hostLabel: identity.optional(),
  }),
]);
export type MemoryRecord = z.infer<typeof RecordSchema>;
export type LiveRecord = Extract<MemoryRecord, { removed: false }>;
export const FrameSchema = z.object({
  version: z
    .number()
    .int()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER - 1),
  records: z.array(RecordSchema),
});
export type Frame = z.infer<typeof FrameSchema>;
export type NoteInput = Pick<
  LiveRecord,
  "scope" | "content" | "projectName" | "projectId" | "targetServerId" | "topic" | "hostLabel"
> & {
  kind?: LiveRecord["kind"];
  updates?: string;
  expectedRevision?: string;
  distinct?: boolean;
};
type Table = Map<string, MemoryRecord>;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const order = (a: MemoryRecord, b: MemoryRecord) =>
  cmp(a.updatedAt, b.updatedAt) || cmp(a.revision, b.revision);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function space(note: NoteInput) {
  return JSON.stringify([
    note.kind ?? "memory",
    note.scope,
    note.targetServerId,
    note.projectId ?? normalize(note.projectName ?? ""),
  ]);
}
function overlap(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const term of a) if (b.has(term)) n++;
  return (2 * n) / Math.max(1, a.size + b.size);
}
function merge(rows: Table, incoming: MemoryRecord[]) {
  for (const row of incoming) {
    const before = rows.get(row.id);
    if (!before || order(row, before) > 0) rows.set(row.id, row);
  }
}
function legacy(m: MemoryEntry | ConversationDigest): MemoryRecord | undefined {
  const result = "summary" in m;
  const parsed = RecordSchema.safeParse({
    ...m,
    kind: result ? "result" : "memory",
    originServerId: m.originServerId || "legacy",
    revision: "legacy_" + m.id,
    updatedAt: m.createdAt,
    removed: false,
    scope: result ? "global" : (m.scope ?? "global"),
    content: result ? m.summary : m.content,
  });
  return parsed.success ? parsed.data : undefined;
}

export class MemoryJournal {
  private rows: Table = new Map();
  private generation = 1;
  private tail = 0;
  private bytes = 0;
  private loaded = false;
  private onDisk = false;
  private pending = Promise.resolve();
  private readonly file: string;
  private readonly owner: string;
  private readonly notify: () => void;
  private checksum?: string;
  constructor(directory: string, owner: string, notify: () => void = () => {}) {
    this.owner = owner;
    this.file = path.join(directory, hash(owner) + ".memory.jsonl");
    this.notify = notify;
  }

  get version() {
    return this.generation;
  }
  get fingerprint() {
    // Schema parsing normalizes property order on both ends.
    return (this.checksum ??= hash(JSON.stringify(FrameSchema.parse(this.export()))));
  }
  export(): Frame {
    // Old logs can contain full stage summaries. Only new-format entries
    // and content-free deletion markers participate in device pairing.
    return {
      version: this.generation,
      records: [...this.rows.values()]
        .filter((r) => r.revision !== "legacy_" + r.id)
        .sort((a, b) => cmp(a.id, b.id)),
    };
  }
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.pending.then(fn);
    this.pending = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  // A shared folder may contain several independent writers. Only ever
  // replace our own file. Unrelated task and approval logs are never copied.
  refresh(notes: MemoryEntry[] = [], digests: ConversationDigest[] = []) {
    return this.run(async () => {
      const dir = path.dirname(this.file);
      await mkdir(dir, { recursive: true });
      const rows = new Map(this.rows);
      let version = this.generation;
      let localVersion = this.generation;
      let rewrite = false;
      const inputs = (await readdir(dir)).filter((f) => f.endsWith(".memory.jsonl")).sort();
      const initial: MemoryRecord[] = [];
      for (const m of [...notes, ...digests]) {
        const old = legacy(m);
        if (old) initial.push(old);
      }
      merge(rows, initial);
      for (const name of inputs) {
        const file = path.join(dir, name);
        const own = file === this.file;
        if (own) this.onDisk = true;
        if (own && this.loaded) continue;
        if (own) {
          this.tail = 0;
          this.bytes = 0;
        }
        let body: string;
        try {
          body = await readFile(file, "utf8");
        } catch (e) {
          if (own) throw e;
          continue;
        }
        const lines = body.split("\n");
        const trailing = lines.pop();
        // Never append into a torn tail. A complete final frame without a
        // newline can still be salvaged. A bad published snapshot fails closed.
        if (trailing) {
          if (own) rewrite = true;
          try {
            JSON.parse(trailing);
            lines.push(trailing);
          } catch {
            if (own && !lines.length) throw new Error("记忆快照不完整，已暂停写入");
          }
        }
        if (own && !lines.length) throw new Error("记忆快照为空，已暂停写入");
        for (const [i, line] of lines.entries()) {
          let frame: Frame;
          try {
            frame = FrameSchema.parse(JSON.parse(line));
          } catch {
            if (own) throw new Error("无法读取本机记忆，保留原文件");
            break;
          }
          if (own) {
            localVersion = frame.version;
            if (i > 0) {
              this.tail += frame.records.length;
              this.bytes += Buffer.byteLength(line);
            }
          }
          version = Math.max(version, frame.version);
          merge(rows, frame.records);
        }
      }
      // Don't copy legacy plaintext on every start. When we take a snapshot
      // these rows are included so later edits and tombstones beat replays.
      if (rewrite || version > localVersion) await this.snapshot(rows, version);
      this.loaded = true;
      this.rows = rows;
      this.generation = version;
      this.checksum = undefined;
    });
  }

  private async snapshot(rows: Table, version: number) {
    const temp = this.file + "." + randomUUID() + ".tmp";
    const file = await open(temp, "wx", 0o600);
    try {
      try {
        await file.writeFile(JSON.stringify({ version, records: [...rows.values()] }) + "\n");
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, this.file);
    } catch (e) {
      await unlink(temp).catch(() => {});
      throw e;
    }
    this.onDisk = true;
    this.tail = 0;
    this.bytes = 0;
  }

  private async commit(batch: MemoryRecord[], requested = this.generation, compact = false) {
    if (!this.loaded) throw new Error("记忆尚未载入");
    const rows = new Map(this.rows);
    merge(rows, batch);
    const records = [...rows.values()].filter((r) => this.rows.get(r.id) !== r);
    let version = Math.max(this.generation, requested);
    if (!compact && !records.length && version === this.generation) return;
    const line = JSON.stringify({ version, records }) + "\n";
    const bytes = Buffer.byteLength(line);
    if (
      compact ||
      (version === this.generation && (this.tail + records.length >= 64 || this.bytes + bytes >= 131072))
    )
      version++;
    if (version > this.generation || !this.onDisk) {
      await this.snapshot(rows, version);
      this.publish(rows, version);
      return;
    }
    const file = await open(this.file, "a", 0o600);
    try {
      await file.writeFile(line);
      await file.sync();
    } catch (e) {
      this.loaded = false;
      throw e;
    } finally {
      await file.close();
    }
    this.tail += records.length;
    this.bytes += bytes;
    this.publish(rows, version);
  }
  private publish(rows: Table, version: number) {
    this.rows = rows;
    this.generation = version;
    this.checksum = undefined;
    this.notify();
  }

  import(input: Frame) {
    return this.run(async () => {
      const frame = FrameSchema.parse(input);
      await this.commit(frame.records, frame.version);
    });
  }
  active() {
    return [...this.rows.values()]
      .filter((r): r is LiveRecord => !r.removed)
      .sort((a, b) => order(b, a));
  }
  search(query: string, filter: SearchFilter = {}, limit = filter.limit ?? 12) {
    return searchMemory(this.active(), query, filter, limit);
  }
  visible() {
    const memories: MemoryEntry[] = [],
      digests: ConversationDigest[] = [];
    for (const {
      id,
      originServerId,
      updatedAt: createdAt,
      scope,
      projectName,
      projectId,
      targetServerId,
      topic,
      revision,
      kind,
      content,
      hostLabel,
    } of this.active()) {
      if (kind === "result")
        digests.push({
          id,
          originServerId,
          createdAt,
          hostLabel: hostLabel || originServerId,
          summary: content,
          projectId,
          targetServerId,
          projectName,
        });
      else
        memories.push({
          id,
          originServerId,
          createdAt,
          scope,
          projectName,
          projectId,
          targetServerId,
          topic,
          revision,
          content,
        });
    }
    // Scope selection happens after projection. Only bound the monitor payload.
    return { memories, digests };
  }

  private stamp() {
    // Advance past observed edits even if this device's clock is slow.
    let ms = Date.now();
    for (const r of this.rows.values()) ms = Math.max(ms, Date.parse(r.updatedAt) + 1);
    return {
      originServerId: this.owner,
      updatedAt: new Date(ms).toISOString(),
      revision: this.owner + ":" + randomUUID(),
    };
  }
  private requireLive(id: string, revision?: string) {
    const r = this.rows.get(id);
    if (!r || r.removed) throw new Error("没有这条有效记忆，请重新查询");
    if (revision && r.revision !== revision) throw new Error("记忆已变更，请重新查看后再修改");
    return r;
  }
  save(input: NoteInput, legacyId?: string) {
    return this.run(async () => {
      const prior = input.updates ? this.requireLive(input.updates, input.expectedRevision) : undefined;
      if (prior && space(input) !== space(prior)) throw new Error("不能跨范围更新记忆");
      const topic = prior?.topic ?? input.topic?.trim();
      const text = input.content.trim();
      if (!text) throw new Error("记忆不可为空");
      const comparable = this.active().filter((r) => space(r) === space(input));
      const exact = comparable.find((r) => normalize(r.content) === normalize(text));
      const key = space(input) + ":" + (topic ? "topic:" + normalize(topic) : "text:" + normalize(text));
      const id = prior?.id ?? legacyId ?? "mem_" + hash(key);
      const current = this.rows.get(id);
      if (
        current &&
        !current.removed &&
        input.expectedRevision &&
        input.expectedRevision !== current.revision
      )
        throw new Error("记忆已变更，请重新查看后再修改");
      if (!prior && exact && (!current || exact.id === id) && !input.distinct && !legacyId)
        return { entry: exact, changed: false };
      if (!current && !prior && !input.distinct && !legacyId) {
        const tokens = new Set(terms(text));
        const similar = comparable
          .filter((r) => overlap(tokens, new Set(terms(r.content))) >= 0.58)
          .slice(0, 3);
        if (similar.length) return { changed: false, similar };
      }
      if (current && !current.removed && current.content === text && current.revision !== "legacy_" + id)
        return { entry: current, changed: false };
      const entry = RecordSchema.parse({
        ...input,
        topic,
        id,
        kind: input.kind ?? "memory",
        content: text,
        ...this.stamp(),
        removed: false,
      });
      await this.commit([entry]);
      return { changed: true, entry };
    });
  }
  forget(id: string, revision: string) {
    return this.run(async () => {
      const old = this.requireLive(id, revision);
      await this.commit([{ id, kind: old.kind, removed: true, ...this.stamp() }], this.generation, true);
    });
  }
  // Optional consolidation is explicit and revision-checked. Automatic
  // compaction only folds superseded writes, never guesses semantic identity.
  compact(combine?: { sources: { id: string; revision: string }[]; content: string }) {
    return this.run(async () => {
      const changes: MemoryRecord[] = [];
      if (combine) {
        const sources = combine.sources.map((s) => this.requireLive(s.id, s.revision));
        const [kept, ...others] = sources;
        if (
          !others.length ||
          new Set(sources.map((s) => s.id)).size !== sources.length ||
          sources.some((s) => space(s) !== space(kept))
        )
          throw new Error("仅能合并同范围的多条不同记忆");
        const stamp = this.stamp();
        changes.push(RecordSchema.parse({ ...kept, ...stamp, content: combine.content.trim() }));
        for (const r of others)
          changes.push({
            id: r.id,
            kind: r.kind,
            removed: true,
            ...stamp,
            revision: this.owner + ":" + randomUUID(),
          });
      }
      await this.commit(changes, this.generation, true);
      return this.generation;
    });
  }
}
