import { useComposer, useRpc } from "@getpaseo/plugin/client";
import { Combobox, type ComboboxItem } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo } from "react";
import {
  CORE_BOT_ROLE_KEY,
  CORE_BOT_SCOPE_KEY,
  listTargetsRpc,
  type TargetScope,
} from "../shared/contracts";

interface ScopeOption extends ComboboxItem {
  scope: TargetScope | null;
}

export function ScopeComposerItem() {
  const composer = useComposer();
  const listTargets = useRpc(listTargetsRpc);

  const isCoreBot = composer.agent.metadata[CORE_BOT_ROLE_KEY] === "main";
  const currentScope = (composer.agent.metadata[CORE_BOT_SCOPE_KEY] ?? null) as TargetScope | null;

  const currentValue = useMemo<ComboboxItem | null>(() => {
    if (!currentScope) return null;
    if (currentScope.projectName && currentScope.hostLabel) {
      return {
        id: `project:${currentScope.serverId ?? ""}:${currentScope.projectId ?? currentScope.projectName}`,
        label: `${currentScope.hostLabel} / ${currentScope.projectName}`,
      };
    }
    if (currentScope.hostLabel) {
      return {
        id: `host:${currentScope.serverId ?? currentScope.hostLabel}`,
        label: `主机：${currentScope.hostLabel}`,
      };
    }
    return null;
  }, [currentScope]);

  const search = useCallback(
    async ({ query }: { query: string }): Promise<readonly ScopeOption[]> => {
      const data = await listTargets({});
      const q = query.trim().toLowerCase();

      const items: ScopeOption[] = [
        {
          id: "auto",
          label: "自动识别（自然语言）",
          description: "不限定范围，由 Core Bot 根据对话自动路由目标主机和项目",
          scope: null,
        },
      ];

      for (const host of data.hosts) {
        const label = `主机：${host.label}${host.isLocal ? " (本机)" : ""}`;
        if (!q || label.toLowerCase().includes(q) || host.serverId.toLowerCase().includes(q)) {
          items.push({
            id: `host:${host.serverId}`,
            label,
            description: `限定在主机 ${host.label}（${host.status}）`,
            scope: {
              serverId: host.serverId,
              hostLabel: host.label,
            },
          });
        }
      }

      for (const proj of data.projects) {
        const label = `${proj.hostLabel} / ${proj.projectName}`;
        if (
          !q ||
          label.toLowerCase().includes(q) ||
          proj.rootPath.toLowerCase().includes(q)
        ) {
          items.push({
            id: `project:${proj.serverId}:${proj.projectId}`,
            label,
            description: proj.rootPath,
            scope: {
              serverId: proj.serverId,
              hostLabel: proj.hostLabel,
              projectId: proj.projectId,
              projectName: proj.projectName,
              projectPath: proj.rootPath,
            },
          });
        }
      }

      return items;
    },
    [listTargets],
  );

  if (!isCoreBot) {
    return null;
  }

  return (
    <Combobox<ScopeOption>
      title="目标主机/项目"
      icon="FolderGit2"
      value={currentValue}
      search={search}
      onSelect={async ({ item }) => {
        await composer.setMetadata({
          [CORE_BOT_SCOPE_KEY]: item.scope,
        });
      }}
    />
  );
}
