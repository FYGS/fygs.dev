import { z } from "zod";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { canEditCourse } from "@/lib/curriculum/guard";
import { revalidateCourse } from "@/lib/curriculum/revalidate";
import { getCurriculum } from "@/lib/curriculum/curriculum";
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

/**
 * Writes per account per rolling 24 hours (a mistaken loop stops here). 500 stopped real authoring sessions (one
 * course is several hundred writes), so the default is 5000; `MCP_DAILY_WRITE_CAP` overrides it, `0` turns the cap off.
 */
const configuredCap = Number(process.env.MCP_DAILY_WRITE_CAP ?? "");
export const DAILY_WRITE_CAP = Number.isInteger(configuredCap) && configuredCap >= 0 && process.env.MCP_DAILY_WRITE_CAP ? configuredCap : 5000;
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
  "replace_in_lesson",
  "reorder_lessons",
  "move_lesson",
  "add_resource",
  "reorder_resources",
  "set_lesson_flags",
  "set_module_quiz",
  "set_final_exam",
  "set_module_support",
  "set_course_extras",
  "set_course_tags",
  "create_tag",
  "set_course_cover",
  "create_path",
  "update_path",
] as const;

export interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}
export const json = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
export const failure = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

export const NOT_FOUND = "Introuvable ou non modifiable par ce compte.";
export const PUBLISHED =
  "Cette formation est publiée : le MCP n'écrit que dans des brouillons. Dépubliez-la dans le builder pour la modifier.";

export interface WritableTarget {
  course: { id: string; slug: string };
  moduleId?: string;
  lessonId?: string;
}
export type Resolved = { ok: true; target: WritableTarget } | { ok: false; error: string };

export type Locator = { courseId: string } | { moduleId: string } | { lessonId: string };

/** The course behind an id, when this account may edit it and it is still a draft. A missing and a foreign id answer alike. */
export async function resolveWritable(principal: McpPrincipal, locator: Locator): Promise<Resolved> {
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

export async function capReached(principal: McpPrincipal): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const count = await db.auditLog.count({ where: { actorId: principal.user.id, action: "mcp.write", createdAt: { gte: since } } });
  return DAILY_WRITE_CAP > 0 && count >= DAILY_WRITE_CAP;
}

export async function outlineOf(courseId: string) {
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

export type Outcome = { success: true; [key: string]: unknown } | { success: false; error: string };

export interface WriteRun {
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

export async function runWrite(run: WriteRun): Promise<ToolResult> {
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
  // a path (step M6) has no course to revalidate and no outline: its draft is not shown to anyone
  const targetId = courseId ?? (typeof outcome.pathId === "string" ? outcome.pathId : null);
  await writeAudit({
    actorId: run.principal.user.id,
    action: "mcp.write",
    targetType: run.targetType,
    targetId,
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

export const id = z.string().min(1).max(64);
export const ids = z.array(id).min(1).max(200);
export const dryRun = z.boolean().optional().describe("Vérifie sans écrire");
export const CATEGORIES = ["JAVASCRIPT", "TYPESCRIPT", "FRONTEND", "BACKEND", "FULLSTACK", "CLOUD", "AI", "DEVOPS", "PRODUCTIVITY"] as const;
export const LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"] as const;
export const content = z.string().max(LESSON_CONTENT_MAX).describe("Markdown ou HTML, 100 000 caractères au plus");

/** Active HTML and real-looking secrets are refused; other findings come back as warnings. */
export function checkContent(text: string): { blocked: string | null; warnings: LintIssue[] } {
  const report = lintLesson(text);
  const errors = report.issues.filter((i) => i.severity === "error");
  return {
    blocked: errors.length ? `Contenu refusé : ${errors.map((e) => e.message).join(" ")}` : null,
    warnings: report.issues.filter((i) => i.severity === "warning"),
  };
}

export const writeAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
