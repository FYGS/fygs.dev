import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { canEditCourse } from "@/lib/curriculum/guard";
import { pathInputSchema, type ParsedPathInput } from "@/lib/paths/schema";
import { MAX_PATH_COURSES, MIN_PATH_COURSES, pathPublishIssues } from "@/lib/paths/rules";
import { slugify, uniqueSlug } from "@/lib/text/slug";
import { dryRun, failure, id, LEVELS, runWrite, writeAnnotations, type Outcome } from "./write-core";
import type { McpPrincipal } from "./token";

/**
 * Learning paths of the MCP authoring server (docs/specs/mcp-authoring.md, step M6).
 *
 * The path editor of the admin is for administrators only (lib/paths/admin.ts): a path mixes courses and carries its own
 * certificate. The assistant gets a narrower right, drafts only: it composes a path from courses its own account owns,
 * the path is never published (a human reads it, fixes the cover, publishes), never featured, and a published path is
 * never written. Same rules as the other write tools: daily cap, audit row, dry run.
 */

/** Paths one account may own. */
export const MAX_PATHS = 20;

export const PATH_NOT_FOUND = "Parcours introuvable ou non modifiable par ce compte.";
export const PATH_PUBLISHED = "Ce parcours est publié : le MCP n'écrit que dans des brouillons. Dépubliez-le dans l'administration pour le modifier.";
const COURSE_REFUSED = "Une formation du parcours n'existe pas ou n'appartient pas à ce compte :";

const pathCourse = z.object({
  courseId: id,
  optional: z.boolean().optional().describe("Une formation facultative ne bloque pas le certificat du parcours"),
});

const description = z.string().min(20).max(2000).describe("Pour qui, ce que le parcours permet de faire, dans quel ordre le suivre et pourquoi");
const objectives = z.array(z.string().min(3).max(160)).min(3).max(8).describe("Compétences visibles à la fin du parcours");
const courses = z
  .array(pathCourse)
  .min(MIN_PATH_COURSES)
  .max(MAX_PATH_COURSES)
  .describe("Les formations dans l'ordre à suivre : du prérequis vers l'avancé. Seulement des formations de ce compte");

/** Courses of the list that this account may use, in the list's order; the first one it may not gives the message. */
async function checkCourses(principal: McpPrincipal, list: { courseId: string }[]): Promise<string | null> {
  const rows = await db.course.findMany({
    where: { id: { in: list.map((c) => c.courseId) } },
    select: { id: true, slug: true, instructorId: true, published: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const { courseId } of list) {
    const row = byId.get(courseId);
    if (!row || !canEditCourse(principal.user, row)) return `${COURSE_REFUSED} ${courseId}`;
  }
  return null;
}

/** What still stands between this draft and a publication, and what only a human can do. */
async function remaining(pathId: string): Promise<{ publishIssues: string[]; forHumans: string[] }> {
  const path = await db.path.findUnique({
    where: { id: pathId },
    select: {
      description: true,
      thumbnail: true,
      courses: { select: { optional: true, course: { select: { title: true, published: true, _count: { select: { lessons: { where: { published: true } } } } } } } },
    },
  });
  const publishIssues = path
    ? pathPublishIssues({
        description: path.description,
        thumbnail: path.thumbnail,
        courses: path.courses.map((c) => ({ title: c.course.title, published: c.course.published, optional: c.optional, lessonsCount: c.course._count.lessons })),
      })
    : [];
  return {
    publishIssues,
    forHumans: [
      "Relire le parcours et l'ordre des formations.",
      "Ajouter l'image de couverture (le MCP n'écrit pas les vignettes).",
      "Réassigner l'auteur du parcours au vrai formateur (il est au nom du compte assistant).",
      "Publier les formations du parcours, puis le parcours : seul un administrateur publie.",
    ],
  };
}

export function registerPathTools(server: McpServer, principal: McpPrincipal): void {
  server.registerTool(
    "create_path",
    {
      title: "Créer un parcours (brouillon)",
      description:
        "Crée un parcours non publié à partir de 2 à 30 formations de ce compte, dans l'ordre à suivre. Jamais publié, jamais mis à la une, sans image. Retourne ce qui manque avant publication (`publishIssues`) et ce que seul un humain fait (`forHumans`).",
      inputSchema: {
        title: z.string().min(3).max(120),
        slug: z.string().min(3).max(80).optional().describe("Minuscules, chiffres et tirets ; déduit du titre si absent"),
        description,
        level: z.enum(LEVELS),
        objectives,
        courses,
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      const parsed = pathInputSchema.safeParse({ ...args, slug: args.slug ?? slugify(args.title, "parcours"), thumbnail: null, featured: false, courses: args.courses.map((c) => ({ courseId: c.courseId, optional: c.optional ?? false })) });
      if (!parsed.success) return failure(parsed.error.issues[0]?.message ?? "Données invalides");
      const data = parsed.data;
      const refused = await checkCourses(principal, data.courses);
      if (refused) return failure(refused);
      if (!args.dryRun && principal.scopes.includes("draft:write")) {
        const owned = await db.path.count({ where: { authorId: principal.user.id } });
        if (owned >= MAX_PATHS) return failure(`Ce compte possède déjà ${MAX_PATHS} parcours : limite atteinte.`);
      }
      if (args.slug && (await db.path.findUnique({ where: { slug: data.slug }, select: { id: true } }))) {
        return failure("Ce slug est déjà utilisé par un autre parcours.");
      }
      return runWrite({
        tool: "create_path",
        principal,
        dryRun: args.dryRun,
        plan: { title: data.title, level: data.level, courses: data.courses.length },
        targetType: "Path",
        execute: () => createDraft(principal, data, args.slug === undefined),
      });
    },
  );

  server.registerTool(
    "update_path",
    {
      title: "Modifier un parcours (brouillon)",
      description:
        "Modifie un parcours non publié créé par ce compte. Les champs donnés remplacent les actuels ; `courses`, s'il est donné, remplace toute la liste. Refusé si le parcours est publié.",
      inputSchema: {
        pathId: id,
        title: z.string().min(3).max(120).optional(),
        description: description.optional(),
        level: z.enum(LEVELS).optional(),
        objectives: objectives.optional(),
        courses: courses.optional(),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ pathId, dryRun: dry, ...patch }) => {
      if (Object.keys(patch).length === 0) return failure("Aucun champ à modifier.");
      const path = await db.path.findUnique({
        where: { id: pathId },
        select: { id: true, slug: true, title: true, description: true, level: true, objectives: true, published: true, authorId: true, courses: { orderBy: { order: "asc" }, select: { courseId: true, optional: true } } },
      });
      if (!path || path.authorId !== principal.user.id) return failure(PATH_NOT_FOUND);
      if (path.published) return failure(PATH_PUBLISHED);
      const parsed = pathInputSchema.safeParse({
        title: patch.title ?? path.title,
        slug: path.slug,
        description: patch.description ?? path.description,
        thumbnail: null,
        level: patch.level ?? path.level,
        objectives: patch.objectives ?? path.objectives,
        featured: false,
        courses: (patch.courses ?? path.courses).map((c) => ({ courseId: c.courseId, optional: c.optional ?? false })),
      });
      if (!parsed.success) return failure(parsed.error.issues[0]?.message ?? "Données invalides");
      if (patch.courses) {
        const refused = await checkCourses(principal, parsed.data.courses);
        if (refused) return failure(refused);
      }
      return runWrite({
        tool: "update_path",
        principal,
        dryRun: dry,
        plan: { pathId, fields: Object.keys(patch) },
        targetType: "Path",
        execute: () => updateDraft(pathId, parsed.data, Boolean(patch.courses)),
      });
    },
  );
}

async function createDraft(principal: McpPrincipal, data: ParsedPathInput, deriveSlug: boolean): Promise<Outcome> {
  const slug = deriveSlug ? await uniqueSlug(data.slug, async (s) => !!(await db.path.findUnique({ where: { slug: s }, select: { id: true } }))) : data.slug;
  try {
    const created = await db.$transaction(async (tx) => {
      const path = await tx.path.create({
        data: { slug, title: data.title, description: data.description, thumbnail: null, level: data.level as "BEGINNER", objectives: data.objectives, published: false, featured: false, authorId: principal.user.id },
        select: { id: true, slug: true },
      });
      await tx.pathCourse.createMany({ data: data.courses.map((c, index) => ({ pathId: path.id, courseId: c.courseId, order: index + 1, optional: c.optional })) });
      return path;
    });
    return { success: true, pathId: created.id, slug: created.slug, ...(await remaining(created.id)) };
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2002") return { success: false, error: "Ce slug est déjà utilisé par un autre parcours." };
    throw error;
  }
}

async function updateDraft(pathId: string, data: ParsedPathInput, replaceCourses: boolean): Promise<Outcome> {
  const saved = await db.$transaction(async (tx) => {
    // the path may have been published since the check: the write is conditioned on it staying a draft
    const done = await tx.path.updateMany({
      where: { id: pathId, published: false },
      data: { title: data.title, description: data.description, level: data.level as "BEGINNER", objectives: data.objectives },
    });
    if (done.count === 0) return null;
    if (replaceCourses) {
      // rewritten whole: with the (pathId, order) unique key this avoids swap collisions
      await tx.pathCourse.deleteMany({ where: { pathId } });
      await tx.pathCourse.createMany({ data: data.courses.map((c, index) => ({ pathId, courseId: c.courseId, order: index + 1, optional: c.optional })) });
    }
    return tx.path.findUniqueOrThrow({ where: { id: pathId }, select: { id: true, slug: true } });
  });
  if (!saved) return { success: false, error: PATH_PUBLISHED };
  return { success: true, pathId: saved.id, slug: saved.slug, ...(await remaining(saved.id)) };
}
