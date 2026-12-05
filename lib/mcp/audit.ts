import { db } from "@/lib/db";
import { normalizeFaq, type FaqEntry } from "@/lib/curriculum/content";
import { FILLER_PHRASES, lintLesson } from "./lint";
import { findTypography } from "./typography";

/**
 * Completeness and depth audit of a course (docs/specs/mcp-authoring.md, section 8.3).
 *
 * It checks presence and thresholds, never quality: a course that passes is complete on paper, not good. It finds what
 * is missing, hollow (filler phrases), unsourced or too thin, so the author can fix it before a human reads it.
 * `loadAuditInput` reads the database; `auditCourseData` is pure and carries every rule (tested without a database).
 */

export interface AuditLesson {
  id: string;
  title: string;
  content: string;
  duration: number | null;
  isPreview: boolean;
  /** Needs a paid right on an OPEN course. */
  paidOnly?: boolean;
  hasVideo: boolean;
  transcript: string | null;
  resources: number;
}
export interface AuditQuestion {
  options: string[];
  correct: number;
  explanation: string | null;
}
export interface AuditModule {
  id: string;
  title: string;
  lessons: AuditLesson[];
  quizzes: { id: string; questions: AuditQuestion[] }[];
  supports: number;
}
export interface AuditInput {
  course: {
    title: string;
    description: string;
    objectives: string[];
    faq: FaqEntry[];
    publicPrerequisites: string | null;
    publicStructure: string | null;
    publicResources: string | null;
    publicEvaluation: string | null;
    previewEnabled: boolean;
    thumbnail: string | null;
    tags: number;
    /** FREE, PREMIUM or OPEN (lessons free to follow, assessments paid). */
    accessTier?: string;
  };
  modules: AuditModule[];
  exam: { questions: number; passingScore: number; timeLimit: number | null; published: boolean } | null;
}

export type CheckLevel = "required" | "recommended";
export interface AuditFinding {
  level: CheckLevel;
  rule: string;
  message: string;
}
export interface AuditReport {
  /** True when no `required` finding is left. Says nothing about quality. */
  complete: boolean;
  required: number;
  recommended: number;
  course: AuditFinding[];
  modules: { id: string; title: string; lessons: number; findings: AuditFinding[] }[];
  lessons: { id: string; title: string; words: number; readingMinutes: number; findings: AuditFinding[] }[];
  /** What no tool of this server can do: a human does it in the builder. */
  forHumans: string[];
  note: string;
}

export const MIN_OBJECTIVES = 3;
export const MAX_OBJECTIVES = 8;
export const MIN_FAQ = 3;
export const MIN_LESSONS_PER_MODULE = 3;
export const MIN_QUIZ_QUESTIONS = 6;
export const MIN_EXAM_QUESTIONS_PER_MODULE = 2;
export const MIN_EXPLANATION_LENGTH = 20;

const req = (rule: string, message: string): AuditFinding => ({ level: "required", rule, message });
const rec = (rule: string, message: string): AuditFinding => ({ level: "recommended", rule, message });

const VERIFIED = /derni[èe]re\s+v[ée]rification\s*:\s*\d{4}-\d{2}-\d{2}/i;
const LESSON_VERIFIED = /v[ée]rifi[ée]e?s?\s*(?:le|:)?\s*\d{4}-\d{2}-\d{2}/i;
const LINK = /https?:\/\/[^\s)"'<>]+/i;
const hasCode = (c: string) => /```|<pre[\s>]/i.test(c);

/** A heading whose text starts with `title` (Markdown `##`/`###` or HTML h2/h3), accents and case ignored. */
function hasSection(content: string, title: string): boolean {
  const t = title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const plain = content.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\n)\\s*#{2,4}\\s*${escaped}`).test(plain) || new RegExp(`<h[2-4][^>]*>\\s*${escaped}`).test(plain);
}

const LAB_SECTIONS = ["Objectif", "Énoncé", "Critères de réussite", "Solution"] as const;
const labSectionsPresent = (content: string) => LAB_SECTIONS.filter((s) => hasSection(content, s));
/** A lesson is a lab when it carries at least two of the lab sections (spec section 9). */
const isLab = (content: string) => labSectionsPresent(content).length >= 2;

function fillerIn(text: string): string[] {
  const lower = text.toLowerCase();
  return FILLER_PHRASES.filter((p) => lower.includes(p));
}

function auditCourseFields(input: AuditInput): AuditFinding[] {
  const { course, modules, exam } = input;
  const out: AuditFinding[] = [];
  if (course.objectives.length < MIN_OBJECTIVES || course.objectives.length > MAX_OBJECTIVES) {
    out.push(req("objectives", `${course.objectives.length} objectif(s) : il en faut de ${MIN_OBJECTIVES} à ${MAX_OBJECTIVES}, chacun mesurable (« à la fin, vous savez… »).`));
  }
  if (!VERIFIED.test(course.description)) {
    out.push(req("last-verified", "La description doit porter « Dernière vérification : AAAA-MM-JJ »."));
  }
  if (!/à relire/i.test(course.description)) {
    out.push(rec("to-review", "Ajouter « À relire » dans la description tant qu'un humain n'a pas relu la formation."));
  }
  if (course.faq.length < MIN_FAQ) out.push(req("faq", `${course.faq.length} question(s) en FAQ : au moins ${MIN_FAQ}, celles qu'un vrai apprenant poserait.`));
  const publicFields: [string, string | null][] = [
    ["publicPrerequisites", course.publicPrerequisites],
    ["publicStructure", course.publicStructure],
    ["publicResources", course.publicResources],
    ["publicEvaluation", course.publicEvaluation],
  ];
  for (const [name, value] of publicFields) {
    if (!value?.trim()) out.push(req("public-fields", `Champ public « ${name} » vide (set_course_extras).`));
  }
  const text = [course.description, ...course.objectives, ...course.faq.flatMap((e) => [e.q, e.a]), ...publicFields.map(([, v]) => v ?? "")].join("\n");
  for (const phrase of fillerIn(text)) out.push(req("filler", `Formule creuse dans la fiche de la formation : « ${phrase} ».`));
  const typography = findTypography(`${course.title}\n${text}`);
  if (typography.total > 0) {
    out.push(req("typography", `Caractères typographiques à éviter dans la fiche de la formation : ${typography.found.map((f) => `${f.count} ${f.mark}`).join(", ")}. Les remplacer par - ' " et ...`));
  }

  const previews = modules.flatMap((m) => m.lessons).filter((l) => l.isPreview).length;
  if (!course.previewEnabled) out.push(req("preview", "L'aperçu gratuit est désactivé (previewEnabled) : décidez-le explicitement avec set_course_extras."));
  if (previews < 1 || previews > 2) out.push(req("preview", `${previews} leçon(s) d'aperçu : choisir 1 ou 2 leçons qui donnent envie (set_lesson_flags, isPreview).`));
  if (course.tags < 1) out.push(rec("tags", "Aucune étiquette : en choisir parmi list_tags."));

  const lessons = modules.flatMap((m) => m.lessons);
  if (course.accessTier === "OPEN") {
    const freeLabs = lessons.filter((l) => isLab(l.content) && !l.paidOnly).length;
    if (freeLabs > 0) out.push(rec("open-tier", `Cours OPEN : ${freeLabs} lab(s) restent gratuits. Les labs sont payants avec les quiz et l'examen : set_lesson_flags, paidOnly.`));
  }
  if (!lessons.some((l) => /projet/i.test(l.title) && /crit[èe]res/i.test(l.content))) {
    out.push(req("final-project", "Pas de leçon « projet final » avec des critères de réussite."));
  }
  if (!exam) {
    out.push(rec("exam", "Pas d'examen final. Acceptable si la formation n'est pas certifiante ; sinon set_final_exam."));
  } else if (exam.questions < modules.length * MIN_EXAM_QUESTIONS_PER_MODULE) {
    out.push(req("exam", `Examen de ${exam.questions} question(s) pour ${modules.length} module(s) : au moins ${MIN_EXAM_QUESTIONS_PER_MODULE} par module pour les couvrir tous.`));
  }
  if (modules.length === 0) out.push(req("modules", "Aucun module."));
  return out;
}

function auditQuiz(module: AuditModule): AuditFinding[] {
  const out: AuditFinding[] = [];
  if (module.quizzes.length === 0) return [req("quiz", "Pas de quiz (set_module_quiz).")];
  const questions = module.quizzes.flatMap((q) => q.questions);
  if (questions.length < MIN_QUIZ_QUESTIONS) out.push(req("quiz", `Quiz de ${questions.length} question(s) : au moins ${MIN_QUIZ_QUESTIONS}.`));
  if (questions.length < module.lessons.length) out.push(req("quiz-coverage", `${questions.length} question(s) pour ${module.lessons.length} leçon(s) : au moins une par leçon pour toutes les couvrir.`));
  const bare = questions.filter((q) => (q.explanation?.trim().length ?? 0) < MIN_EXPLANATION_LENGTH).length;
  if (bare > 0) out.push(req("quiz-explanations", `${bare} question(s) sans explication utile.`));
  if (questions.length >= 4 && new Set(questions.map((q) => q.correct)).size === 1) {
    out.push(req("quiz-variety", "La bonne réponse est toujours à la même position : varier."));
  }
  if (questions.length >= 4 && questions.every((q) => q.options.length === questions[0].options.length) && questions[0].options.length === 2) {
    out.push(rec("quiz-variety", "Toutes les questions sont vrai/faux : mêler des questions à 4 réponses."));
  }
  return out;
}

function auditModule(module: AuditModule): AuditFinding[] {
  const out: AuditFinding[] = [];
  if (module.lessons.length < MIN_LESSONS_PER_MODULE) out.push(req("lessons", `${module.lessons.length} leçon(s) : au moins ${MIN_LESSONS_PER_MODULE} par module.`));
  if (module.supports < 1) out.push(req("support", "Pas de support visuel qui résume le module (set_module_support)."));
  out.push(...auditQuiz(module));
  const labs = module.lessons.filter((l) => isLab(l.content));
  if (labs.length === 0) {
    out.push(req("lab", `Aucun lab : une leçon avec les sections ${LAB_SECTIONS.map((s) => `« ${s} »`).join(", ")} (guide fygs://guide/lab-format).`));
  }
  for (const lab of labs) {
    const missing = LAB_SECTIONS.filter((s) => !hasSection(lab.content, s));
    if (missing.length > 0) out.push(req("lab-format", `Lab « ${lab.title} » : section(s) manquante(s) ${missing.map((s) => `« ${s} »`).join(", ")}.`));
    if (!hasCode(lab.content)) out.push(req("lab-format", `Lab « ${lab.title} » : aucun bloc de code de départ.`));
  }
  return out;
}

function auditLesson(lesson: AuditLesson): { words: number; readingMinutes: number; findings: AuditFinding[] } {
  const out: AuditFinding[] = [];
  if (!lesson.content.trim()) {
    return { words: 0, readingMinutes: 0, findings: [req("empty", "Leçon sans texte.")] };
  }
  const report = lintLesson(lesson.content);
  const lab = isLab(lesson.content);
  for (const issue of report.issues) {
    if (issue.rule === "too-short" || issue.rule === "too-long") {
      if (!lab) out.push(req(issue.rule, issue.message));
    } else if (issue.rule === "filler") out.push(req("filler", issue.message));
    else if (issue.rule === "no-failure-case") out.push(req("failure-case", issue.message));
    else if (issue.rule === "code-language") out.push(rec("code-language", issue.message));
    else out.push(req(issue.rule, issue.message));
  }
  if (!lab) {
    if (!hasSection(lesson.content, "Pièges courants")) out.push(req("pitfalls", "Section « Pièges courants » absente."));
    if (!/(à retenir|r[ée]capitulatif|en r[ée]sum[ée])/i.test(lesson.content)) out.push(req("recap", "Récapitulatif de 3 points absent (« À retenir »)."));
    if (!hasCode(lesson.content)) out.push(rec("example", "Aucun exemple en bloc de code : garder une leçon sans code seulement si le sujet n'en demande pas."));
  }
  if (!LINK.test(lesson.content) || !LESSON_VERIFIED.test(lesson.content)) {
    out.push(req("sources", "Sources absentes : un lien vers la source officielle et « vérifié le AAAA-MM-JJ »."));
  }
  if (lesson.resources < 1) out.push(req("resources", "Aucune ressource : ajouter au moins la source primaire (add_resource)."));
  if (!lesson.duration) out.push(req("duration", "Durée non renseignée (set_lesson_flags, en secondes)."));
  if (lesson.hasVideo && !lesson.transcript?.trim()) out.push(req("transcript", "Leçon vidéo sans transcription."));
  return { words: report.words, readingMinutes: report.readingMinutes, findings: out };
}

function humanTodo(input: AuditInput): string[] {
  const todo = [
    "Relire chaque leçon : faits, versions, liens, code exécuté (rien ne remplace cette relecture).",
    "Réassigner la formation au formateur réel avant publication (le nom affiché est celui du formateur).",
    "Publier les leçons, puis la formation, dans le builder (le MCP ne publie rien).",
  ];
  if (!input.course.thumbnail) todo.push("Ajouter une couverture (set_course_cover avec une vraie image, ou dans le builder).");
  else if (input.course.thumbnail.includes("/draft-cover_")) todo.push("Remplacer la couverture provisoire dessinée par le serveur par une vraie image (dans le builder).");
  todo.push("Fixer l'offre et le prix.");
  if (input.exam && !input.exam.published) todo.push("Publier l'examen final (il reste non publié).");
  if (/à relire/i.test(input.course.description)) todo.push("Retirer la mention « À relire » de la description une fois la relecture faite.");
  return todo;
}

export function auditCourseData(input: AuditInput): AuditReport {
  const course = auditCourseFields(input);
  const modules = input.modules.map((m) => ({ id: m.id, title: m.title, lessons: m.lessons.length, findings: auditModule(m) }));
  const lessons = input.modules
    .flatMap((m) => m.lessons)
    .map((l) => ({ id: l.id, title: l.title, ...auditLesson(l) }))
    .filter((l) => l.findings.length > 0);
  const all = [...course, ...modules.flatMap((m) => m.findings), ...lessons.flatMap((l) => l.findings)];
  const required = all.filter((f) => f.level === "required").length;
  return {
    complete: required === 0,
    required,
    recommended: all.length - required,
    course,
    modules: modules.filter((m) => m.findings.length > 0),
    lessons,
    forHumans: humanTodo(input),
    note: "Cet audit vérifie la présence et des seuils, pas la qualité. « complete » ne remplace pas la relecture humaine. Un manque volontaire doit être justifié à l'utilisateur.",
  };
}

export async function loadAuditInput(courseId: string): Promise<AuditInput | null> {
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: {
      title: true,
      description: true,
      objectives: true,
      faq: true,
      publicPrerequisites: true,
      publicStructure: true,
      publicResources: true,
      publicEvaluation: true,
      previewEnabled: true,
      accessTier: true,
      thumbnail: true,
      _count: { select: { tags: true } },
      modules: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          title: true,
          lessons: {
            orderBy: { order: "asc" },
            select: { id: true, title: true, content: true, duration: true, isPreview: true, paidOnly: true, videoUrl: true, transcript: true, _count: { select: { resources: true } } },
          },
          quizzes: { select: { id: true, questions: { orderBy: { order: "asc" }, select: { options: true, correct: true, explanation: true } } } },
          _count: { select: { supports: true } },
        },
      },
      finalExam: { select: { questions: true, passingScore: true, timeLimit: true, published: true } },
    },
  });
  if (!course) return null;
  return {
    course: {
      title: course.title,
      description: course.description ?? "",
      objectives: course.objectives,
      faq: normalizeFaq(course.faq),
      publicPrerequisites: course.publicPrerequisites,
      publicStructure: course.publicStructure,
      publicResources: course.publicResources,
      publicEvaluation: course.publicEvaluation,
      previewEnabled: course.previewEnabled,
      thumbnail: course.thumbnail,
      tags: course._count.tags,
      accessTier: course.accessTier,
    },
    modules: course.modules.map((m) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        content: l.content ?? "",
        duration: l.duration,
        isPreview: l.isPreview,
        paidOnly: l.paidOnly,
        hasVideo: Boolean(l.videoUrl?.trim()),
        transcript: l.transcript,
        resources: l._count.resources,
      })),
      quizzes: m.quizzes,
      supports: m._count.supports,
    })),
    exam: course.finalExam
      ? {
          questions: Array.isArray(course.finalExam.questions) ? course.finalExam.questions.length : 0,
          passingScore: course.finalExam.passingScore,
          timeLimit: course.finalExam.timeLimit,
          published: course.finalExam.published,
        }
      : null,
  };
}

export async function auditCourse(courseId: string): Promise<AuditReport | null> {
  const input = await loadAuditInput(courseId);
  return input ? auditCourseData(input) : null;
}
