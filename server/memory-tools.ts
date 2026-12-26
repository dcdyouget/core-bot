import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { CoreBotEventStore } from "./event-store";
import { ManageMemorySchema, type ManageMemoryInput } from "../shared/contracts";
import type { BotSessionManager } from "./bot-session";
import type { HostRegistry } from "./host-registry";

const key = z.string().trim().min(1).max(512);
const dateBound = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const ref = z.object({ id: key, revision: key });
const target = {
  scope: z.enum(["global", "project"]).optional(),
  projectName: key.optional(),
  projectId: key.optional(),
  targetServerId: key.optional(),
};
const edit = {
  ...target,
  topic: z
    .string()
    .trim()
    .min(1)
    .max(96)
    .optional()
    .describe("稳定主题名，如 reply.format。不要用本次内容、日期或随机数"),
  updates: key.optional().describe("更正已有事实时传入原 ID，同时传 expectedRevision"),
  expectedRevision: key.optional(),
};
const brief = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\r\n]+$/);
type Target = {
  scope?: "global" | "project";
  projectName?: string;
  targetServerId?: string;
  projectId?: string;
};

function resolveTarget(hosts: HostRegistry, input: Target) {
  const { scope, projectName, projectId, targetServerId } = input;
  if (scope !== "project" && !projectId && !projectName && !targetServerId)
    return { scope: "global" as const };
  if (scope === "global" || (!projectId && !projectName))
    throw Error("项目约定请指定项目，并使用 project 范围");
  const matches = hosts
    .getProjects()
    .filter(
      (p) =>
        (!targetServerId || p.serverId === targetServerId) &&
        (!projectId || p.projectId === projectId) &&
        (!projectName || p.projectName === projectName),
    );
  if (matches.length !== 1) throw Error("项目不存在或不唯一，请先用 corebot_list_targets 确认主机和项目 ID");
  const p = matches[0];
  return {
    scope: "project" as const,
    projectName: p.projectName,
    targetServerId: p.serverId,
    projectId: p.projectId,
  };
}

const sensitiveText = [
  /-----BEGIN [^-]*PRIVATE KEY|<paseo-message|\x60{3}/iu,
  /(?:password|passwd|secret|api[_ -]?key|token|密码|密钥|口令)\s*[:=：]\s*\S+/iu,
  /(?:口令|密码|密钥)\s*(?:是|为)\s*[a-z0-9_!@#$%^&*.-]{4,}/iu,
  /bearer\s+[a-z0-9._-]+|(?:sk-|ghp_|github_pat_)[a-z0-9_-]{12,}/iu,
  /(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{10,}/u,
  /[a-z][\w+.-]*:\/\/[^/\s:@]*:[^/\s@]+@[^\s/]+/iu,
  /eyJ[\w-]{5,}\.[\w-]+\.[\w-]+/u,
];

export function checkText(text: string, topic?: string) {
  if (sensitiveText.some((pattern) => pattern.test(text) || (topic && pattern.test(topic))))
    throw Error("请仅保存简短结论，不含凭据、对话记录或代码块");
}

async function result(fn: () => Promise<unknown>) {
  try {
    return { text: JSON.stringify(await fn()) };
  } catch (e) {
    return {
      isError: true,
      text:
        e instanceof Error && /^[\u4e00-\u9fff]/.test(e.message)
          ? e.message
          : "记忆操作未完成，请重新查询并重试",
    };
  }
}

function memoryWriter(store: CoreBotEventStore, hosts: HostRegistry) {
  async function save(
    input: Target & { topic?: string; updates?: string; expectedRevision?: string; distinct?: boolean },
    content: string,
    kind: "memory" | "result",
  ) {
    checkText(content, input.topic);
    if (!!input.updates !== !!input.expectedRevision)
      throw Error("更正需要同时提供原 ID 和 expectedRevision");
    const journal = store.memory;
    const previous = input.updates ? journal.active().find((r) => r.id === input.updates) : undefined;
    const where =
      previous && !input.scope && !input.projectName && !input.projectId && !input.targetServerId
        ? {
            scope: previous.scope,
            projectName: previous.projectName,
            projectId: previous.projectId,
            targetServerId: previous.targetServerId,
          }
        : resolveTarget(hosts, input);
    const saved = await journal.save({
      ...where,
      kind,
      content,
      topic: input.topic,
      updates: input.updates,
      expectedRevision: input.expectedRevision,
      distinct: input.distinct,
      hostLabel: kind === "result" ? hosts.getSelf().label : undefined,
    });
    if (saved.similar)
      return {
        ok: false,
        reason: "可能已有同一事实，未写入。请核对后更新，确属不同事实才传 distinct",
        ...saved,
      };
    return { ok: true, version: journal.version, ...saved };
  }
  return save;
}

// Both the explicit, user-confirmed action and corebot_save_memory apply
// identical target, duplicate, revision and sensitive-text checks.
export function savePreference(
  store: CoreBotEventStore,
  hosts: HostRegistry,
  input: Target & { content: string },
) {
  return memoryWriter(store, hosts)(input, input.content, "memory");
}

// Explicit UI edits are scoped to the displayed version. Keep management
// outside chat history so forgotten content is not copied into new bubbles.
export async function manageMemory(
  bot: BotSessionManager,
  store: CoreBotEventStore,
  hosts: HostRegistry,
  raw: ManageMemoryInput,
) {
  const input = ManageMemorySchema.parse(raw);
  await bot.assertAction(input.agentId, "corebot_search_memory");
  if (input.op !== "search")
    await bot.assertAction(
      input.agentId,
      input.op === "forget" ? "corebot_forget_memory" : "corebot_save_memory",
    );
  if (bot.messages.readOnly || !!input.projectId !== !!input.serverId) throw Error("当前无法核对记忆范围");
  if (
    input.projectId &&
    !hosts.getProjects().some((p) => p.serverId === input.serverId && p.projectId === input.projectId)
  )
    throw Error("项目已变化，请重新选择");
  const rows = store.memory
    .visible()
    .memories.filter((m) =>
      input.projectId
        ? m.scope === "project" && m.projectId === input.projectId && m.targetServerId === input.serverId
        : m.scope === "global" && !m.targetServerId && !m.projectId,
    );
  if (input.op === "search") {
    const query = input.query.trim().toLowerCase();
    return rows.filter((r) => (r.content + " " + (r.topic ?? "")).toLowerCase().includes(query)).slice(0, 50);
  }
  const match = rows.find((m) => m.id === input.id && m.revision === input.revision);
  if (!match) throw Error("记忆已变化，请重新查询后确认");
  if (input.op === "forget") await store.memory.forget(input.id, input.revision);
  else
    await memoryWriter(store, hosts)(
      { updates: input.id, expectedRevision: input.revision },
      input.content,
      "memory",
    );
  return [];
}

export function createMemoryTools(store: CoreBotEventStore, hosts: HostRegistry) {
  const save = memoryWriter(store, hosts);
  return [
    defineAgentTool({
      name: "corebot_search_memory",
      title: "查询记忆",
      description:
        "查询记忆和工作结果，写入、更正、遗忘前先查。项目筛选用 targetServerId 和 projectId。可搜月份或用 since、until 限定更新时间（含边界，日期按 UTC 整天）。",
      input: z.object({
        query: z.string().trim().max(256).optional(),
        scope: target.scope,
        targetServerId: target.targetServerId,
        projectId: target.projectId,
        kind: z.enum(["memory", "result"]).optional().describe("memory 为记忆，result 为工作摘要"),
        since: dateBound.optional(),
        until: dateBound.optional(),
        limit: z.number().int().min(1).max(50).optional().describe("默认 12 条"),
      }),
      async execute(input) {
        return result(async () => ({
          version: store.memory.version,
          entries: store.memory.search(input.query ?? "", input),
        }));
      },
    }),
    defineAgentTool({
      name: "corebot_save_memory",
      title: "记住偏好或项目约定",
      description:
        "先查询。仅记录一条明确的长期偏好或项目约定，变更沿用原主题。禁止保存聊天原文、权限或敏感信息。",
      input: z.object({
        ...edit,
        content: z.string().trim().min(1).max(500),
        distinct: z.boolean().optional().describe("核实相似提示是不同事实后才使用"),
      }),
      async execute(input) {
        return result(() => savePreference(store, hosts, input));
      },
    }),
    defineAgentTool({
      name: "corebot_save_digest",
      title: "记住工作结果",
      description:
        "仅重要工作确认完成后，记一句做了什么、结果如何。同一工作沿用原主题，省略过程、日志和会话原文。",
      input: z.object({
        ...edit,
        summary: brief,
        distinct: z.boolean().optional().describe("核实相似提示是不同工作后才使用"),
      }),
      async execute(input) {
        return result(() => save(input, input.summary, "result"));
      },
    }),
    defineAgentTool({
      name: "corebot_forget_memory",
      title: "遗忘一条记忆",
      description: "仅用户明确要求遗忘该条时使用。先用查询工具核实 id 和 revision。遗忘会同步到配对主机。",
      input: ref,
      async execute({ id, revision }) {
        return result(async () => {
          await store.memory.forget(id, revision);
          return { ok: true, id, version: store.memory.version };
        });
      },
    }),
    defineAgentTool({
      name: "corebot_compact_memory",
      title: "整理记忆",
      description:
        "按用户要求换版。默认只折叠日志。明确同义才指定 combine 合并同范围条目，第一条保留原 ID 和主题，其他条目作废。",
      input: z.object({
        combine: z.object({ sources: z.array(ref).min(2).max(12), content: brief }).optional(),
      }),
      async execute({ combine }) {
        return result(async () => {
          if (combine) checkText(combine.content);
          return { ok: true, version: await store.memory.compact(combine) };
        });
      },
    }),
  ];
}
