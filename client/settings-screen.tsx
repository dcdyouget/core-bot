import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { BUILTIN_WORKER_PRESETS } from "../shared/presets";
import { coreBotSettings, type CoreBotSettingsValues } from "../shared/settings";

export function CoreBotSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(coreBotSettings);
  const toast = useToast();

  if (settings.status === "loading") {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <Loading />
      </View>
    );
  }

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <View style={{ flex: 1, padding: 24, backgroundColor: theme.colors.surface0, gap: 12 }}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: theme.fontSize?.base ?? 14 }}>
          读取设置失败：{settings.error}
        </Text>
      </View>
    );
  }

  const values = settings.values;
  const revision = settings.revision;

  const updateField = async <K extends keyof CoreBotSettingsValues>(
    key: K,
    value: CoreBotSettingsValues[K],
  ) => {
    const ok = await settings.save({ ...values, [key]: value }, revision);
    if (!ok) {
      toast.error(settings.saveError || "保存设置失败");
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 16 : 24, gap: 20 }}
    >
      <SettingsSection title="工作区与调度策略">
        <SettingsCard>
          <SettingsSelect
            label="默认工作区模式"
            hint="默认直接在目标项目目录创建/复用会话，也可切换为新建 Git Worktree。"
            value={values.workspaceMode}
            options={[
              { label: "直接在项目目录操作（推荐）", value: "directory" },
              { label: "自动新建 Git Worktree", value: "worktree" },
            ]}
            onValueChange={(next) => void updateField("workspaceMode", next)}
          />
          <SettingsSelect
            label="默认 Worker 预设"
            hint="当未指定 Paseo Profile 时使用的内置子 Agent 预设。"
            value={values.defaultPresetId}
            options={BUILTIN_WORKER_PRESETS.map((p) => ({
              label: `${p.name}（${p.id}）`,
              value: p.id,
            }))}
            onValueChange={(next) => void updateField("defaultPresetId", next)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="模型与 Provider（留空则自动选择本机已登录 CLI）">
        <SettingsCard>
          <SettingsInput
            label="Core Bot 主会话 Provider"
            hint="例如 codex/gpt-5.4 或 antigravity/gemini-4-neon，留空自动选用第一个可用模型。"
            initialValue={values.defaultBotProvider}
            placeholder="自动选择"
            onChangeText={(text) => void updateField("defaultBotProvider", text)}
          />
          <SettingsInput
            label="Worker 默认 Provider"
            hint="未匹配到 Paseo Agent Profile 时的默认子会话模型，留空自动选用目标主机可用模型。"
            initialValue={values.defaultWorkerProvider}
            placeholder="自动选择"
            onChangeText={(text) => void updateField("defaultWorkerProvider", text)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="多主机同步与专用目录">
        <SettingsCard>
          <SettingsInput
            label="事件日志同步目录 (dataDir)"
            hint="每台主机按 serverId 独立追加写入 JSONL 事件文件。指向 Git/Syncthing/iCloud/OneDrive 目录即可跨机无冲突合并。留空默认 ~/.paseo/core-bot/data"
            initialValue={values.dataDir}
            placeholder="~/.paseo/core-bot/data"
            onChangeText={(text) => void updateField("dataDir", text)}
          />
          <SettingsInput
            label="Core Bot 专用工作目录 (botWorkspacePath)"
            hint="本机 Core Bot 主会话运行目录，与具体业务代码仓库解耦。留空默认 ~/.paseo/core-bot/workspace"
            initialValue={values.botWorkspacePath}
            placeholder="~/.paseo/core-bot/workspace"
            onChangeText={(text) => void updateField("botWorkspacePath", text)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="通知提醒">
        <SettingsCard>
          <SettingsSwitch
            label="待决策/审批提醒"
            hint="子会话请求权限或需要你决策时发送系统通知。"
            value={values.autoNotifyOnDecision}
            onValueChange={(next) => void updateField("autoNotifyOnDecision", next)}
          />
          <SettingsSwitch
            label="任务完成/失败提醒"
            hint="子会话执行完成等待 Review 或发生错误时发送系统通知。"
            value={values.autoNotifyOnFinish}
            onValueChange={(next) => void updateField("autoNotifyOnFinish", next)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="重置">
        <SettingsCard>
          <SettingsAction
            label="恢复默认设置"
            hint="将 Core Bot 所有配置重置为初始默认值（不会删除历史事件日志）。"
            actionLabel="恢复默认"
            onPress={() => {
              void settings.reset().then((ok) => {
                if (ok) toast.show("已恢复默认设置", { variant: "info" });
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
