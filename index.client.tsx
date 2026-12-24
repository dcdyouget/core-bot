import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import {
  CORE_BOT_DECISION_TIMELINE_KIND,
  CORE_BOT_DECISION_TIMELINE_VERSION,
  DecisionTimelineDataSchema,
} from "./shared/contracts";
import { BotScreen } from "./client/bot-screen";
import { DecisionCard } from "./client/decision-card";
import { ScopeComposerItem } from "./client/scope-composer-item";
import { CoreBotSettingsScreen } from "./client/settings-screen";

function CoreBotSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Bot"
      label="Core Bot"
      active={currentScreen?.screenId === "core-bot"}
      onPress={() => openScreen({ screenId: "core-bot" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addScreen({
      id: "core-bot",
      title: "Core Bot",
      Component: BotScreen,
    }),
    client.addSidebarHeaderItem({
      id: "core-bot",
      title: "Core Bot",
      Component: CoreBotSidebarItem,
    }),
    client.addTimelineRenderer({
      kind: CORE_BOT_DECISION_TIMELINE_KIND,
      version: CORE_BOT_DECISION_TIMELINE_VERSION,
      schema: DecisionTimelineDataSchema,
      Component: DecisionCard,
    }),
    client.addComposerItem({
      id: "core-bot-scope",
      Component: ScopeComposerItem,
    }),
    client.addSettingsScreen({
      id: "core-bot-settings",
      title: "Core Bot",
      icon: "Bot",
      Component: CoreBotSettingsScreen,
    }),
    client.addCommandCenterItem({
      id: "open-core-bot",
      title: "打开 Core Bot",
      icon: "Bot",
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "core-bot" });
      },
    }),
  ];

  return () => {
    for (const stop of cleanups) {
      stop();
    }
  };
}
