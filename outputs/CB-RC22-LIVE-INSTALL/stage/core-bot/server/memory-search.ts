import type { LiveRecord } from "./memory-journal";

export interface SearchFilter {
  targetServerId?: string;
  projectId?: string;
  scope?: string;
  kind?: LiveRecord["kind"];
  since?: string;
  until?: string;
  limit?: number;
}

export function normalize(text: string) {
  return text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
}

// Keep literal tokens for similarity checks. A search synonym must never
// prevent someone from saving a distinct fact.
export function terms(text: string) {
  const tokens: string[] = [];
  const parts = normalize(text).match(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? [];
  for (const part of parts) {
    if (!/\p{Script=Han}/u.test(part)) tokens.push(part);
    else {
      const chars = Array.from(part);
      if (chars.length === 1) tokens.push(part);
      for (let i = 1; i < chars.length; i++) tokens.push(chars[i - 1] + chars[i]);
    }
  }
  return tokens;
}

const stop = new Set(
  ("a an the and or for from on in to with is are what which how my our use using please " +
    "使用 用户 项目 什么 怎么 哪个 如何 是否 需要 这个 哪些 我们 请问 平时 最近 默认 要求 进行 是什么").split(" "),
);

// Small, inspectable vocabulary for common developer concepts. Shared
// concepts carry less weight than the original words.
const concepts = [
  ["部署", "上线", "发布", "deploy", "deployment", "release"],
  ["生产", "线上", "production", "prod"],
  ["构建", "编译", "build", "compile"],
  ["测试", "test"], ["审查", "评审", "review"], ["日志", "log"],
  ["存储", "数据库", "database", "db"], ["编辑器", "editor"],
  ["容器", "镜像", "container", "docker"], ["镜像", "registry", "镜像仓库"],
  ["依赖管理", "包管理", "package manager", "pnpm", "npm", "yarn", "pip", "poetry"],
  ["时区", "timezone", "time zone", "tz"],
  ["例会", "站会", "开会", "会议", "standup", "meeting"],
  ["早上", "早晨", "上午", "morning"],
  ["回答", "回复", "答复", "reply", "answer", "response"],
  ["格式", "风格", "format", "style"],
  ["要点", "列表", "分点", "bullet", "list"],
  ["中文", "chinese"], ["英文", "english"],
];
const aliases = new Map<string, string[]>();
const phrases = new Map<string, string>();
for (const [i, group] of concepts.entries()) {
  for (const word of group) {
    const tag = "#" + i;
    if (word.includes(" ") || (/\p{Script=Han}/u.test(word) && word.length > 2))
      phrases.set(word, tag);
    else {
      const root = stem(word);
      aliases.set(root, [...(aliases.get(root) ?? []), tag]);
    }
  }
}

function stem(word: string) {
  if (!/^[a-z]{4,}$/.test(word)) return word;
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (/(?:ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  if (word.length > 5 && /(ing|ed)$/.test(word))
    return word.replace(/(ing|ed)$/, "").replace(/([bdgmnprt])\1$/, "$1");
  return word;
}

function analyze(text: string) {
  const frequencies = new Map<string, number>();
  const add = (word: string) => frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  for (const word of terms(text)) {
    if (stop.has(word) || /^\p{Script=Han}$/u.test(word)) continue;
    const root = stem(word);
    add(root);
    for (const tag of aliases.get(root) ?? []) add(tag);
  }
  for (const [phrase, tag] of phrases) if (text.includes(phrase)) add(tag);
  return frequencies;
}

function documentFor(row: LiveRecord) {
  const text = normalize([row.topic, row.projectName, row.content].join(" "));
  // Use full identifiers for links, never individual segments such as "prod".
  const identifiers = normalize(row.content).match(/[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)+/g) ?? [];
  return { text, frequencies: analyze(text), links: new Set(identifiers.filter((s) => s.length >= 5)) };
}
const cache = new WeakMap<LiveRecord, ReturnType<typeof documentFor>>();
function document(row: LiveRecord) {
  let doc = cache.get(row);
  if (!doc) {
    doc = documentFor(row);
    cache.set(row, doc);
  }
  return doc;
}

function queryDate(query: string) {
  const iso = query.match(/\b(\d{4}-\d\d(?:-\d\d)?)\b/);
  const zh = query.match(/(?<!\d)(?:(\d{4})年)?(1[012]|0?[1-9])月(?:([0-3]?\d)日)?/);
  const date = iso?.[1] ?? (zh && [
    zh[1], zh[2].padStart(2, "0"), zh[3]?.padStart(2, "0"),
  ].filter(Boolean).join("-"));
  return {
    text: (iso || zh) ? query.replace((iso ?? zh)![0], " ").trim() : query,
    matches: (stamp: string) => !date || stamp.startsWith(date, !iso && !zh?.[1] ? 5 : 0),
  };
}

type Hit = { row: LiveRecord; score: number };

// Follow at most two rare identifier links from strong direct matches.
// The candidate pool is already filtered. Never bridge across project scopes.
function expand(hits: Hit[], rows: LiveRecord[]) {
  const seeds = hits.slice(0, 3).filter((h) => h.score >= hits[0].score * 0.35);
  if (!seeds.some((h) => document(h.row).links.size)) return;
  const index = new Map<string, LiveRecord[]>();
  for (const row of rows) {
    for (const key of document(row).links) {
      const group = index.get(key) ?? [];
      if (group.length < 5) group.push(row);
      index.set(key, group);
    }
  }
  const byRow = new Map(hits.map((hit) => [hit.row, hit]));
  let frontier = seeds;
  for (let depth = 0; depth < 2; depth++) {
    const next: Hit[] = [];
    for (const { row, score } of frontier) {
      for (const key of document(row).links) {
        const group = index.get(key)!;
        if (group.length > 4) continue;
        for (const candidate of group) {
          if (candidate.scope !== row.scope || candidate.targetServerId !== row.targetServerId ||
              candidate.projectId !== row.projectId ||
              (!row.projectId && candidate.projectName !== row.projectName)) continue;
          const prior = byRow.get(candidate);
          if (prior && prior.score >= score * 0.45) continue;
          const hit = prior ?? { row: candidate, score: 0 };
          hit.score = score * 0.45;
          if (!prior) {
            byRow.set(candidate, hit);
            hits.push(hit);
          }
          next.push(hit);
        }
      }
    }
    frontier = next;
  }
}

export function searchMemory(active: LiveRecord[], query: string, filter: SearchFilter, limit: number) {
  const since = filter.since ? Date.parse(filter.since) : -Infinity;
  const until = filter.until
    ? Date.parse(filter.until) + (filter.until.length === 10 ? 86_399_999 : 0)
    : Infinity;
  if (!(since <= until)) throw Error("记忆查询日期范围无效");
  const { text, matches } = queryDate(normalize(query));
  const rows = active.filter((r) =>
    (!filter.scope || r.scope === filter.scope) &&
    (!filter.kind || r.kind === filter.kind) &&
    (!filter.targetServerId || filter.targetServerId === r.targetServerId) &&
    (!filter.projectId || filter.projectId === r.projectId) &&
    matches(r.updatedAt) &&
    (!filter.since || Date.parse(r.updatedAt) >= since) &&
    (!filter.until || Date.parse(r.updatedAt) <= until),
  );
  if (!text || !rows.length) return rows.slice(0, limit);

  const queryTerms = [...analyze(text).keys()];
  if (!queryTerms.length)
    return /^\p{Script=Han}$/u.test(text)
      ? rows.filter((r) => document(r).text.includes(text)).slice(0, limit)
      : [];
  // BM25, with light length normalization for mixed Chinese/English notes.
  // Compute document frequencies inside the requested scope only.
  const df = queryTerms.map(() => 0);
  let length = 0;
  for (const row of rows) {
    const { frequencies } = document(row);
    length += frequencies.size;
    for (const [i, word] of queryTerms.entries()) if (frequencies.has(word)) df[i]++;
  }
  const average = Math.max(1, length / rows.length);
  const weights = df.map((n, i) => {
    // A generic term shared by almost the whole collection cannot by itself
    // answer a longer question. Literal phrase matches still count below.
    if (rows.length >= 10 && queryTerms.length > 1 && n >= rows.length * 0.8) return 0;
    const idf = Math.log(1 + (rows.length - n + 0.5) / (n + 0.5));
    return idf * (queryTerms[i].startsWith("#") ? 0.55 : 1);
  });
  const hits: Hit[] = [];
  for (const row of rows) {
    const doc = document(row);
    const k = 1.2 * (0.75 + 0.25 * doc.frequencies.size / average);
    let score = 0;
    for (const [i, word] of queryTerms.entries()) {
      const tf = doc.frequencies.get(word);
      if (tf) score += weights[i] * (tf * 2.2) / (tf + k);
    }
    if (doc.text.includes(text)) score += 2;
    if (score > 0) hits.push({ row, score });
  }
  const rank = (a: Hit, b: Hit) => b.score - a.score;
  hits.sort(rank);
  if (hits.length && queryTerms.length > 1 && limit > 1) {
    expand(hits, rows);
    hits.sort(rank);
  }
  return hits.slice(0, limit).map((h) => h.row);
}
