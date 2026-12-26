// Optional offline replay against the QA team's sanitized model projection.
// No daemon, real account or unredacted provider configuration is opened.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createPaseoApi } from "@getpaseo/client";
import { ProviderControlsListResponseMessageSchema } from "@getpaseo/protocol/messages";
import "./orchestration-harness.mjs";
const { HostRegistry } = await import("../server/host-registry.ts");
const { checkedModelOptions } = await import("../server/composer-options.ts");
const bytes = await readFile(process.argv[2]);
const { available, controls } = JSON.parse(bytes);
const catalog = { provider: "codex", source: "builtin", label: "Codex", enabled: true, status: "ready",
  models: available.map(({ model, thinkingOptions, defaultThinkingOptionId, isDefault, contextWindowMaxTokens }) =>
    ({ id: model, label: model, thinkingOptions, defaultThinkingOptionId, isDefault, contextWindowMaxTokens })) };
const api = createPaseoApi({
  getProvidersSnapshot: async () => ({ entries: [catalog] }),
  listProviderControls: async ({ provider, model }) => {
    assert.equal(provider, "codex");
    const key = provider + "/" + model;
    assert.ok(Object.hasOwn(controls, key));
    return ProviderControlsListResponseMessageSchema.parse({
      type: "provider.controls.list.response", payload: {
        requestId: "simulated", provider, controls: controls[key], fetchedAt: new Date().toISOString(),
      },
    }).payload;
  },
});
const registry = new HostRegistry(api);
registry.directory = { self: { serverId: "fixture", label: "offline" }, hosts: [] };
try {
  const done = new Promise((resolve) => registry.onChange(resolve));
  await registry.refreshProvidersForHost("fixture");
  await done;
  const out = registry.getAvailableProviders();
  assert.equal(out.length, available.length);
  assert.ok(out.length > 0);
  const results = [];
  for (const m of out) {
    const values = controls[m.id].find((c) => c.key === "service_tier")?.choices.map((c) => c.value) ?? [];
    const ids = values.filter((v) => v === "priority" || v === "fast");
    assert.equal(m.fastModeSupported, ids.length === 1 && values.filter((v) => v === "default").length === 1);
    assert.deepEqual(m.thinkingOptions, available.find((a) => a.id === m.id).thinkingOptions);
    const effort = m.defaultThinkingOptionId;
    const enabled = await checkedModelOptions(api, m.id, { thinkingOptionId: effort, fastMode: true });
    const disabled = await checkedModelOptions(api, m.id, { fastMode: false });
    if (m.fastModeSupported) {
      assert.equal(enabled.serviceTier, ids[0]);
      assert.equal(disabled.serviceTier, "default");
    } else {
      assert.ok(enabled.problem && disabled.problem);
    }
    results.push({ model: m.id, thinking: m.thinkingOptions?.map((e) => e.id), defaultThinking: effort,
      fast: m.fastModeSupported, on: enabled.serviceTier, off: disabled.serviceTier });
  }
  console.log(JSON.stringify({ mode: "QA offline projection + real 0.22.4 client and protocol + simulated transport",
    inputSha256: createHash("sha256").update(bytes).digest("hex"), count: results.length,
    fastSupported: results.filter((m) => m.fast).length, results }, null, 2));
} finally {
  await api.dispose();
}
