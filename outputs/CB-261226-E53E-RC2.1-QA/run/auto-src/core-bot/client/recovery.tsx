import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { recoveryRpc, type MonitorSnapshot, type ProviderOption, type TaskRecord } from "../shared/contracts";
import { ActionButton } from "./controls";

export function Recovery({
  theme,
  snapshot,
  task,
  lifecycleOnly,
}: {
  lifecycleOnly?: boolean;
  theme: PluginTheme;
  snapshot: MonitorSnapshot;
  task?: TaskRecord;
}) {
  const call = useRpc(recoveryRpc);
  const [receipt, setReceipt] = useState<{
    token: string;
    pauseId: string;
    requestId: string;
    provider: string;
    started: number;
  }>();
  const [retry, setRetry] = useState("");
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<ProviderOption[]>();
  const [notice, setNotice] = useState("");
  const [archive, setArchive] = useState<{ taskId: string; archivedAt: string }>();
  const [later, setLater] = useState(false);
  const c = theme.colors;
  const pause = task ? task.pause : snapshot.botPause;
  const accepted = pause?.resumeDelivery === "accepted" || pause?.resumeDelivery === "queued";
  const awaitingCreation = !!task && !task.workerAgentId && pause?.pending;
  const receiptOnly = accepted || awaitingCreation || pause?.resumeReceiptRequired;
  const checked =
    receipt &&
    receiptOnly &&
    receipt.pauseId === pause?.id &&
    receipt.started === pause.resumeStarted &&
    receipt.provider === pause.resumeProvider &&
    receipt.requestId === (task?.requestId || "resume-" + pause.id)
      ? receipt
      : undefined;
  const agentId = snapshot.botAgentId;
  if (!agentId || (task && task.originServerId !== snapshot.selfServerId)) return null;
  const historical = task && (task.controllerId || task.botAgentId) !== agentId;
  const active =
    task && ["running", "waiting_decision", "queued", "blocked", "paused_model"].includes(task.status);
  const send = async (action: Parameters<typeof call>[0]["action"], provider?: string) => {
    if (busy) return;
    setBusy(true);
    setReceipt(undefined);
    setNotice("");
    try {
      const confirmArchivedAt =
        action === "legacy" && archive && task?.id === archive.taskId ? archive.archivedAt : undefined;
      setArchive(undefined);
      const result = await call({
        action,
        agentId,
        taskId: task?.id,
        pauseId: pause?.id,
        provider,
        receiptToken: action === "resume" ? checked?.token : undefined,
        confirmRetry: !!pause?.pending && (!!checked || retry === pause.id + provider),
        confirmArchivedAt,
      });
      if (task && result.archivedAt) setArchive({ taskId: task.id, archivedAt: result.archivedAt });
      if (result.retryReceipt) setReceipt(result.retryReceipt);
      if (result.models) setModels(result.models);
      setNotice(
        result.notice || (result.models?.length === 0 ? "暂无兼容模型，请确认认证和权限后刷新。" : ""),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const button = (label: string, onPress: () => void, primary = false) => (
    <ActionButton theme={theme} label={label} primary={primary} showLabel disabled={busy} onPress={onPress} />
  );
  const style = { fontSize: theme.fontSize?.sm ?? 12, color: c.foregroundMuted };
  const dependents = task
    ? snapshot.tasks.filter((t) => t.status === "queued" && t.dependsOn?.includes(task.id)).length
    : 0;
  return (
    <View style={{ padding: 8, gap: 5, backgroundColor: c.surface1, borderRadius: 7 }}>
      {historical || task?.workerStatus === "unverified" ? (
        <>
          <Text style={style}>仅显示历史记录</Text>
          {historical && task.workerAgentId && button("核实并接续此任务", () => void send("adopt"))}
          {!active && task.summary && button("用已保存摘要新建只读任务", () => void send("snapshot"))}
        </>
      ) : task?.legacyRecovery ? (
        archive?.taskId === task.id ? (
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {button("解除归档并选择模型", () => void send("legacy"))}
            {button("取消", () => {
              setArchive(undefined);
              setNotice("");
            })}
          </View>
        ) : (
          button("核实旧会话并选择模型继续", () => void send("legacy"))
        )
      ) : pause ? (
        <>
          <Text style={{ ...style, color: c.statusWarning }}>
            {task?.targetHostLabel || snapshot.selfHostLabel} · {pause.provider} ·{" "}
            {awaitingCreation
              ? "等待创建回执"
              : accepted
                ? "宿主已接收，等待执行记录"
                : pause.pending
                  ? "等待执行回执"
                  : "已暂停"}
          </Text>
          {!later && (
            <>
              <Text selectable style={{ ...style, color: c.foreground }}>
                {pause.reason}
              </Text>
              {!!dependents && <Text style={style}>{dependents} 个后续任务正在等待</Text>}
              {!receiptOnly && models && models.length > 0 && (
                <>
                  <Text style={style}>选择后继续原任务。切换提供方会转交必要的任务上下文。</Text>
                  <ScrollView style={{ maxHeight: 155 }}>
                    {models.map((m) => (
                      <View key={m.id} style={{ alignItems: "flex-start" }}>
                        {button(m.id === pause.provider ? "重试 " + m.label : m.label, () => {
                          if (pause.pending && retry !== pause.id + m.id) {
                            setRetry(pause.id + m.id);
                            setNotice(
                              "原请求可能已执行。请核对时间线和队列，确认未执行后再次点击同一模型重试，可能重复执行。",
                            );
                            return;
                          }
                          void send("resume", m.id);
                          setRetry("");
                        })}
                      </View>
                    ))}
                  </ScrollView>
                </>
              )}
            </>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            {checked &&
              button("核对后确认未执行，使用原模型重试", () => void send("resume", checked.provider), true)}
            {pause.pending && button("核对原请求", () => void send("receipt"), !!receiptOnly)}
            {!receiptOnly &&
              button(
                later ? "查看详情" : models ? "刷新可用模型" : "选择模型并继续",
                () => {
                  setLater(false);
                  void send("list");
                },
                !models && !later,
              )}
            {!later &&
              button("稍后处理", () => {
                setLater(true);
                setModels(undefined);
              })}
          </View>
        </>
      ) : lifecycleOnly &&
        task?.ownerGroup &&
        !active &&
        !task.workerArchivedAt &&
        task.lifetime !== "persistent" ? (
        <>
          {snapshot.archiveCandidates?.includes(task.id) && <Text style={style}>符合临时会话归档条件</Text>}
          {task.lifetime === "temporary"
            ? button("保留会话", () => void send("keep"))
            : button("设为临时会话", () => void send("temporary"))}
        </>
      ) : null}
      {!!notice && (
        <Text selectable style={style}>
          {notice}
        </Text>
      )}
    </View>
  );
}
