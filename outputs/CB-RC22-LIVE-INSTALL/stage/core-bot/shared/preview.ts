const segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : undefined;

function* graphemes(text: string) {
  if (segmenter) {
    for (const part of segmenter.segment(text)) yield part.segment;
  } else {
    // Older native runtimes can lack Intl.Segmenter. Pair regional indicators
    // and keep modifiers, combining marks and ZWJ sequences with their base.
    const cluster = /\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200d.[\p{Mark}\p{Emoji_Modifier}]*)*/gu;
    for (const part of text.matchAll(cluster)) yield part[0];
  }
}

// Single-line previews contain text only. Keep full Markdown in the transcript.
export function messagePreview(text: string, limit = 96) {
  if (limit <= 0) return "";
  const plain = text
    .replace(/^\x60{3}[^\n]*/gm, "")
    .replace(/^\s*(?:#{1,6}|[-+*>])\s+/gm, "")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|\x60/g, "")
    .replace(/(^|[^\w\\])([*_])(?=\S)([^\n]*?\S)\2(?!\w)/g, "$1$3")
    .replace(/\s+/g, " ")
    .trim();
  const chars: string[] = [];
  for (const char of graphemes(plain)) {
    if (chars.length === limit) return chars.slice(0, -1).join("") + "…";
    chars.push(char);
  }
  return plain;
}
