import type { PaseoApi } from "./paseo-types";

// SDK 0.22.4 can strip permissionTier from the live provider RPC. The
// bundled manifest is authoritative only for an exact built-in mode.
// Neither a display colour nor an arbitrary provider's mode name is a grant.
export async function permittedMode(api: PaseoApi, mode: string, cwd?: string) {
  if (mode !== "auto" && mode !== "auto-review") return false;
  const { modes, error } = await api.providers.listModes("codex", { cwd });
  const advertised = modes?.filter((m) => m.id === mode);
  const selected = advertised?.length === 1 ? advertised[0] : undefined;
  if (error || !selected || selected.isUnattended) return false;
  if ("permissionTier" in selected && selected.permissionTier != null)
    return selected.permissionTier === "safe" || selected.permissionTier === "moderate";
  try {
    const catalog = await api.providers.snapshot({ cwd });
    const providers = catalog.entries.filter((entry) => entry.provider === "codex");
    const entry = providers.length === 1 ? providers[0] : undefined;
    if (!entry || !entry.enabled || !("source" in entry) || entry.source !== "builtin") return false;
    // Dynamic import keeps the read-only receiver usable without a local SDK.
    const path = "@getpaseo/protocol/provider-manifest";
    const sdk: typeof import("@getpaseo/protocol/provider-manifest") = await import(path);
    const declared = sdk.getAgentProviderDefinition("codex").modes.find((m) => m.id === mode);
    if (
      !declared ||
      declared.isUnattended ||
      (declared.permissionTier !== "safe" && declared.permissionTier !== "moderate")
    )
      return false;
    const found = entry.modes?.filter((m) => m.id === mode);
    return (
      found?.length === 1 &&
      [selected, found[0]].every(
        (m) =>
          m.label === declared.label &&
          m.description === declared.description &&
          m.icon === declared.icon &&
          !m.isUnattended &&
          (!("permissionTier" in m) ||
            m.permissionTier == null ||
            m.permissionTier === declared.permissionTier),
      )
    );
  } catch {
    return false;
  }
}
