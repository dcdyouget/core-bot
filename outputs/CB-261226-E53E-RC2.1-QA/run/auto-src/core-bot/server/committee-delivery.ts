import type { TaskRecord } from "../shared/contracts";
import type { CoreBotEventStore } from "./event-store";

export function committee(store: CoreBotEventStore, task: TaskRecord) {
  if (task.orchestrationKind !== "committee_member" || !task.orchestrationGroupId) return [];
  return store
    .getProjection()
    .tasks.filter(
      (t) =>
        t.orchestrationKind === "committee_member" &&
        t.orchestrationGroupId === task.orchestrationGroupId &&
        t.sourceMessageId === task.sourceMessageId &&
        (t.runSourceMessageId || t.sourceMessageId) === (task.runSourceMessageId || task.sourceMessageId) &&
        t.originServerId === task.originServerId &&
        (t.controllerId || t.botAgentId) === (task.controllerId || task.botAgentId),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function includedRuns(members: TaskRecord[]) {
  if (members.length !== 2) return;
  const [a, b] = members;
  const left = a.results ?? [];
  const right = b.results ?? [];
  if (!left.length || left.length !== right.length) return;
  if (members.some((m) => m.status !== "completed" || m.results?.at(-1)?.runId !== m.runId)) return;
  if (
    left.some(
      (r, i) =>
        r.status !== "completed" ||
        right[i].status !== "completed" ||
        r.sourceMessageId !== right[i].sourceMessageId,
    )
  )
    return;
  return members.flatMap((m) => m.results!.map((r) => ({ taskId: m.id, runId: r.runId })));
}
