import { TargetScopeSchema, type MonitorSnapshot } from "../shared/contracts";
import { scopeLabel } from "../shared/native-message";
import { auto, isValidTarget, type Target } from "./state";

export function currentTarget(metadata: unknown): Target {
  const parsed = TargetScopeSchema.safeParse(metadata);
  const scope = parsed.success ? parsed.data : undefined;
  return scope?.serverId
    ? {
        label: scopeLabel(scope),
        serverId: scope.serverId,
        projectId: scope.projectId,
        rootPath: scope.projectPath,
      }
    : auto;
}

// The target remains a default on the same primary agent. Never touch the
// draft, model selection or active provider when changing this metadata.
export function targetMetadata(s: Pick<MonitorSnapshot, "hosts" | "projects">, t: Target) {
  if (!isValidTarget(s, t)) throw Error("目标不可用，请重新选择");
  if (!t.serverId) return null;
  const host = s.hosts.find((h) => h.serverId === t.serverId)!;
  const project = s.projects.find((p) => p.serverId === t.serverId && p.projectId === t.projectId);
  return {
    serverId: host.serverId,
    hostLabel: host.label,
    ...(project
      ? { projectId: project.projectId, projectName: project.projectName, projectPath: project.rootPath }
      : {}),
  };
}

export type TargetPickerRow =
  | { kind: "auto"; key: string; target: Target }
  | {
      kind: "host";
      key: string;
      serverId: string;
      label: string;
      isLocal: boolean;
      platform?: string;
      projectCount: number | null;
      expanded: boolean;
    }
  | {
      kind: "host-all";
      key: string;
      serverId: string;
      label: string;
      target: Target;
    }
  | {
      kind: "project";
      key: string;
      serverId: string;
      projectName: string;
      rootPath: string;
      nested: boolean;
      target: Target;
    }
  | {
      kind: "empty-host";
      key: string;
      serverId: string;
    }
  | {
      kind: "unavailable-host";
      key: string;
      serverId: string;
      reason: string;
    };

function normalizeTargetQuery(value: string) {
  return value.toLowerCase().replace(/[\s_-]+/g, "");
}

export function buildTargetRows(
  snapshot: Pick<MonitorSnapshot, "hosts" | "projects" | "coverage">,
  options: {
    query: string;
    expandedHosts: ReadonlySet<string>;
  },
): TargetPickerRow[] {
  const needle = normalizeTargetQuery(options.query);
  const rows: TargetPickerRow[] = [];
  if (!needle || normalizeTargetQuery(auto.label).includes(needle)) {
    rows.push({ kind: "auto", key: "auto", target: auto });
  }

  const onlineHosts = snapshot.hosts.filter((h) => h.status === "online");
  for (const host of onlineHosts) {
    const problem = snapshot.coverage?.unavailable.find((h) => h.serverId === host.serverId);
    const hostProjects = problem ? [] : snapshot.projects.filter((p) => p.serverId === host.serverId);
    const hostMatches =
      !needle || normalizeTargetQuery(
        [host.label, host.serverId, host.platform, host.isLocal ? "本机" : ""].join(" "),
      ).includes(needle);
    const matchedProjects =
      !needle || hostMatches
        ? hostProjects
        : hostProjects.filter((p) =>
            normalizeTargetQuery(
              [host.label, p.projectName, p.serverId, p.rootPath, host.platform].join(" "),
            ).includes(needle),
          );
    if (needle && !hostMatches && matchedProjects.length === 0) continue;

    const expanded = Boolean(needle) || options.expandedHosts.has(host.serverId);
    rows.push({
      kind: "host",
      key: JSON.stringify(["host", host.serverId]),
      serverId: host.serverId,
      label: host.label,
      isLocal: host.isLocal,
      platform: host.platform,
      projectCount: problem ? null : hostProjects.length,
      expanded,
    });

    if (!expanded) continue;
    if (problem) {
      rows.push({
        kind: "unavailable-host",
        key: JSON.stringify(["unavailable-host", host.serverId]),
        serverId: host.serverId,
        reason: problem.reason,
      });
      continue;
    }

    if (!needle || hostMatches) {
      rows.push({
        kind: "host-all",
        key: JSON.stringify(["host-all", host.serverId]),
        serverId: host.serverId,
        label: "整个主机（不限项目）",
        target: { label: host.label, serverId: host.serverId },
      });
    }

    for (const p of matchedProjects) {
      rows.push({
        kind: "project",
        key: JSON.stringify(["project", p.serverId, p.projectId]),
        serverId: p.serverId,
        projectName: p.projectName,
        rootPath: p.rootPath,
        nested: true,
        target: {
          label: p.hostLabel + " / " + p.projectName,
          serverId: p.serverId,
          projectId: p.projectId,
          rootPath: p.rootPath,
        },
      });
    }

    if (!needle && matchedProjects.length === 0) {
      rows.push({
        kind: "empty-host",
        key: JSON.stringify(["empty-host", host.serverId]),
        serverId: host.serverId,
      });
    }
  }

  return rows;
}
