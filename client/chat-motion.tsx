import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Text, View } from "react-native";

const native = Platform.OS !== "web";

export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let active = true;
    const update = (value: boolean) => {
      if (active) setReduced(value);
    };
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", update);
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => update(false));
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

// One phase drives all three dots without re-rendering the transcript on each frame.
export function WorkingIndicator({
  theme,
  reduced,
  subject,
}: {
  theme: PluginTheme;
  reduced: boolean;
  subject?: string;
}) {
  const [phase] = useState(() => new Animated.Value(0));
  useEffect(() => {
    phase.setValue(0);
    if (reduced) return;
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: 1150,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver: native,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, reduced]);

  const c = theme.colors;
  return (
    <View
      testID="core-bot-working"
      accessible
      accessibilityLabel="Core Bot 正在处理"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignSelf: "flex-start",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 7,
        marginBottom: 3,
        borderRadius: 14,
        borderBottomLeftRadius: 4,
        backgroundColor: c.surface1,
      }}
    >
      <View style={{ flexDirection: "row", gap: 4, paddingTop: 2 }}>
        {[0, 1, 2].map((i) => {
          const peak = 0.21 + i * 0.15;
          const inputRange = [0, peak - 0.2, peak, peak + 0.2, 1];
          return (
            <Animated.View
              key={i}
              style={{
                width: 5,
                height: 5,
                borderRadius: 3,
                backgroundColor: c.foregroundMuted,
                opacity: reduced
                  ? 0.8
                  : phase.interpolate({ inputRange, outputRange: [0.4, 0.4, 1, 0.4, 0.4] }),
                transform: [
                  { translateY: phase.interpolate({ inputRange, outputRange: [0, 0, -3, 0, 0] }) },
                ],
              }}
            />
          );
        })}
      </View>
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12 }}
      >
        正在处理{subject ? " · " + subject : ""}
      </Text>
    </View>
  );
}

export function Arrival({
  children,
  animate,
  bot,
  reduced,
}: {
  children: React.ReactNode;
  animate: boolean;
  bot: boolean;
  reduced: boolean;
}) {
  const [enter] = useState(animate && !reduced);
  const [progress] = useState(() => new Animated.Value(enter ? 0 : 1));
  useEffect(() => {
    if (!enter) return;
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const timing = Animated.timing(progress, {
      toValue: 1,
      duration: bot ? 205 : 165,
      easing: Easing.out(Easing.cubic),
      isInteraction: false,
      useNativeDriver: native,
    });
    timing.start();
    return () => timing.stop();
  }, [enter, progress, reduced, bot]);
  if (!enter) return <>{children}</>;
  return (
    <Animated.View
      style={{
        opacity: progress,
        transform: [
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [bot ? 5 : 8, 0] }) },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}
