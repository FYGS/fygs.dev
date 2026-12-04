import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { canEditCourse } from "@/lib/curriculum/guard";
import { getLessonDetail, updateLesson } from "@/lib/curriculum/curriculum";
import { getExam, listQuizzes, listSupports } from "@/lib/curriculum/assessments";
import { checkContent, dryRun, failure, id, json, LESSON_CONTENT_MAX, NOT_FOUND, resolveWritable, runWrite, writeAnnotations, type ToolResult } from "./write-core";
import type { McpPrincipal } from "./token";

/**
 * Reading and correcting what was written (docs/specs/mcp-authoring.md, amendment 8).
 *
 * The outline tools never return a lesson's text, so a review had nothing to read and a correction had to resend the
 * whole lesson. The read tools below return the stored text of a lesson, a quiz, a support or the exam of a course this
 * account may edit (published or not, like the other read tools). `replace_in_lesson` is the narrow write: exact
 * replacements, each of which must match exactly once, applied to a draft lesson. It goes through the same functions,
 * the same daily cap and the same audit row as `update_lesson`.
 */

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

function denyRead(principal: McpPrincipal): ToolResult | null {
  return principal.scopes.includes("read") ? null : failure("Ce jeton n'a pas la portée « read ».");
}

/** The course id behind a lesson, module or course id when this account may edit it; the same answer otherwise. */
async function readableCourseId(principal: McpPrincipal, locator: { lessonId: string } | { moduleId: string } | { courseId: string }): Promise<string | null> {
  let courseId: string | undefined;
  if ("courseId" in locator) courseId = locator.courseId;
  else if ("moduleId" in locator) courseId = (await db.module.findUnique({ where: { id: locator.moduleId }, select: { courseId: true } }))?.courseId;
  else courseId = (await db.lesson.findUnique({ where: { id: locator.lessonId }, select: { courseId: true } }))?.courseId;
  if (!courseId) return null;
  const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true, instructorId: true, published: true, slug: true } });
  return course && canEditCourse(principal.user, course) ? course.id : null;
}

export function registerContentReadTools(server: McpServer, principal: McpPrincipal): void {
  server.registerTool(
    "get_lesson",
    {
      title: "Lire le texte d'une leçon",
      description: "Titre, description, texte complet (Markdown tel qu'enregistré) et ressources d'une leçon. Sert à relire avant de corriger avec replace_in_lesson.",
      inputSchema: { lessonId: id },
      annotations: READ_ONLY,
    },
    async ({ lessonId }) => {
      const denied = denyRead(principal);
      if (denied) return denied;
      if (!(await readableCourseId(principal, { lessonId }))) return failure(NOT_FOUND);
      const lesson = await getLessonDetail(lessonId);
      if (!lesson) return failure(NOT_FOUND);
      const { id: lessonKey, moduleId, title, slug, description, content, published, isPreview, duration, resources } = lesson;
      return json({ id: lessonKey, moduleId, title, slug, description, published, isPreview, duration, characters: content.length, content, resources });
    },
  );

  server.registerTool(
    "get_module_quiz",
    {
      title: "Lire le quiz d'un module",
      description: "Titre, questions, réponses, bonne réponse (position à partir de 0) et explications du quiz d'un module. À repasser à set_module_quiz (avec quizId) après correction.",
      inputSchema: { moduleId: id },
      annotations: READ_ONLY,
    },
    async ({ moduleId }) => {
      const denied = denyRead(principal);
      if (denied) return denied;
      const courseId = await readableCourseId(principal, { moduleId });
      if (!courseId) return failure(NOT_FOUND);
      const quizzes = (await listQuizzes(courseId)).filter((q) => q.moduleId === moduleId);
      return json(quizzes.map((q) => ({ quizId: q.id, title: q.title, questions: q.questions.map(({ question, options, correct, explanation }) => ({ question, options, correct, explanation })) })));
    },
  );

  server.registerTool(
    "get_module_support",
    {
      title: "Lire le support visuel d'un module",
      description: "Titre et diapositives (HTML simple) des supports d'un module. À repasser à set_module_support (avec supportId) après correction.",
      inputSchema: { moduleId: id },
      annotations: READ_ONLY,
    },
    async ({ moduleId }) => {
      const denied = denyRead(principal);
      if (denied) return denied;
      const courseId = await readableCourseId(principal, { moduleId });
      if (!courseId) return failure(NOT_FOUND);
      const supports = (await listSupports(courseId)).filter((s) => s.moduleId === moduleId);
      return json(supports.map((s) => ({ supportId: s.id, title: s.title, slides: s.slides })));
    },
  );

  server.registerTool(
    "get_final_exam",
    {
      title: "Lire l'examen final",
      description: "Titre, seuil, durée, questions, bonne réponse et explications de l'examen d'une formation. À repasser à set_final_exam après correction.",
      inputSchema: { courseId: id },
      annotations: READ_ONLY,
    },
    async ({ courseId }) => {
      const denied = denyRead(principal);
      if (denied) return denied;
      if (!(await readableCourseId(principal, { courseId }))) return failure(NOT_FOUND);
      const exam = await getExam(courseId);
      return exam ? json(exam) : failure("Cette formation n'a pas d'examen.");
    },
  );

  server.registerTool(
    "get_course_info",
    {
      title: "Lire la fiche d'une formation",
      description:
        "Titre, description, catégorie, niveau, objectifs, FAQ, textes de la page de vente, étiquettes, couverture et état de publication d'une formation du compte. À lire avant de réécrire la fiche avec update_course_info et set_course_extras : un humain a pu la modifier depuis le builder.",
      inputSchema: { courseId: id },
      annotations: READ_ONLY,
    },
    async ({ courseId }) => {
      const denied = denyRead(principal);
      if (denied) return denied;
      if (!(await readableCourseId(principal, { courseId }))) return failure(NOT_FOUND);
      const course = await db.course.findUnique({
        where: { id: courseId },
        select: {
          id: true, slug: true, title: true, description: true, category: true, level: true, objectives: true, faq: true,
          publicPrerequisites: true, publicStructure: true, publicResources: true, publicEvaluation: true,
          previewEnabled: true, thumbnail: true, published: true, tags: { select: { tag: { select: { id: true, name: true } } } },
        },
      });
      if (!course) return failure(NOT_FOUND);
      const { tags, ...rest } = course;
      return json({ ...rest, tags: tags.map((t) => t.tag) });
    },
  );
}

const edit = z.object({
  find: z.string().min(1).max(5000).describe("Texte exact à remplacer, tel que get_lesson le renvoie ; il doit apparaître une seule fois dans la leçon"),
  replace: z.string().max(5000).describe("Texte de remplacement (chaîne vide pour supprimer)"),
});

export function registerContentWriteTools(server: McpServer, principal: McpPrincipal): void {
  server.registerTool(
    "replace_in_lesson",
    {
      title: "Corriger un passage d'une leçon",
      description:
        "Remplace des passages exacts du texte d'une leçon non publiée, sans renvoyer toute la leçon. Chaque `find` doit apparaître exactement une fois (sinon rien n'est écrit et la réponse dit lequel) ; les remplacements s'appliquent dans l'ordre. Lis la leçon avec get_lesson d'abord.",
      inputSchema: { lessonId: id, edits: z.array(edit).min(1).max(30), dryRun },
      annotations: writeAnnotations,
    },
    async ({ lessonId, edits, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { lessonId });
      if (!resolved.ok) return failure(resolved.error);
      const lesson = await getLessonDetail(lessonId);
      if (!lesson) return failure(NOT_FOUND);

      let text = lesson.content;
      for (const [index, { find, replace }] of edits.entries()) {
        const occurrences = text.split(find).length - 1;
        if (occurrences !== 1) {
          return failure(
            occurrences === 0
              ? `Remplacement ${index + 1} : le texte à remplacer est introuvable (relis la leçon avec get_lesson, espaces et retours à la ligne compris). Rien n'a été écrit.`
              : `Remplacement ${index + 1} : le texte à remplacer apparaît ${occurrences} fois ; allonge-le pour qu'il soit unique. Rien n'a été écrit.`,
          );
        }
        text = text.replace(find, () => replace);
      }
      if (text === lesson.content) return failure("Aucun changement : les remplacements donnent le même texte.");
      if (text.length > LESSON_CONTENT_MAX) return failure(`La leçon dépasserait ${LESSON_CONTENT_MAX} caractères après remplacement.`);
      const checked = checkContent(text);
      if (checked.blocked) return failure(checked.blocked);

      return runWrite({
        tool: "replace_in_lesson",
        principal,
        dryRun: dry,
        plan: { lessonId, edits: edits.length, charactersBefore: lesson.content.length, charactersAfter: text.length },
        target: resolved.target,
        targetType: "Lesson",
        warnings: checked.warnings,
        execute: async () => {
          const result = await updateLesson(lessonId, { content: text });
          return result.success ? { success: true, lesson: result.lesson, edits: edits.length } : result;
        },
      });
    },
  );
}
