import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { ComposerOptionsSchema, LastChatUsageSchema, type ComposerOptions, type MonitorSnapshot, type ProviderOption } from "../shared/contracts";
import type { PaseoApi } from "./paseo-types";

type Snapshot = Awaited<ReturnType<PaseoApi["providers"]["snapshot"]>>;
type Provider = Snapshot["entries"][number];
type Model = NonNullable<Provider["models"]>[number];

export function normalizedComposer(value?: ComposerOptions) {
  if (!value) return;
  // Fixed schema order also gives retries an order-independent fingerprint.
  const parsed = ComposerOptionsSchema.parse(value);
  if (Object.values(parsed).some((v) => v !== undefined)) return parsed;
}

export function composerCapabilities(model: Model): Partial<ProviderOption> {
  const thinking = model.thinkingOptions ?? [];
  const options = thinking.filter((o) =>
    /^[a-zA-Z0-9_-]{1,64}$/.test(o.id) && o.label?.trim() &&
    thinking.filter((x) => x.id === o.id).length === 1,
  ).map(({ id, label }) => ({ id, label }));
  const defaults = thinking.filter((o) => o.isDefault);
  const id = model.defaultThinkingOptionId ?? (defaults.length === 1 ? defaults[0].id : undefined);
  const tokens = model.contextWindowMaxTokens;
  return {
    ...(options.length && { thinkingOptions: options }),
    ...(options.some((o) => o.id === id) && { defaultThinkingOptionId: id }),
    ...(tokens && Number.isSafeInteger(tokens) && tokens > 0 && { contextWindowMaxTokens: tokens }),
  };
}

// Codex 0.22.4 publishes speed separately from the model catalog. Resolve a
// draft, never the primary agent's options (which may belong to another model).
async function fastTier(
  api: PaseoApi, provider: string, cwd = tmpdir(), modeId?: string, thinkingOptionId?: string,
): Promise<"priority" | "fast" | undefined> {
  if (!api.providers.listControls || !provider.startsWith("codex/")) return;
  const timeout = new AbortController();
  try {
    const result = await Promise.race([
      api.providers.listControls({ provider, cwd, modeId, thinkingOptionId }),
      delay(15000, undefined, { signal: timeout.signal }),
    ]);
    if (!result || result.error || result.provider !== "codex") return;
    const options = result.controls?.filter((c) => c.key === "service_tier");
    const speed = options?.length === 1 && options[0];
    if (!speed || speed.type !== "select" ||
        speed.choices.filter((c) => c.value === "default").length !== 1) return;
    // The model's choice id is authoritative. Labels are localized, and
    // additionalSpeedTiers, saved options and the Fast icon are not evidence.
    const candidates = speed.choices.filter((c) => c.value === "priority" || c.value === "fast");
    const id = candidates.length === 1 ? candidates[0].value : undefined;
    if (id === "priority" || id === "fast") return id;
  } catch {
    return;
  } finally {
    timeout.abort();
  }
}

export async function supportsFast(...args: Parameters<typeof fastTier>) {
  return !!(await fastTier(...args));
}

export const unavailableModel = "未能核实本机 Codex 模型，请刷新并重新选择可用模型。";
export async function checkedModelOptions(
  api: PaseoApi,
  provider: string,
  composer?: ComposerOptions,
  cwd?: string,
  modeId?: string,
): Promise<{ problem?: string; serviceTier?: "priority" | "fast" | "default" }> {
  try {
    const catalog = await api.providers.snapshot(cwd ? { cwd } : undefined);
    const entries = catalog.entries.filter((p) => p.provider === "codex");
    const entry = entries.length === 1 ? entries[0] : undefined;
    if (!entry?.enabled || entry.source !== "builtin" ||
        entry.status === "unavailable" || entry.status === "error") return { problem: unavailableModel };
    const matches = entry.models?.filter((m) => "codex/" + m.id === provider);
    if (matches?.length !== 1 || matches[0].isSelectable === false) return { problem: unavailableModel };
    const effort = composer?.thinkingOptionId;
    if (effort && !composerCapabilities(matches[0]).thinkingOptions?.some((o) => o.id === effort))
      return { problem: "当前模型未提供所选思考程度，请重新选择或恢复默认。" };
    if (composer?.fastMode === undefined) return {};
    const tier = await fastTier(api, provider, cwd, modeId, effort);
    if (!tier) return { problem: "无法核实当前模型支持加速设置，请恢复默认速度。" };
    return { serviceTier: composer.fastMode ? tier : "default" };
  } catch {
    return { problem: unavailableModel };
  }
}

export async function modelProblem(...args: Parameters<typeof checkedModelOptions>) {
  return (await checkedModelOptions(...args)).problem;
}

export const incompatiblePrimary =
  "当前主会话不是 Codex，单次选择模型无法核验项目执行权限。请使用已获授权的兼容环境，仍可在这里问答。";

// Snapshot hints are only for display. Check the exact live binding before
// admitting a new start, and keep all existing executor checks.
export function primaryProblem(provider?: string | null, mode?: string | null) {
  if (!provider) return "未能确认主会话提供方，请刷新会话。";
  if (provider.split("/")[0] !== "codex") return incompatiblePrimary;
  if (!mode || !["auto", "auto-review", "full-access"].includes(mode))
    return "当前主会话未提供可核验的项目权限，请选择受限模式。";
}

// One ephemeral slot per live binding, not a conversation log. Capturing the
// slot (not only its id) also invalidates a late result after A -> B -> A.
export class RecentChatUsage {
  private current?: { agent: string; value?: MonitorSnapshot["lastChatUsage"] };
  read(agent: string | null) {
    if (this.current?.agent !== agent) this.current = agent ? { agent } : undefined;
    return this.current?.value;
  }
  begin(agent: string, provider: string) {
    this.read(agent);
    const slot = this.current;
    let pending: MonitorSnapshot["lastChatUsage"];
    return {
      onUsage({ tokens, maxTokens }: { tokens: number; maxTokens: number }) {
        pending = LastChatUsageSchema.safeParse({ provider, tokens, maxTokens }).data;
      },
      complete: (active: string | null, signal: AbortSignal) => {
        if (slot && active === agent && this.current === slot && !signal.aborted) slot.value = pending;
      },
    };
  }
}
