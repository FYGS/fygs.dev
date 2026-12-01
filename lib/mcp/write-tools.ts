import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { canEditCourse } from "@/lib/curriculum/guard";
import { revalidateCourse } from "@/lib/curriculum/revalidate";
import { createCourseDraft, updateCourseInfo } from "@/lib/curriculum/courses";
import {
  addResource,
  createLesson,
  createModule,
  getCurriculum,
  moveLesson,
  renameModule,
  reorderLessons,
  reorderModules,
  reorderResources,
  TRANSCRIPT_MAX_LENGTH,
  updateLesson,
} from "@/lib/curriculum/curriculum";
import { lintLesson, type LintIssue } from "./lint";
import type { McpPrincipal } from "./token";

/**
 * Draft-writing tools of the MCP authoring server (docs/specs/mcp-authoring.md, step M2).
 *
 * Registered only for a token that has the `draft:write` scope. Every tool goes through the same functions as the
 * builder (lib/curriculum), checks that the account may edit the course, refuses a course that is published (a live
 * course would change under learners' eyes), counts against a daily cap, and leaves one AuditLog row.
 * None of them publishes, deletes, or touches prices and access: the list is frozen by a test.
 */

/** Writes per account per rolling 24 hours (a mistaken loop stops here). */
export const DAILY_WRITE_CAP = 500;
/** Drafts one account may own. */
export const MAX_COURSES = 50;
export const LESSON_CONTENT_MAX = 100_000;

export const WRITE_TOOL_NAMES = [
  "create_course",
  "update_course_info",
  "add_module",
  "rename_module",
  "reorder_modules",
  "add_lesson",
  "update_lesson",
  "reorder_lessons",
  "move_lesson",
  "add_resource",
  "reorder_resources",
  "set_lesson_flags",
] as const;

interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}
const json = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const failure = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

const NOT_FOUND = "Introuvable ou non modifiable par ce compte.";
const PUBLISHED =
  "Cette formation est publiée : le MCP n'écrit que dans des brouillons. Dépubliez-la dans le builder pour la modifier.";

interface WritableTarget {
  course: { id: string; slug: string };
  moduleId?: string;
  lessonId?: string;
}
type Resolved = { ok: true; target: WritableTarget } | { ok: false; error: string };

type Locator = { courseId: string } | { moduleId: string } | { lessonId: string };

/** The course behind an id, when this account may edit it and it is still a draft. A missing and a foreign id answer alike. */
async function resolveWritable(principal: McpPrincipal, locator: Locator): Promise<Resolved> {
  let courseId: string | undefined;
  let moduleId: string | undefined;
  let lessonId: string | undefined;
  if ("courseId" in locator) courseId = locator.courseId;
  else if ("moduleId" in locator) {
    moduleId = locator.moduleId;
    courseId = (await db.module.findUnique({ where: { id: moduleId }, select: { courseId: true } }))?.courseId;
  } else {
    lessonId = locator.lessonId;
    courseId = (await db.lesson.findUnique({ where: { id: lessonId }, select: { courseId: true } }))?.courseId;
  }
  if (!courseId) return { ok: false, error: NOT_FOUND };
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { id: true, slug: true, published: true, instructorId: true },
  });
  if (!course || !canEditCourse(principal.user, course)) return { ok: false, error: NOT_FOUND };
  if (course.published) return { ok: false, error: PUBLISHED };
  return { ok: true, target: { course: { id: course.id, slug: course.slug }, moduleId, lessonId } };
}

async function capReached(principal: McpPrincipal): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const count = await db.auditLog.count({ where: { actorId: principal.user.id, action: "mcp.write", createdAt: { gte: since } } });
  return count >= DAILY_WRITE_CAP;
}

async function outlineOf(courseId: string) {
  const snapshot = await getCurriculum(courseId);
  return {
    modules: snapshot.modules.map((m) => ({
      id: m.id,
      title: m.title,
      order: m.order,
      lessons: m.lessons.map((l) => ({ id: l.id, title: l.title, order: l.order, status: l.status, isPreview: l.isPreview })),
    })),
  };
}

type Outcome = { success: true; [key: string]: unknown } | { success: false; error: string };

interface WriteRun {
  tool: (typeof WRITE_TOOL_NAMES)[number];
  principal: McpPrincipal;
  dryRun?: boolean;
  /** What the call would do, returned by a dry run. */
  plan: Record<string, unknown>;
  /** Absent for `create_course`, which has no course yet. */
  target?: WritableTarget;
  targetType: string;
  execute: () => Promise<Outcome>;
  warnings?: LintIssue[];
}

async function runWrite(run: WriteRun): Promise<ToolResult> {
  if (!run.principal.scopes.includes("draft:write")) return failure("Ce jeton n'a pas la portée « draft:write ».");
  if (await capReached(run.principal)) {
    return failure(`Plafond de ${DAILY_WRITE_CAP} écritures par 24 h atteint pour ce compte. Reprenez plus tard.`);
  }
  if (run.dryRun) {
    return json({
      dryRun: true,
      tool: run.tool,
      wouldApply: run.plan,
      note: "Aucune écriture. Les règles métier (longueurs, adresses, ordre) sont vérifiées à l'appel réel.",
      ...(run.warnings?.length ? { warnings: run.warnings } : {}),
    });
  }
  const outcome = await run.execute();
  if (!outcome.success) return failure(outcome.error);

  const courseId = run.target?.course.id ?? (typeof outcome.courseId === "string" ? outcome.courseId : null);
  await writeAudit({
    actorId: run.principal.user.id,
    action: "mcp.write",
    targetType: run.targetType,
    targetId: courseId,
    metadata: { tool: run.tool, via: "mcp", tokenId: run.principal.tokenId },
  });
  const slug = run.target?.course.slug ?? (typeof outcome.slug === "string" ? outcome.slug : null);
  if (courseId) revalidateCourse({ courseId, slugs: [slug] });
  const { success: _success, ...result } = outcome;
  return json({
    ...result,
    ...(run.warnings?.length ? { warnings: run.warnings } : {}),
    ...(courseId ? { outline: await outlineOf(courseId) } : {}),
  });
}

const id = z.string().min(1).max(64);
const ids = z.array(id).min(1).max(200);
const dryRun = z.boolean().optional().describe("Vérifie sans écrire");
const CATEGORIES = ["JAVASCRIPT", "TYPESCRIPT", "FRONTEND", "BACKEND", "FULLSTACK", "CLOUD", "AI", "DEVOPS", "PRODUCTIVITY"] as const;
const LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"] as const;
const content = z.string().max(LESSON_CONTENT_MAX).describe("Markdown ou HTML, 100 000 caractères au plus");

/** Active HTML and real-looking secrets are refused; other findings come back as warnings. */
function checkContent(text: string): { blocked: string | null; warnings: LintIssue[] } {
  const report = lintLesson(text);
  const errors = report.issues.filter((i) => i.severity === "error");
  return {
    blocked: errors.length ? `Contenu refusé : ${errors.map((e) => e.message).join(" ")}` : null,
    warnings: report.issues.filter((i) => i.severity === "warning"),
  };
}

const writeAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

export function registerWriteTools(server: McpServer, principal: McpPrincipal): void {
  server.registerTool(
    "create_course",
    {
      title: "Créer une formation (brouillon)",
      description: "Crée une formation non publiée, gratuite par défaut, dont ce compte est le formateur. Retourne son identifiant.",
      inputSchema: { title: z.string().min(3).max(120), category: z.enum(CATEGORIES), level: z.enum(LEVELS), dryRun },
      annotations: writeAnnotations,
    },
    async (args) => {
      if (!args.dryRun && principal.scopes.includes("draft:write")) {
        const owned = await db.course.count({ where: { instructorId: principal.user.id } });
        if (owned >= MAX_COURSES) return failure(`Ce compte possède déjà ${MAX_COURSES} formations : limite atteinte.`);
      }
      return runWrite({
        tool: "create_course",
        principal,
        dryRun: args.dryRun,
        plan: { title: args.title, category: args.category, level: args.level },
        targetType: "Course",
        execute: async () => {
          const created = await createCourseDraft(principal.user, { title: args.title, category: args.category, level: args.level });
          return created.success ? { success: true, courseId: created.courseId, slug: created.slug } : created;
        },
      });
    },
  );

  server.registerTool(
    "update_course_info",
    {
      title: "Modifier les informations d'une formation",
      description: "Titre, description, catégorie, niveau, objectifs. Ni prix, ni offre, ni vignette, ni publication.",
      inputSchema: {
        courseId: id,
        title: z.string().min(3).max(120).optional(),
        description: z.string().max(2000).optional(),
        category: z.enum(CATEGORIES).optional(),
        level: z.enum(LEVELS).optional(),
        objectives: z.array(z.string().min(3).max(200)).max(12).optional().describe("Ce que l'apprenant saura faire"),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ courseId, dryRun: dry, ...patch }) => {
      if (Object.keys(patch).length === 0) return failure("Aucun champ à modifier.");
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "update_course_info",
        principal,
        dryRun: dry,
        plan: { courseId, fields: Object.keys(patch) },
        target: resolved.target,
        targetType: "Course",
        execute: async () => {
          const result = await updateCourseInfo(courseId, patch);
          return result.success ? { success: true, updated: Object.keys(patch) } : result;
        },
      });
    },
  );

  server.registerTool(
    "add_module",
    {
      title: "Ajouter un module",
      description: "Ajoute un module à la fin de la formation.",
      inputSchema: { courseId: id, title: z.string().min(1).max(150), dryRun },
      annotations: writeAnnotations,
    },
    async ({ courseId, title, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "add_module",
        principal,
        dryRun: dry,
        plan: { courseId, title },
        target: resolved.target,
        targetType: "Module",
        execute: async () => createModule(courseId, title),
      });
    },
  );

  server.registerTool(
    "rename_module",
    {
      title: "Renommer un module",
      description: "Change le titre d'un module.",
      inputSchema: { moduleId: id, title: z.string().min(1).max(150), dryRun },
      annotations: writeAnnotations,
    },
    async ({ moduleId, title, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { moduleId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "rename_module",
        principal,
        dryRun: dry,
        plan: { moduleId, title },
        target: resolved.target,
        targetType: "Module",
        execute: async () => renameModule(moduleId, title),
      });
    },
  );

  server.registerTool(
    "reorder_modules",
    {
      title: "Réordonner les modules",
      description: "Donne l'ordre complet des modules d'une formation (tous les identifiants, une fois chacun).",
      inputSchema: { courseId: id, orderedIds: ids, dryRun },
      annotations: writeAnnotations,
    },
    async ({ courseId, orderedIds, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "reorder_modules",
        principal,
        dryRun: dry,
        plan: { courseId, orderedIds },
        target: resolved.target,
        targetType: "Module",
        execute: async () => reorderModules(courseId, orderedIds),
      });
    },
  );

  server.registerTool(
    "add_lesson",
    {
      title: "Ajouter une leçon (brouillon)",
      description: "Ajoute une leçon non publiée à la fin d'un module, avec son texte si fourni.",
      inputSchema: { moduleId: id, title: z.string().min(1).max(200), description: z.string().max(500).optional(), content: content.optional(), dryRun },
      annotations: writeAnnotations,
    },
    async ({ moduleId, title, description, content: text, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { moduleId });
      if (!resolved.ok) return failure(resolved.error);
      const checked = text ? checkContent(text) : { blocked: null, warnings: [] };
      if (checked.blocked) return failure(checked.blocked);
      const courseId = resolved.target.course.id;
      return runWrite({
        tool: "add_lesson",
        principal,
        dryRun: dry,
        plan: { moduleId, title, hasContent: Boolean(text) },
        target: resolved.target,
        targetType: "Lesson",
        warnings: checked.warnings,
        execute: async () => {
          const created = await createLesson(courseId, moduleId, title);
          if (!created.success) return created;
          if (text || description) {
            const filled = await updateLesson(created.lessonId, { ...(text ? { content: text } : {}), ...(description ? { description } : {}) });
            if (!filled.success) return { success: false, error: `Leçon créée (${created.lessonId}) mais son texte a été refusé : ${filled.error}` };
          }
          return { success: true, lessonId: created.lessonId, slug: created.slug };
        },
      });
    },
  );

  server.registerTool(
    "update_lesson",
    {
      title: "Modifier une leçon",
      description: "Titre, description courte et texte d'une leçon. Ne la publie pas.",
      inputSchema: { lessonId: id, title: z.string().min(1).max(200).optional(), description: z.string().max(500).optional(), content: content.optional(), dryRun },
      annotations: writeAnnotations,
    },
    async ({ lessonId, dryRun: dry, ...patch }) => {
      if (Object.keys(patch).length === 0) return failure("Aucun champ à modifier.");
      const resolved = await resolveWritable(principal, { lessonId });
      if (!resolved.ok) return failure(resolved.error);
      const checked = patch.content ? checkContent(patch.content) : { blocked: null, warnings: [] };
      if (checked.blocked) return failure(checked.blocked);
      return runWrite({
        tool: "update_lesson",
        principal,
        dryRun: dry,
        plan: { lessonId, fields: Object.keys(patch) },
        target: resolved.target,
        targetType: "Lesson",
        warnings: checked.warnings,
        execute: async () => {
          const result = await updateLesson(lessonId, patch);
          return result.success ? { success: true, lesson: result.lesson } : result;
        },
      });
    },
  );

  server.registerTool(
    "reorder_lessons",
    {
      title: "Réordonner les leçons d'un module",
      description: "Donne l'ordre complet des leçons d'un module (tous les identifiants, une fois chacun).",
      inputSchema: { moduleId: id, orderedIds: ids, dryRun },
      annotations: writeAnnotations,
    },
    async ({ moduleId, orderedIds, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { moduleId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "reorder_lessons",
        principal,
        dryRun: dry,
        plan: { moduleId, orderedIds },
        target: resolved.target,
        targetType: "Lesson",
        execute: async () => reorderLessons(moduleId, orderedIds),
      });
    },
  );

  server.registerTool(
    "move_lesson",
    {
      title: "Déplacer une leçon",
      description: "Place une leçon à la position `index` (à partir de 0) d'un module de la même formation.",
      inputSchema: { lessonId: id, toModuleId: id, index: z.number().int().min(0).max(1000), dryRun },
      annotations: writeAnnotations,
    },
    async ({ lessonId, toModuleId, index, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { lessonId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "move_lesson",
        principal,
        dryRun: dry,
        plan: { lessonId, toModuleId, index },
        target: resolved.target,
        targetType: "Lesson",
        execute: async () => moveLesson(lessonId, toModuleId, index),
      });
    },
  );

  server.registerTool(
    "add_resource",
    {
      title: "Ajouter une ressource (lien)",
      description: "Ajoute un lien https à une leçon (documentation, dépôt, jeu de données). Pas d'envoi de fichier.",
      inputSchema: { lessonId: id, title: z.string().min(1).max(150), url: z.string().url().max(2000), dryRun },
      annotations: writeAnnotations,
    },
    async ({ lessonId, title, url, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { lessonId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "add_resource",
        principal,
        dryRun: dry,
        plan: { lessonId, title, url },
        target: resolved.target,
        targetType: "LessonResource",
        execute: async () => {
          const result = await addResource(lessonId, { title, url, kind: "LINK" });
          return result.success ? { success: true, resource: result.resource } : result;
        },
      });
    },
  );

  server.registerTool(
    "reorder_resources",
    {
      title: "Réordonner les ressources d'une leçon",
      description: "Donne l'ordre complet des ressources d'une leçon.",
      inputSchema: { lessonId: id, orderedIds: ids, dryRun },
      annotations: writeAnnotations,
    },
    async ({ lessonId, orderedIds, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { lessonId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "reorder_resources",
        principal,
        dryRun: dry,
        plan: { lessonId, orderedIds },
        target: resolved.target,
        targetType: "LessonResource",
        execute: async () => reorderResources(lessonId, orderedIds),
      });
    },
  );

  server.registerTool(
    "set_lesson_flags",
    {
      title: "Réglages d'une leçon",
      description: "Aperçu gratuit (isPreview), durée en secondes, transcript texte. Ne publie pas la leçon.",
      inputSchema: {
        lessonId: id,
        isPreview: z.boolean().optional(),
        duration: z.number().int().min(0).max(86_400).nullable().optional(),
        transcript: z.string().max(TRANSCRIPT_MAX_LENGTH).nullable().optional(),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ lessonId, dryRun: dry, ...patch }) => {
      if (Object.keys(patch).length === 0) return failure("Aucun champ à modifier.");
      const resolved = await resolveWritable(principal, { lessonId });
      if (!resolved.ok) return failure(resolved.error);
      return runWrite({
        tool: "set_lesson_flags",
        principal,
        dryRun: dry,
        plan: { lessonId, fields: Object.keys(patch) },
        target: resolved.target,
        targetType: "Lesson",
        execute: async () => {
          const result = await updateLesson(lessonId, patch);
          return result.success ? { success: true, lesson: result.lesson } : result;
        },
      });
    },
  );
}
