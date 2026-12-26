import type { PluginTheme } from "@getpaseo/plugin";
import { useRef, useState } from "react";
import { Platform, View, type ViewStyle } from "react-native";
import { savePanelWidth } from "./web";

export function panelWidth(preferred: number, available: number) {
  return Math.round(Math.max(260, Math.min(preferred, available - 390, 600)));
}

export function Divider({
  host,
  width,
  available,
  theme,
  resize,
}: {
  host: string;
  width: number;
  available: number;
  theme: PluginTheme;
  resize: (width: number) => void;
}) {
  const drag = useRef({ pageX: 0, width, current: width });
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(false);
  const lastClick = useRef(0);
  const finish = () => {
    const now = Date.now();
    if (Math.abs(drag.current.current - drag.current.width) < 3) {
      if (now - lastClick.current < 350) {
        drag.current.current = 320;
        resize(320);
        lastClick.current = 0;
      } else lastClick.current = now;
    } else lastClick.current = 0;
    setDragging(false);
    savePanelWidth(host, drag.current.current);
  };
  const web =
    Platform.OS === "web"
      ? ({ cursor: "col-resize", touchAction: "none", userSelect: "none" } as unknown as ViewStyle)
      : {};
  return (
    <View
      testID="core-bot-divider"
      accessibilityRole="adjustable"
      accessibilityLabel="调整任务栏宽度"
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const next = panelWidth(width + (nativeEvent.actionName === "increment" ? 24 : -24), available);
        resize(next);
        savePanelWidth(host, next);
      }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        drag.current = { pageX: e.nativeEvent.pageX, width, current: width };
        setDragging(true);
      }}
      onResponderMove={(e) => {
        const next = panelWidth(
          drag.current.width + drag.current.pageX - e.nativeEvent.pageX,
          available,
        );
        drag.current.current = next;
        resize(next);
      }}
      onResponderRelease={finish}
      onResponderTerminate={finish}
      onResponderTerminationRequest={() => false}
      style={{ width: 12, marginHorizontal: -6, zIndex: 2, alignItems: "center", ...web }}
    >
      <View
        pointerEvents="none"
        style={{
          width: dragging || hover ? 2 : 1,
          flex: 1,
          backgroundColor: dragging || hover ? theme.colors.accent : theme.colors.border,
        }}
      />
    </View>
  );
}
