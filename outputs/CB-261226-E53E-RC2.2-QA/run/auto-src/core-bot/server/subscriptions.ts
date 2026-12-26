type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" ? (value as Row) : {});
function decode(value: unknown) {
  if (typeof value !== "string") return row(value);
  try {
    return row(JSON.parse(value));
  } catch {
    return {};
  }
}
export function subscriptionTarget(value: unknown) {
  const raw = decode(value);
  if (typeof raw.agentId !== "string" || !/^[\w-]+$/.test(raw.agentId)) return;
  if (raw.serverId !== undefined && (typeof raw.serverId !== "string" || !/^[\w-]+$/.test(raw.serverId)))
    return;
  return { agentId: raw.agentId, serverId: raw.serverId as string | undefined };
}

export function subscriptionReceipt(value: unknown) {
  const item = row(value),
    mcp = row(item.mcp),
    detail = row(item.detail);
  if (item.type !== "tool_call" || item.status !== "completed" || item.isError) return;
  const tool = item.mcp
    ? mcp.server === "paseo"
      ? mcp.tool
      : null
    : /^paseo[._](subscribe_agent|unsubscribe_agent|list_agent_subscriptions)$/.exec(String(item.name))?.[1];
  const out = decode(detail.output ?? item.output);
  if (out.isError || out.error || out.ok === false || out.success === false || detail.isError) return;
  if (tool === "list_agent_subscriptions" && Array.isArray(out.subscriptions)) {
    const targets = out.subscriptions.map(subscriptionTarget);
    if (targets.every((t) => !!t)) return { targets, subscribed: true, full: !out.nextCursor };
  }
  if (tool !== "subscribe_agent" && tool !== "unsubscribe_agent") return;
  const target = subscriptionTarget(detail.input ?? item.input);
  if (!target) return;
  const returned = subscriptionTarget(out.subscription ?? out);
  if (
    returned &&
    (returned.agentId !== target.agentId ||
      (target.serverId && returned.serverId && target.serverId !== returned.serverId))
  )
    return;
  return {
    targets: [{ ...target, serverId: target.serverId ?? returned?.serverId }],
    subscribed: tool === "subscribe_agent",
    full: false,
  };
}
export type SubscriptionHandler = (
  workerId: string,
  subscribed: boolean,
  serverId?: string,
  seq?: number,
  checkOnly?: boolean,
) => unknown;
