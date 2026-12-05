import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { createCourseDraft, updateCourseInfo } from "@/lib/curriculum/courses";
import {
  addResource,
  createLesson,
  createModule,
  moveLesson,
  renameModule,
  reorderLessons,
  reorderModules,
  reorderResources,
  TRANSCRIPT_MAX_LENGTH,
  updateLesson,
} from "@/lib/curriculum/curriculum";
import {
  CATEGORIES,
  checkContent,
  content,
  dryRun,
  failure,
  id,
  ids,
  LEVELS,
  MAX_COURSES,
  resolveWritable,
  runWrite,
  writeAnnotations,
} from "./write-core";
import { registerAssessmentTools } from "./assessment-tools";
import { registerContentWriteTools } from "./content-tools";
import { registerAssetWriteTools } from "./asset-tools";
import { registerPathTools } from "./path-tools";
import type { McpPrincipal } from "./token";

export { DAILY_WRITE_CAP, LESSON_CONTENT_MAX, MAX_COURSES, WRITE_TOOL_NAMES } from "./write-core";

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
      description: "Aperçu gratuit (isPreview), leçon payante dans un cours OPEN (paidOnly, pour les labs), durée en secondes, transcript texte. Ne publie pas la leçon.",
      inputSchema: {
        lessonId: id,
        isPreview: z.boolean().optional(),
        paidOnly: z.boolean().optional().describe("Leçon payante dans un cours OPEN : labs et solutions. Sans effet sur un cours gratuit ou premium."),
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

  registerAssessmentTools(server, principal);
  registerPathTools(server, principal);
  registerContentWriteTools(server, principal);
  registerAssetWriteTools(server, principal);
}
