import fsp from "node:fs/promises";
import path from "node:path";
import type { PaseoAgent, PaseoApi } from "@getpaseo/client";
import {
  CORE_BOT_ROLE_KEY,
  CORE_BOT_SCOPE_KEY,
  type TargetScope,
} from "../shared/contracts";
import { BUILTIN_WORKER_PRESETS } from "../shared/presets";
import type { CoreBotSettingsValues } from "../shared/settings";
import type { CoreBotEventStore } from "./event-store";
import type { HostRegistry } from "./host-registry";

const CORE_BOT_ROLE_LABEL = "core-bot.role";

export interface BotSessionState {
  agentId: string | null;
  workspaceId: string | null;
  provider: string | null;
  status: string | null;
  initError: string | null;
}

export class BotSessionManager {
  private readonly paseo: PaseoApi;
  private readonly hostRegistry: HostRegistry;
  private readonly eventStore: CoreBotEventStore;
  private state: BotSessionState = {
    agentId: null,
    workspaceId: null,
    provider: null,
    status: null,
    initError: null,
  };
  private ensureInFlight: Promise<BotSessionState> | null = null;

  constructor(options: {
    paseo: PaseoApi;
    hostRegistry: HostRegistry;
    eventStore: CoreBotEventStore;
  }) {
    this.paseo = options.paseo;
    this.hostRegistry = options.hostRegistry;
    this.eventStore = options.eventStore;
  }

  getState(): BotSessionState {
    return this.state;
  }

  updateLiveAgent(agent: Pick<PaseoAgent, "id" | "workspaceId" | "provider" | "status">): void {
    if (this.state.agentId === agent.id) {
      this.state = {
        ...this.state,
        workspaceId: agent.workspaceId ?? this.state.workspaceId,
        provider: agent.provider,
        status: agent.status,
      };
    }
  }

  async ensureBotWorkspaceDir(): Promise<string> {
    const dir = this.eventStore.getBotWorkspacePath();
    await fsp.mkdir(dir, { recursive: true });
    const readmePath = path.join(dir, "README.md");
    try {
      await fsp.access(readmePath);
    } catch {
      await fsp
        .writeFile(
          readmePath,
          [
            "# Core Bot Workspace",
            "",
            "This dedicated directory hosts your local Core Bot orchestrator session in Paseo.",
            "Core Bot delegates actual code work to project workspaces across your connected hosts.",
            "",
          ].join("\n"),
          "utf8",
        )
        .catch(() => {});
    }
    return dir;
  }

  async ensureMainSession(
    settings: CoreBotSettingsValues,
    options?: { forceNew?: boolean; overrideProvider?: string },
  ): Promise<BotSessionState> {
    if (this.ensureInFlight && !options?.forceNew) {
      return this.ensureInFlight;
    }

    const work = this.ensureMainSessionInternal(settings, options).finally(() => {
      this.ensureInFlight = null;
    });
    if (!options?.forceNew) {
      this.ensureInFlight = work;
    }
    return work;
  }

  private async ensureMainSessionInternal(
    settings: CoreBotSettingsValues,
    options?: { forceNew?: boolean; overrideProvider?: string },
  ): Promise<BotSessionState> {
    try {
      const botDir = await this.ensureBotWorkspaceDir();

      // 1. Reuse existing live Core Bot agent unless forceNew is requested
      if (!options?.forceNew) {
        const existing = await this.findExistingBotAgent(botDir);
        if (existing) {
          this.state = {
            agentId: existing.id,
            workspaceId: existing.workspaceId ?? null,
            provider: existing.provider,
            status: existing.status,
            initError: null,
          };
          return this.state;
        }
      }

      // 2. Pick a ready provider/model on this local host
      const providerSpec = await this.pickBotProvider(
        options?.overrideProvider || settings.defaultBotProvider,
      );
      if (!providerSpec) {
        this.state = {
          agentId: null,
          workspaceId: null,
          provider: null,
          status: null,
          initError:
            "未检测到可用的本机 Agent Provider（如 Codex / Antigravity / Claude）。请先在 Paseo 设置中启用并登录至少一个 Provider。",
        };
        return this.state;
      }

      // 3. Open or create dedicated Core Bot workspace on this host
      const workspace = await this.openOrCreateBotWorkspace(botDir);

      // 4. Create the persistent main Core Bot agent
      const agentHandle = await workspace.agents.create({
        config: {
          provider: providerSpec,
        },
        title: "Core Bot",
        labels: {
          [CORE_BOT_ROLE_LABEL]: "main",
        },
        metadata: {
          [CORE_BOT_ROLE_KEY]: "main",
        },
      });

      const refreshed = await agentHandle.refresh().catch(() => null);
      this.state = {
        agentId: agentHandle.id,
        workspaceId: workspace.id,
        provider: refreshed?.agent.provider ?? providerSpec,
        status: refreshed?.agent.status ?? agentHandle.status ?? "idle",
        initError: null,
      };
      return this.state;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[core-bot] failed to ensure main bot session:", err);
      this.state = {
        ...this.state,
        initError: `初始化 Core Bot 会话失败：${message}`,
      };
      return this.state;
    }
  }

  private async findExistingBotAgent(botDir: string): Promise<PaseoAgent | null> {
    if (this.state.agentId) {
      try {
        const res = await this.paseo.agents.ref(this.state.agentId).refresh();
        if (res?.agent && !res.agent.archivedAt) {
          return res.agent;
        }
      } catch {
        // Fall through to list search
      }
    }

    try {
      const listed = await this.paseo.agents.list({
        filter: { cwd: botDir },
        page: { limit: 50 },
      });
      const matches = (listed.entries ?? [])
        .map((entry) => entry.agent)
        .filter(
          (agent) =>
            !agent.archivedAt &&
            (agent.metadata?.[CORE_BOT_ROLE_KEY] === "main" ||
              agent.labels?.[CORE_BOT_ROLE_LABEL] === "main"),
        )
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
      return matches[0] ?? null;
    } catch (err) {
      console.error("[core-bot] failed to search existing bot agent:", err);
      return null;
    }
  }

  private async openOrCreateBotWorkspace(botDir: string) {
    try {
      const listed = await this.paseo.workspaces.list({
        filter: { cwd: botDir },
        page: { limit: 10 },
      });
      const existing = (listed.entries ?? []).find(
        (w) => w.workspaceDirectory === botDir || w.projectRootPath === botDir,
      );
      if (existing) {
        return this.paseo.workspaces.ref(existing.id);
      }
    } catch {
      // ignore and create/open
    }

    try {
      return await this.paseo.workspaces.open(botDir);
    } catch {
      return await this.paseo.workspaces.create({
        source: { kind: "directory", path: botDir },
        title: "Core Bot",
      });
    }
  }

  private async pickBotProvider(preferred?: string): Promise<string | null> {
    const trimmed = preferred?.trim();
    if (trimmed) return trimmed;
    const providers = await this.hostRegistry.getProvidersForHost(this.hostRegistry.getSelf().serverId);
    if (providers.length === 0) return null;
    return providers[0].id;
  }

  isMainBotMetadata(
    metadata?: Readonly<Record<string, unknown>> | null,
    labels?: Readonly<Record<string, string>> | null,
  ): boolean {
    return (
      metadata?.[CORE_BOT_ROLE_KEY] === "main" || labels?.[CORE_BOT_ROLE_LABEL] === "main"
    );
  }

  buildSystemPrompt(
    settings: CoreBotSettingsValues,
    metadata?: Readonly<Record<string, unknown>> | null,
  ): string {
    const self = this.hostRegistry.getSelf();
    const hosts = this.hostRegistry.getHosts();
    const projects = this.hostRegistry.getProjects();
    const profiles = this.hostRegistry.getAgentProfiles();
    const projection = this.eventStore.getProjection();

    const activeScope = metadata?.[CORE_BOT_SCOPE_KEY] as TargetScope | undefined;

    const hostLines = hosts.map(
      (h) => `- ${h.label} (serverId: ${h.serverId}${h.isLocal ? ", 当前本机" : ""}, 状态: ${h.status})`,
    );

    const projectLines =
      projects.length > 0
        ? projects.map(
            (p) =>
              `- [${p.hostLabel}] ${p.projectName} (projectId: ${p.projectId}, serverId: ${p.serverId}, path: ${p.rootPath})`,
          )
        : ["- （当前暂未发现已注册的 Paseo 项目，用户可直接提供主机与目录路径）"];

    const presetLines = BUILTIN_WORKER_PRESETS.map(
      (p) => `- ${p.id} (${p.name}): ${p.description}`,
    );

    const profileLines =
      profiles.length > 0
        ? profiles.map(
            (p) =>
              `- ${p.id} (${p.name}, ${p.provider}${p.model ? `/${p.model}` : ""})${p.notes ? `: ${p.notes.slice(0, 80)}` : ""}`,
          )
        : ["- （用户未配置自定义 Paseo Profiles，直接使用内置预设即可）"];

    const activeTasks = projection.tasks
      .filter((t) => t.status === "running" || t.status === "waiting_decision" || t.status === "queued")
      .slice(0, 12);
    const taskLines =
      activeTasks.length > 0
        ? activeTasks.map((t) => {
            const doneSteps = t.steps.filter((s) => s.status === "completed").length;
            return `- [${t.status}] ${t.title} (taskId: ${t.id}, 目标: ${t.targetHostLabel}/${t.projectName}, worker: ${t.workerAgentId ?? "未启动"}, 步骤: ${doneSteps}/${t.steps.length})`;
          })
        : ["- （当前无进行中任务）"];

    const pendingDecisions = projection.decisions.filter((d) => d.status === "pending").slice(0, 8);
    const decisionLines =
      pendingDecisions.length > 0
        ? pendingDecisions.map(
            (d) =>
              `- [待决策] ${d.title} (decisionId: ${d.id}, 目标: ${d.targetHostLabel}/${d.projectName}, worker: ${d.workerAgentId})`,
          )
        : ["- （当前无待决策项）"];

    const memoryLines =
      projection.memories.length > 0
        ? projection.memories
            .slice(0, 12)
            .map(
              (m) =>
                `- [${m.scope === "project" && m.projectName ? m.projectName : "全局"}] ${m.content}`,
            )
        : [];

    const digestLines =
      projection.digests.length > 0
        ? projection.digests
            .slice(0, 6)
            .map((d) => `- [${d.hostLabel} ${d.createdAt.slice(0, 16)}] ${d.summary}`)
        : [];

    const scopeNotice =
      activeScope && (activeScope.serverId || activeScope.projectName || activeScope.projectId)
        ? `\n### 用户当前在发送框选定的默认目标范围\n- host: ${activeScope.hostLabel ?? activeScope.serverId ?? "未指定"}\n- project: ${activeScope.projectName ?? activeScope.projectId ?? "未指定"}\n- path: ${activeScope.projectPath ?? "未指定"}\n（若用户在消息中未明确提到其他项目，优先将任务路由到此目标。）\n`
        : "";

    return [
      `你是 **Core Bot**，运行在 Paseo 上的跨主机个人研发总控助理（Super-Agent Router）。当前运行主机：${self.label} (${self.serverId})。`,
      "",
      "## 核心职责与工作原则（Router + Workers 模式）",
      "1. **绝不在当前 Core Bot 工作目录里直接改业务代码**。涉及任何项目的代码排查、Bug 修复、需求开发或 Review，必须通过 `corebot_dispatch_worker` 派发到目标主机和目标项目的隔离 Worker Session 去执行。",
      "2. **自然语言路由**：优先根据用户提到的项目名/主机名（或用户发送框选定的目标范围）用 `corebot_list_targets` / `corebot_dispatch_worker` 精准定位目标。若存在同名项目歧义，简短确认后再派发。",
      "3. **工作区策略**：当前默认工作区模式为 `" +
        settings.workspaceMode +
        "`（`directory` 表示直接在项目目录操作，`worktree` 表示新建 git worktree），除非用户明确要求，否则遵循此默认设置。",
      "4. **明确的任务契约（Mandate）与步骤**：派发任务时给出清晰的标题、Mandate 约束和 2-5 个初始执行步骤；Worker 完成后默认**只汇报改动和验证结果，不自动 push/merge**，等待用户 Review 后决定下一步。",
      "5. **最小化人类注意力消耗**：多个任务异步并发执行；当收到 Worker 汇报时，帮用户提炼核心结论、改动点或卡点；当需要用户做产品/技术决策或选择方案时，调用 `corebot_post_decision` 向对话流发出非阻塞交互式决策卡片（不会卡住你继续回复其他消息）。",
      "6. **跨机记忆延续**：遇到用户的重要偏好、项目规范或阶段性结论时，使用 `corebot_save_memory` / `corebot_save_digest` 沉淀到多机同步事件日志中。",
      scopeNotice,
      "## 当前可用主机",
      ...hostLines,
      "",
      "## 当前可调度项目",
      ...projectLines,
      "",
      "## 内置 Worker 预设（Presets）",
      ...presetLines,
      "",
      "## Paseo 已配置 Profiles（可优先选用）",
      ...profileLines,
      "",
      "## 当前追踪中的活跃任务",
      ...taskLines,
      "",
      "## 当前待用户决策/审批项",
      ...decisionLines,
      ...(memoryLines.length > 0 ? ["", "## 同步记忆（跨主机共享）", ...memoryLines] : []),
      ...(digestLines.length > 0 ? ["", "## 近期跨主机对话摘要", ...digestLines] : []),
    ].join("\n");
  }
}
