import fs from "node:fs";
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
  TaskStatus,
  TaskStep,
} from "../shared/contracts";

export type CoreBotEventKind =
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
  private dataDir: string;
  private botWorkspacePath: string;
  private serverId: string;
  private localSeq = 0;
  private watcher: fs.FSWatcher | null = null;
  private watchDebounce: ReturnType<typeof setTimeout> | null = null;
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

  constructor(options: { dataDir: string; botWorkspacePath: string; serverId: string }) {
    this.dataDir = options.dataDir;
    this.botWorkspacePath = options.botWorkspacePath;
    this.serverId = options.serverId;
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
    return this.projection;
  }

  getTask(taskId: string): TaskRecord | undefined {
    return this.projection.tasks.find((task) => task.id === taskId);
  }

  getTaskByWorker(serverId: string, workerAgentId: string): TaskRecord | undefined {
    return this.projection.tasks.find(
      (task) => task.targetServerId === serverId && task.workerAgentId === workerAgentId,
    );
  }

  getDecision(decisionId: string): DecisionRecord | undefined {
    return this.projection.decisions.find((decision) => decision.id === decisionId);
  }

  findPendingPermissionDecision(
    serverId: string,
    workerAgentId: string,
    permissionRequestId: string,
  ): DecisionRecord | undefined {
    return this.projection.decisions.find(
      (d) =>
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
    return path.join(this.dataDir, "local-cache");
  }

  private getOwnEventFilePath(): string {
    return path.join(this.getEventsDir(), `${sanitizeFileSegment(this.serverId)}.jsonl`);
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.getEventsDir(), { recursive: true });
    await fsp.mkdir(this.getCacheDir(), { recursive: true });
    await this.mergeAll();
    this.startWatching();
  }

  async reconfigure(options: {
    dataDir: string;
    botWorkspacePath: string;
    serverId: string;
  }): Promise<void> {
    const changed =
      this.dataDir !== options.dataDir ||
      this.botWorkspacePath !== options.botWorkspacePath ||
      this.serverId !== options.serverId;
    this.dataDir = options.dataDir;
    this.botWorkspacePath = options.botWorkspacePath;
    this.serverId = options.serverId;
    if (!changed) return;
    this.stopWatching();
    await this.init();
    this.emitChange();
  }

  dispose(): void {
    this.stopWatching();
    this.listeners.clear();
  }

  private stopWatching(): void {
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
    try {
      this.watcher = fs.watch(this.getEventsDir(), (_eventType, filename) => {
        if (!filename || !filename.endsWith(".jsonl")) return;
        if (this.watchDebounce) clearTimeout(this.watchDebounce);
        this.watchDebounce = setTimeout(() => {
          void this.mergeAll().then(() => this.emitChange());
        }, 250);
      });
    } catch (err) {
      console.error("[core-bot] failed to watch events dir:", err);
    }
  }

  async appendEvent(kind: CoreBotEventKind, payload: Record<string, unknown>): Promise<CoreBotEvent> {
    let createdEvent!: CoreBotEvent;
    this.writeQueue = this.writeQueue.then(async () => {
      await fsp.mkdir(this.getEventsDir(), { recursive: true });
      this.localSeq += 1;
      const ts = new Date().toISOString();
      const event: CoreBotEvent = {
        id: `${this.serverId}:${String(this.localSeq).padStart(8, "0")}`,
        originServerId: this.serverId,
        seq: this.localSeq,
        ts,
        kind,
        payload,
      };
      createdEvent = event;
      await fsp.appendFile(this.getOwnEventFilePath(), `${JSON.stringify(event)}\n`, "utf8");
      await this.mergeAll();
      this.emitChange();
    });
    await this.writeQueue;
    return createdEvent;
  }

  async createTask(task: TaskRecord): Promise<TaskRecord> {
    await this.appendEvent("task.created", { task });
    return this.getTask(task.id) ?? task;
  }

  async updateTask(
    taskId: string,
    patch: Partial<{
      title: string;
      status: TaskStatus;
      workspaceId: string;
      workerAgentId: string;
      workerStatus: string;
      summary: string;
      lastError: string;
      steps: TaskStep[];
    }>,
  ): Promise<TaskRecord | undefined> {
    await this.appendEvent("task.updated", {
      taskId,
      patch,
      updatedAt: new Date().toISOString(),
    });
    return this.getTask(taskId);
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
    await this.appendEvent("memory.added", { entry });
    return entry;
  }

  async addDigest(digest: ConversationDigest): Promise<ConversationDigest> {
    await this.appendEvent("digest.added", { digest });
    return digest;
  }

  async mergeAll(): Promise<StoreProjection> {
    const eventsDir = this.getEventsDir();
    let fileNames: string[] = [];
    try {
      const entries = await fsp.readdir(eventsDir);
      fileNames = entries.filter((name) => name.endsWith(".jsonl")).sort();
    } catch {
      fileNames = [];
    }

    const dedup = new Map<string, CoreBotEvent>();
    let maxLocalSeq = this.localSeq;

    for (const fileName of fileNames) {
      const fullPath = path.join(eventsDir, fileName);
      let raw = "";
      try {
        raw = await fsp.readFile(fullPath, "utf8");
      } catch {
        continue;
      }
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
      if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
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

    const projection: StoreProjection = {
      tasks: Array.from(tasks.values()).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
      decisions: Array.from(decisions.values()).sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        return a.updatedAt < b.updatedAt ? 1 : -1;
      }),
      memories: Array.from(memories.values())
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, 100),
      digests: Array.from(digests.values())
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, 30),
      eventFiles: fileNames,
      totalEvents: sorted.length,
      lastMergedAt: new Date().toISOString(),
    };

    this.projection = projection;

    // Persist local read-only projection cache (best-effort)
    void fsp
      .writeFile(
        path.join(this.getCacheDir(), "projection.json"),
        JSON.stringify(projection, null, 2),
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
      case "task.created": {
        const task = p.task as TaskRecord | undefined;
        if (!task?.id) return;
        const existing = tasks.get(task.id);
        if (!existing) {
          tasks.set(task.id, { ...task, steps: [...(task.steps ?? [])] });
        }
        return;
      }
      case "task.updated": {
        const taskId = p.taskId as string | undefined;
        const patch = p.patch as Partial<TaskRecord> | undefined;
        const updatedAt = (p.updatedAt as string | undefined) ?? event.ts;
        if (!taskId || !patch) return;
        const existing = tasks.get(taskId);
        if (!existing) return;
        const next: TaskRecord = { ...existing };
        if (isLaterOrEqual(updatedAt, existing.updatedAt)) {
          if (patch.title !== undefined) next.title = patch.title;
          if (patch.status !== undefined) next.status = patch.status;
          if (patch.workerStatus !== undefined) next.workerStatus = patch.workerStatus;
          if (patch.summary !== undefined) next.summary = patch.summary;
          if (patch.lastError !== undefined) next.lastError = patch.lastError;
          next.updatedAt = updatedAt;
        }
        // Sticky identifiers should not be lost during concurrent merges
        if (patch.workspaceId && !next.workspaceId) next.workspaceId = patch.workspaceId;
        if (patch.workerAgentId && !next.workerAgentId) next.workerAgentId = patch.workerAgentId;
        if (patch.steps && Array.isArray(patch.steps)) {
          next.steps = this.mergeSteps(next.steps, patch.steps);
        }
        tasks.set(taskId, next);
        return;
      }
      case "task.step_upsert": {
        const taskId = p.taskId as string | undefined;
        const step = p.step as TaskStep | undefined;
        if (!taskId || !step?.id) return;
        const existing = tasks.get(taskId);
        if (!existing) return;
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
          decisions.set(decision.id, { ...decision, options: [...(decision.options ?? [])] });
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
        if (!existing) return;
        // Terminal resolution always wins over pending; latest resolution wins if concurrent
        if (existing.status === "pending" || isLaterOrEqual(updatedAt, existing.updatedAt)) {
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
