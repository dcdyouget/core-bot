import type { PluginTheme } from "@getpaseo/plugin";
import type { ComposerOptions, MonitorSnapshot } from "../shared/contracts";
import { Icon, ProviderIcon, ScrollView } from "@getpaseo/plugin/client/ui";
import { View, Text, Pressable, Platform } from "react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { focusComposerMenu, watchComposerPage } from "./web";
import { ActionButton } from "./controls";

type Model = MonitorSnapshot["availableProviders"][number];
type Menu = "model" | "thinking" | "permission" | "fast" | "context";
interface Props {
  theme: PluginTheme;
  models: Model[];
  model?: Model;
  usage?: { provider: string; tokens: number; maxTokens: number };
  choice?: ComposerOptions;
  select: (id: string) => void;
  change: (value?: ComposerOptions) => void;
  policy: string;
  forbid: boolean;
  permission: (value: boolean) => void;
  refresh: () => void;
  attach: () => void;
  privateMode: boolean;
  canPick: boolean;
  locked: boolean;
  customizedDisabled: boolean;
  projectTask?: boolean;
  blockedReason?: string;
  mic: () => void;
  supported: boolean;
  send: () => void;
  disabled: boolean;
  menu?: Menu;
  open: (menu?: Menu) => void;
  compact: boolean;
}
export function ComposerBar(p: Props) {
  const { theme, model, menu, open, choice = {}, compact } = p;
  const [hover, setHover] = useState(false);
  const [hint, setHint] = useState("");
  const [width, setWidth] = useState(0);
  const narrow = compact || width < 620;
  const c = theme.colors;
  const efforts = model?.thinkingOptions ?? [];
  const effort = efforts.find((x) => x.id === (choice.thinkingOptionId ?? model?.defaultThinkingOptionId));
  const panel = useRef<View>(null);
  const toolbar = useRef<View>(null);
  useLayoutEffect(() => {
    if (menu) return focusComposerMenu(panel.current, toolbar.current);
  }, [menu]);
  const close = () => open(undefined);
  useEffect(() => (menu ? watchComposerPage({ escape: close }) : undefined), [menu, open]);
  const usage =
    !p.privateMode &&
    !p.projectTask &&
    p.usage?.provider === model?.id &&
    p.usage &&
    Number.isFinite(p.usage.tokens) &&
    p.usage.tokens >= 0 &&
    Number.isFinite(p.usage.maxTokens) &&
    p.usage.maxTokens > 0
      ? p.usage
      : undefined;
  const percent = usage ? Math.round((100 * usage.tokens) / usage.maxTokens) + "%" : "";
  const details = usage
    ? "上次已完成问答 · " +
      usage.tokens.toLocaleString() +
      " / " +
      usage.maxTokens.toLocaleString() +
      " · 独立问答每条重算"
    : "已用量暂无数据 · 窗口上限 " + (model?.contextWindowMaxTokens?.toLocaleString() ?? "暂无数据");
  const patch = (value: ComposerOptions) => {
    const next = { ...choice, ...value };
    if (next.thinkingOptionId === undefined) delete next.thinkingOptionId;
    if (next.fastMode === undefined) delete next.fastMode;
    if (next.includeContext === undefined) delete next.includeContext;
    p.change(Object.keys(next).length ? next : undefined);
    close();
  };
  const row = (label: string, active: boolean, run: () => void, disabled = false) => (
    <ActionButton
      key={label}
      theme={theme}
      showLabel
      label={label}
      icon={active ? "Check" : undefined}
      active={active}
      option={menu === "thinking" || menu === "fast"}
      disabled={disabled}
      onPress={() => {
        close();
        run();
      }}
    />
  );
  const size = narrow ? 36 : 28;
  const item = (
    label: string,
    icon: string,
    run: () => void,
    value = "",
    disabled = false,
    key?: Menu,
    expand = false,
  ) => {
    const primary = icon === "ArrowUp";
    const color = primary
      ? "#fff"
      : key === "fast" && choice.fastMode
        ? "#eaa23a"
        : menu === key && key
          ? c.foreground
          : c.foregroundMuted;
    const current =
      key === "thinking" && efforts.length
        ? effort?.label ?? "模型默认"
        : key === "fast" && model?.fastModeSupported
          ? choice.fastMode === undefined ? "模型默认" : choice.fastMode ? "快速" : "正常"
          : undefined;
    const description = current ? "当前选择 · " + current : undefined;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={description}
        {...(Platform.OS === "web" && description ? { "aria-description": description } : {})}
        accessibilityState={{ disabled, expanded: key ? menu === key : undefined }}
        {...({ title: label } as object)}
        disabled={disabled}
        onPress={run}
        onHoverIn={() => (key === "context" ? setHover(true) : setHint(label))}
        onHoverOut={() => {
          setHover(false);
          setHint("");
        }}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          minWidth: narrow
            ? key === "model" && width >= 330
              ? 105
              : size
            : key === "model"
              ? 89
              : key === "thinking"
                ? 80
                : key === "permission"
                  ? 117
                  : size,
          height: size,
          paddingHorizontal: key === "context" ? 2 : value ? 5 : 0,
          gap: 4,
          borderRadius: primary ? size / 2 : 8,
          backgroundColor: primary
            ? "#20764f"
            : pressed || hovered || (key && menu === key)
              ? c.surface2
              : undefined,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        })}
      >
        {icon === "Circle" && usage ? (
          <View style={{ height: 12, width: 12, borderRadius: 6, borderWidth: 2, borderColor: c.surface2 }}>
            {Array.from(
              { length: Math.min(48, Math.round((48 * usage.tokens) / usage.maxTokens)) },
              (_, i) => (
                <View
                  key={i}
                  style={{
                    position: "absolute",
                    height: 2,
                    width: 1,
                    left: 3.5,
                    top: 3,
                    backgroundColor: color,
                    transform: [{ rotate: i * 7.5 + "deg" }, { translateY: -5 }],
                  }}
                />
              ),
            )}
          </View>
        ) : key === "model" && model ? (
          <ProviderIcon provider={model.provider} size={narrow ? 18 : 15} color={color} />
        ) : (
          <Icon
            name={icon}
            size={primary || (narrow && icon !== "Circle") ? 18 : icon === "Circle" ? 12 : 15}
            color={color}
          />
        )}
        {!!value && (
          <Text
            numberOfLines={1}
            style={{ color, fontSize: key === "context" ? 13 : 14, flexShrink: 1, fontWeight: "500" }}
          >
            {value}
          </Text>
        )}
        {expand && <Icon name="ChevronDown" size={12} color={color} />}
      </Pressable>
    );
  };
  const toggle = (key: Menu) => () => open(menu === key ? undefined : key);
  const unavailable = p.customizedDisabled ? "仅支持本机问答和本机新任务" : undefined;
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ gap: 4 }}>
      {(hover || hint) && !menu && (
        <View
          style={{
            position: "absolute",
            bottom: size + 6,
            right: 0,
            backgroundColor: c.surface1,
            padding: 6,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: c.border,
            zIndex: 5,
          }}
        >
          <Text style={{ color: c.foreground, fontSize: 12 }}>{hover ? details : hint}</Text>
        </View>
      )}
      {menu && (
        <View
          ref={panel}
          style={{
            alignSelf: menu === "context" ? "flex-end" : "flex-start",
            maxWidth: "100%",
            maxHeight: narrow ? 224 : 160,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: c.border,
            backgroundColor: c.surface1,
            padding: 4,
          }}
        >
          <ScrollView keyboardShouldPersistTaps="handled">
            {menu === "model" && (
              <>
                {p.models.map((m) => row(m.label, m.id === model?.id, () => p.select(m.id)))}
                {row("刷新模型列表", false, p.refresh)}
                {narrow && (
                  <>
                    {row(
                      "思考程度 · " + (effort?.label ?? "模型默认"),
                      false,
                      () => open("thinking"),
                      !!unavailable || !efforts.length,
                    )}
                    {row("项目权限 · " + (p.forbid ? "仅问答" : p.policy), false, () => open("permission"))}
                    {row(
                      "加速 · " +
                        (choice.fastMode === undefined ? "默认" : choice.fastMode ? "快速" : "正常"),
                      false,
                      () => open("fast"),
                      !!unavailable || !model?.fastModeSupported,
                    )}
                  </>
                )}
              </>
            )}
            {menu === "thinking" && (
              <>
                {row("模型默认", !choice.thinkingOptionId, () => patch({ thinkingOptionId: undefined }))}
                {efforts.map((e) =>
                  row(e.label, e.id === choice.thinkingOptionId, () =>
                    patch({ thinkingOptionId: e.id === model?.defaultThinkingOptionId ? undefined : e.id }),
                  ),
                )}
              </>
            )}
            {menu === "permission" && (
              <>
                <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
                  普通问答只读 · 项目命令适用以下权限
                </Text>
                {p.blockedReason && (
                  <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{p.blockedReason}</Text>
                )}
                {row("仅问答，禁止项目执行", p.forbid, () => p.permission(true))}
                {row(p.policy, false === p.forbid, () => p.permission(false), !!p.blockedReason)}
              </>
            )}
            {menu === "fast" && (
              <>
                {row("模型默认", choice.fastMode === undefined, () => patch({ fastMode: undefined }))}
                <Text style={{ color: c.foregroundMuted, fontSize: 12, padding: 4 }}>快速模式会增加用量</Text>
                {row("快速", choice.fastMode === true, () => patch({ fastMode: true }))}
                {row("正常", choice.fastMode === false, () => patch({ fastMode: false }))}
              </>
            )}
            {menu === "context" && (
              <>
                <Text style={{ color: c.foreground, fontSize: 13, padding: 6 }}>{details}</Text>
                {p.privateMode && (
                  <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
                    私密附件不带历史与记忆，固定关闭
                  </Text>
                )}
                {p.projectTask && (
                  <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>项目任务不使用问答历史和记忆</Text>
                )}
                {row(
                  "附带历史与记忆",
                  !p.privateMode && !p.projectTask && (choice.includeContext ?? true),
                  () => {
                    if (!p.privateMode && !p.projectTask)
                      patch({ includeContext: choice.includeContext === undefined ? false : undefined });
                  },
                  p.privateMode || p.projectTask || p.customizedDisabled,
                )}
                {Object.keys(choice).length > 0 &&
                  !p.privateMode &&
                  row("恢复问答默认设置", false, () => p.change(undefined))}
              </>
            )}
          </ScrollView>
        </View>
      )}
      <View ref={toolbar} style={{ flexDirection: "row", alignItems: "center", gap: narrow ? 0 : 4 }}>
        {item(
          p.canPick ? "添加本机问答附件" : "附件仅支持本机普通问答和桌面文件选择",
          "Plus",
          () => {
            close();
            p.attach();
          },
          "",
          p.locked || !p.canPick,
        )}
        <View style={{ flexShrink: 1, maxWidth: narrow ? "46%" : "26%" }}>
          {item(
            "选择模型（" + (model?.model ?? "未选择") + "）",
            "ChevronDown",
            toggle("model"),
            (model?.model ?? "选择模型") + (narrow && effort ? " " + effort.label : ""),
            false,
            "model",
            !narrow && !!model,
          )}
        </View>
        {!narrow && (
          <>
            {item(
              unavailable ?? (efforts.length ? "思考程度" : "模型未提供思考程度"),
              "Brain",
              toggle("thinking"),
              effort?.label ?? "默认",
              !!unavailable || !efforts.length,
              "thinking",
              true,
            )}
            {item(
              "项目权限",
              "Bot",
              toggle("permission"),
              p.forbid ? "只读" : p.policy.replace("项目 · ", ""),
              false,
              "permission",
              true,
            )}
            {item(
              unavailable ?? (model?.fastModeSupported ? "加速" : "模型未提供加速"),
              "Zap",
              toggle("fast"),
              "",
              !!unavailable || !model?.fastModeSupported,
              "fast",
            )}
          </>
        )}
        <View style={{ flex: 1 }} />
        {item("上下文窗口详情", "Circle", toggle("context"), percent, false, "context")}
        {item(
          p.supported ? "开始听写" : "使用系统键盘听写",
          "Mic",
          () => {
            close();
            p.mic();
          },
          "",
          p.locked,
        )}
        <View style={{ marginLeft: narrow ? 6 : 0 }}>
          {item(
            "发送",
            "ArrowUp",
            () => {
              close();
              p.send();
            },
            "",
            p.disabled,
          )}
        </View>
      </View>
    </View>
  );
}
