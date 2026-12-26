import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { ChatReplica } from "./chat-replica";
import { mkdir, open, readFile, rename, stat, truncate } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { ChatMessageSchema, type ChatMessage, type ComposerOptions, type TargetScope, type UserTool } from "../shared/contracts";
import { globalId, physical } from "../shared/message-order";

export type Entry = ChatMessage & {
  turnId?: string;
  removed?: boolean;
  scope?: TargetScope;
  inbox?: {
    provider: string;
    composer?: ComposerOptions;
    mode?: "auto" | "auto-review" | "chat";
    questionId?: string;
    planSource?: string;
    tool?: UserTool;
    fingerprint: string;
    accepted: number;
    attemptedAt?: number;
    stopTarget?: string;
    bound?: string;
    related?: string;
    link?: ChatMessage["workerLink"];
    remote?: string;
    action: "tool" | "start" | "follow" | "question" | "choose" | "status" | "stop";
  };
};
function tick(previous: string, date: string) {
  const t = physical(date);
  if (previous < t) return t;
  const count = Number(previous.slice(-4)) + 1;
  if (count < 10000) return previous.slice(0, -4) + String(count).padStart(4, "0");
  const iso = previous.slice(0, 20).replace(/^(....)(..)(..T..)(..)(..)/, "$1-$2-$3:$4:$5");
  return physical(new Date(Date.parse(iso) + 1).toISOString());
}

// Each committed line is the counter, alias, full private message and durable
// publication intent together. Never allocate from a separately updated counter.
export class MessageIdentityLog {
  private seq = 0;
  private time = "";
  private tail = Promise.resolve();
  private failed = false;
  private conflict = false;
  get readOnly() {
    return this.failed || this.conflict;
  }
  suspend() {
    this.conflict = true;
  }
  private file: string;
  private device = "";
  private byAlias = new Map<string, { agent: string; entry: Entry }>();
  private reverse = new Map<string, string>();
  private constructor(file: string) {
    this.file = file;
  }

  static async open(directory: string, server: string, machine = hostname()) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, "identity-v3.log");
    const log = new MessageIdentityLog(file);
    const read = (path: string) =>
      readFile(path, "utf8").catch((e) => {
        if (e.code !== "ENOENT") throw e;
        return undefined;
      });
    const [raw, checkpoint, evidence, executions] = await Promise.all([
      read(file),
      read(file + ".checkpoint"),
      ChatReplica.localEvidence(directory, server),
      stat(join(directory, "execution-v3.log")).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      }),
    ]);
    if (evidence.uncertain) log.suspend();
    if (raw === undefined) {
      if (checkpoint !== undefined || executions?.size || evidence.messages.length) log.suspend();
      if (!log.readOnly) {
        log.device = randomUUID();
        await log.append({ server, machine, device: log.device }, true);
      }
      log.verifyHistory(evidence.messages);
      return log;
    }

    const complete = raw.slice(0, raw.lastIndexOf("\n") + 1);
    log.bytes = Buffer.byteLength(complete);
    const [header, ...lines] = complete.split("\n");
    let identity;
    try {
      identity = JSON.parse(header);
    } catch {
      log.suspend();
    }
    if (identity?.server && identity.server !== server) throw Error("设备身份需要核对，已暂停编号");
    if (
      identity?.server !== server ||
      typeof identity?.device !== "string" ||
      !identity.device ||
      identity.machine !== machine
    )
      log.suspend();
    log.device = identity?.device ?? "";
    try {
      for (const line of lines.slice(0, -1)) {
        const { agent, entry } = JSON.parse(line);
        ChatMessageSchema.parse(entry);
        log.apply(agent, entry);
      }
      if (checkpoint !== undefined) {
        const mark = JSON.parse(checkpoint);
        const entry = log.lookup(mark.messageId)?.entry;
        if (
          !entry ||
          mark.messageId !== entry.messageId ||
          !Number.isSafeInteger(mark.changeSeq) ||
          mark.changeSeq < 1 ||
          (entry.changeSeq ?? 0) < mark.changeSeq ||
          !Number.isSafeInteger(mark.bytes) ||
          mark.bytes <= 0 ||
          log.bytes < mark.bytes
        )
          log.suspend();
      }
    } catch {
      // Keep the verified prefix readable, without repairing or rewriting it.
      log.suspend();
    }
    if (!log.seq && executions?.size) log.suspend();
    log.verifyHistory(evidence.messages);
    if (!log.readOnly) {
      if (raw !== complete) await truncate(file, log.bytes);
      // Existing pre-checkpoint journals acquire a rollback witness on upgrade.
      if (log.seq && checkpoint === undefined) await log.checkpoint([...log.byAlias.values()].at(-1)!.entry);
    }
    return log;
  }

  private bytes = 0;
  private readonly recovered = new Map<string, Entry>();
  verifyHistory(rows: Entry[]) {
    for (const row of rows) {
      if (!row.identity && !row.messageId) continue;
      const own = this.byAlias.get(row.id)?.entry;
      if (
        !row.identity ||
        row.identity.deviceId !== this.device ||
        !own ||
        own.messageId !== row.messageId ||
        own.createdAt !== row.createdAt ||
        own.role !== row.role ||
        (own.changeSeq ?? 0) < (row.changeSeq ?? 0)
      ) {
        this.suspend();
        // Only show the replica's public projection. Never restore an inbox from it.
        if (row.identity && globalId(row.identity) === row.messageId) {
          this.recovered.set(row.id, row);
          this.reverse.set(row.messageId, row.id);
        }
      }
    }
  }
  recoveredHistory() {
    return this.recovered.values();
  }

  // This is a lower bound for detecting loss, never an allocation source.
  private async checkpoint(entry: Entry) {
    const target = this.file + ".checkpoint";
    const temp = target + "." + randomUUID();
    const fd = await open(temp, "wx", 0o600);
    try {
      await fd.writeFile(
        JSON.stringify({ bytes: this.bytes, messageId: entry.messageId, changeSeq: entry.changeSeq }),
      );
      await fd.sync();
    } finally {
      await fd.close();
    }
    await rename(temp, target);
  }

  private async append(value: unknown, initial = false) {
    const fd = await open(this.file, initial ? "wx" : constants.O_WRONLY | constants.O_APPEND, 0o600);
    try {
      if ((await fd.stat()).size !== this.bytes) throw Error("身份日志已变化，需要核对");
      const line = JSON.stringify(value) + "\n";
      await fd.writeFile(line);
      await fd.sync();
      this.bytes += Buffer.byteLength(line);
    } finally {
      await fd.close();
    }
  }

  private apply(agent: string, entry: Entry) {
    const i = entry.identity!;
    const before = this.byAlias.get(entry.id);
    if (
      !agent ||
      !i ||
      i.deviceId !== this.device ||
      globalId(i) !== entry.messageId ||
      (before
        ? before.agent !== agent ||
          before.entry.messageId !== entry.messageId ||
          before.entry.createdAt !== entry.createdAt ||
          before.entry.role !== entry.role ||
          entry.changeSeq !== before.entry.changeSeq! + 1
        : i.deviceSeq !== this.seq + 1 || entry.changeSeq !== 1)
    )
      throw Error("消息身份或序号冲突，已暂停编号");
    this.seq = Math.max(this.seq, i.deviceSeq);
    this.observe(i.timeId);
    this.byAlias.set(entry.id, { agent, entry });
    this.reverse.set(entry.messageId!, entry.id);
  }

  get deviceId() {
    return this.device;
  }
  observe(time?: string) {
    if (time && time > this.time) this.time = time;
  }
  alias(id: string) {
    return this.reverse.get(id) ?? id;
  }
  lookup(id: string) {
    const alias = this.alias(id);
    const recovered = this.recovered.get(alias);
    return recovered ? { agent: "legacy-replica", entry: recovered } : this.byAlias.get(alias);
  }
  entries(agent: string) {
    return [...this.byAlias.values()].filter((e) => e.agent === agent).map((e) => e.entry);
  }

  save(agent: string, value: Entry) {
    const work = this.tail.then(async () => {
      if (this.readOnly) throw Error("本机身份或消息记录需要核对，已暂停编号");
      const prior = this.byAlias.get(value.id);
      if (
        prior &&
        (prior.agent !== agent ||
          prior.entry.role !== value.role ||
          prior.entry.createdAt !== value.createdAt)
      )
        throw Error("消息编号已被占用");
      const identity = prior?.entry.identity ?? {
        deviceId: this.device,
        timeId: tick(this.time, value.createdAt),
        deviceSeq: this.seq + 1,
      };
      const entry = {
        ...value,
        identity,
        messageId: globalId(identity),
        changeSeq: (prior?.entry.changeSeq ?? 0) + 1,
        ...(value.scope?.serverId && { targetServerId: value.scope.serverId }),
        ...(value.scope?.projectId && { projectId: value.scope.projectId }),
      };
      ChatMessageSchema.parse(entry);
      try {
        await this.append({ agent, entry });
        await this.checkpoint(entry);
        this.apply(agent, entry);
        return entry;
      } catch (err) {
        this.failed = true;
        throw err;
      }
    });
    this.tail = work.then(
      () => {},
      () => {},
    );
    return work;
  }
}
