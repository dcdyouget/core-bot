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
import { coreBotSettings, DEFAULT_CORE_BOT_SETTINGS, type CoreBotSettingsValues } from "../shared/settings";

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
          <SettingsInput
            label="允许接续的设备和项目"
            hint="只接受已配对设备。每项填设备 ID/项目 ID/view 或设备 ID/项目 ID/control，多个用逗号分隔。留空拒绝远程接续。"
            initialValue={values.executionGrants}
            placeholder="保持关闭"
            onChangeText={text => void updateField("executionGrants", text)}
          />
          <SettingsSelect
            label="临时会话归档"
            hint="仅处理本机新建且已成功交付的临时会话。无法确认空闲时跳过，保留工作区和代码。"
            value={values.archivePolicy}
            options={[
              { label: "仅预览候选", value: "preview" },
              { label: "关闭", value: "off" },
              { label: "自动归档", value: "auto" },
            ]}
            onValueChange={(next) => void updateField("archivePolicy", next)}
          />
          <SettingsSelect
            label="连续空闲时间"
            value={String(values.archiveHours)}
            options={[24, 48, 72, 168, 720].map((n) => ({ label: n + " 小时", value: String(n) }))}
            onValueChange={(next) => void updateField("archiveHours", Number(next))}
          />
          <SettingsSelect
            label="默认工作区模式"
            hint="仅在已注册项目中派发任务，默认复用项目根目录的工作区。"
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
            hint="仅在首次创建主会话时使用，留空自动选择。之后在消息输入框中切换 CLI 和模型。"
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
            hint="恢复此页的配置，保留数据目录和已有记录。"
            actionLabel="恢复默认"
            onPress={() => {
              void settings
                .save(
                  {
                    ...DEFAULT_CORE_BOT_SETTINGS,
                    dataDir: values.dataDir,
                    botWorkspacePath: values.botWorkspacePath,
                  },
                  revision,
                )
                .then((ok) => {
                  if (ok) toast.show("已恢复默认设置", { variant: "info" });
                });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
