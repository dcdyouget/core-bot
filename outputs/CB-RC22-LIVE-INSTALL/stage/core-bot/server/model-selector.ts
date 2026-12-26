import type { ProviderOption, TaskKind, TaskOrchestrationKind } from "../shared/contracts";

export interface FullAgentProfile extends Record<string, unknown> {
  id: string;
  name?: string;
  provider: string;
  model?: string;
  notes?: string;
  modeId?: string;
  thinkingOptionId?: string;
  systemPrompt?: string;
  options?: Record<string, unknown>;
}

export interface ModelSelectionInput {
  explicitProvider?: string;
  explicitProfile?: FullAgentProfile | null;
  defaultWorkerProvider?: string;
  availableProviders: ProviderOption[];
  profiles: FullAgentProfile[];
  taskKind?: TaskKind;
  presetId?: string;
  orchestrationKind?: TaskOrchestrationKind;
  title?: string;
  mandate?: string;
  autoSelectModel?: boolean;
  avoidProviderFamilies?: string[];
  avoidModels?: string[];
}

export interface ModelSelectionResult {
  providerSpec: string;
  profile: FullAgentProfile | null;
  effectiveTaskKind: TaskKind;
  reason: string;
  contrastSatisfied: boolean;
}

export function providerFamily(spec?: string | null): string | undefined {
  const trimmed = spec?.trim();
  if (!trimmed) return undefined;
  const [provider, ...parts] = trimmed.toLowerCase().split("/");
  if (["pi", "openrouter", "opencode", "antigravity", "copilot"].includes(provider)) {
    const model = parts.join("/");
    if (/claude|sonnet|opus|haiku/.test(model)) return "claude";
    if (/gpt-|codex/.test(model)) return "codex";
    if (/gemini/.test(model)) return "antigravity";
    if (/minimax/.test(model)) return "minimax";
    if (provider !== "antigravity") return undefined;
  }
  return provider || undefined;
}

export function profileProviderSpec(profile: Pick<FullAgentProfile, "provider" | "model">): string {
  return typeof profile.model === "string" && profile.model.trim()
    ? `${profile.provider}/${profile.model.trim()}`
    : profile.provider;
}

export function inferTaskKind(input: {
  taskKind?: TaskKind;
  presetId?: string;
  orchestrationKind?: TaskOrchestrationKind;
  title?: string;
  mandate?: string;
}): TaskKind {
  if (input.taskKind) return input.taskKind;
  if (input.orchestrationKind === "committee_member") return "committee";
  if (input.orchestrationKind === "advisor") return "advisor";

  const text = `${input.title ?? ""} ${input.mandate ?? ""}`.toLowerCase();
  if (
    /(readme|文档|指南|报告|会议纪要|发布说明|设计方案|api\s*doc|changelog|documentation|writing)/i.test(text)
  ) {
    return "docs";
  }
  if (input.presetId === "review") return "review";
  if (input.presetId === "investigate") {
    if (/(快速|简单|概览|quick|brief|list|check\s+status)/i.test(text)) return "fast";
    return "deep_analysis";
  }
  if (input.presetId === "bugfix") return "bugfix";
  if (/(快速检查|简单整理|轻量|quick\s*check|summarize|triage)/i.test(text)) return "fast";
  if (/(架构|根因|深挖|分析|调研|committee|advisor|审查|audit|review)/i.test(text)) {
    return /(审查|audit|review)/i.test(text) ? "review" : "deep_analysis";
  }
  return "code";
}

const PROFILE_KEYWORDS: Record<TaskKind, RegExp[]> = {
  docs: [/文档|写作|readme|指南|报告|会议纪要|发布说明|doc|write|edit/i],
  committee: [/架构|规划|根因|研究|分析|深度|plan|research|root[- ]?cause|reason|architect/i],
  advisor: [/审查|顾问|架构|设计|评审|分析|audit|review|design|advisor|architect/i],
  deep_analysis: [/排查|分析|根因|调研|架构|规划|investigat|research|root[- ]?cause|plan|architect/i],
  review: [/审查|评审|复核|安全|审计|review|audit|security|quality/i],
  bugfix: [/修复|排查|调试|开发|bug|fix|debug|code|engineer/i],
  code: [/开发|实现|工程|代码|重构|执行与测试|code|implement|dev|build|engineer/i],
  fast: [/快速|轻量|简短|摘要|(?:^|[^a-z0-9])(?:fast|quick|light|mini|flash|triage)(?=$|[^a-z0-9])/i],
};

function scoreProfileForKind(profile: FullAgentProfile, kind: TaskKind): number {
  const haystack = `${profile.name ?? ""} ${profile.notes ?? ""}`.trim();
  if (!haystack) return 0;
  let score = 0;
  for (const pattern of PROFILE_KEYWORDS[kind]) {
    // A profile's stated role takes precedence over incidental mentions in notes.
    if (pattern.test(profile.name || "")) score += 50;
    else if (pattern.test(haystack)) score += 25;
  }
  // Avoid matching a dedicated doc-writer profile onto code/bugfix tasks
  if (
    (kind === "code" || kind === "bugfix") &&
    /文档|写作|readme|会议纪要|doc.*writer/i.test(haystack) &&
    !/开发|代码|implement|code|bug/i.test(haystack)
  ) {
    score -= 30;
  }
  return score;
}

function scoreModelForKind(option: ProviderOption, kind: TaskKind): number {
  const id = option.id.toLowerCase();
  const label = option.label.toLowerCase();
  const full = `${id} ${label}`;
  let score = 10;

  const isFast = /(?:^|[-_./\s])(flash|mini|haiku|nano|lite|fast|carbon|small)(?=$|[-_./\s])/i.test(
    option.model,
  );
  const isHeavy = /(opus|gpt-5\.4|gpt-5|o3|o1|neon|pro|sonnet|high|max|codex)/i.test(full);
  const isCoding = /(codex|claude|sonnet|opus|gpt-5|neon|cursor|deepseek)/i.test(full);
  const isReasoning = /(opus|o3|o1|gpt-5\.4|neon|pro|sonnet|codex)/i.test(full);

  switch (kind) {
    case "fast":
      if (isFast) score += 30;
      else if (isHeavy) score += 5;
      break;
    case "committee":
    case "advisor":
    case "deep_analysis":
    case "review":
      if (isReasoning) score += 28;
      if (isFast) score -= 12;
      break;
    case "docs":
      if (/(neon|opus|sonnet|gpt-5|pro|claude)/i.test(full)) score += 24;
      if (isFast) score -= 6;
      break;
    case "code":
    case "bugfix":
      if (isCoding) score += 26;
      if (option.provider === "codex") score += 3;
      if (isFast) score -= 10;
      break;
  }
  return score;
}

export function selectWorkerModel(input: ModelSelectionInput): ModelSelectionResult | null {
  const effectiveTaskKind = inferTaskKind(input);
  const avoidFamilies = new Set(
    (input.avoidProviderFamilies ?? []).map((f) => f.trim().toLowerCase()).filter(Boolean),
  );
  const avoidModels = new Set((input.avoidModels ?? []).map((m) => m.trim().toLowerCase()).filter(Boolean));
  const rank = (id: string) => {
    const fam = providerFamily(id);
    return (
      (avoidFamilies.size && fam && !avoidFamilies.has(fam) ? 2 : 0) +
      (avoidModels.size && !avoidModels.has(id.toLowerCase()) ? 1 : 0)
    );
  };
  const highest = Math.max(0, ...input.availableProviders.map((p) => rank(p.id)));
  input = {
    ...input,
    profiles: [...input.profiles].sort((a, b) => a.id.localeCompare(b.id)),
    availableProviders: input.availableProviders
      .filter((p) => rank(p.id) === highest)
      .sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || a.id.localeCompare(b.id)),
  };
  // 1. Explicit provider/model wins unconditionally
  const explicitProvider = input.explicitProvider?.trim();
  if (explicitProvider) {
    const fam = providerFamily(explicitProvider);
    return {
      providerSpec: explicitProvider,
      profile: input.explicitProfile ?? null,
      effectiveTaskKind,
      reason: `显式指定模型 (${explicitProvider})`,
      contrastSatisfied: avoidFamilies.size === 0 || (!!fam && !avoidFamilies.has(fam)),
    };
  }

  // 2. Explicit profile wins
  if (input.explicitProfile && typeof input.explicitProfile.provider === "string") {
    const spec = profileProviderSpec(input.explicitProfile);
    const fam = providerFamily(spec);
    return {
      providerSpec: spec,
      profile: input.explicitProfile,
      effectiveTaskKind,
      reason: `指定 Profile (${input.explicitProfile.name || input.explicitProfile.id})`,
      contrastSatisfied: avoidFamilies.size === 0 || (!!fam && !avoidFamilies.has(fam)),
    };
  }

  const requestedDefault = input.defaultWorkerProvider?.trim();
  const defaultProvider =
    !input.availableProviders.length ||
    input.availableProviders.some((p) => p.id === requestedDefault || p.provider === requestedDefault)
      ? requestedDefault
      : undefined;

  // 3. Auto-selection disabled -> respect defaultWorkerProvider or first available
  if (input.autoSelectModel === false) {
    const chosen = defaultProvider || input.availableProviders[0]?.id;
    if (!chosen) return null;
    const fam = providerFamily(chosen);
    return {
      providerSpec: chosen,
      profile: null,
      effectiveTaskKind,
      reason: defaultProvider ? "使用默认 Worker 模型" : "使用目标主机首个可用模型",
      contrastSatisfied: avoidFamilies.size === 0 || (!!fam && !avoidFamilies.has(fam)),
    };
  }

  // 4. Candidate Paseo profiles whose provider is available on target host
  const eligibleProfiles = input.profiles.filter(
    (p) =>
      typeof p.provider === "string" &&
      input.availableProviders.some(
        (o) =>
          o.id === profileProviderSpec(p) || (!p.model && o.provider === p.provider && !avoidModels.size),
      ),
  );

  let bestProfile: { profile: FullAgentProfile; spec: string; score: number } | null = null;
  for (const profile of eligibleProfiles) {
    const baseScore = scoreProfileForKind(profile, effectiveTaskKind);
    if (baseScore <= 0) continue;
    const spec = profileProviderSpec(profile);
    const fam = providerFamily(spec);
    let score = baseScore;
    if (avoidFamilies.size > 0 && fam && !avoidFamilies.has(fam)) score += 50;
    if (avoidModels.size > 0 && !avoidModels.has(spec.toLowerCase())) score += 15;
    if (!bestProfile || score > bestProfile.score) {
      bestProfile = { profile, spec, score };
    }
  }

  // If a profile matched strongly (and satisfies contrast when contrast is possible), use it
  const hasContrastingModel =
    avoidFamilies.size > 0 &&
    input.availableProviders.some((p) => !!providerFamily(p.id) && !avoidFamilies.has(providerFamily(p.id)!));

  if (bestProfile) {
    const fam = providerFamily(bestProfile.spec);
    const satisfiesContrast = avoidFamilies.size === 0 || (!!fam && !avoidFamilies.has(fam));
    if (satisfiesContrast || !hasContrastingModel) {
      return {
        providerSpec: bestProfile.spec,
        profile: bestProfile.profile,
        effectiveTaskKind,
        reason:
          `按任务类型(${effectiveTaskKind})自动匹配 Profile: ${bestProfile.profile.name || bestProfile.profile.id}` +
          (avoidFamilies.size > 0 && !satisfiesContrast ? "（目标主机无异构模型家族，已回退）" : ""),
        contrastSatisfied: satisfiesContrast,
      };
    }
  }

  // 5. Preserve user's explicit defaultWorkerProvider for standard dispatches without explicit taskKind or contrast requirement
  if (
    defaultProvider &&
    !input.taskKind &&
    avoidFamilies.size === 0 &&
    avoidModels.size === 0 &&
    input.orchestrationKind !== "committee_member" &&
    input.orchestrationKind !== "advisor"
  ) {
    return {
      providerSpec: defaultProvider,
      profile: null,
      effectiveTaskKind,
      reason: "使用默认 Worker 模型设置",
      contrastSatisfied: true,
    };
  }

  // 6. Score available providers/models on target host
  if (input.availableProviders.length > 0) {
    let best: { option: ProviderOption; score: number; index: number } | null = null;
    for (let i = 0; i < input.availableProviders.length; i += 1) {
      const option = input.availableProviders[i];
      let score = scoreModelForKind(option, effectiveTaskKind);
      const fam = providerFamily(option.id) || "";
      if (avoidFamilies.size > 0) {
        if (!avoidFamilies.has(fam)) score += 60;
        else score -= 30;
      }
      if (avoidModels.size > 0) {
        if (!avoidModels.has(option.id.toLowerCase())) score += 20;
        else score -= 20;
      }
      if (!best || score > best.score) {
        best = { option, score, index: i };
      }
    }
    if (best) {
      const fam = providerFamily(best.option.id) || "";
      const contrastSatisfied = avoidFamilies.size === 0 || (!!fam && !avoidFamilies.has(fam));
      const contrastNote =
        avoidFamilies.size > 0
          ? contrastSatisfied
            ? "，已选用不同模型家族交叉对照"
            : "（目标主机仅有一个可用模型家族，已回退）"
          : "";
      return {
        providerSpec: best.option.id,
        profile: null,
        effectiveTaskKind,
        reason: `按任务类型(${effectiveTaskKind})自动选择 ${best.option.id}${contrastNote}`,
        contrastSatisfied,
      };
    }
  }

  if (defaultProvider) {
    const fam = providerFamily(defaultProvider);
    const contrastSatisfied = avoidFamilies.size === 0 || (!!fam && !avoidFamilies.has(fam));
    return {
      providerSpec: defaultProvider,
      profile: null,
      effectiveTaskKind,
      reason:
        "使用默认 Worker 模型" +
        (avoidFamilies.size > 0 && !contrastSatisfied ? "（目标主机未返回其他模型，已回退）" : ""),
      contrastSatisfied,
    };
  }

  return null;
}
