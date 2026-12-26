import type { ChatMessage, TargetScope } from "../shared/contracts";
import type { MemoryJournal } from "./memory-journal";

export function contextFor(
  memory: MemoryJournal,
  history: ChatMessage[],
  query: string,
  scope?: TargetScope,
  quote?: string,
  includeContext = true,
) {
  const matches = (m: { targetServerId?: string; projectId?: string }) =>
    !!scope?.serverId &&
    !!scope.projectId &&
    m.targetServerId === scope.serverId &&
    m.projectId === scope.projectId;
  const eligible = (m: ChatMessage) =>
    m.role !== "notice" && ((!m.targetServerId && !m.projectId && !m.target) || matches(m));
  const visible = history.filter(eligible);
  const quoted = quote && visible.find((m) => m.id === quote);
  if (!includeContext)
    return { quote: quoted ? quoted.text : undefined, recent: [], matches: [], notes: [], older: [] };
  const notes = memory
    .active()
    .filter((m) =>
      m.scope === "project" ? matches(m) : !m.targetServerId && !m.projectId && !m.projectName,
    );
  const ids = new Set(notes.map((n) => n.id));
  const found = memory.search(query, {}, 50).filter((m) => ids.has(m.id));
  const recent = visible.slice(-12);
  const older = visible
    .slice(0, -12)
    .filter((m) => m.text.includes(query))
    .slice(-3);
  // Data only. Never concatenate this into a worker mandate or routing input.
  return {
    quote: quoted ? quoted.text : undefined,
    recent: recent.map((m) => ({ role: m.role, text: m.text })),
    matches: found.slice(0, 8).map((n) => n.content),
    notes: [...notes.filter(matches), ...notes.filter((n) => !matches(n))].slice(0, 12).map((n) => n.content),
    older: older.map((m) => m.text),
  };
}
