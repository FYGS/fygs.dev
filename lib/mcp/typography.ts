/**
 * Plain typography for everything the assistant writes (docs/specs/mcp-authoring.md, amendment 10).
 *
 * Long dashes, curly quotes, the one-character ellipsis, arrows, typographic bullets and the invisible or non-breaking
 * spaces are the marks of generated text, and they break copy-paste and search. Every text a write tool receives is
 * rewritten with the plain keyboard characters before it is stored. Code is left alone: fenced blocks, inline code and
 * `<pre>` / `<code>` elements are never touched. The French guillemets are ordinary French typography and stay.
 */

const CODE = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>/gi;

/** [what is found, why it is reported]. */
const MARKS: [RegExp, string][] = [
  [/[\u2013\u2014\u2015]/g, "tirets longs"],
  [/[\u2010\u2011\u2012\u2212]/g, "tirets typographiques"],
  [/\u2026/g, "points de suspension en un caractère"],
  [/[\u2018\u2019\u201A\u201B\u2032]/g, "apostrophes courbes"],
  [/[\u201C\u201D\u201E\u201F\u2033]/g, "guillemets courbes"],
  [/[\u2192\u21D2\u2190\u21D0\u2194]/g, "flèches"],
  [/[\u2022\u25CF\u25AA\u25E6]/g, "puces typographiques"],
  [/[\u00A0\u202F\u2007\u2009\u200A\u2002\u2003]/g, "espaces insécables ou fines"],
  [/[\u200B\u200C\u200D\u2060\uFEFF]/g, "caractères invisibles"],
];

/** Splits a text into prose and code parts so that only the prose is rewritten. */
function mapProse(text: string, fn: (prose: string) => string): string {
  let out = "";
  let last = 0;
  for (const match of text.matchAll(CODE)) {
    const start = match.index ?? 0;
    out += fn(text.slice(last, start)) + match[0];
    last = start + match[0].length;
  }
  return out + fn(text.slice(last));
}

function plain(prose: string): string {
  return prose
    .replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u00A0\u202F\u2007\u2009\u200A\u2002\u2003]/g, " ")
    // a long dash: spaced on either side it becomes a spaced hyphen, glued between two words or digits a plain hyphen
    .replace(/(\S)([ 	]*)[\u2013\u2014\u2015]([ 	]*)(\S)/g, (_all, before: string, left: string, right: string, after: string) =>
      left || right ? `${before} - ${after}` : `${before}-${after}`,
    )
    .replace(/[\u2013\u2014\u2015]/g, "-")
    .replace(/[\u2010\u2011\u2012\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2192\u21D2]/g, "->")
    .replace(/[\u2190\u21D0]/g, "<-")
    .replace(/\u2194/g, "<->")
    .replace(/[\u2022\u25CF\u25AA\u25E6]/g, "-");
}

/** The text with plain characters in its prose parts. */
export function normalizeTypography(text: string): string {
  return mapProse(text, plain);
}

/** What `normalizeTypography` would change: the names of the marks found in the prose and their number. */
export function findTypography(text: string): { total: number; found: { mark: string; count: number }[] } {
  const counts = new Map<string, number>();
  mapProse(text, (prose) => {
    for (const [pattern, name] of MARKS) {
      const n = prose.match(pattern)?.length ?? 0;
      if (n > 0) counts.set(name, (counts.get(name) ?? 0) + n);
    }
    return prose;
  });
  const found = [...counts].map(([mark, count]) => ({ mark, count }));
  return { total: found.reduce((sum, f) => sum + f.count, 0), found };
}

/** Keys whose value is an identifier, an address or an exact-match text and must reach the tool as it was sent. */
const UNTOUCHED_KEYS = new Set([
  "url",
  "imageBase64",
  "find",
  "dryRun",
  "slug",
  "color",
  "category",
  "level",
  "courseId",
  "moduleId",
  "lessonId",
  "quizId",
  "supportId",
  "pathId",
  "orderedIds",
  "tagIds",
]);

/** A copy of the arguments with every text rewritten; the number of characters changed comes with it. */
export function normalizeArguments<T>(value: T): { value: T; changed: number } {
  let changed = 0;
  const walk = (node: unknown, key?: string): unknown => {
    if (key && UNTOUCHED_KEYS.has(key)) return node;
    if (typeof node === "string") {
      const next = normalizeTypography(node);
      if (next !== node) changed += findTypography(node).total;
      return next;
    }
    if (Array.isArray(node)) return node.map((item) => walk(item, key));
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, walk(v, k)]));
    }
    return node;
  };
  return { value: walk(value) as T, changed };
}
