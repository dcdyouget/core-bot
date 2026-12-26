import type { PluginTimelineData } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginHookPayload } from "@getpaseo/plugin/server";

export type PaseoApi = PluginHandlerContext["paseo"];
export type HostDirectory = Awaited<ReturnType<PaseoApi["hosts"]["list"]>>;
export type PaseoAgentHandle = ReturnType<PaseoApi["agents"]["ref"]>;
export type PaseoAgent = NonNullable<ReturnType<PaseoAgentHandle["current"]>>;
export type AgentPermissionRequest = PluginHookPayload<"agent.permission.before">["request"];
export type AgentPermissionResponse = PluginHookPayload<"agent.permission.after">["resolution"];
export type AgentTimelineItem = Awaited<
  ReturnType<PaseoAgentHandle["timeline"]["refetch"]>
>["entries"][number]["item"];
export type JsonValue = PluginTimelineData;
