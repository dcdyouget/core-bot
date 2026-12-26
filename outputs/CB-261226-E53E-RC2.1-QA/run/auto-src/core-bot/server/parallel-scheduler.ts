import { realpath, stat } from "node:fs/promises";
import type { TaskRecord } from "../shared/contracts";
import { terminal } from "./execution";

type Lease = { id: string; host: string; group?: string; path?: string; compute: boolean };

export async function directoryKey(directory: string) {
  const canonical = await realpath(directory);
  const info = await stat(canonical, { bigint: true });
  if (!info.isDirectory()) throw Error("项目不可用");
  return info.ino
    ? info.dev + ":" + info.ino
    : process.platform === "linux"
      ? canonical
      : canonical.toLowerCase();
}

// One allocator per execution daemon. Waiting for a decision releases compute
// only. Treat prompt-only read-only instructions as potential writers.
export class ParallelScheduler {
  private leases = new Map<string, Lease>();
  private starting = new Set<string>();
  private waiting = new Map<string, "等待同一目录释放" | "等待可用任务槽">();
  waitReason(id: string) {
    return this.waiting.get(id);
  }
  private wait(id: string, conflict: boolean) {
    this.waiting.set(id, conflict ? "等待同一目录释放" : "等待可用任务槽");
    return false;
  }
  private queue = Promise.resolve();
  private self: string;
  private list: () => TaskRecord[];
  constructor(self: string, list: () => TaskRecord[]) {
    this.self = self;
    this.list = list;
  }

  private async lease(task: TaskRecord, directory = task.workspaceDirectory): Promise<Lease> {
    return {
      id: task.id,
      host: task.targetServerId,
      group: task.orchestrationGroupId,
      path:
        task.targetServerId === this.self
          ? directory
            ? await directoryKey(directory)
            : task.workspaceMode === "directory"
              ? await directoryKey(task.projectPath)
              : "worktree:" + (task.workspaceId || task.id)
          : task.workspaceMode === "directory"
            ? task.projectPath.toLowerCase()
            : "worktree:" + task.id,
      compute: !task.pause && task.status !== "waiting_decision",
    };
  }

  reserve(task: TaskRecord, directory?: string) {
    const run = this.queue.then(async () => {
      const tasks = this.list();
      for (const [id] of this.leases) {
        const current = tasks.find((t) => t.id === id);
        if (
          !this.starting.has(id) &&
          current &&
          terminal(current.status) &&
          !["unverified", "running", "creating", "sending"].includes(current.workerStatus ?? "")
        )
          this.leases.delete(id);
      }
      for (const t of tasks) {
        if (
          this.starting.has(t.id) ||
          t.targetServerId !== task.targetServerId ||
          (terminal(t.status) &&
            !["unverified", "running", "creating", "sending"].includes(t.workerStatus ?? "")) ||
          (!t.workerAgentId && !["creating", "unverified"].includes(t.workerStatus ?? ""))
        )
          continue;
        const old = this.leases.get(t.id);
        if (old?.path) old.compute = !t.pause && t.status !== "waiting_decision";
        else {
          try {
            this.leases.set(t.id, await this.lease(t));
          } catch {
            // A removed or unmounted workspace still consumes its slot.
            // Retry its directory identity on every reservation. A request
            // for the missing directory must itself pass realpath below.
            this.leases.set(t.id, {
              id: t.id,
              host: t.targetServerId,
              group: t.orchestrationGroupId,
              compute: !t.pause && t.status !== "waiting_decision",
            });
          }
        }
      }
      for (const id of this.waiting.keys()) {
        const row = tasks.find((t) => t.id === id);
        if (!row || (terminal(row.status) && id !== task.id)) this.waiting.delete(id);
      }
      if (this.starting.has(task.id)) return false;
      // A filesystem probe is asynchronous. Do not flicker from a confirmed
      // wait back to "received" while rechecking an unchanged reservation.
      const next = await this.lease(task, directory).catch((error) => {
        this.waiting.delete(task.id);
        throw error;
      });
      const others = [...this.leases.values()].filter((l) => l.host === next.host && l.id !== task.id);
      const active = others.filter((l) => l.compute);
      if (others.some((l) => l.path === next.path)) return this.wait(task.id, true);
      if (active.length >= 3 || (next.group && active.filter((l) => l.group === next.group).length >= 2))
        return this.wait(task.id, false);
      this.waiting.delete(task.id);
      this.starting.add(task.id);
      this.leases.set(task.id, { ...next, compute: true });
      return true;
    });
    this.queue = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  // The daemon can resolve a worktree or an existing workspace to a directory
  // different from its project root. Check it before the first prompt.
  bind(id: string, directory: string) {
    const run = this.queue.then(async () => {
      const lease = this.leases.get(id);
      if (!lease || !this.starting.has(id)) return false;
      const path = await directoryKey(directory);
      for (const other of this.leases.values())
        if (other.host === lease.host && other.id !== id && other.path === path) return this.wait(id, true);
      lease.path = path;
      return true;
    });
    this.queue = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  finishStarting(id: string) {
    this.starting.delete(id);
    const task = this.list().find((t) => t.id === id);
    if (!task || (!task.workerAgentId && task.workerStatus !== "creating")) this.leases.delete(id);
  }
}
