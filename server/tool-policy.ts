import type { AgentPermissionRequest } from "./paseo-types";

// Match MCP identities, never the provider's human-readable question. This
// policy belongs only to the private router, never to the workers it creates.
const chatAndQueryTools = [
  "corebot_list_targets",
  "corebot_list_tasks",
  "corebot_inspect_worker",
  "corebot_list_messages",
  "corebot_search_memory",
  "corebot_send_message",
  "corebot_manage_message",
  "list_agent_subscriptions",
];

export const mainToolPolicy = {
  preapproved: chatAndQueryTools.map((tool) => ({ kind: "mcp" as const, server: "paseo", tool })),
  unmatched: "ask" as const,
};

export function isChatOrQueryPermission(request: AgentPermissionRequest) {
  return (
    request.kind === "tool" && request.mcp?.server === "paseo" && chatAndQueryTools.includes(request.mcp.tool)
  );
}
