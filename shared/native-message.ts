import type { ChatMessage, TargetScope } from "./contracts";

// The native composer sends plain Markdown. Keep the quoted words readable
// for the provider even if the original message is later edited or recalled.
type Quote = Required<Pick<ChatMessage, "replyToMessageId" | "quotedText" | "quotedRole">>;
export function quotedPrompt(quote: Quote) {
  const name = quote.quotedRole === "bot" ? "Core Bot" : "我";
  return (
    "> " +
    name +
    " · #" +
    quote.replyToMessageId.slice(-8) +
    "\n> " +
    quote.quotedText.replace(/\r?\n/g, "\n> ") +
    "\n\n"
  );
}

export function quotedDraft(text: string, history: readonly ChatMessage[]) {
  const header = /^> (Core Bot|我) · #([\w-]{1,8})\r?\n/.exec(text);
  if (!header) return;
  const tail = text.slice(header[0].length).replace(/\r\n/g, "\n");
  const cut = tail.indexOf("\n\n");
  if (cut < 0) return;
  const lines = tail.slice(0, cut).split("\n");
  if (!lines.every((line) => line.startsWith("> "))) return;
  const quotedRole: Quote["quotedRole"] = header[1] === "我" ? "user" : "bot";
  const sources = history.filter((m) => m.role === quotedRole && m.id.slice(-8) === header[2]);
  if (sources.length !== 1) return;
  const quotedText = lines.map((line) => line.slice(2)).join("\n");
  if (!quotedText.trim() || !sources[0].text.includes(quotedText)) return;
  const quote: Quote & Pick<ChatMessage, "quotedEditedAt"> = {
    replyToMessageId: sources[0].id,
    quotedText,
    quotedRole,
    quotedEditedAt: sources[0].editedAt,
  };
  return { quote, draft: tail.slice(cut + 2) };
}

export function nativeBody(text: string, history: readonly ChatMessage[]) {
  const parts = quotedDraft(text, history);
  if (!parts?.draft.trim()) return { text };
  return { ...parts.quote, text: parts.draft.trim() };
}

export function scopeLabel(scope?: TargetScope) {
  return [scope?.hostLabel || scope?.serverId, scope?.projectName].filter(Boolean).join(" / ");
}
