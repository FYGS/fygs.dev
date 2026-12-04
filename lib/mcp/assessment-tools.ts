import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { updateCourseInfo } from "@/lib/curriculum/courses";
import { createQuiz, createSupport, saveExam, updateQuiz, updateSupport, MAX_OPTIONS, MIN_OPTIONS } from "@/lib/curriculum/assessments";
import { checkContent, dryRun, failure, id, resolveWritable, runWrite, writeAnnotations } from "./write-core";
import type { McpPrincipal } from "./token";

/**
 * Assessments, supports and course-level extras of the MCP authoring server (docs/specs/mcp-authoring.md, step M3).
 *
 * Same rules as the other write tools (write-core.ts): the account must own a draft course, every call counts against
 * the daily cap and leaves an audit row. Nothing here publishes: the final exam stays unpublished, and the quizzes and
 * supports of a course are shown to learners only when a human publishes the course.
 */

/** A question as the model writes it. The explanation is mandatory here (a stricter rule than the builder: spec section 8). */
const question = z.object({
  question: z.string().min(8).max(500).describe("L'énoncé, au moins une phrase complète"),
  options: z.array(z.string().min(1).max(300)).min(MIN_OPTIONS).max(MAX_OPTIONS).describe("Les réponses proposées, toutes plausibles"),
  correct: z.number().int().min(0).max(MAX_OPTIONS - 1).describe("Position de la bonne réponse dans options, à partir de 0"),
  explanation: z.string().min(20).max(1200).describe("Pourquoi cette réponse est la bonne et pourquoi les autres sont fausses"),
});

const slide = z.object({
  title: z.string().min(1).max(150),
  content: z.string().min(1).max(8000).describe("HTML simple : p, ul, ol, li, strong, em, code, pre, h3, table. Pas de script."),
});

const faqEntry = z.object({ q: z.string().min(5).max(300), a: z.string().min(10).max(2000) });
const publicText = z.string().max(4000).nullable().optional();

export function registerAssessmentTools(server: McpServer, principal: McpPrincipal): void {
  server.registerTool(
    "set_module_quiz",
    {
      title: "Écrire le quiz d'un module",
      description:
        "Crée le quiz d'un module, ou remplace son contenu si `quizId` est donné. Chaque question a 2 à 6 réponses, une seule bonne, et une explication. Si le module a déjà un quiz et que `quizId` manque, l'appel est refusé (pas de doublon).",
      inputSchema: {
        moduleId: id,
        quizId: id.optional().describe("Quiz existant à remplacer"),
        title: z.string().min(3).max(150),
        questions: z.array(question).min(1).max(40),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ moduleId, quizId, title, questions, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { moduleId });
      if (!resolved.ok) return failure(resolved.error);
      const courseId = resolved.target.course.id;
      const existing = await db.quiz.findMany({ where: { moduleId }, select: { id: true } });
      if (quizId && !existing.some((q) => q.id === quizId)) return failure("Introuvable ou non modifiable par ce compte.");
      if (!quizId && existing.length > 0) {
        return failure(`Ce module a déjà un quiz (${existing.map((q) => q.id).join(", ")}). Passez quizId pour le remplacer.`);
      }
      return runWrite({
        tool: "set_module_quiz",
        principal,
        dryRun: dry,
        plan: { moduleId, quizId: quizId ?? null, title, questions: questions.length },
        target: resolved.target,
        targetType: "Quiz",
        execute: async () => {
          if (quizId) {
            const updated = await updateQuiz(quizId, { title, questions });
            return updated.success ? { success: true, quizId, questions: questions.length } : updated;
          }
          const created = await createQuiz(courseId, moduleId, { title, questions });
          return created.success ? { success: true, quizId: created.quizId, questions: questions.length } : created;
        },
      });
    },
  );

  server.registerTool(
    "set_final_exam",
    {
      title: "Écrire l'examen final",
      description:
        "Crée ou remplace l'examen final de la formation. L'examen reste non publié : un humain le publie dans le builder. Il doit couvrir tous les modules.",
      inputSchema: {
        courseId: id,
        title: z.string().min(3).max(150),
        description: z.string().max(1000).optional(),
        passingScore: z.number().int().min(1).max(100).describe("Pourcentage de bonnes réponses nécessaire"),
        timeLimit: z.number().int().min(1).max(600).nullable().describe("Minutes, ou null pour aucune limite"),
        questions: z.array(question).min(1).max(100),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ courseId, dryRun: dry, ...exam }) => {
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "set_final_exam",
        principal,
        dryRun: dry,
        plan: { courseId, title: exam.title, passingScore: exam.passingScore, timeLimit: exam.timeLimit, questions: exam.questions.length },
        target: resolved.target,
        targetType: "FinalExam",
        execute: async () => {
          const saved = await saveExam(courseId, { ...exam, published: false });
          return saved.success ? { success: true, questions: exam.questions.length, published: false } : saved;
        },
      });
    },
  );

  server.registerTool(
    "set_module_support",
    {
      title: "Écrire le support visuel d'un module",
      description:
        "Crée le support (diapositives titre + contenu) d'un module, ou le remplace si `supportId` est donné. Un support résume le module : les idées à retenir, un schéma en liste ou en tableau, les compromis.",
      inputSchema: {
        moduleId: id,
        supportId: id.optional().describe("Support existant à remplacer"),
        title: z.string().min(3).max(150),
        slides: z.array(slide).min(1).max(30),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ moduleId, supportId, title, slides, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { moduleId });
      if (!resolved.ok) return failure(resolved.error);
      const courseId = resolved.target.course.id;
      const checked = checkContent(slides.map((s) => s.content).join("\n"));
      if (checked.blocked) return failure(checked.blocked);
      const existing = await db.visualSupport.findMany({ where: { moduleId }, select: { id: true } });
      if (supportId && !existing.some((s) => s.id === supportId)) return failure("Introuvable ou non modifiable par ce compte.");
      if (!supportId && existing.length > 0) {
        return failure(`Ce module a déjà un support (${existing.map((s) => s.id).join(", ")}). Passez supportId pour le remplacer.`);
      }
      return runWrite({
        tool: "set_module_support",
        principal,
        dryRun: dry,
        plan: { moduleId, supportId: supportId ?? null, title, slides: slides.length },
        target: resolved.target,
        targetType: "VisualSupport",
        execute: async () => {
          if (supportId) {
            const updated = await updateSupport(supportId, { title, slides });
            return updated.success ? { success: true, supportId, slides: slides.length } : updated;
          }
          const created = await createSupport(courseId, moduleId, { title, slides });
          return created.success ? { success: true, supportId: created.supportId, slides: slides.length } : created;
        },
      });
    },
  );

  server.registerTool(
    "set_course_extras",
    {
      title: "FAQ et champs publics d'une formation",
      description:
        "FAQ, prérequis, structure, ressources et évaluation affichés sur la page publique, et l'aperçu gratuit (previewEnabled). Un champ absent n'est pas modifié ; null ou une chaîne vide efface un champ texte. Pas de prix, d'offre ni de vignette.",
      inputSchema: {
        courseId: id,
        faq: z.array(faqEntry).max(20).optional().describe("Remplace toute la FAQ"),
        publicPrerequisites: publicText,
        publicStructure: publicText,
        publicResources: publicText,
        publicEvaluation: publicText,
        previewEnabled: z.boolean().optional().describe("Autorise l'aperçu gratuit des leçons marquées isPreview"),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ courseId, dryRun: dry, ...patch }) => {
      if (Object.keys(patch).length === 0) return failure("Aucun champ à modifier.");
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      const text = [
        patch.publicPrerequisites,
        patch.publicStructure,
        patch.publicResources,
        patch.publicEvaluation,
        ...(patch.faq ?? []).flatMap((e) => [e.q, e.a]),
      ]
        .filter((v): v is string => typeof v === "string")
        .join("\n");
      const checked = checkContent(text);
      if (checked.blocked) return failure(checked.blocked);
      return runWrite({
        tool: "set_course_extras",
        principal,
        dryRun: dry,
        plan: { courseId, fields: Object.keys(patch) },
        target: resolved.target,
        targetType: "Course",
        warnings: checked.warnings.filter((w) => w.rule === "filler"),
        execute: async () => {
          const result = await updateCourseInfo(courseId, patch);
          return result.success ? { success: true, updated: Object.keys(patch) } : result;
        },
      });
    },
  );

  server.registerTool(
    "set_course_tags",
    {
      title: "Choisir les étiquettes d'une formation",
      description: "Remplace les étiquettes de la formation par celles données (identifiants de list_tags, 8 au plus). Elle n'en crée aucune : create_tag ajoute d'abord celle qui manque. Les étiquettes sont partagées par tout le site.",
      inputSchema: { courseId: id, tagIds: z.array(id).max(8), dryRun },
      annotations: writeAnnotations,
    },
    async ({ courseId, tagIds, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      const unique = [...new Set(tagIds)];
      const found = await db.tag.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
      const unknown = unique.filter((t) => !found.some((f) => f.id === t));
      if (unknown.length > 0) return failure(`Étiquettes inconnues : ${unknown.join(", ")}. Voir list_tags.`);
      return runWrite({
        tool: "set_course_tags",
        principal,
        dryRun: dry,
        plan: { courseId, tags: found.map((t) => t.name) },
        target: resolved.target,
        targetType: "Course",
        execute: async () => {
          const result = await updateCourseInfo(courseId, { tagIds: unique });
          return result.success ? { success: true, tags: found.map((t) => t.name) } : result;
        },
      });
    },
  );
}
