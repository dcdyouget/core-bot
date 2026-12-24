import path from "node:path";
import type { HostDirectory, PaseoApi } from "@getpaseo/client";
import type {
  AgentProfileSummary,
  HostInfo,
  HostProject,
  ProviderOption,
  TargetScope,
} from "../shared/contracts";

export type TargetResolution =
  | { kind: "matched"; project: HostProject; confidence: "exact" | "fuzzy" }
  | { kind: "ambiguous"; candidates: HostProject[] }
  | { kind: "not_found"; available: HostProject[] };

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

export class HostRegistry {
  private readonly localPaseo: PaseoApi;
  private directory: HostDirectory | null = null;
  private remoteClients = new Map<string, Promise<PaseoApi>>();
  private resolvedRemoteClients = new Map<string, PaseoApi>();
  private projects: HostProject[] = [];
  private availableProviders: ProviderOption[] = [];
  private agentProfiles: AgentProfileSummary[] = [];
  private hostSubscription: { release(): Promise<void> } | null = null;
  private listeners = new Set<() => void>();

  constructor(localPaseo: PaseoApi) {
    this.localPaseo = localPaseo;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[core-bot] host registry listener failed:", err);
      }
    }
  }

  async init(): Promise<void> {
    await this.refreshAll();
    try {
      const sub = this.localPaseo.hosts.observe();
      this.hostSubscription = sub;
      sub.subscribe({
        snapshot: (snapshot) => {
          this.directory = snapshot;
          void this.refreshProjectsAndProviders().then(() => this.emitChange());
        },
        update: (message) => {
          if (message.type === "hosts.changed") {
            this.directory = message.payload.directory;
            void this.refreshProjectsAndProviders().then(() => this.emitChange());
          }
        },
      });
    } catch (err) {
      console.error("[core-bot] failed to observe hosts:", err);
    }
  }

  async dispose(): Promise<void> {
    if (this.hostSubscription) {
      await this.hostSubscription.release().catch(() => {});
      this.hostSubscription = null;
    }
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
        status: host.status,
      });
    }
    return list;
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
        this.resolvedRemoteClients.set(serverId, client);
        return client;
      })
      .catch((err) => {
        this.remoteClients.delete(serverId);
        throw err;
      });

    this.remoteClients.set(serverId, pending);
    return pending;
  }

  async evictClient(serverId: string): Promise<void> {
    this.remoteClients.delete(serverId);
    const resolved = this.resolvedRemoteClients.get(serverId);
    if (resolved) {
      this.resolvedRemoteClients.delete(serverId);
      await resolved.dispose().catch(() => {});
    }
  }

  async refreshAll(): Promise<void> {
    try {
      this.directory = await this.localPaseo.hosts.list();
    } catch (err) {
      console.error("[core-bot] failed to list hosts:", err);
    }
    await this.refreshProjectsAndProviders();
  }

  async refreshProjectsAndProviders(): Promise<void> {
    const hosts = this.getHosts();
    const collectedProjects: HostProject[] = [];

    await Promise.all(
      hosts
        .filter((host) => host.status === "online")
        .map(async (host) => {
          try {
            const api = await this.getClient(host.serverId);
            const res = await api.projects.list();
            for (const proj of res.projects ?? []) {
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
          } catch (err) {
            console.error(`[core-bot] failed to list projects for host ${host.label}:`, err);
            if (!host.isLocal) {
              await this.evictClient(host.serverId);
            }
          }
        }),
    );

    collectedProjects.sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      if (a.hostLabel !== b.hostLabel) return a.hostLabel.localeCompare(b.hostLabel);
      return a.projectName.localeCompare(b.projectName);
    });
    this.projects = collectedProjects;

    await Promise.all([this.refreshProvidersForHost(this.getSelf().serverId), this.refreshProfiles()]);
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
    if (list.length > 0 || this.availableProviders.length === 0) {
      this.availableProviders = list;
    }
  }

  private async fetchProvidersForHost(serverId: string): Promise<ProviderOption[]> {
    try {
      const api = await this.getClient(serverId);
      const snap = await api.providers.snapshot();
      const options: ProviderOption[] = [];
      for (const entry of snap.entries ?? []) {
        if (!entry.enabled || entry.status === "unavailable" || entry.status === "error") continue;
        const models = (entry.models ?? []).filter((m) => m.isSelectable !== false);
        if (models.length === 0) {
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
            label: `${entry.label || entry.provider} · ${model.label || model.id}`,
          });
        }
      }
      return options;
    } catch (err) {
      console.error(`[core-bot] failed to fetch providers for ${serverId}:`, err);
      return [];
    }
  }

  private async refreshProfiles(): Promise<void> {
    try {
      const res = await this.localPaseo.config.get();
      const rawProfiles =
        (res.config as { daemon?: { agentProfiles?: Array<Record<string, unknown>> } })?.daemon
          ?.agentProfiles ?? [];
      this.agentProfiles = rawProfiles
        .filter((p) => typeof p.id === "string" && typeof p.provider === "string")
        .map((p) => ({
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

  async getFullProfileById(profileId: string): Promise<Record<string, unknown> | null> {
    try {
      const res = await this.localPaseo.config.get();
      const rawProfiles =
        (res.config as { daemon?: { agentProfiles?: Array<Record<string, unknown>> } })?.daemon
          ?.agentProfiles ?? [];
      return (
        rawProfiles.find(
          (p) =>
            p.id === profileId ||
            (typeof p.name === "string" && normalizeText(p.name) === normalizeText(profileId)),
        ) ?? null
      );
    } catch {
      return null;
    }
  }

  resolveTarget(input: {
    hostQuery?: string;
    projectQuery?: string;
    pathQuery?: string;
    scopeHint?: TargetScope | null;
  }): TargetResolution {
    let pool = [...this.projects];
    if (pool.length === 0) {
      return { kind: "not_found", available: [] };
    }

    const hostFilter = input.hostQuery?.trim() || input.scopeHint?.serverId || input.scopeHint?.hostLabel;
    if (hostFilter) {
      const normHost = normalizeText(hostFilter);
      const filtered = pool.filter(
        (p) =>
          p.serverId === hostFilter ||
          normalizeText(p.hostLabel) === normHost ||
          normalizeText(p.hostLabel).includes(normHost) ||
          (normHost === "local" && p.isLocal),
      );
      if (filtered.length > 0) {
        pool = filtered;
      }
    }

    const pathQuery = input.pathQuery?.trim() || input.scopeHint?.projectPath;
    if (pathQuery) {
      const exactPath = pool.find((p) => p.rootPath === pathQuery);
      if (exactPath) {
        return { kind: "matched", project: exactPath, confidence: "exact" };
      }
    }

    if (input.scopeHint?.projectId && !input.projectQuery) {
      const byId = pool.find((p) => p.projectId === input.scopeHint?.projectId);
      if (byId) {
        return { kind: "matched", project: byId, confidence: "exact" };
      }
    }

    const projectQuery = input.projectQuery?.trim() || input.scopeHint?.projectName;
    if (!projectQuery) {
      if (pool.length === 1) {
        return { kind: "matched", project: pool[0], confidence: "fuzzy" };
      }
      return { kind: "ambiguous", candidates: pool };
    }

    const normQuery = normalizeText(projectQuery);

    // 1. Exact ID / exact name / exact basename
    const exactMatches = pool.filter((p) => {
      const base = path.basename(p.rootPath);
      return (
        p.projectId === projectQuery ||
        normalizeText(p.projectName) === normQuery ||
        normalizeText(base) === normQuery
      );
    });
    if (exactMatches.length === 1) {
      return { kind: "matched", project: exactMatches[0], confidence: "exact" };
    }
    if (exactMatches.length > 1) {
      return { kind: "ambiguous", candidates: exactMatches };
    }

    // 2. Substring / fuzzy match on project name or path
    const fuzzyMatches = pool.filter((p) => {
      const normName = normalizeText(p.projectName);
      const normPath = normalizeText(p.rootPath);
      return (
        normName.includes(normQuery) ||
        normQuery.includes(normName) ||
        normPath.includes(normQuery)
      );
    });
    if (fuzzyMatches.length === 1) {
      return { kind: "matched", project: fuzzyMatches[0], confidence: "fuzzy" };
    }
    if (fuzzyMatches.length > 1) {
      return { kind: "ambiguous", candidates: fuzzyMatches };
    }

    return { kind: "not_found", available: pool };
  }
}
