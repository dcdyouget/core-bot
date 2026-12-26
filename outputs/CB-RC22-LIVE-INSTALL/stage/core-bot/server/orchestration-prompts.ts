import type { TaskRecord } from "../shared/contracts";

export const NO_EDITS_SUFFIX = [
  "This is analysis only. Do NOT edit, create, or delete any files. Do NOT write code.",
  "（本任务仅做只读分析与建议，严禁修改、创建或删除任何文件，不要编写业务代码。）",
].join("\n");

export function buildUpstreamSummarySection(upstreamTasks: TaskRecord[]): string {
  if (upstreamTasks.length === 0) return "";
  const blocks = upstreamTasks.map((task) => {
    const statusText =
      task.status === "completed"
        ? "已完成"
        : task.status === "failed"
          ? `失败 (${task.lastError || "未知错误"})`
          : task.status;
    const body =
      task.summary?.trim() ||
      (task.status === "failed" ? task.lastError?.trim() : "") ||
      "（无摘要）";
    return [
      `#### 上游任务：${task.title} (${task.id}) — ${statusText}`,
      task.provider ? `- 执行模型：${task.provider}` : "",
      body,
    ]
      .filter(Boolean)
      .join("\n");
  });
  return ["### 上游依赖任务结果（供本阶段衔接使用）", "", ...blocks].join("\n");
}

export interface HandoffPromptInput {
  fromTask: TaskRecord;
  taskDescription: string;
  context: string;
  relevantFiles?: Array<{ path: string; note?: string } | string>;
  currentState: string;
  whatWasTried?: string[];
  decisions?: string[];
  acceptanceCriteria?: string[];
  constraints?: string[];
  sourceSummary?: string | null;
  readOnly?: boolean;
}

export function buildHandoffPrompt(input: HandoffPromptInput): string {
  const fileLines = (input.relevantFiles ?? []).map((entry) =>
    typeof entry === "string"
      ? `- \`${entry}\``
      : `- \`${entry.path}\`${entry.note ? ` — ${entry.note}` : ""}`,
  );
  const triedLines = (input.whatWasTried ?? []).map((item) => `- ${item}`);
  const decisionLines = (input.decisions ?? []).map((item) => `- ${item}`);
  const criteriaLines = (input.acceptanceCriteria ?? []).map((item) => `- [ ] ${item}`);
  const constraintLines = (input.constraints ?? []).map((item) => `- ${item}`);

  const sections = [
    `## Task`,
    input.taskDescription.trim(),
    "",
    `## Context`,
    `交接来源：Core Bot 子任务「${input.fromTask.title}」(${input.fromTask.id}, 原模型: ${input.fromTask.provider ?? "未知"})`,
    input.context.trim(),
  ];

  if (fileLines.length > 0) {
    sections.push("", "## Relevant files", ...fileLines);
  }

  sections.push("", "## Current state", input.currentState.trim());
  if (input.sourceSummary?.trim()) {
    sections.push("", "### 原 Worker 最近汇报", input.sourceSummary.trim());
  }

  if (triedLines.length > 0) {
    sections.push("", "## What was tried", ...triedLines);
  }
  if (decisionLines.length > 0) {
    sections.push("", "## Decisions", ...decisionLines);
  }
  if (criteriaLines.length > 0) {
    sections.push("", "## Acceptance criteria", ...criteriaLines);
  }
  if (constraintLines.length > 0) {
    sections.push("", "## Constraints", ...constraintLines);
  }

  sections.push(
    "",
    "### 交付要求",
    "- 推进过程中通过清晰阶段说明汇报进度。",
    "- 完成后明确列出改动/结论、验证结果与待人类 Review 的注意事项。",
    "- 默认不要自动执行 git push 或合并主分支。",
  );

  if (input.readOnly) {
    sections.push("", NO_EDITS_SUFFIX);
  }

  return sections.join("\n");
}

export function buildCommitteePrompt(topic: string, problemPrompt: string, memberLabel: string): string {
  return [
    `## Committee 独立分析任务（${memberLabel}）：${topic}`,
    "",
    "你是一名独立参与交叉分析的委员会成员，与另一位使用不同模型的成员并行分析同一问题。",
    "请独立完成根因分析、风险评估与可执行方案设计，清晰给出关键证据（文件路径/符号）、取舍理由与明确结论。",
    "",
    "### 问题描述与背景",
    problemPrompt.trim(),
    "",
    NO_EDITS_SUFFIX,
  ].join("\n");
}

export function buildCommitteeExchangePrompt(input: {
  topic: string;
  peerLabel: string;
  peerProvider?: string;
  peerSummary: string;
  focus?: string;
}): string {
  return [
    `## Committee 交叉审查轮次：${input.topic}`,
    "",
    `另一位委员会成员（${input.peerLabel}${input.peerProvider ? ` · ${input.peerProvider}` : ""}）给出了以下独立结论：`,
    "",
    input.peerSummary.trim(),
    "",
    input.focus?.trim() ? `### 本轮重点核对\n${input.focus.trim()}\n` : "",
    "请对比对方观点与你的结论：",
    "1. 指出你认同的部分和对方遗漏/错误之处（给出代码证据）。",
    "2. 若对方指出了你未考虑的风险，请修正你的方案。",
    "3. 给出收敛后的最终建议。",
    "",
    NO_EDITS_SUFFIX,
  ]
    .filter(Boolean)
    .join("\n");
}

export interface AdvisorPromptInput {
  topic: string;
  question: string;
  considered?: string;
  relevantFiles?: string[];
  sourceTask?: TaskRecord;
  sourceSummary?: string | null;
  forwardedSkill?: { name: string; args?: string };
}

export function buildAdvisorPrompt(input: AdvisorPromptInput): string {
  const sections: string[] = [`## Advisor 独立评审：${input.topic}`, ""];

  if (input.forwardedSkill?.name.trim()) {
    const skillName = input.forwardedSkill.name.trim().replace(/^[/\$]+/, "");
    sections.push(
      `Invoke the \`${skillName}\` skill against this task. Load it via the Skill tool before doing anything else.`,
      input.forwardedSkill.args?.trim() ? `Skill arguments: ${input.forwardedSkill.args.trim()}` : "",
      "",
    );
  }

  sections.push("### 核心问题", input.question.trim());

  if (input.considered?.trim()) {
    sections.push("", "### 已考虑与已排除的思路", input.considered.trim());
  }

  if (input.sourceTask) {
    sections.push(
      "",
      `### 待审查的子任务上下文`,
      `- 来源任务：${input.sourceTask.title} (${input.sourceTask.id})`,
      `- 原执行模型：${input.sourceTask.provider ?? "未知"}`,
      `- 任务目标：${input.sourceTask.mandate}`,
    );
    if (input.sourceSummary?.trim()) {
      sections.push("", "#### 来源子任务最新输出", input.sourceSummary.trim());
    }
  }

  if (input.relevantFiles && input.relevantFiles.length > 0) {
    sections.push(
      "",
      "### 相关文件（请直接读取核实）",
      ...input.relevantFiles.map((f) => `- \`${f}\``),
    );
  }

  sections.push(
    "",
    "### 评审要求",
    "请给出清晰的判断与建议（give a recommendation with reasoning）：明确指出潜在遗漏、边界风险、替代方案及最终推荐。",
    "",
    NO_EDITS_SUFFIX,
  );

  return sections.filter((line) => line !== undefined).join("\n");
}
