import type { PluginTheme } from "@getpaseo/plugin";
import {
  useRpc,
  type PluginHostNavigationActions,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  resolveDecisionRpc,
  workerFollowupRpc,
  type DecisionRecord,
  type MonitorSnapshot,
  type TaskRecord,
} from "../shared/contracts";
import { focusDecisionCard } from "./decision-focus";

type MonitorTab = "overview" | "decisions" | "tasks" | "sync";

interface MonitorPanelProps {
  snapshot: MonitorSnapshot;
  theme: PluginTheme;
  navigation?: PluginHostNavigationActions;
  onRefresh(): void;
  refreshing: boolean;
  onAfterFocusDecision?(): void;
}

function getTaskStatusMeta(status: TaskRecord["status"], theme: PluginTheme) {
  switch (status) {
    case "running":
      return { label: "执行中", color: theme.colors.accent, icon: "Loader2" };
    case "waiting_decision":
      return { label: "待决策", color: theme.colors.statusWarning, icon: "ShieldAlert" };
    case "completed":
      return { label: "已完成", color: theme.colors.statusSuccess, icon: "CheckCircle2" };
    case "failed":
      return { label: "失败", color: theme.colors.statusDanger, icon: "AlertCircle" };
    case "canceled":
      return { label: "已取消", color: theme.colors.foregroundMuted, icon: "XCircle" };
    default:
      return { label: "排队中", color: theme.colors.foregroundMuted, icon: "Clock" };
  }
}

export function MonitorPanel({
  snapshot,
  theme,
  navigation,
  onRefresh,
  refreshing,
  onAfterFocusDecision,
}: MonitorPanelProps) {
  const [tab, setTab] = useState<MonitorTab>("overview");
  const [expandedDecisionId, setExpandedDecisionId] = useState<string | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [followupText, setFollowupText] = useState("");

  const resolveDecision = useRpc(resolveDecisionRpc);
  const workerFollowup = useRpc(workerFollowupRpc);
  const toast = useToast();

  const resolveMutation = useMutation({
    mutationFn: (vars: { decisionId: string; optionId?: string; customText?: string }) =>
      resolveDecision(vars),
    onSuccess(res) {
      if (!res.ok) {
        toast.error(res.error || "审批失败");
        return;
      }
      setDecisionNote("");
      setExpandedDecisionId(null);
      toast.show("决策已回传原会话", { variant: "success" });
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    },
  });

  const followupMutation = useMutation({
    mutationFn: (vars: {
      taskId: string;
      action: "send" | "cancel" | "archive";
      message?: string;
    }) => workerFollowup(vars),
    onSuccess(res, vars) {
      if (!res.ok) {
        toast.error(res.error || "指令发送失败");
        return;
      }
      setFollowupText("");
      toast.show(
        vars.action === "send" ? "已向子会话发送追问" : "已停止该子会话",
        { variant: "success" },
      );
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    },
  });

  const pendingDecisions = useMemo(
    () => snapshot.decisions.filter((d) => d.status === "pending"),
    [snapshot.decisions],
  );
  const resolvedDecisions = useMemo(
    () => snapshot.decisions.filter((d) => d.status !== "pending"),
    [snapshot.decisions],
  );
  const activeTasks = useMemo(
    () =>
      snapshot.tasks.filter(
        (t) => t.status === "running" || t.status === "waiting_decision" || t.status === "queued",
      ),
    [snapshot.tasks],
  );

  const fontSizeBase = theme.fontSize?.base ?? 14;
  const fontSizeSm = theme.fontSize?.sm ?? 12;

  const openWorkerSession = (serverId: string, workerAgentId?: string) => {
    if (!workerAgentId || !navigation?.openAgent) return;
    navigation.openAgent({
      agentId: workerAgentId,
      serverId,
      focusHost: true,
    });
  };

  const handleSelectPendingDecision = (decision: DecisionRecord) => {
    focusDecisionCard(decision.id);
    setExpandedDecisionId((prev) => (prev === decision.id ? null : decision.id));
    onAfterFocusDecision?.();
  };

  const renderDecisionRow = (decision: DecisionRecord, isPending: boolean) => {
    const isExpanded = expandedDecisionId === decision.id;
    return (
      <View
        key={decision.id}
        style={{
          padding: 10,
          borderRadius: 8,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: isPending ? theme.colors.statusWarning : theme.colors.border,
          gap: 6,
        }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (isPending) {
              handleSelectPendingDecision(decision);
            } else {
              focusDecisionCard(decision.id);
              setExpandedDecisionId((prev) => (prev === decision.id ? null : decision.id));
            }
          }}
          style={{ gap: 4 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <Icon
                name={isPending ? "ShieldAlert" : "CheckCircle2"}
                size={14}
                color={isPending ? theme.colors.statusWarning : theme.colors.statusSuccess}
              />
              <Text
                numberOfLines={2}
                style={{
                  color: theme.colors.foreground,
                  fontSize: fontSizeSm,
                  fontWeight: "600",
                  flex: 1,
                }}
              >
                {decision.title}
              </Text>
            </View>
            <Text
              style={{
                color: isPending ? theme.colors.statusWarning : theme.colors.statusSuccess,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              {isPending ? "去处理" : "已审批"}
            </Text>
          </View>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {decision.targetHostLabel} · {decision.projectName}
          </Text>
          {!isPending && decision.resolution ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              结果：{decision.resolution.optionLabel || "已处理"}
              {decision.resolution.customText ? `（${decision.resolution.customText}）` : ""}
            </Text>
          ) : null}
        </Pressable>

        {isExpanded ? (
          <View style={{ gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
            {decision.description ? (
              <Text style={{ color: theme.colors.foreground, fontSize: fontSizeSm }}>
                {decision.description}
              </Text>
            ) : null}
            {decision.detailSummary ? (
              <View
                style={{
                  padding: 6,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {decision.detailSummary}
                </Text>
              </View>
            ) : null}

            {isPending ? (
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {decision.options.map((opt) => {
                    const isPrimary = opt.variant === "primary";
                    const isDanger = opt.variant === "danger";
                    return (
                      <Pressable
                        key={opt.id}
                        accessibilityRole="button"
                        disabled={resolveMutation.isPending}
                        onPress={() =>
                          resolveMutation.mutate({
                            decisionId: decision.id,
                            optionId: opt.id,
                          })
                        }
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 6,
                          backgroundColor: isPrimary
                            ? theme.colors.accent
                            : isDanger
                              ? theme.colors.statusDanger
                              : theme.colors.surface2,
                          borderWidth: isPrimary || isDanger ? 0 : 1,
                          borderColor: theme.colors.border,
                        }}
                      >
                        <Text
                          style={{
                            color:
                              isPrimary || isDanger
                                ? theme.colors.accentForeground
                                : theme.colors.foreground,
                            fontSize: 11,
                            fontWeight: "600",
                          }}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {decision.allowCustomReply ? (
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                    <TextInput
                      value={decisionNote}
                      onChangeText={setDecisionNote}
                      placeholder="自定义回复并发送给原会话…"
                      placeholderTextColor={theme.colors.foregroundMuted}
                      style={{
                        flex: 1,
                        paddingHorizontal: 8,
                        paddingVertical: 6,
                        borderRadius: 6,
                        backgroundColor: theme.colors.surface0,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        color: theme.colors.foreground,
                        fontSize: 11,
                      }}
                    />
                    <Pressable
                      accessibilityRole="button"
                      disabled={resolveMutation.isPending || !decisionNote.trim()}
                      onPress={() =>
                        resolveMutation.mutate({
                          decisionId: decision.id,
                          customText: decisionNote.trim(),
                        })
                      }
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 6,
                        backgroundColor: theme.colors.accent,
                        opacity: !decisionNote.trim() ? 0.5 : 1,
                      }}
                    >
                      <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>
                        回复
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}

            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => focusDecisionCard(decision.id)}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 11 }}>
                  高亮对话卡片
                </Text>
              </Pressable>
              {navigation?.openAgent ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => openWorkerSession(decision.targetServerId, decision.workerAgentId)}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 11 }}>
                    跳转原会话 →
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  const renderTaskRow = (task: TaskRecord) => {
    const meta = getTaskStatusMeta(task.status, theme);
    const doneCount = task.steps.filter((s) => s.status === "completed").length;
    const isExpanded = expandedTaskId === task.id;

    return (
      <View
        key={task.id}
        style={{
          padding: 10,
          borderRadius: 8,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor:
            task.status === "waiting_decision" ? theme.colors.statusWarning : theme.colors.border,
          gap: 6,
        }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpandedTaskId((prev) => (prev === task.id ? null : task.id))}
          style={{ gap: 4 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <Text
              numberOfLines={2}
              style={{
                color: theme.colors.foreground,
                fontSize: fontSizeSm,
                fontWeight: "600",
                flex: 1,
              }}
            >
              {task.title}
            </Text>
            <Text style={{ color: meta.color, fontSize: 11, fontWeight: "600" }}>
              {meta.label}
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {task.targetHostLabel} · {task.projectName} ({task.workspaceMode === "worktree" ? "worktree" : "目录"})
            </Text>
            {task.steps.length > 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {doneCount}/{task.steps.length} 步骤
              </Text>
            ) : null}
          </View>
        </Pressable>

        {/* Steps checklist */}
        {task.steps.length > 0 ? (
          <View style={{ gap: 3, marginTop: 2 }}>
            {task.steps.slice(0, isExpanded ? task.steps.length : 4).map((step) => {
              const iconName =
                step.status === "completed"
                  ? "CheckCircle2"
                  : step.status === "in_progress"
                    ? "PlayCircle"
                    : step.status === "failed"
                      ? "AlertCircle"
                      : "Circle";
              const iconColor =
                step.status === "completed"
                  ? theme.colors.statusSuccess
                  : step.status === "in_progress"
                    ? theme.colors.accent
                    : step.status === "failed"
                      ? theme.colors.statusDanger
                      : theme.colors.foregroundMuted;
              return (
                <View key={step.id} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name={iconName} size={12} color={iconColor} />
                  <Text
                    numberOfLines={1}
                    style={{
                      color:
                        step.status === "completed"
                          ? theme.colors.foregroundMuted
                          : theme.colors.foreground,
                      fontSize: 11,
                      flex: 1,
                    }}
                  >
                    {step.title}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {task.lastError ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
            错误：{task.lastError}
          </Text>
        ) : null}

        {isExpanded && task.summary ? (
          <View
            style={{
              padding: 6,
              borderRadius: 6,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {task.summary}
            </Text>
          </View>
        ) : null}

        {/* Actions row */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpandedTaskId((prev) => (prev === task.id ? null : task.id))}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {isExpanded ? "收起" : "详情/追问"}
            </Text>
          </Pressable>
          {task.workerAgentId && navigation?.openAgent ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openWorkerSession(task.targetServerId, task.workerAgentId)}
              style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                跳转子会话 →
              </Text>
            </Pressable>
          ) : null}
        </View>

        {isExpanded && task.workerAgentId ? (
          <View style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              <TextInput
                value={followupText}
                onChangeText={setFollowupText}
                placeholder="直接向此 Worker 发送补充指令…"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  color: theme.colors.foreground,
                  fontSize: 11,
                }}
              />
              <Pressable
                accessibilityRole="button"
                disabled={followupMutation.isPending || !followupText.trim()}
                onPress={() =>
                  followupMutation.mutate({
                    taskId: task.id,
                    action: "send",
                    message: followupText.trim(),
                  })
                }
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                  opacity: !followupText.trim() ? 0.5 : 1,
                }}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>
                  发送
                </Text>
              </Pressable>
            </View>
            {task.status === "running" || task.status === "waiting_decision" ? (
              <Pressable
                accessibilityRole="button"
                disabled={followupMutation.isPending}
                onPress={() => followupMutation.mutate({ taskId: task.id, action: "cancel" })}
              >
                <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
                  停止并归档此子会话
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const tabs: Array<{ id: MonitorTab; label: string }> = [
    { id: "overview", label: "总览" },
    { id: "decisions", label: `决策 (${pendingDecisions.length})` },
    { id: "tasks", label: `任务 (${activeTasks.length})` },
    { id: "sync", label: "同步" },
  ];

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.colors.surface0,
        borderLeftWidth: 1,
        borderLeftColor: theme.colors.border,
      }}
    >
      {/* Monitor header */}
      <View
        style={{
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="Activity" size={15} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.foreground, fontSize: fontSizeBase, fontWeight: "600" }}>
              监控面板
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={refreshing}
            onPress={onRefresh}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: refreshing ? 0.6 : 1,
            }}
          >
            <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>刷新</Text>
          </Pressable>
        </View>

        {/* Sub-tabs */}
        <View style={{ flexDirection: "row", gap: 4 }}>
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                onPress={() => setTab(item.id)}
                style={{
                  flex: 1,
                  paddingVertical: 5,
                  borderRadius: 6,
                  alignItems: "center",
                  backgroundColor: active ? theme.colors.surface2 : "transparent",
                  borderWidth: active ? 1 : 0,
                  borderColor: theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 11,
                    fontWeight: active ? "600" : "400",
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Body */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 12, gap: 14 }}
      >
        {/* Decisions section */}
        {tab === "overview" || tab === "decisions" ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              待你决策 / 审批 ({pendingDecisions.length})
            </Text>
            {pendingDecisions.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
                暂无待处理决策，所有任务运行顺畅。
              </Text>
            ) : (
              pendingDecisions.map((d) => renderDecisionRow(d, true))
            )}

            {tab === "decisions" || resolvedDecisions.length > 0 ? (
              <View style={{ gap: 6, marginTop: 4 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  已审批 / 已处理 ({resolvedDecisions.length})
                </Text>
                {resolvedDecisions.length === 0 ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
                    暂无历史审批记录。
                  </Text>
                ) : (
                  resolvedDecisions
                    .slice(0, tab === "decisions" ? 20 : 3)
                    .map((d) => renderDecisionRow(d, false))
                )}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Tasks section */}
        {tab === "overview" || tab === "tasks" ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              追踪中的任务 ({snapshot.tasks.length})
            </Text>
            {snapshot.tasks.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
                还没有派发子任务。在左侧直接和 Core Bot 说你想处理的项目或问题即可开始。
              </Text>
            ) : (
              snapshot.tasks
                .slice(0, tab === "tasks" ? 30 : 8)
                .map((task) => renderTaskRow(task))
            )}
          </View>
        ) : null}

        {/* Sync & multi-host section */}
        {tab === "sync" ? (
          <View style={{ gap: 12 }}>
            <View
              style={{
                padding: 10,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                gap: 6,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: fontSizeSm, fontWeight: "600" }}>
                多机无冲突事件日志同步
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                当前主机：{snapshot.selfHostLabel} ({snapshot.selfServerId})
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                事件目录：{snapshot.syncInfo.dataDir}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                已合并分片：{snapshot.syncInfo.eventFiles.length} 个文件 · 共{" "}
                {snapshot.syncInfo.totalEvents} 条事件
              </Text>
              {snapshot.syncInfo.eventFiles.map((file) => (
                <Text key={file} style={{ color: theme.colors.foreground, fontSize: 11 }}>
                  • {file}
                </Text>
              ))}
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                已发现主机 ({snapshot.hosts.length}) · 项目 ({snapshot.projects.length})
              </Text>
              {snapshot.hosts.map((h) => (
                <View
                  key={h.serverId}
                  style={{
                    padding: 8,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    justifyContent: "space-between",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                    {h.label} {h.isLocal ? "(本机)" : ""}
                  </Text>
                  <Text
                    style={{
                      color:
                        h.status === "online"
                          ? theme.colors.statusSuccess
                          : theme.colors.foregroundMuted,
                      fontSize: 11,
                    }}
                  >
                    {h.status}
                  </Text>
                </View>
              ))}
            </View>

            {snapshot.memories.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  共享记忆 ({snapshot.memories.length})
                </Text>
                {snapshot.memories.slice(0, 10).map((mem) => (
                  <View
                    key={mem.id}
                    style={{
                      padding: 8,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                      [{mem.scope === "project" && mem.projectName ? mem.projectName : "全局"}]{" "}
                      {mem.content}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
