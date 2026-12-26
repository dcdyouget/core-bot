import type { PluginTheme } from "@getpaseo/plugin";
import { useComposers } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { CORE_BOT_SCOPE_KEY, type MonitorSnapshot } from "../shared/contracts";
import { ActionButton } from "./controls";
import { currentTarget, targetMetadata } from "./target-scope";
import { isValidTarget, type Target } from "./state";
import { TargetPicker } from "./target-picker";

// This button lives only in Core Bot's screen header. Read the existing agent
// metadata without contributing any controls to Paseo's native composer.
export function ScopeHeaderItem({
  snapshot,
  theme,
  compact,
  open,
  setOpen,
  updating,
  setUpdating,
  disabled,
}: {
  snapshot: MonitorSnapshot;
  theme: PluginTheme;
  compact: boolean;
  open: boolean;
  setOpen: (v: boolean) => void;
  updating: boolean;
  setUpdating: (v: boolean) => void;
  disabled: boolean;
}) {
  const [composer] = useComposers({ agentId: snapshot.botAgentId! });
  const toast = useToast();
  const target = currentTarget(composer?.agent.metadata[CORE_BOT_SCOPE_KEY]);
  const valid = isValidTarget(snapshot, target);
  const blocked = !composer || disabled || updating;
  const color = valid ? theme.colors.foregroundMuted : theme.colors.statusWarning;
  const label = valid ? target.label : "目标不可用";
  const select = async (next: Target) => {
    if (!composer || blocked) return;
    setUpdating(true);
    try {
      await composer.setMetadata({ [CORE_BOT_SCOPE_KEY]: targetMetadata(snapshot, next) });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "未能保存目标");
    } finally {
      setUpdating(false);
    }
  };
  return (
    <View style={{ flexDirection: "row", minWidth: 0, flexShrink: 1, alignItems: "center", gap: 4 }}>
      <Pressable
        testID="core-bot-header-target"
        accessibilityRole="button"
        accessibilityLabel={"选择目标主机或项目，当前" + target.label + (valid ? "" : "，不可用")}
        accessibilityState={{ disabled: blocked, expanded: open }}
        disabled={blocked}
        hitSlop={3}
        onPress={() => setOpen(true)}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          flexDirection: "row",
          flexShrink: 1,
          minWidth: 0,
          maxWidth: compact ? 158 : 300,
          height: 30,
          paddingHorizontal: 6,
          gap: 5,
          alignItems: "center",
          borderRadius: 6,
          backgroundColor: pressed || hovered ? theme.colors.surface2 : undefined,
          opacity: blocked ? 0.55 : pressed ? 0.75 : 1,
        })}
      >
        <Icon
          name={target.projectId ? "Folder" : target.serverId ? "Monitor" : "Compass"}
          size={15}
          color={color}
        />
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={{ color, flexShrink: 1, fontSize: theme.fontSize?.sm ?? 12 }}
        >
          {label}
        </Text>
        <Icon name="ChevronDown" size={13} color={color} />
      </Pressable>
      {!valid && target.serverId && target.serverId !== snapshot.selfServerId && (
        <ActionButton
          theme={theme}
          label="切到本机"
          showLabel
          disabled={blocked}
          onPress={() => void select({ label: snapshot.selfHostLabel, serverId: snapshot.selfServerId })}
        />
      )}
      {open && (
        <TargetPicker
          theme={theme}
          snapshot={snapshot}
          current={target}
          close={() => setOpen(false)}
          select={select}
        />
      )}
    </View>
  );
}
