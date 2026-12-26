import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Platform, Pressable, Text } from "react-native";

export function ActionButton({
  theme,
  label,
  icon,
  onPress,
  showLabel,
  active,
  option,
  disabled,
  primary,
}: {
  theme: PluginTheme;
  label: string;
  icon?: string;
  onPress: () => void;
  showLabel?: boolean;
  active?: boolean;
  option?: boolean;
  disabled?: boolean;
  primary?: boolean;
}) {
  const c = theme.colors;
  const color = primary ? c.accentForeground : active ? c.foreground : c.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: !!active }}
      {...(Platform.OS === "web" && option ? { "aria-pressed": !!active } : {})}
      {...({ title: label } as object)}
      disabled={disabled}
      hitSlop={2}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingHorizontal: showLabel ? 8 : 0,
        minWidth: 30,
        height: 30,
        borderRadius: primary ? 15 : 6,
        backgroundColor: primary ? c.accent : pressed || hovered || active ? c.surface2 : undefined,
        opacity: disabled ? 0.45 : pressed ? 0.72 : 1,
      })}
      onPress={onPress}
    >
      {icon && <Icon name={icon} size={16} color={color} />}
      {showLabel && (
        <Text numberOfLines={1} style={{ fontSize: theme.fontSize?.sm ?? 12, color, flexShrink: 1 }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}
