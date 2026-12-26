import type { OwnedSubscription, PaseoAgentListResult } from "@getpaseo/client";
import type { DecisionRecord, LiveSession, MonitorSnapshot, TaskRecord } from "../shared/contracts";
import type { HostRegistry } from "./host-registry";
import type { PaseoAgent, PaseoApi } from "./paseo-types";
import { matchesWorker } from "./worker-ownership";
import { requestFingerprint } from "./decision-router";

type Activity = NonNullable<MonitorSnapshot["activity"]>;
type Fact = {
  agent: Pick<PaseoAgent, "id" | "workspaceId" | "labels" | "metadata" | "title">;
  projectId?: string;
  active: boolean;
  permissions: string[];
  proofs?: Map<string, string>;
};
type Inventory = { at: number; rows: Map<string, Fact>; stop: () => void };
const address = (host: string, id: string) => JSON.stringify([host, id]);

// Retain only identity and liveness. Never subscribe to a native timeline.
function fact(a: PaseoAgent, projectId?: string): Fact {
  const { id, workspaceId, labels, title } = a;
  return {
    projectId,
    agent: {
      id,
      workspaceId,
      title,
      labels,
      metadata: {
        "coreBot.role": a.metadata?.["coreBot.role"] ?? null,
        "coreBot.taskId": a.metadata?.["coreBot.taskId"] ?? null,
      },
    },
    active:
      a.status !== "closed" &&
      a.status !== "error" &&
      (!!a.activeTurn || a.status === "running" || (a.backgroundWork?.runningCount ?? 0) > 0),
    permissions: (a.pendingPermissions ?? []).map((p) => p.id),
    proofs:
      a.metadata?.["coreBot.role"] === "worker"
        ? new Map((a.pendingPermissions ?? []).map((p) => [p.id, requestFingerprint(p)]))
        : undefined,
  };
}

async function pages<T>(
  fetch: (cursor?: string) => Promise<{
    entries: T[];
    pageInfo: { nextCursor?: string | null };
  }>,
) {
  const seen = new Set<string>();
  const rows: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetch(cursor);
    rows.push(...page.entries);
    cursor = page.pageInfo.nextCursor ?? undefined;
    if (cursor && seen.has(cursor)) throw Error("重复页面");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return rows;
}

export class SessionObserver {
  private inventories = new Map<string, Inventory>();
  private reading = new Map<string, symbol>();
  private started = new Map<string, number>();
  private timer?: ReturnType<typeof setInterval>;
  private dirty = new Set<string>();
  private closed = false;
  private primary?: { id: string; api: PaseoApi };
  constructor(privateRegistry: HostRegistry, onChange: () => void) {
    this.registry = privateRegistry;
    this.changed = onChange;
  }
  private registry: HostRegistry;
  private changed: () => void;

  start() {
    this.refresh();
    this.timer = setInterval(() => {
      this.refresh(false);
      if (this.primary) void this.checkPrimary().catch(() => {});
      this.changed();
    }, 2500);
  }

  refresh(force = true) {
    if (this.closed) return;
    const online = new Set(
      this.registry
        .getHosts()
        .filter((h) => h.status === "online")
        .map((h) => h.serverId),
    );
    for (const id of new Set([...this.inventories.keys(), ...this.reading.keys()])) {
      if (!online.has(id)) this.forget(id);
    }
    for (const id of online) {
      if (this.reading.has(id)) {
        if (Date.now() - this.started.get(id)! < 20000) continue;
        this.forget(id);
      }
      if (!force && !this.dirty.has(id) && Date.now() - (this.inventories.get(id)?.at ?? 0) < 12000) continue;
      this.dirty.delete(id);
      const token = Symbol();
      this.reading.set(id, token);
      this.started.set(id, Date.now());
      void this.read(id, token)
        .catch(() => {
          if (this.reading.get(id) === token) this.forget(id);
        })
        .finally(() => {
          if (this.reading.get(id) === token) this.reading.delete(id);
          if (!this.closed) this.changed();
        });
    }
  }

  private async read(id: string, token: symbol) {
    const api = await this.registry.getClient(id);
    if ((await api.hosts.list()).self.serverId !== id) throw Error("会话主机不符");
    const at = Date.now();
    let stream: OwnedSubscription<PaseoAgentListResult> | undefined;
    let installed = false;
    let failed = false;
    try {
      const [workspaces, entries] = await Promise.all([
        pages((cursor) => api.workspaces.list({ page: { cursor, limit: 100 } })),
        pages(async (cursor) => {
          const options = {
            page: { cursor, limit: 100 },
            filter: { includeBackground: false, includeInternal: false },
          };
          if (cursor) return api.agents.list(options);
          const page = await api.agents
            .list({ ...options, subscribe: {} })
            .catch(() => api.agents.list(options));
          stream = page.subscription;
          if (failed || this.reading.get(id) !== token) {
            void stream?.release().catch(() => {});
            stream = undefined;
            throw Error("会话列表已过期");
          }
          return page;
        }),
      ]);
      const projects = new Map(
        workspaces
          .filter((w) => !w.archivingAt && !w.internal && !w.background)
          .map((w) => [w.id, w.projectId]),
      );
      const rows = new Map<string, Fact>();
      for (const { agent } of entries) {
        const project = agent.workspaceId && projects.get(agent.workspaceId);
        if (!project || agent.background || agent.internal || agent.archivedAt) continue;
        rows.set(agent.id, fact(agent, project));
      }
      if (this.reading.get(id) !== token || !this.registry.currentConnection(id, api)) return;
      const dirty = () => this.dirty.add(id);
      const unsubscribe = stream?.subscribe({
        update: dirty,
        snapshot: () => {
          if (installed) dirty();
        },
        error: dirty,
      });
      const listen = api.agents.subscribe?.((update) => {
        dirty();
        const key = update.kind === "upsert" ? update.agent.id : update.agentId;
        if (update.kind === "upsert") {
          const a = update.agent;
          const project = a.workspaceId && projects.get(a.workspaceId);
          if (project && !a.background && !a.internal && !a.archivedAt) {
            rows.set(key, fact(a, project));
            this.changed();
            return;
          }
        }
        if (rows.delete(key)) this.changed();
      });
      const stop = () => {
        unsubscribe?.();
        listen?.();
        void stream?.release().catch(() => {});
      };
      this.inventories.get(id)?.stop();
      this.inventories.set(id, { rows, at, stop });
      installed = true;
    } finally {
      failed = !installed;
      if (failed) void stream?.release().catch(() => {});
    }
  }

  setPrimary(id: string | null, api: PaseoApi) {
    if (id === this.primary?.id && api === this.primary.api) return;
    this.primary = id ? { id, api } : undefined;
    if (id) void this.checkPrimary().catch(() => {});
  }

  private primaryPermissions?: { id: string; at: number; requests: string[] };
  async checkPrimary() {
    const current = this.primary;
    if (!current) return;
    const { id, api } = current;
    const agent = (
      await api.agents
        .ref(id)
        .refresh()
        .catch(() => null)
    )?.agent;
    if (current !== this.primary || this.closed) return;
    this.primaryPermissions =
      agent?.id === id && !agent.archivedAt
        ? { id, at: Date.now(), requests: (agent.pendingPermissions ?? []).map((p) => p.id) }
        : undefined;
    this.changed();
  }

  summary(tasks: TaskRecord[], decisions: DecisionRecord[], main: string | null, paused: boolean): Activity {
    const self = this.registry.getSelf().serverId;
    const activity: Activity = { sessions: [], decisions: [], recoveries: [], primary: paused };
    const keys = new Set<string>();
    const attention = new Set<string>();
    const online = new Map(
      this.registry
        .getHosts()
        .filter((h) => h.status === "online")
        .map((h) => [h.serverId, h.label]),
    );
    const live = new Map<string, { row: Fact; link: LiveSession; task?: TaskRecord }>();
    for (const [host, inventory] of this.inventories) {
      if (!online.has(host) || Date.now() - inventory.at > 20000) continue;
      for (const [id, row] of inventory.rows) {
        const a = row.agent;
        const project = this.registry
          .getProjects()
          .find((p) => p.serverId === host && p.projectId === row.projectId);
        if (!project || !a.workspaceId) continue;
        const task = tasks.find((t) => t.targetServerId === host && t.workerAgentId === id);
        if (
          task &&
          (task.workerArchivedAt ||
            task.projectId !== project.projectId ||
            !matchesWorker(task, a, self, host))
        )
          continue;
        if (!task && a.metadata?.["coreBot.role"] === "main") continue;
        live.set(address(host, id), {
          row,
          task,
          link: {
            native: !task,
            id: task?.id ?? id,
            workerAgentId: id,
            workspaceId: a.workspaceId,
            botAgentId: task?.botAgentId,
            ownerGroup: task?.ownerGroup,
            originServerId: task?.originServerId,
            title: a.title?.trim() || task?.title || "未命名会话",
            targetServerId: host,
            targetHostLabel: online.get(host)!,
            projectName: project.projectName,
            projectId: project.projectId,
            step: task?.steps.find((s) => s.status === "in_progress" && s.source !== "template")?.title,
          },
        });
      }
    }
    for (const d of decisions) {
      if (d.status !== "pending" || d.originServerId !== self || !online.has(d.targetServerId)) continue;
      const key = address(d.targetServerId, d.workerAgentId);
      const current = live.get(key);
      const task = current?.task;
      const primary = !d.taskId && d.targetServerId === self && d.workerAgentId === main;
      if (
        !primary &&
        (!task ||
          task.id !== d.taskId ||
          (task.controllerId || task.botAgentId) !== main ||
          (d.runId && d.runId !== task.runId) ||
          (d.attempt !== undefined && d.attempt !== task.attempt))
      )
        continue;
      if (d.sourceType === "permission") {
        const p = this.primaryPermissions;
        const requests = primary
          ? p && p.id === main && Date.now() - p.at < 20000
            ? p.requests
            : []
          : current?.row.permissions;
        if (!d.permissionRequestId || !requests?.includes(d.permissionRequestId)) continue;
        if (
          task?.jobId &&
          (!d.requestFingerprint || d.requestFingerprint !== current?.row.proofs?.get(d.permissionRequestId))
        )
          continue;
      }
      const unique = JSON.stringify([key, d.permissionRequestId || d.id]);
      if (keys.has(unique)) continue;
      keys.add(unique);
      attention.add(key);
      activity.decisions.push(d.id);
    }
    for (const t of tasks) {
      if (!online.has(t.targetServerId) || !(t.pause || t.legacyRecovery) || t.workerArchivedAt) continue;
      const key = address(t.targetServerId, t.workerAgentId ?? t.id);
      if (!attention.has(key)) activity.recoveries.push(t.id);
      attention.add(key);
    }
    for (const [key, { row, task, link }] of live) {
      if (attention.has(key) || !row.active || row.permissions.length || (task && task.status !== "running"))
        continue;
      activity.sessions.push(link);
    }
    return activity;
  }

  private forget(id: string) {
    this.reading.delete(id);
    this.started.delete(id);
    this.inventories.get(id)?.stop();
    this.inventories.delete(id);
  }
  dispose() {
    this.closed = true;
    clearInterval(this.timer);
    this.reading.clear();
    for (const id of this.inventories.keys()) this.forget(id);
  }
}
