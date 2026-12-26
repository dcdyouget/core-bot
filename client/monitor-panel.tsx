import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { MonitorSnapshot, TaskRecord, WorkerLink } from "../shared/contracts";
import { DecisionMessage } from "./decision-card";
import { ActionButton } from "./controls";
import { MemoryPanel } from "./memory-panel";

import { Recovery } from "./recovery";
import { groupWorkers } from "./state";

interface MonitorPanelProps {
  compact: boolean;
  snapshot: MonitorSnapshot;
  theme: PluginTheme;
  openWorker: (task: WorkerLink) => void;
}

const statuses = {
  paused_model: ["等待换模", "statusWarning", "CircleAlert"],
  blocked: ["待核实", "statusWarning", "CircleAlert"],
  running: ["执行中", "accent", "CircleDot"],
  waiting_decision: ["待决策", "statusWarning", "ShieldAlert"],
  completed: ["已完成", "statusSuccess", "CircleCheck"],
  failed: ["失败", "statusDanger", "CircleAlert"],
  canceled: ["已取消", "foregroundMuted", "CircleX"],
  queued: ["排队中", "foregroundMuted", "Clock"],
} as const;

function isActive(task: TaskRecord) {
  return ["running", "waiting_decision", "queued", "paused_model", "blocked"].includes(task.status);
}

const roleLabels: Record<string, string> = {
  handoff: "Handoff",
  committee_member: "Committee",
  advisor: "Advisor",
};

function TaskRow({
  snapshot,
  task,
  theme,
  openWorker,
}: Pick<MonitorPanelProps, "theme" | "openWorker" | "snapshot"> & { task: TaskRecord }) {
  const [expanded, setExpanded] = useState(false);
  const [label, tone, icon] = statuses[task.status];
  const c = theme.colors;
  const base = theme.fontSize?.base ?? 14;
  const sm = theme.fontSize?.sm ?? 12;
  const done = task.steps.filter((s) => s.status === "completed").length;
  const agentId = task.workerStatus === "unverified" ? undefined : task.workerAgentId;
  const roleLabel =
    task.orchestrationKind && task.orchestrationKind !== "standard"
      ? roleLabels[task.orchestrationKind]
      : undefined;
  const waitingDeps = task.status === "queued" && !agentId ? (task.dependsOn?.length ?? 0) : 0;
  const metaParts = [
    roleLabel,
    task.provider,
    task.workerArchivedAt ? "已归档" : undefined,
    task.lifetime === "temporary" ? "临时" : task.lifetime === "persistent" ? "常驻" : undefined,
    task.runId ? "第 " + ((task.results?.length ?? 0) + (isActive(task) ? 1 : 0)) + " 轮" : undefined,
    task.quotaQueryError && `额度未知 · ${task.quotaQueryError}`,
    task.notificationError && `通知异常 · ${task.notificationError}`,
    task.nativeSubscribed ? "原生订阅" : undefined,
    task.results?.some((r) => !r.deliveredAt && r.status !== "canceled") ? "待汇报" : undefined,
  ].filter(Boolean);
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          backgroundColor: expanded || pressed || hovered ? c.surface2 : undefined,
          paddingHorizontal: 8,
          paddingVertical: 9,
          flexDirection: "row",
          gap: 9,
          borderRadius: 7,
        })}
      >
        <View style={{ paddingTop: 2 }}>
          <Icon name={icon} color={c[tone]} size={15} />
        </View>
        <View style={{ flex: 1, gap: 5 }}>
          <Text
            numberOfLines={expanded ? undefined : 2}
            style={{ color: c.foreground, fontSize: base, lineHeight: base * 1.4 }}
          >
            {task.title}
          </Text>
          <Text style={{ color: c.foregroundMuted, fontSize: sm }}>
            {label}
            {waitingDeps > 0
              ? "  ·  等待 " + waitingDeps + " 个前置任务"
              : task.steps.length > 0 && isActive(task)
                ? "  ·  " + done + "/" + task.steps.length + " 步"
                : ""}
            {roleLabel ? "  ·  " + roleLabel : ""}
          </Text>
        </View>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
      </Pressable>
      {expanded && (
        <View
          testID="core-bot-worker-details"
          style={{
            marginLeft: 15,
            borderLeftWidth: 1,
            borderLeftColor: c.border,
            paddingLeft: 16,
            paddingRight: 8,
            paddingVertical: 6,
            gap: 10,
          }}
        >
          {(task.pause ||
            task.legacyRecovery ||
            (task.controllerId || task.botAgentId) !== snapshot.botAgentId) && (
            <Recovery theme={theme} task={task} snapshot={snapshot} />
          )}
          {snapshot.archiveCandidates?.includes(task.id) && (
            <Text style={{ color: c.foregroundMuted }}>符合临时会话归档条件</Text>
          )}
          {task.steps.map((step) => (
            <View key={step.id} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
              <Icon
                name={
                  step.status === "completed"
                    ? "Check"
                    : step.status === "in_progress"
                      ? "CircleDot"
                      : step.status === "failed"
                        ? "X"
                        : "Circle"
                }
                size={13}
                color={
                  step.status === "failed"
                    ? c.statusDanger
                    : step.status === "in_progress"
                      ? c.accent
                      : c.foregroundMuted
                }
              />
              <Text style={{ color: c.foreground, fontSize: sm, flex: 1 }}>
                {step.title}
                {step.status === "skipped" ? " · 未使用" : step.status === "unverified" ? " · 待核实" : ""}
                {step.detail ? " · " + step.detail : ""}
              </Text>
            </View>
          ))}
          {task.lastError && task.status !== "completed" ? (
            <Text selectable style={{ marginLeft: 21, color: c.statusDanger, fontSize: sm }}>
              {task.lastError}
            </Text>
          ) : null}
          {task.summary ? (
            <Text
              selectable
              style={{ marginLeft: 21, color: c.foreground, fontSize: sm, lineHeight: sm * 1.55 }}
            >
              {task.summary}
            </Text>
          ) : null}
          {metaParts.length > 0 ? (
            <Text style={{ marginLeft: 21, color: c.foregroundMuted, fontSize: sm }}>
              {metaParts.join(" · ")}
            </Text>
          ) : null}
          {task.dependsOn && task.dependsOn.length > 0 ? (
            <Text style={{ marginLeft: 21, color: c.foregroundMuted, fontSize: sm }}>
              前置依赖：{task.dependsOn.join(", ")}
            </Text>
          ) : null}
          <Text style={{ marginLeft: 21, color: c.foregroundMuted, fontSize: sm }}>
            {task.workspaceMode === "worktree" ? "Worktree" : "目录"} · {task.projectPath}
          </Text>
          {agentId && (
            <View style={{ alignItems: "flex-start" }}>
              <ActionButton
                theme={theme}
                icon="ArrowUpRight"
                label="打开会话"
                showLabel
                onPress={() => openWorker(task)}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

export function MonitorPanel({ snapshot, theme, openWorker, compact }: MonitorPanelProps) {
  const [historyLimit, setHistoryLimit] = useState(0);
  const [processedLimit, setProcessedLimit] = useState(0);
  const availableHosts = snapshot.hosts.filter(
    (host) =>
      host.isLocal ||
      (host.status === "online" && !snapshot.coverage?.unavailable.some((h) => h.serverId === host.serverId)),
  );
  const pending = snapshot.decisions.filter((d) => d.status === "pending");
  const processed = snapshot.decisions.filter((d) => d.status !== "pending");
  const active = snapshot.tasks.filter(isActive);
  const history = snapshot.tasks.filter((t) => !isActive(t));
  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const base = theme.fontSize?.base ?? 14;
  const muted = { color: c.foregroundMuted, fontSize: sm, lineHeight: sm * 1.55 };
  const section = {
    paddingHorizontal: 10,
    paddingVertical: 12,
    gap: 6,
    borderBottomColor: c.border,
    borderBottomWidth: 1,
  };
  const heading = (icon: string, label: string, count: number, warning = false) => (
    <View style={{ paddingLeft: 6, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 26 }}>
      <Icon name={icon} size={16} color={warning ? c.statusWarning : c.foregroundMuted} />
      <Text style={{ color: c.foreground, fontWeight: "500", fontSize: base }}>{label}</Text>
      {count > 0 && (
        <Text style={{ ...muted, color: warning ? c.statusWarning : c.foregroundMuted }}>{count}</Text>
      )}
    </View>
  );
  const toggle = (label: string, expanded: boolean, onPress: () => void) => (
    <View style={{ alignItems: "flex-start" }}>
      <ActionButton
        theme={theme}
        label={label}
        showLabel
        icon={expanded ? "ChevronDown" : "ChevronRight"}
        onPress={onPress}
      />
    </View>
  );
  const groups = (tasks: TaskRecord[]) =>
    groupWorkers(tasks).map(([key, rows]) => {
      const first = rows[0];
      const host = snapshot.hosts.find((h) => h.serverId === first.targetServerId);
      return (
        <View key={key} style={{ gap: 2 }}>
          <View
            style={{
              paddingHorizontal: 7,
              paddingTop: 6,
              flexDirection: "row",
              gap: 6,
              alignItems: "center",
            }}
          >
            <Icon name="Folder" size={14} color={c.foregroundMuted} />
            <Text
              numberOfLines={1}
              style={{ ...muted, color: c.foreground, flexShrink: 1, fontWeight: "500" }}
            >
              {first.projectName}
            </Text>
            <Text numberOfLines={1} style={{ ...muted, flexShrink: 1 }}>
              {host?.label || first.targetHostLabel}
            </Text>
            {(!host || host.status !== "online") && (
              <Text style={{ ...muted, color: c.statusWarning }}>离线</Text>
            )}
          </View>
          {rows.map((task) => (
            <TaskRow snapshot={snapshot} key={task.id} task={task} theme={theme} openWorker={openWorker} />
          ))}
        </View>
      );
    });
  const empty = (text: string) => (
    <Text style={{ ...muted, paddingHorizontal: 6, paddingBottom: 4 }}>{text}</Text>
  );
  return (
    <View testID="core-bot-monitor" style={{ flex: 1, minHeight: 0, backgroundColor: c.surface1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={section}>
          {heading("ShieldCheck", "待决策", pending.length, !!pending.length)}
          {!pending.length && empty("暂无待处理事项")}
          {pending.map((d) => (
            <DecisionMessage key={d.id} data={d} theme={theme} />
          ))}
          {processed.length > 0 &&
            toggle("已处理 · " + processed.length, !!processedLimit, () =>
              setProcessedLimit(processedLimit ? 0 : 5),
            )}
          {processed.slice(0, processedLimit).map((d) => (
            <DecisionMessage key={d.id} data={d} theme={theme} />
          ))}
          {processedLimit > 0 &&
            processedLimit < processed.length &&
            toggle("查看更多决策", false, () => setProcessedLimit(processedLimit + 5))}
        </View>
        <View style={section}>
          {heading("ListChecks", "项目子会话", active.length)}
          {!active.length &&
            empty(history.length ? "暂无进行中的任务" : "派发任务后，子会话会按项目显示在这里。")}
          {groups(active)}
          {history.length > 0 &&
            toggle("历史任务 · " + history.length, !!historyLimit, () =>
              setHistoryLimit(historyLimit ? 0 : 10),
            )}
          {historyLimit > 0 && <View>{groups(history.slice(0, historyLimit))}</View>}
          {historyLimit > 0 &&
            historyLimit < history.length &&
            toggle("查看更多任务", false, () => setHistoryLimit(historyLimit + 10))}
        </View>
        <View style={section}>
          <MemoryPanel snapshot={snapshot} theme={theme} compact={compact} />
        </View>
        <View style={{ ...section, borderBottomWidth: 0 }}>
          {heading("Monitor", "可用项目", 0)}
          {availableHosts.map((host) => {
            const problem = snapshot.coverage?.unavailable.find((h) => h.serverId === host.serverId);
            return (
              <View
                key={host.serverId}
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Text style={{ color: c.foreground, flex: 1, fontSize: sm }} numberOfLines={1}>
                  {host.label}
                  {host.isLocal ? "（本机）" : host.platform === "windows" ? " · Windows" : ""}
                </Text>
                {!problem && host.status === "online" && (
                  <Text style={muted}>
                    {snapshot.projects.filter((p) => p.serverId === host.serverId).length} 个项目
                  </Text>
                )}
                {problem && <Text style={muted}>{problem.reason}</Text>}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
