import { CODE_LANGUAGES } from "@/lib/curriculum/content";
import { findTypography } from "./typography";

/**
 * Mechanical checks on a lesson, shared by the `lint_lesson` tool and (later) `audit_course`
 * (docs/specs/mcp-authoring.md, section 8.2). They find filler and structural problems; they cannot judge whether a
 * lesson is good, and a lesson that passes is not thereby reviewed.
 */

export type LintSeverity = "error" | "warning";
export interface LintIssue {
  severity: LintSeverity;
  rule: string;
  message: string;
}
export interface LintReport {
  words: number;
  readingMinutes: number;
  issues: LintIssue[];
}

/** Hollow phrases that would stay true in any course. Matched on a lower-cased text, accents kept. */
export const FILLER_PHRASES = [
  "dans le monde d'aujourd'hui",
  "dans le monde actuel",
  "il est essentiel de",
  "il est important de noter",
  "il convient de noter",
  "de plus en plus",
  "révolutionne",
  "révolutionnaire",
  "puissant outil",
  "outil puissant",
  "n'hésitez pas",
  "à l'ère de",
  "plongeons dans",
  "dans cet article",
  "en conclusion",
  "game changer",
] as const;

const WORDS_PER_MINUTE = 180;
const MIN_MINUTES = 8;
const MAX_MINUTES = 12;
const KNOWN_LANGUAGES = new Set<string>(CODE_LANGUAGES.map((l) => l.value));
// aliases the highlighter and the authors commonly use for the same language
const LANGUAGE_ALIASES = new Set(["js", "ts", "sh", "shell", "html", "yml", "py", "jsx", "tsx", "text", "txt", "md", "markdown", "diff", "dockerfile", "toml", "ini"]);

const stripCode = (content: string) => content.replace(/```[\s\S]*?```/g, " ").replace(/<pre[\s\S]*?<\/pre>/gi, " ");
const stripTags = (content: string) => content.replace(/<[^>]+>/g, " ");

export function lintLesson(content: string): LintReport {
  const issues: LintIssue[] = [];
  const prose = stripTags(stripCode(content));
  const words = prose.split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.round((words / WORDS_PER_MINUTE) * 10) / 10;

  if (/<\s*(script|iframe|object|embed|style)\b/i.test(content) || /\son[a-z]+\s*=/i.test(content)) {
    issues.push({ severity: "error", rule: "unsafe-html", message: "Balises ou attributs actifs interdits (script, iframe, gestionnaires on…) : le serveur les retire." });
  }
  const typography = findTypography(content);
  if (typography.total > 0) {
    issues.push({
      severity: "warning",
      rule: "typography",
      message: `Caractères typographiques à éviter : ${typography.found.map((f) => `${f.count} ${f.mark}`).join(", ")}. Écrire avec - ' " et ... (le serveur les remplace à l'écriture, hors code).`,
    });
  }
  if (readingMinutes < MIN_MINUTES) {
    issues.push({ severity: "warning", rule: "too-short", message: `Environ ${readingMinutes} min de lecture : la cible est de ${MIN_MINUTES} à ${MAX_MINUTES} min (hors code).` });
  } else if (readingMinutes > MAX_MINUTES) {
    issues.push({ severity: "warning", rule: "too-long", message: `Environ ${readingMinutes} min de lecture : au-delà de ${MAX_MINUTES} min, scinder la leçon.` });
  }

  const lower = prose.toLowerCase();
  for (const phrase of FILLER_PHRASES) {
    if (lower.includes(phrase)) {
      issues.push({ severity: "warning", rule: "filler", message: `Formule creuse : « ${phrase} ». Dire la chose précise à la place.` });
    }
  }

  for (const match of content.matchAll(/```([^\s`]*)/g)) {
    const language = match[1].toLowerCase();
    if (language && !KNOWN_LANGUAGES.has(language) && !LANGUAGE_ALIASES.has(language)) {
      issues.push({ severity: "warning", rule: "code-language", message: `Langage de code « ${language} » inconnu de la plateforme.` });
    }
  }

  if (/\b(AKIA[0-9A-Z]{16}|sk_live_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,})\b/.test(content)) {
    issues.push({ severity: "error", rule: "secret", message: "Une chaîne ressemble à une vraie clé d'API. Utiliser une valeur factice évidente." });
  }
  if (!/(erreur|piège|piege|attention|échec|echec|bug)/i.test(prose)) {
    issues.push({ severity: "warning", rule: "no-failure-case", message: "Aucun cas d'échec ou piège courant repéré : chaque leçon doit en montrer au moins un." });
  }
  return { words, readingMinutes, issues };
}
