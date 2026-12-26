import path from "node:path";
import { composerCapabilities, supportsFast } from "./composer-options";
import { sameProjectPath } from "../shared/project-binding";
export { sameProjectPath };
import type { HostDirectory, PaseoApi } from "./paseo-types";
import type { FullAgentProfile } from "./model-selector";
import type {
  AgentProfileSummary,
  HostInfo,
  HostCoverage,
  HostProject,
  ProviderOption,
  TargetScope,
} from "../shared/contracts";

export type TargetResolution =
  | { kind: "matched"; project: HostProject; confidence: "exact" | "fuzzy" }
  | { kind: "ambiguous"; candidates: HostProject[] }
  | { kind: "not_found"; available: HostProject[] };

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

export class HostRegistry {
  private readonly localPaseo: PaseoApi;
  private releaseObservers?: (serverId: string) => Promise<void>;
  beforeDisconnect(handler: (serverId: string) => Promise<void>) {
    this.releaseObservers = handler;
  }
  currentConnection(serverId: string, api: PaseoApi) {
    return (
      !this.disposed &&
      (this.getSelf().serverId === serverId
        ? this.localPaseo === api
        : this.resolvedRemoteClients.get(serverId) === api)
    );
  }
  private directory: HostDirectory | null = null;
  private remoteClients = new Map<string, Promise<PaseoApi>>();
  private resolvedRemoteClients = new Map<string, PaseoApi>();
  private readonly remoteProjectSubscriptions = new Map<string, () => void>();
  private projects: HostProject[] = [];
  private directoryFailed = false;
  private readonly failedProjects = new Set<string>();
  private refreshQueue = Promise.resolve();
  private localQueue = Promise.resolve();
  private lookup?: Promise<void>;
  private projectUpdateQueued = false;
  private disposed = false;
  private availableProviders: ProviderOption[] = [];
  private agentProfiles: AgentProfileSummary[] = [];
  private fullProfiles: FullAgentProfile[] = [];
  private orchestrationEnabled = false;
  private hostSubscription: { release(): Promise<void> } | null = null;
  private listeners = new Set<(changed: ReadonlySet<string>) => void>();

  constructor(localPaseo: PaseoApi) {
    this.localPaseo = localPaseo;
  }

  onChange(listener: (changed: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(changed: ReadonlySet<string>): void {
    for (const listener of this.listeners) {
      try {
        listener(changed);
      } catch (err) {
        console.error("[core-bot] host registry listener failed:", err);
      }
    }
  }

  async init(): Promise<void> {
    // hosts.list reads this daemon's saved directory. No remote API call
    // belongs on the path that opens a local chat or its memory journal.
    await this.readDirectory();
    await Promise.all([
      this.refreshLocalProjects(),
      this.refreshProvidersForHost(this.getSelf().serverId),
      this.refreshProfiles(),
    ]);
    if (this.getHosts().some((h) => !h.isLocal && h.status === "online")) {
      void this.refreshTargets().catch(() => {});
    }
    try {
      const sub = this.localPaseo.hosts.observe();
      this.hostSubscription = sub;
      sub.subscribe({
        snapshot: (snapshot) => this.observeDirectory(snapshot),
        update: (message) => {
          if (message.type === "hosts.changed") this.observeDirectory(message.payload.directory);
        },
      });
    } catch (err) {
      console.error("[core-bot] failed to observe hosts:", err);
    }
  }

  private observeDirectory(directory: HostDirectory) {
    void this.enqueue(async () => {
      // Retry timestamps are not topology changes. Do not tear down healthy
      // remote sessions because an unrelated offline host is retrying.
      const signature = (d: HostDirectory | null) =>
        JSON.stringify([
          d?.self,
          d?.hosts.map((h) => [
            h.registrationId,
            h.serverId,
            h.label,
            h.status,
            h.connectedAt,
            h.metadata?.os,
          ]),
        ]);
      if (!this.directoryFailed && signature(directory) === signature(this.directory)) return;
      const changed = this.replaceDirectory(directory);
      await this.collectProjects();
      this.emitChange(changed);
    }).catch((err) => console.warn("[core-bot] updating connected hosts", err));
  }

  private replaceDirectory(next: HostDirectory) {
    const previous = this.directory;
    this.directory = next;
    this.directoryFailed = false;
    const changed = new Set<string>();
    for (const id of this.remoteClients.keys()) {
      const old = previous?.hosts.find((h) => h.serverId === id);
      const host = next.hosts.find((h) => h.serverId === id);
      if (!host || host.status !== "online" || host.connectedAt !== old?.connectedAt) {
        changed.add(id);
        void this.evictClient(id);
      }
    }
    for (const host of next.hosts) {
      if (
        host.serverId &&
        host.status === "online" &&
        !previous?.hosts.some((h) => h.serverId === host.serverId && h.status === "online")
      )
        changed.add(host.serverId);
    }
    return changed;
  }

  private enqueue(work: () => Promise<void>) {
    const next = this.refreshQueue.then(() => (this.disposed ? undefined : work()));
    this.refreshQueue = next.catch(() => {});
    return next;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.hostSubscription) {
      await this.hostSubscription.release().catch(() => {});
      this.hostSubscription = null;
    }
    for (const unsubscribe of this.remoteProjectSubscriptions.values()) unsubscribe();
    this.remoteProjectSubscriptions.clear();
    const clients = Array.from(this.resolvedRemoteClients.values());
    this.resolvedRemoteClients.clear();
    this.remoteClients.clear();
    await Promise.all(clients.map((client) => client.dispose().catch(() => {})));
    this.listeners.clear();
  }

  getSelf(): { serverId: string; label: string } {
    return this.directory?.self ?? { serverId: "local", label: "Local Host" };
  }

  getHosts(): HostInfo[] {
    const self = this.getSelf();
    const list: HostInfo[] = [
      {
        serverId: self.serverId,
        label: self.label,
        isLocal: true,
        status: "online",
      },
    ];
    for (const host of this.directory?.hosts ?? []) {
      if (!host.serverId || host.serverId === self.serverId) continue;
      list.push({
        serverId: host.serverId,
        label: host.label || host.targetDescription || host.serverId,
        isLocal: false,
        status: this.directoryFailed ? "error" : host.status,
        platform: host.metadata?.os || undefined,
      });
    }
    return list;
  }

  getCoverage(): HostCoverage {
    const searched: string[] = [];
    const unavailable: HostCoverage["unavailable"] = [];
    for (const host of this.getHosts()) {
      if (host.status !== "online" || this.failedProjects.has(host.serverId)) {
        const reason = {
          online: "项目读取失败",
          connecting: "连接中",
          offline: "离线",
          disabled: "已停用",
          error: "连接异常",
        }[host.status];
        unavailable.push({ label: host.label, serverId: host.serverId, reason });
      } else searched.push(host.label);
    }
    for (const host of this.directory?.hosts ?? []) {
      if (host.serverId) continue;
      const reason = {
        online: "等待首次连接",
        connecting: "连接中",
        offline: "离线",
        disabled: "已停用",
        error: "连接异常",
      }[host.status];
      unavailable.push({ label: host.label || host.targetDescription, reason });
    }
    const note = this.directoryFailed ? "主机目录刷新失败，当前查询范围为本机。" : undefined;
    return { searched, unavailable, note };
  }

  getHostLabel(serverId: string): string {
    const found = this.getHosts().find((h) => h.serverId === serverId);
    return found?.label ?? serverId;
  }

  getProjects(): HostProject[] {
    return this.projects;
  }

  getAvailableProviders(): ProviderOption[] {
    return this.availableProviders;
  }

  getAgentProfiles(): AgentProfileSummary[] {
    return this.agentProfiles;
  }

  getFullProfiles(): FullAgentProfile[] {
    return this.fullProfiles;
  }

  isOrchestrationEnabled(): boolean {
    return this.orchestrationEnabled;
  }

  async getClient(serverId?: string): Promise<PaseoApi> {
    const self = this.getSelf();
    if (!serverId || serverId === self.serverId) {
      return this.localPaseo;
    }

    const existing = this.remoteClients.get(serverId);
    if (existing) {
      return existing;
    }

    const pending = this.localPaseo.hosts
      .client(serverId)
      .then((client) => {
        if (this.disposed || this.remoteClients.get(serverId) !== pending) {
          void client.dispose().catch(() => {});
          throw new Error("主机连接已变更，请重试");
        }
        this.resolvedRemoteClients.set(serverId, client);
        // Observe only the linked daemon's project directory. A project added on
        // Windows while the panel is open should not require a reconnect.
        try {
          const unsubscribe = client.projects.subscribe?.(() => {
            if (
              this.disposed ||
              this.resolvedRemoteClients.get(serverId) !== client ||
              this.projectUpdateQueued
            )
              return;
            // An event arriving during a list must be read *after* that list.
            this.projectUpdateQueued = true;
            void this.enqueue(async () => {
              this.projectUpdateQueued = false;
              await this.collectProjects();
              this.emitChange(new Set());
            }).catch((err) => console.warn("[core-bot] remote projects", err));
          });
          if (unsubscribe) this.remoteProjectSubscriptions.set(serverId, unsubscribe);
        } catch (err) {
          console.warn("[core-bot] remote project subscription unavailable", err);
        }
        return client;
      })
      .catch((err) => {
        if (this.remoteClients.get(serverId) === pending) this.remoteClients.delete(serverId);
        throw err;
      });

    this.remoteClients.set(serverId, pending);
    return pending;
  }

  async evictClient(serverId: string): Promise<void> {
    this.remoteClients.delete(serverId);
    this.remoteProjectSubscriptions.get(serverId)?.();
    this.remoteProjectSubscriptions.delete(serverId);
    const resolved = this.resolvedRemoteClients.get(serverId);
    if (resolved) {
      this.resolvedRemoteClients.delete(serverId);
      await this.releaseObservers?.(serverId);
      await resolved.dispose().catch((err) => console.warn("[core-bot] disconnect", serverId, err));
    }
  }

  async refreshAll(): Promise<void> {
    await this.refreshTargets();
    await Promise.all([this.refreshProvidersForHost(this.getSelf().serverId), this.refreshProfiles()]);
  }

  private async readDirectory() {
    try {
      return this.replaceDirectory(await this.localPaseo.hosts.list());
    } catch (err) {
      this.directoryFailed = true;
      console.warn("[core-bot] failed to list hosts:", err);
      return new Set<string>();
    }
  }

  // Explicit cross-host searches and ambiguous dispatches need a fresh directory.
  refreshTargets() {
    if (this.lookup) return this.lookup;
    this.lookup = this.enqueue(async () => {
      const changed = await this.readDirectory();
      await this.collectProjects();
      this.emitChange(changed);
    }).finally(() => {
      this.lookup = undefined;
    });
    return this.lookup;
  }

  refreshProjects() {
    return this.enqueue(() => this.collectProjects());
  }

  private async projectsOn(host: HostInfo): Promise<HostProject[]> {
    const collectedProjects: HostProject[] = [];
    const api = await this.getClient(host.serverId);
    const res = await api.projects.list();
    for (const proj of res.projects ?? []) {
      // Never offer the orchestrator's private working directory as a code target.
      const root = proj.projectRootPath.replaceAll("\\", "/");
      if (!proj.projectId || !root || /\/\.paseo\/core-bot\/(core bot workspace|workspace)\/?$/i.test(root))
        continue;
      collectedProjects.push({
        serverId: host.serverId,
        hostLabel: host.label,
        isLocal: host.isLocal,
        projectId: proj.projectId,
        projectName: proj.projectCustomName || proj.projectDisplayName,
        rootPath: proj.projectRootPath,
        kind: proj.projectKind,
      });
    }

    return collectedProjects.sort((a, b) => a.projectName.localeCompare(b.projectName));
  }

  // Keep local validation independent of slow links and late remote responses.
  refreshLocalProjects() {
    const next = this.localQueue.then(async () => {
      if (this.disposed) return;
      const host = this.getHosts()[0];
      let projects: HostProject[] = [];
      try {
        projects = await this.projectsOn(host);
        this.failedProjects.delete(host.serverId);
      } catch (err) {
        this.failedProjects.add(host.serverId);
        console.warn("[core-bot] local project list unavailable", err);
      }
      this.projects = [...projects, ...this.projects.filter((p) => !p.isLocal)];
    });
    this.localQueue = next.catch(() => {});
    return next;
  }

  private async collectProjects() {
    const remote = this.getHosts().filter((h) => !h.isLocal && h.status === "online");
    const [groups] = await Promise.all([
      Promise.all(
        remote.map(async (host) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const result = await Promise.race([
              this.projectsOn(host),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(Error("remote project timeout")), 2500);
              }),
            ]);
            this.failedProjects.delete(host.serverId);
            return result;
          } catch {
            this.failedProjects.add(host.serverId);
            void this.evictClient(host.serverId);
            return [];
          } finally {
            clearTimeout(timer);
          }
        }),
      ),
      this.refreshLocalProjects(),
    ]);
    const projects = groups.flat().sort((a, b) => a.hostLabel.localeCompare(b.hostLabel));
    this.projects = [...this.projects.filter((p) => p.isLocal), ...projects];
  }

  async getProvidersForHost(serverId?: string): Promise<ProviderOption[]> {
    const targetId = serverId || this.getSelf().serverId;
    if (targetId === this.getSelf().serverId && this.availableProviders.length > 0) {
      return this.availableProviders;
    }
    return this.fetchProvidersForHost(targetId);
  }

  private async refreshProvidersForHost(serverId: string): Promise<void> {
    const list = await this.fetchProvidersForHost(serverId);
    this.availableProviders = list;
    // Speed is optional. Do not put a slow draft capability lookup on the
    // critical path of startup, messaging, or an unrelated Worker launch.
    const models = list.filter((p) => p.provider === "codex" && p.model);
    if (!models.length || !this.localPaseo.providers?.listControls) return;
    let cursor = 0;
    const probe = async () => {
      while (!this.disposed && this.availableProviders === list && cursor < models.length) {
        const model = models[cursor++];
        const supported = await supportsFast(this.localPaseo, model.id);
        if (this.disposed || this.availableProviders !== list) return;
        model.fastModeSupported = supported;
      }
    };
    void Promise.all(Array.from({ length: Math.min(3, models.length) }, probe)).then(() => {
      if (!this.disposed && this.availableProviders === list) this.emitChange(new Set());
    });
  }

  async fetchProvidersForHost(serverId: string, strict = false): Promise<ProviderOption[]> {
    try {
      const api = await this.getClient(serverId);
      if (!api.providers?.snapshot) return [];
      const snap = await api.providers.snapshot();
      const options: ProviderOption[] = [];
      for (const entry of snap.entries ?? []) {
        if (!entry.enabled || entry.status === "unavailable" || entry.status === "error") continue;
        const models = (entry.models ?? []).filter((m) => m.isSelectable !== false);
        if (models.length === 0) {
          if (entry.models?.length) continue;
          options.push({
            id: entry.provider,
            provider: entry.provider,
            model: "",
            label: entry.label || entry.provider,
          });
          continue;
        }
        // Prefer default model first
        const sortedModels = [...models].sort((a, b) => {
          if (a.isDefault && !b.isDefault) return -1;
          if (!a.isDefault && b.isDefault) return 1;
          return 0;
        });
        for (const model of sortedModels) {
          options.push({
            id: `${entry.provider}/${model.id}`,
            provider: entry.provider,
            model: model.id,
            isDefault: model.isDefault,
            label: `${entry.label || entry.provider} · ${model.label || model.id}`,
            ...composerCapabilities(model),
          });
        }
      }
      return options;
    } catch (err) {
      if (strict) throw new Error(`目标模型目录查询异常 ${serverId}`);
      console.error(`[core-bot] failed to fetch providers for ${serverId}:`, err);
      return [];
    }
  }

  private async refreshProfiles(): Promise<void> {
    try {
      const res = await this.localPaseo.config.get();
      const cfg = res.config as {
        mcp?: { enabled?: boolean; injectIntoAgents?: boolean };
        tools?: { enabled?: boolean; groups?: { orchestration?: boolean } };
        daemon?: {
          agentProfiles?: Array<Record<string, unknown>>;
          tools?: { enabled?: boolean; groups?: { orchestration?: boolean } };
          toolGroups?: { orchestration?: boolean };
          orchestration?: boolean;
        };
        toolGroups?: { orchestration?: boolean };
        orchestration?: boolean;
      };
      const rawProfiles =
        (cfg as { agentProfiles?: Record<string, unknown>[] }).agentProfiles ??
        cfg?.daemon?.agentProfiles ??
        [];
      const toolsCfg = cfg?.tools ?? cfg?.daemon?.tools;
      const mcpInject = cfg?.mcp?.injectIntoAgents !== false && cfg?.mcp?.enabled !== false;
      const explicitOrch =
        toolsCfg?.groups?.orchestration ??
        cfg?.daemon?.toolGroups?.orchestration ??
        cfg?.toolGroups?.orchestration ??
        cfg?.daemon?.orchestration ??
        cfg?.orchestration;
      if (toolsCfg && typeof toolsCfg.enabled === "boolean") {
        this.orchestrationEnabled = mcpInject && toolsCfg.enabled && explicitOrch !== false;
      } else if (typeof explicitOrch === "boolean") {
        this.orchestrationEnabled = mcpInject && explicitOrch;
      } else if (cfg?.mcp) {
        this.orchestrationEnabled = mcpInject;
      }
      this.fullProfiles = rawProfiles.filter(
        (p): p is FullAgentProfile => typeof p.id === "string" && typeof p.provider === "string",
      );
      this.agentProfiles = this.fullProfiles.map((p) => ({
        id: String(p.id),
        name: typeof p.name === "string" ? p.name : String(p.id),
        provider: String(p.provider),
        model: typeof p.model === "string" ? p.model : undefined,
        notes: typeof p.notes === "string" ? p.notes : undefined,
      }));
    } catch {
      // Older or restricted daemons may not expose config.get
    }
  }

  async profilesFor(serverId: string) {
    const api = await this.getClient(serverId);
    const cfg = (
      await api.config.get().catch(() => {
        throw new Error("目标 Profile 目录查询异常");
      })
    ).config as { agentProfiles?: FullAgentProfile[]; daemon?: { agentProfiles?: FullAgentProfile[] } };
    return (cfg.agentProfiles ?? cfg.daemon?.agentProfiles ?? []).filter(
      (p) => typeof p?.id === "string" && typeof p.provider === "string",
    );
  }

  async getFullProfileById(profileId: string, serverId = this.getSelf().serverId) {
    const profiles = await this.profilesFor(serverId);
    const exact = profiles.find((p) => p.id === profileId);
    const names = profiles.filter((p) => p.name && normalizeText(p.name) === normalizeText(profileId));
    if (exact) return exact;
    if (names.length === 1) return names[0];
    throw new Error(
      `目标主机 Profile ${profileId} ${names.length ? "重名，请使用 ID" : "不存在"}。可选 ${profiles.map((p) => p.id).join(", ") || "无"}`,
    );
  }

  resolveTarget(input: {
    hostQuery?: string;
    projectId?: string;
    projectQuery?: string;
    pathQuery?: string;
    scopeHint?: TargetScope | null;
  }): TargetResolution {
    let pool = [...this.projects];
    if (pool.length === 0) {
      return { kind: "not_found", available: [] };
    }

    const scope = input.scopeHint;
    const hostFilter = input.hostQuery?.trim() || scope?.serverId || scope?.hostLabel;
    if (hostFilter) {
      const normHost = normalizeText(hostFilter);
      if (!normHost) return { kind: "not_found", available: [] };
      if (
        this.directory?.hosts.some(
          (h) => !h.serverId && normalizeText(h.label || h.targetDescription) === normHost,
        )
      )
        return { kind: "not_found", available: [] };
      const hosts = this.getHosts();
      // Resolve the host against the directory, not just hosts with projects.
      // A named but offline destination must not fall through to a lookalike.
      const byId = hosts.filter((h) => h.serverId === hostFilter);
      const named = hosts.filter(
        (h) => normalizeText(h.label) === normHost || (normHost === "local" && h.isLocal),
      );
      const os = normHost === "win" ? "windows" : normHost;
      const platform = hosts.filter((h) => h.platform && normalizeText(h.platform) === os);
      const selected = byId.length
        ? byId
        : named.length
          ? named
          : platform.length
            ? platform
            : hosts.filter((h) => normalizeText(h.label).includes(normHost));
      pool = pool.filter((p) => selected.some((h) => h.serverId === p.serverId && h.status === "online"));
      if (!pool.length) return { kind: "not_found", available: [] };
    }

    // A selection is a default for this one incoming message, never a sticky path override.
    const explicitPath = input.pathQuery?.trim();
    const explicitProject = input.projectQuery?.trim();
    const useScope = !explicitProject && !explicitPath && !input.hostQuery;
    const id = input.projectId?.trim() || (useScope ? scope?.projectId : undefined);
    const available = pool;
    if (id) pool = pool.filter((p) => p.projectId === id);
    if (explicitPath) pool = pool.filter((p) => sameProjectPath(p.rootPath, explicitPath));
    if (!pool.length) return { kind: "not_found", available };

    const query = explicitProject || (!id && useScope ? scope?.projectName : undefined);
    let confidence: "exact" | "fuzzy" = "exact";
    if (query) {
      const normalized = normalizeText(query);
      if (!normalized) return { kind: "not_found", available };
      const names = (p: HostProject) => [
        normalizeText(p.projectName),
        normalizeText(path.posix.basename(p.rootPath.replaceAll("\\", "/"))),
      ];
      const exact = pool.filter((p) => p.projectId === query || names(p).includes(normalized));
      if (exact.length) pool = exact;
      else {
        // Match "E CONTROL" to "econtrol-v1.34.0", never a parent directory
        // or an unrelated short project name embedded in the request.
        confidence = "fuzzy";
        pool = pool.filter((p) => names(p).some((name) => name.includes(normalized)));
      }
    } else if (!id && !explicitPath) {
      return { kind: "not_found", available };
    }
    if (!pool.length) return { kind: "not_found", available };
    if (pool.length > 1) return { kind: "ambiguous", candidates: pool };
    return { kind: "matched", project: pool[0], confidence };
  }
}
