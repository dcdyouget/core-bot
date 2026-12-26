import { terminal, runOf, sourceOf } from "./execution";
import fs from "node:fs";
import { MemoryJournal } from "./memory-journal";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  ConversationDigest,
  DecisionRecord,
  DecisionResolution,
  MemoryEntry,
  SyncInfo,
  TaskRecord,
  TaskStep,
} from "../shared/contracts";

export type CoreBotEventKind =
  | "plan.created"
  | "task.created"
  | "task.updated"
  | "task.step_upsert"
  | "decision.created"
  | "decision.resolved"
  | "memory.added"
  | "digest.added";

export interface CoreBotEvent {
  id: string;
  originServerId: string;
  seq: number;
  ts: string;
  kind: CoreBotEventKind;
  payload: Record<string, unknown>;
}

export interface StoreProjection {
  tasks: TaskRecord[];
  decisions: DecisionRecord[];
  memories: MemoryEntry[];
  digests: ConversationDigest[];
  eventFiles: string[];
  totalEvents: number;
  lastMergedAt: string;
}

export function resolveHomePath(rawPath: string | undefined, fallbackSegments: string[]): string {
  const trimmed = rawPath?.trim();
  if (!trimmed) {
    return path.join(os.homedir(), ...fallbackSegments);
  }
  if (trimmed === "~") {
    return os.homedir();
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

function sanitizeFileSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function isLaterOrEqual(a: string, b: string): boolean {
  return a >= b;
}

export class CoreBotEventStore {
  memory: MemoryJournal;
  private dataDir: string;
  private readonly privateDir?: string;
  private botWorkspacePath: string;
  private serverId: string;
  private localSeq = 0;
  // Retain the last readable legacy files across a temporary mount failure.
  // Re-parse with current private task IDs so an old view cannot override them.
  private legacyFiles = new Map<string, string>();
  private watcher: fs.FSWatcher | null = null;
  private watchDebounce: ReturnType<typeof setTimeout> | null = null;
  private watchPoll?: ReturnType<typeof setInterval>;
  private watchRetry?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private writeQueue: Promise<void> = Promise.resolve();
  private projection: StoreProjection = {
    tasks: [],
    decisions: [],
    memories: [],
    digests: [],
    eventFiles: [],
    totalEvents: 0,
    lastMergedAt: new Date().toISOString(),
  };

  constructor(options: { dataDir: string; botWorkspacePath: string; serverId: string; privateDir?: string }) {
    this.privateDir = options.privateDir;
    this.dataDir = options.dataDir;
    this.botWorkspacePath = options.botWorkspacePath;
    this.serverId = options.serverId;
    this.memory = new MemoryJournal(this.getEventsDir(), this.serverId, () => this.emitChange());
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getBotWorkspacePath(): string {
    return this.botWorkspacePath;
  }

  getSyncInfo(): SyncInfo {
    return {
      dataDir: this.dataDir,
      botWorkspacePath: this.botWorkspacePath,
      eventFiles: this.projection.eventFiles,
      totalEvents: this.projection.totalEvents,
      lastMergedAt: this.projection.lastMergedAt,
    };
  }

  getProjection(): StoreProjection {
    // The journal can be shared across machines. Only the dispatching host
    // controls a task, even when the worker runs on a different host.
    return {
      ...this.projection,
      ...this.memory.visible(),
      tasks: this.projection.tasks.filter((t) => t.originServerId === this.serverId),
      decisions: this.projection.decisions.filter((d) => d.originServerId === this.serverId),
    };
  }

  getTask(taskId: string): TaskRecord | undefined {
    return this.projection.tasks.find((task) => task.originServerId === this.serverId && task.id === taskId);
  }

  getDecision(decisionId: string): DecisionRecord | undefined {
    return this.projection.decisions.find(
      (decision) => decision.originServerId === this.serverId && decision.id === decisionId,
    );
  }

  findPendingPermissionDecision(
    serverId: string,
    workerAgentId: string,
    permissionRequestId: string,
  ): DecisionRecord | undefined {
    return this.projection.decisions.find(
      (d) =>
        d.originServerId === this.serverId &&
        d.sourceType === "permission" &&
        d.targetServerId === serverId &&
        d.workerAgentId === workerAgentId &&
        d.permissionRequestId === permissionRequestId,
    );
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[core-bot] event store listener failed:", err);
      }
    }
  }

  private getEventsDir(): string {
    return path.join(this.dataDir, "events");
  }

  private getCacheDir(): string {
    return path.join(this.privateDir ?? this.dataDir, "local-cache");
  }

  private getOwnEventFilePath(): string {
    return path.join(this.getEventsDir(), `${sanitizeFileSegment(this.serverId)}.jsonl`);
  }

  private privateFile() {
    return this.privateDir && path.join(this.privateDir, "execution-v3.log");
  }

  private privateEvent(event: CoreBotEvent) {
    const p = event.payload;
    // A staged plan is one atomic event. Its children are not yet in the
    // projection, so classification must inspect the batch itself.
    if (event.kind === "plan.created" && Array.isArray(p.tasks)) return p.tasks.some((t) => !!t.jobId);
    const decision =
      (p.decision as DecisionRecord | undefined) ??
      (p.decisionId ? this.getDecision(String(p.decisionId)) : undefined);
    const task = (p.task as TaskRecord | undefined) ?? this.getTask(String(decision?.taskId ?? p.taskId));
    return !!task?.jobId;
  }

  async init(): Promise<void> {
    if (this.privateDir) {
      await fsp.mkdir(this.privateDir, { recursive: true, mode: 0o700 });
      const file = this.privateFile()!;
      const raw = await fsp.readFile(file, "utf8").catch((err) => {
        if (err.code !== "ENOENT") throw err;
        return "";
      });
      if (raw && !raw.endsWith("\n"))
        await fsp.truncate(file, Buffer.byteLength(raw.slice(0, raw.lastIndexOf("\n") + 1)));
    }
    await fsp.mkdir(this.getEventsDir(), { recursive: true }).catch((err) => {
      if (!this.privateDir) throw err;
    });
    await fsp.mkdir(this.getCacheDir(), { recursive: true });
    this.startWatching();
    try {
      await this.mergeAll();
    } catch (err) {
      this.stopWatching();
      throw err;
    }
  }

  async reconfigure(options: { dataDir: string; botWorkspacePath: string; serverId: string }): Promise<void> {
    const switched = this.dataDir !== options.dataDir || this.serverId !== options.serverId;
    const changed =
      this.dataDir !== options.dataDir ||
      this.botWorkspacePath !== options.botWorkspacePath ||
      this.serverId !== options.serverId;
    this.dataDir = options.dataDir;
    this.botWorkspacePath = options.botWorkspacePath;
    this.serverId = options.serverId;
    if (!changed) return;
    this.stopWatching();
    if (switched) this.legacyFiles.clear();
    if (switched)
      this.memory = new MemoryJournal(this.getEventsDir(), this.serverId, () => this.emitChange());
    await this.init();
    this.emitChange();
  }

  dispose(): void {
    this.stopWatching();
    this.listeners.clear();
  }

  private stopWatching(): void {
    clearInterval(this.watchPoll);
    clearTimeout(this.watchRetry);
    this.watchPoll = this.watchRetry = undefined;
    if (this.watchDebounce) {
      clearTimeout(this.watchDebounce);
      this.watchDebounce = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // ignore
      }
      this.watcher = null;
    }
  }

  private startWatching(): void {
    this.stopWatching();
    // FSEvents may coalesce an atomic rename into just the temporary name,
    // or miss it entirely. Poll metadata only, including inode for replacement.
    const dir = this.getEventsDir();
    let signature = "";
    let checking = false;
    const check = async () => {
      if (checking || this.watchPoll !== poll) return;
      checking = true;
      try {
        const names = (await fsp.readdir(dir)).filter((n) => n.endsWith(".jsonl")).sort();
        const stamps = [];
        for (const name of names) {
          const { ino, size, mtimeMs } = await fsp.stat(path.join(dir, name));
          stamps.push([name, ino, size, mtimeMs]);
        }
        const next = JSON.stringify(stamps);
        if (this.watchPoll !== poll || signature === next) return;
        await this.mergeAll();
        if (this.watchPoll !== poll) return;
        signature = next;
        this.emitChange();
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT")
          console.warn("[core-bot] background merge", err);
      } finally {
        checking = false;
      }
    };
    const poll = setInterval(check, 1000);
    this.watchPoll = poll;
    poll.unref();
    const retry = (err: unknown) => {
      console.warn("[core-bot] retrying event directory watch", err);
      this.watcher?.close();
      this.watcher = null;
      this.watchRetry = setTimeout(() => this.startWatching(), 30000);
      this.watchRetry.unref();
    };
    try {
      const watcher = fs.watch(this.getEventsDir(), (_eventType, filename) => {
        // Some filesystems omit the file name for a whole directory change.
        if (this.watcher !== watcher || this.watchDebounce) return;
        if (filename && !/\.jsonl(?:\.[\w-]+\.tmp)?$/.test(filename)) return;
        this.watchDebounce = setTimeout(() => {
          this.watchDebounce = null;
          void check();
        }, 200);
      });
      this.watcher = watcher;
      watcher.on("error", (err) => {
        if (this.watcher === watcher) retry(err);
      });
    } catch (err) {
      retry(err);
    }
  }

  async createPlan(tasks: TaskRecord[]) {
    if (!tasks.some((t) => t.jobId)) {
      await this.appendEvent("plan.created", { tasks });
      return;
    }
    const [first] = tasks;
    if (
      !first.sourceMessageId ||
      !first.orchestrationGroupId ||
      new Set(tasks.map((t) => t.id)).size !== tasks.length ||
      tasks.some(
        (t) =>
          !t.jobId ||
          t.id !== "task_" + t.jobId ||
          t.originServerId !== this.serverId ||
          t.targetServerId !== this.serverId ||
          t.botAgentId !== first.botAgentId ||
          t.sourceMessageId !== first.sourceMessageId ||
          t.orchestrationGroupId !== first.orchestrationGroupId,
      )
    )
      throw Error("无效的本机计划");
    const event = await this.appendEvent(
      "plan.created",
      { tasks },
      () =>
        !tasks.some((t) => this.getTask(t.id)) &&
        !this.projection.tasks.some(
          (t) =>
            t.jobId &&
            t.originServerId === this.serverId &&
            t.botAgentId === first.botAgentId &&
            t.sourceMessageId === first.sourceMessageId,
        ),
      true,
    );
    if (!event) throw Error("计划来源已使用");
    if (tasks.some((t) => this.getTask(t.id)?.orchestrationGroupId !== first.orchestrationGroupId))
      throw Error("未确认计划登记");
  }

  async appendEvent(
    kind: CoreBotEventKind,
    payload: Record<string, unknown>,
    prepare?: () => boolean,
    refreshBeforeWrite = false,
  ): Promise<CoreBotEvent | undefined> {
    let createdEvent: CoreBotEvent | undefined;
    const write = this.writeQueue.then(async () => {
      // A recovery patch may have waited behind another writer or a watcher merge.
      // Finish all reads before checking its precondition and submitting the append.
      if (refreshBeforeWrite) await this.mergeAll();
      if (prepare && !prepare()) return;
      if (kind === "decision.resolved" && this.getDecision(String(payload.decisionId))?.status !== "pending")
        return;
      this.localSeq += 1;
      const ts = new Date(Date.now()).toISOString();
      const event: CoreBotEvent = {
        id: `${this.serverId}:${String(this.localSeq).padStart(8, "0")}`,
        originServerId: this.serverId,
        seq: this.localSeq,
        ts,
        kind,
        payload,
      };
      createdEvent = event;
      const privateFile = this.privateFile();
      if (privateFile && this.privateEvent(event)) {
        // The legacy counter may be unavailable during an offline restart.
        event.id = this.serverId + ":v3:" + event.seq;
        const fd = await fsp.open(privateFile, "a", 0o600);
        try {
          await fd.writeFile(JSON.stringify(event) + "\n");
          await fd.sync();
        } finally {
          await fd.close();
        }
      } else {
        await fsp.mkdir(this.getEventsDir(), { recursive: true });
        await fsp.appendFile(this.getOwnEventFilePath(), `${JSON.stringify(event)}\n`, "utf8");
      }
      await this.mergeAll();
      this.emitChange();
    });
    this.writeQueue = write.catch(() => {});
    await write;
    return createdEvent;
  }

  async createTask(task: TaskRecord): Promise<TaskRecord> {
    await this.appendEvent("task.created", { task });
    return this.getTask(task.id) ?? task;
  }

  async updateTask(
    taskId: string,
    patch: Partial<TaskRecord>,
    expected?: Pick<TaskRecord, "runId" | "attempt" | "status">,
    canWrite?: (current: TaskRecord) => boolean,
  ): Promise<TaskRecord | undefined> {
    const next = { ...patch };
    const event = await this.appendEvent(
      "task.updated",
      {
        taskId,
        patch: next,
        ordered: true,
      },
      () => {
        const current = this.getTask(taskId);
        if (
          !current ||
          (canWrite && !canWrite(current)) ||
          (expected &&
            (current.runId !== expected.runId ||
              current.attempt !== expected.attempt ||
              current.status !== expected.status))
        )
          return false;
        if (
          current.status === "queued" &&
          !next.status &&
          next.workerStatus === "creating" &&
          current.workerStatus === "creating"
        )
          return false;
        if (next.status && next.status !== current.status && !next.runId) {
          if (terminal(current.status)) return false;
          if (current.pause && !expected && !terminal(next.status)) return false;
        }
        if (next.status && terminal(next.status) && !terminal(current.status)) {
          const runId = runOf(current);
          next.results = [
            ...(current.results ?? []),
            {
              runId,
              status: next.status,
              at: new Date().toISOString(),
              provider: current.provider,
              sourceMessageId: sourceOf(current),
              turnId: next.turnId || current.turnId,
              summary: next.summary,
              lastError: next.lastError,
            },
          ];
          next.pause = null;
        }
        return true;
      },
      !!canWrite,
    );
    return event && this.getTask(taskId);
  }

  async receipt(taskId: string, runId: string, field: "deliveredAt" | "wakeSentAt") {
    const patch: Partial<TaskRecord> = {};
    await this.appendEvent("task.updated", { taskId, patch, ordered: true }, () => {
      const results = this.getTask(taskId)?.results;
      if (!results?.some((r) => r.runId === runId && !r[field])) return false;
      patch.results = results.map((r) =>
        r.runId === runId ? { ...r, [field]: new Date(Date.now()).toISOString() } : r,
      );
      return true;
    });
  }

  async upsertTaskStep(taskId: string, step: TaskStep): Promise<TaskRecord | undefined> {
    await this.appendEvent("task.step_upsert", { taskId, step });
    return this.getTask(taskId);
  }

  async createDecision(decision: DecisionRecord): Promise<DecisionRecord> {
    await this.appendEvent("decision.created", { decision });
    return this.getDecision(decision.id) ?? decision;
  }

  async resolveDecision(
    decisionId: string,
    status: "resolved" | "dismissed",
    resolution: DecisionResolution,
  ): Promise<DecisionRecord | undefined> {
    await this.appendEvent("decision.resolved", {
      decisionId,
      status,
      resolution,
      updatedAt: resolution.resolvedAt,
    });
    return this.getDecision(decisionId);
  }

  async addMemory(entry: MemoryEntry): Promise<MemoryEntry> {
    await this.memory.save({ ...entry, scope: entry.scope ?? "global" }, entry.id);
    return entry;
  }

  async addDigest(digest: ConversationDigest): Promise<ConversationDigest> {
    await this.memory.save(
      { content: digest.summary, kind: "result", hostLabel: digest.hostLabel, scope: "global" },
      digest.id,
    );
    return digest;
  }

  private mergeQueue: Promise<unknown> = Promise.resolve();
  mergeAll(): Promise<StoreProjection> {
    const read = this.mergeQueue.then(() => this.readEvents());
    this.mergeQueue = read.catch(() => {});
    return read;
  }
  private async readEvents(): Promise<StoreProjection> {
    const journal = this.memory;
    const eventsDir = this.getEventsDir();
    let sharedOnline = true;
    let fileNames: string[] = [];
    try {
      const entries = await fsp.readdir(eventsDir);
      fileNames = entries.filter((name) => name.endsWith(".jsonl") && !name.endsWith(".memory.jsonl")).sort();
    } catch {
      if (!this.privateDir) return this.projection;
      sharedOnline = false;
      fileNames = [...this.legacyFiles.keys()].map((file) => path.basename(file));
    }

    const dedup = new Map<string, CoreBotEvent>();
    let maxLocalSeq = this.localSeq;

    const privateFile = this.privateFile();
    const nextLegacy = new Map<string, string>();
    const files = fileNames.map((name) => path.join(eventsDir, name));
    if (privateFile) files.unshift(privateFile);
    const privateTasks = new Set<string>();
    const privateDecisions = new Set<string>();
    for (const fullPath of files) {
      let raw = "";
      try {
        raw =
          sharedOnline || fullPath === privateFile
            ? await fsp.readFile(fullPath, "utf8")
            : (this.legacyFiles.get(fullPath) ?? "");
      } catch (err) {
        if (fullPath === privateFile && (err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        const cached = this.legacyFiles.get(fullPath);
        if (cached === undefined) continue;
        raw = cached;
      }
      if (privateFile && fullPath !== privateFile) nextLegacy.set(fullPath, raw);
      const lines = raw.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as Partial<CoreBotEvent>;
          if (
            typeof parsed.id !== "string" ||
            typeof parsed.originServerId !== "string" ||
            typeof parsed.seq !== "number" ||
            typeof parsed.ts !== "string" ||
            typeof parsed.kind !== "string" ||
            typeof parsed.payload !== "object" ||
            parsed.payload === null
          ) {
            continue;
          }
          const event = parsed as CoreBotEvent;
          const p = event.payload;
          const task = p.task as TaskRecord | undefined;
          const decision = p.decision as DecisionRecord | undefined;
          if (fullPath === privateFile) {
            if (event.originServerId !== this.serverId) continue;
            if (task) privateTasks.add(task.id);
            if (event.kind === "plan.created" && Array.isArray(p.tasks))
              for (const child of p.tasks) privateTasks.add(child.id);
            if (decision) privateDecisions.add(decision.id);
          } else {
            if (event.originServerId === this.serverId && fullPath !== this.getOwnEventFilePath()) continue;
            if (
              privateFile &&
              (task?.jobId ||
                privateTasks.has(String(task?.id ?? p.taskId ?? decision?.taskId)) ||
                privateDecisions.has(String(decision?.id ?? p.decisionId)) ||
                (Array.isArray(p.tasks) && p.tasks.some((t) => t.jobId || privateTasks.has(t.id))))
            )
              continue;
          }
          if (!dedup.has(event.id)) {
            dedup.set(event.id, event);
          }
          if (event.originServerId === this.serverId && event.seq > maxLocalSeq) {
            maxLocalSeq = event.seq;
          }
        } catch {
          // Ignore malformed or partially synced trailing lines
        }
      }
    }

    this.localSeq = maxLocalSeq;

    // Deterministic total ordering across all hosts
    const sorted = Array.from(dedup.values()).sort((a, b) => {
      if (a.originServerId !== b.originServerId) {
        return a.originServerId < b.originServerId ? -1 : 1;
      }
      return a.seq - b.seq;
    });

    const tasks = new Map<string, TaskRecord>();
    const decisions = new Map<string, DecisionRecord>();
    const memories = new Map<string, MemoryEntry>();
    const digests = new Map<string, ConversationDigest>();

    for (const event of sorted) {
      this.applyEvent(event, tasks, decisions, memories, digests);
    }

    if (sharedOnline) {
      try {
        await journal.refresh([...memories.values()], [...digests.values()]);
      } catch (error) {
        if (
          !privateFile ||
          !["EACCES", "EIO", "ENOENT", "ENOTDIR", "ESTALE", "ENETDOWN", "ETIMEDOUT"].includes(
            (error as NodeJS.ErrnoException).code ?? "",
          )
        )
          throw error;
      }
    }
    if (journal !== this.memory) return this.projection;
    this.legacyFiles = nextLegacy;
    const projection: StoreProjection = {
      tasks: Array.from(tasks.values()).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
      decisions: Array.from(decisions.values()).sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        return a.updatedAt < b.updatedAt ? 1 : -1;
      }),
      ...journal.visible(),
      eventFiles: fileNames,
      totalEvents: sorted.length,
      lastMergedAt: new Date().toISOString(),
    };

    this.projection = projection;

    // Persist local read-only projection cache (best-effort)
    void fsp
      .writeFile(
        path.join(this.getCacheDir(), "projection.json"),
        JSON.stringify({ ...projection, memories: [], digests: [] }, null, 2),
        "utf8",
      )
      .catch(() => {});

    return projection;
  }

  private applyEvent(
    event: CoreBotEvent,
    tasks: Map<string, TaskRecord>,
    decisions: Map<string, DecisionRecord>,
    memories: Map<string, MemoryEntry>,
    digests: Map<string, ConversationDigest>,
  ): void {
    const p = event.payload;
    switch (event.kind) {
      case "plan.created":
        if (Array.isArray(p.tasks))
          for (const task of p.tasks) {
            this.applyEvent(
              { ...event, kind: "task.created", payload: { task } },
              tasks,
              decisions,
              memories,
              digests,
            );
          }
        return;
      case "task.created": {
        const task = p.task as TaskRecord | undefined;
        if (!task?.id) return;
        const existing = tasks.get(task.id);
        if (
          !existing ||
          (event.originServerId === this.serverId && existing.originServerId !== this.serverId)
        ) {
          tasks.set(task.id, {
            ...task,
            originServerId: event.originServerId,
            steps: [...(task.steps ?? [])],
          });
        }
        return;
      }
      case "task.updated": {
        const taskId = p.taskId as string | undefined;
        const patch = p.patch as Partial<TaskRecord> | undefined;
        const updatedAt = (p.updatedAt as string | undefined) ?? event.ts;
        if (!taskId || !patch) return;
        const existing = tasks.get(taskId);
        if (existing?.originServerId !== event.originServerId) return;
        const next: TaskRecord = { ...existing };
        if (p.ordered || isLaterOrEqual(updatedAt, existing.updatedAt)) {
          for (const key of [
            "runId",
            "runSourceMessageId",
            "runOrigins",
            "workspaceDirectory",
            "attempt",
            "requestId",
            "turnId",
            "results",
            "ignoredTurns",
            "pause",
            "lifetime",
            "archiveIdleSince",
            "workerArchivedAt",
            "autoArchived",
            "quotaQueryError",
            "notificationError",
            "subscriptionSeq",
            "controllerId",
            "launchKey",
            "workspaceMode",
            "pendingDispatch",
            "promptKey",
          ] as const) {
            if (patch[key] !== undefined) Object.assign(next, { [key]: patch[key] });
          }
          if (patch.title !== undefined) next.title = patch.title;
          if (patch.status !== undefined) next.status = patch.status;
          if (patch.workerStatus !== undefined) next.workerStatus = patch.workerStatus;
          if (patch.provider !== undefined) next.provider = patch.provider;
          if (patch.profileId !== undefined) next.profileId = patch.profileId;
          if (patch.modelSelectionReason !== undefined)
            next.modelSelectionReason = patch.modelSelectionReason;
          if (patch.notificationMode !== undefined) next.notificationMode = patch.notificationMode;
          if (patch.nativeSubscribed !== undefined) next.nativeSubscribed = patch.nativeSubscribed;
          if (patch.summary !== undefined && (!terminal(existing.status) || patch.runId))
            next.summary = patch.summary;
          if (patch.lastError !== undefined) next.lastError = patch.lastError;
          next.updatedAt = updatedAt;
        }
        // Sticky identifiers should not be lost during concurrent merges
        if (patch.workspaceId && !next.workspaceId) next.workspaceId = patch.workspaceId;
        if (patch.workerAgentId && !next.workerAgentId) next.workerAgentId = patch.workerAgentId;
        if (patch.provider && !next.provider) next.provider = patch.provider;
        if (patch.steps && Array.isArray(patch.steps)) {
          next.steps =
            patch.runId || patch.steps.some((s) => s.source === "todo")
              ? patch.steps
              : this.mergeSteps(next.steps, patch.steps);
        }
        tasks.set(taskId, next);
        return;
      }
      case "task.step_upsert": {
        const taskId = p.taskId as string | undefined;
        const step = p.step as TaskStep | undefined;
        if (!taskId || !step?.id) return;
        const existing = tasks.get(taskId);
        if (existing?.originServerId !== event.originServerId) return;
        const steps = this.mergeSteps(existing.steps, [step]);
        tasks.set(taskId, {
          ...existing,
          steps,
          updatedAt: isLaterOrEqual(event.ts, existing.updatedAt) ? event.ts : existing.updatedAt,
        });
        return;
      }
      case "decision.created": {
        const decision = p.decision as DecisionRecord | undefined;
        if (!decision?.id) return;
        if (!decisions.has(decision.id)) {
          decisions.set(decision.id, {
            ...decision,
            originServerId: event.originServerId,
            options: [...(decision.options ?? [])],
          });
        }
        return;
      }
      case "decision.resolved": {
        const decisionId = p.decisionId as string | undefined;
        const status = p.status as "resolved" | "dismissed" | undefined;
        const resolution = p.resolution as DecisionResolution | undefined;
        const updatedAt = (p.updatedAt as string | undefined) ?? event.ts;
        if (!decisionId || !status) return;
        const existing = decisions.get(decisionId);
        if (existing?.originServerId !== event.originServerId) return;
        // The first terminal event from the owner wins, including when journals merge.
        if (existing.status === "pending") {
          decisions.set(decisionId, {
            ...existing,
            status,
            resolution: resolution ?? existing.resolution,
            updatedAt,
          });
        }
        return;
      }
      case "memory.added": {
        const entry = p.entry as MemoryEntry | undefined;
        if (!entry?.id) return;
        memories.set(entry.id, entry);
        return;
      }
      case "digest.added": {
        const digest = p.digest as ConversationDigest | undefined;
        if (!digest?.id) return;
        digests.set(digest.id, digest);
        return;
      }
    }
  }

  private mergeSteps(existing: TaskStep[], incoming: TaskStep[]): TaskStep[] {
    const byId = new Map<string, TaskStep>();
    const order: string[] = [];
    for (const step of existing) {
      byId.set(step.id, step);
      order.push(step.id);
    }
    for (const step of incoming) {
      const prev = byId.get(step.id);
      if (!prev) {
        byId.set(step.id, step);
        order.push(step.id);
      } else if (isLaterOrEqual(step.updatedAt, prev.updatedAt)) {
        byId.set(step.id, step);
      }
    }
    return order.map((id) => byId.get(id)!).filter(Boolean);
  }
}
