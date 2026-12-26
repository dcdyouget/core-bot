import type { WorkerLink } from "./contracts";

function projectPathKey(value: string) {
  const windows = /^[a-z]:[\\/]/i.test(value) || /^[\\/]{2}/.test(value);
  const normalized = windows ? value.replaceAll("\\", "/").toLowerCase() : value;
  return normalized.replace(/\/+$/, "") || "/";
}

export function sameProjectPath(a: string, b: string) {
  return Boolean(a && b) && projectPathKey(a) === projectPathKey(b);
}

// Older replicated links deliberately omit some of the local task fields.
// Missing constraints must still be checked against the actual target host.
export function conflictingWorkerLink(left: WorkerLink, right: WorkerLink) {
  const keys = [
    "id",
    "workerAgentId",
    "targetServerId",
    "workspaceId",
    "originServerId",
    "botAgentId",
    "ownerGroup",
    "projectId",
  ] as const;
  return keys.some((key) => left[key] !== undefined && right[key] !== undefined && left[key] !== right[key]);
}
