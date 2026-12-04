import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { canEditCourse } from "@/lib/curriculum/guard";
import { getCurriculum } from "@/lib/curriculum/curriculum";
import { loadReadiness } from "@/lib/curriculum/courses";
import { auditCourse } from "./audit";
import { AUTHORING_GUIDE, AUTHORING_GUIDE_URI, CREATE_COURSE_PROMPT, LAB_FORMAT, LAB_FORMAT_URI, REVIEW_COURSE_PROMPT } from "./guide";
import { lintLesson } from "./lint";
import { registerContentReadTools } from "./content-tools";
import { registerWriteTools } from "./write-tools";
import { withPlainText } from "./plain-text";
import type { McpPrincipal, McpScope } from "./token";

/**
 * The MCP authoring server (docs/specs/mcp-authoring.md). Read tools for every token; the draft-writing tools
 * (lib/mcp/write-tools.ts) only for a token with the `draft:write` scope.
 *
 * The list of tool names is frozen by a test (tests/unit/mcp-tools.test.ts): a tool that publishes, deletes or touches
 * prices and access must never appear here without a spec amendment.
 */

export const MCP_SERVER_NAME = "fygs-authoring";

interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

const json = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const failure = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

const NOT_FOUND = "Formation introuvable ou non modifiable par ce compte.";

/** The course when this principal may edit it, else null (the same answer for a missing course, so ids cannot be probed). */
async function editableCourse(principal: McpPrincipal, courseId: string) {
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { id: true, slug: true, title: true, published: true, instructorId: true },
  });
  if (!course || !canEditCourse(principal.user, course)) return null;
  return course;
}

function requireScope(principal: McpPrincipal, scope: McpScope): ToolResult | null {
  return principal.scopes.includes(scope) ? null : failure(`Ce jeton n'a pas la portée « ${scope} ».`);
}

export function createAuthoringServer(principal: McpPrincipal): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: "0.1.0" });

  server.registerTool(
    "list_courses",
    {
      title: "Lister mes formations",
      description:
        "Formations que ce compte peut modifier : identifiant, slug, titre, publiée ou non, nombre de modules et de leçons.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const denied = requireScope(principal, "read");
      if (denied) return denied;
      const courses = await db.course.findMany({
        where: { instructorId: principal.user.id },
        orderBy: { updatedAt: "desc" },
        take: 100,
        select: {
          id: true,
          slug: true,
          title: true,
          published: true,
          level: true,
          category: true,
          _count: { select: { lessons: true, modules: true } },
        },
      });
      return json(
        courses.map((c) => ({
          id: c.id,
          slug: c.slug,
          title: c.title,
          published: c.published,
          level: c.level,
          category: c.category,
          modules: c._count.modules,
          lessons: c._count.lessons,
        })),
      );
    },
  );

  server.registerTool(
    "get_curriculum",
    {
      title: "Lire le programme d'une formation",
      description: "Modules, leçons (sans leur texte), quiz, supports et examen d'une formation.",
      inputSchema: { courseId: z.string().min(1).max(64) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ courseId }) => {
      const denied = requireScope(principal, "read");
      if (denied) return denied;
      if (!(await editableCourse(principal, courseId))) return failure(NOT_FOUND);
      return json(await getCurriculum(courseId));
    },
  );

  server.registerTool(
    "get_readiness",
    {
      title: "Liste de contrôle de publication",
      description:
        "Ce qui manque pour que la formation puisse être publiée par un humain. Ce n'est pas un contrôle de qualité : voir audit_course.",
      inputSchema: { courseId: z.string().min(1).max(64) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ courseId }) => {
      const denied = requireScope(principal, "read");
      if (denied) return denied;
      if (!(await editableCourse(principal, courseId))) return failure(NOT_FOUND);
      const readiness = await loadReadiness(courseId);
      return readiness ? json(readiness) : failure(NOT_FOUND);
    },
  );

  server.registerTool(
    "lint_lesson",
    {
      title: "Contrôler le texte d'une leçon",
      description:
        "Vérifie un texte de leçon (Markdown ou HTML) sans rien écrire : balises interdites, formules creuses, longueur, langage de code inconnu, clé d'API réelle, absence de cas d'échec. Un texte sans alerte n'est pas pour autant relu.",
      inputSchema: { content: z.string().min(1).max(200_000) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ content }) => {
      const denied = requireScope(principal, "read");
      if (denied) return denied;
      return json(lintLesson(content));
    },
  );

  server.registerTool(
    "audit_course",
    {
      title: "Audit de complétude et de profondeur",
      description:
        "Vérifie la formation contre la matrice de la spec : objectifs, FAQ, champs publics, aperçu, étiquettes, par module (leçons, support, quiz, lab), par leçon (longueur, formules creuses, cas d'échec, pièges, récapitulatif, sources datées, ressources, durée, transcription), examen, projet final. Renvoie ce qui manque (required) ou est conseillé (recommended), et ce qu'un humain doit faire (forHumans). Vérifie la présence et des seuils, pas la qualité.",
      inputSchema: { courseId: z.string().min(1).max(64) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ courseId }) => {
      const denied = requireScope(principal, "read");
      if (denied) return denied;
      if (!(await editableCourse(principal, courseId))) return failure(NOT_FOUND);
      const report = await auditCourse(courseId);
      return report ? json(report) : failure(NOT_FOUND);
    },
  );

  server.registerTool(
    "list_tags",
    {
      title: "Lister les étiquettes",
      description: "Étiquettes existantes (partagées par tout le site) à choisir avec set_course_tags. Si celle qu'il faut n'existe pas, create_tag l'ajoute.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const denied = requireScope(principal, "read");
      if (denied) return denied;
      return json(await db.tag.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }));
    },
  );

  server.registerResource(
    "authoring-guide",
    AUTHORING_GUIDE_URI,
    { title: "Standard d'écriture d'une formation FYGS", description: "À lire avant d'écrire : ce qu'on produit, ce qu'on refuse, le processus, les seuils.", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: AUTHORING_GUIDE }] }),
  );
  server.registerResource(
    "lab-format",
    LAB_FORMAT_URI,
    { title: "Format d'un lab", description: "Sections imposées d'un lab et règles du code de départ.", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: LAB_FORMAT }] }),
  );

  server.registerPrompt(
    "create_course_from_brief",
    {
      title: "Créer une formation à partir d'un brief",
      description: "Cadrage, sources, plan validé, puis écriture module par module avec audit.",
      argsSchema: { brief: z.string().min(10).max(4000).describe("Sujet, public, niveau, durée, certifiante ou non") },
    },
    ({ brief }) => ({ messages: [{ role: "user", content: { type: "text", text: CREATE_COURSE_PROMPT(brief) } }] }),
  );
  server.registerPrompt(
    "review_course",
    {
      title: "Relire un brouillon de formation",
      description: "Relecture technique contre le standard : faits, versions, code, cohérence, quiz.",
      argsSchema: { courseId: z.string().min(1).max(64) },
    },
    ({ courseId }) => ({ messages: [{ role: "user", content: { type: "text", text: REVIEW_COURSE_PROMPT(courseId) } }] }),
  );

  registerContentReadTools(server, principal);
  if (principal.scopes.includes("draft:write")) registerWriteTools(withPlainText(server), principal);

  return server;
}
