import { useRpc, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  resolveDecisionRpc,
  type DecisionTimelineData,
} from "../shared/contracts";
import { useFocusedDecisionId } from "./decision-focus";

export function DecisionCard({
  item,
  theme,
}: PluginTimelineItemProps<DecisionTimelineData>) {
  const data = item.data;
  const resolveDecision = useRpc(resolveDecisionRpc);
  const toast = useToast();
  const focusedId = useFocusedDecisionId();
  const [customText, setCustomText] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);

  const isHighlighted = focusedId === data.decisionId;
  const isPending = data.status === "pending";

  const mutation = useMutation({
    mutationFn: (vars: { optionId?: string; customText?: string }) =>
      resolveDecision({
        decisionId: data.decisionId,
        optionId: vars.optionId,
        customText: vars.customText,
      }),
    onSuccess(res) {
      if (!res.ok) {
        toast.error(res.error || "发送决策失败");
        return;
      }
      setCustomText("");
      setShowCustomInput(false);
      toast.show("已将你的决策回传至原会话", { variant: "success" });
    },
    onError(err) {
      toast.error(err instanceof Error ? err.message : "决策提交失败");
    },
  });

  const fontSizeBase = theme.fontSize?.base ?? 14;
  const fontSizeSm = theme.fontSize?.sm ?? 12;
  const fontSizeCode = theme.fontSize?.code ?? 12;

  const badgeColor = isPending ? theme.colors.statusWarning : theme.colors.statusSuccess;
  const badgeText =
    data.status === "pending"
      ? data.sourceType === "permission"
        ? "待审批"
        : "待决策"
      : "已处理";

  return (
    <View
      testID={`core-bot-decision-${data.decisionId}`}
      style={{
        marginVertical: 6,
        padding: 12,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
        borderWidth: isHighlighted ? 2 : 1,
        borderColor: isHighlighted
          ? theme.colors.accent
          : isPending
            ? theme.colors.statusWarning
            : theme.colors.border,
        gap: 8,
      }}
    >
      {/* Header row */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <Icon
            name={isPending ? "ShieldAlert" : "CheckCircle2"}
            size={15}
            color={badgeColor}
          />
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: fontSizeBase,
              fontWeight: "600",
              flexShrink: 1,
            }}
          >
            {data.title}
          </Text>
        </View>
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 999,
            backgroundColor: theme.colors.surface2,
            borderWidth: 1,
            borderColor: badgeColor,
          }}
        >
          <Text style={{ color: badgeColor, fontSize: fontSizeSm, fontWeight: "600" }}>
            {badgeText}
          </Text>
        </View>
      </View>

      {/* Target host/project tag */}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
        {data.targetHostLabel} · {data.projectName}
      </Text>

      {/* Description */}
      {data.description ? (
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: fontSizeBase,
            lineHeight: fontSizeBase * 1.45,
          }}
        >
          {data.description}
        </Text>
      ) : null}

      {/* Detail block */}
      {data.detailSummary ? (
        <View
          style={{
            padding: 8,
            borderRadius: 6,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: fontSizeCode,
            }}
          >
            {data.detailSummary}
          </Text>
        </View>
      ) : null}

      {/* Interactive options or resolved state */}
      {isPending ? (
        <View style={{ gap: 8, marginTop: 2 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {data.options.map((opt) => {
              const isPrimary = opt.variant === "primary";
              const isDanger = opt.variant === "danger";
              const bg = isPrimary
                ? theme.colors.accent
                : isDanger
                  ? theme.colors.statusDanger
                  : theme.colors.surface2;
              const fg =
                isPrimary || isDanger
                  ? theme.colors.accentForeground
                  : theme.colors.foreground;
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="button"
                  disabled={mutation.isPending}
                  onPress={() => mutation.mutate({ optionId: opt.id })}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 7,
                    backgroundColor: bg,
                    borderWidth: isPrimary || isDanger ? 0 : 1,
                    borderColor: theme.colors.border,
                    opacity: mutation.isPending ? 0.6 : 1,
                  }}
                >
                  <Text style={{ color: fg, fontSize: fontSizeSm, fontWeight: "600" }}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}

            {data.allowCustomReply ? (
              <Pressable
                accessibilityRole="button"
                disabled={mutation.isPending}
                onPress={() => setShowCustomInput((v) => !v)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
                  {showCustomInput ? "收起输入" : "自定义回复"}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {showCustomInput ? (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <TextInput
                value={customText}
                onChangeText={setCustomText}
                placeholder="输入要回传给原会话的指令或说明…"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  color: theme.colors.foreground,
                  fontSize: fontSizeSm,
                }}
              />
              <Pressable
                accessibilityRole="button"
                disabled={mutation.isPending || !customText.trim()}
                onPress={() => mutation.mutate({ customText: customText.trim() })}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 7,
                  backgroundColor: theme.colors.accent,
                  opacity: mutation.isPending || !customText.trim() ? 0.5 : 1,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: fontSizeSm,
                    fontWeight: "600",
                  }}
                >
                  发送
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : (
        <View
          style={{
            padding: 8,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
            gap: 2,
          }}
        >
          <Text style={{ color: theme.colors.statusSuccess, fontSize: fontSizeSm, fontWeight: "600" }}>
            已选择：{data.resolution?.optionLabel || "已处理"}
          </Text>
          {data.resolution?.customText ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizeSm }}>
              补充说明：{data.resolution.customText}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}
