import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createCourse, createUser } from "../../support/factories";

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));
vi.mock("@/lib/redis", () => ({ default: { eval: vi.fn(async () => { throw new Error("redis down"); }) } }));

import { createAuthoringServer } from "@/lib/mcp/server";
import { DAILY_WRITE_CAP, WRITE_TOOL_NAMES } from "@/lib/mcp/write-tools";
import type { McpPrincipal } from "@/lib/mcp/token";

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await resetDatabase(db);
});
afterAll(async () => {
  await resetDatabase(db);
  await db.$disconnect();
});

const READ_TOOLS = ["audit_course", "get_course_info", "get_curriculum", "get_final_exam", "get_lesson", "get_module_quiz", "get_module_support", "get_readiness", "lint_lesson", "list_courses", "list_tags"];
const newInstructor = () => createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });

async function connect(userId: string, scopes: McpPrincipal["scopes"] = ["read", "draft:write"]) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAuthoringServer({ tokenId: "t", user: { id: userId, role: "INSTRUCTOR" }, scopes }).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

type Call = Awaited<ReturnType<Client["callTool"]>>;
const text = (r: Call) => ((r.content as { text: string }[])[0]?.text ?? "");
const data = (r: Call) => {
  expect(r.isError, text(r)).toBeFalsy();
  return JSON.parse(text(r)) as Record<string, any>;
};
const call = (client: Client, name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });

const LESSON_TEXT = `${"Un paragraphe de contenu technique avec un piège courant : oublier le await. ".repeat(120)}`;

describe("tool list", () => {
  it("shows the write tools only to a token with draft:write, and exactly the frozen set", async () => {
    const user = await newInstructor();
    const names = async (scopes: McpPrincipal["scopes"]) => (await (await connect(user.id, scopes)).listTools()).tools.map((t) => t.name).sort();
    expect(await names(["read"])).toEqual(READ_TOOLS);
    expect(await names(["read", "draft:write"])).toEqual([...READ_TOOLS, ...WRITE_TOOL_NAMES].sort());
  });

  it("has no tool that publishes, deletes, or touches prices and access", async () => {
    const user = await newInstructor();
    const names = (await (await connect(user.id)).listTools()).tools.map((t) => t.name);
    for (const name of names) expect(name, name).not.toMatch(/publish|delete|remove|price|access|refund|grant|role/i);
  });
});

describe("building a course end to end", () => {
  it("creates a draft, its curriculum, lessons, a resource and flags, and never publishes anything", async () => {
    const user = await newInstructor();
    const client = await connect(user.id);

    const created = data(await call(client, "create_course", { title: "IA appliquée au web", category: "AI", level: "INTERMEDIATE" }));
    const course = await db.course.findUniqueOrThrow({ where: { id: created.courseId } });
    expect(course).toMatchObject({ published: false, accessTier: "FREE", instructorId: user.id });

    const info = await call(client, "update_course_info", {
      courseId: course.id,
      description: "Construire des fonctions IA fiables.",
      objectives: ["Concevoir un pipeline RAG", "Mesurer la qualité des réponses"],
    });
    expect(data(info).updated).toEqual(["description", "objectives"]);

    const m1 = data(await call(client, "add_module", { courseId: course.id, title: "Fondations" })).moduleId as string;
    const m2 = data(await call(client, "add_module", { courseId: course.id, title: "Mise en production" })).moduleId as string;
    expect(data(await call(client, "rename_module", { moduleId: m2, title: "Production" })).outline.modules.map((m: any) => m.title)).toEqual(["Fondations", "Production"]);

    const l1 = data(await call(client, "add_lesson", { moduleId: m1, title: "Premier appel", content: LESSON_TEXT })).lessonId as string;
    const l2 = data(await call(client, "add_lesson", { moduleId: m1, title: "Deuxième appel" })).lessonId as string;
    await call(client, "update_lesson", { lessonId: l2, content: LESSON_TEXT, description: "Les erreurs à éviter" });
    data(await call(client, "reorder_lessons", { moduleId: m1, orderedIds: [l2, l1] }));
    expect((await db.lesson.findMany({ where: { moduleId: m1 }, orderBy: { order: "asc" } })).map((l) => l.id)).toEqual([l2, l1]);

    data(await call(client, "move_lesson", { lessonId: l1, toModuleId: m2, index: 0 }));
    expect((await db.lesson.findUniqueOrThrow({ where: { id: l1 } })).moduleId).toBe(m2);

    data(await call(client, "add_resource", { lessonId: l1, title: "Documentation officielle", url: "https://docs.example.test/rag" }));
    data(await call(client, "set_lesson_flags", { lessonId: l1, isPreview: true, duration: 600, transcript: "Texte de la leçon." }));
    data(await call(client, "reorder_modules", { courseId: course.id, orderedIds: [m2, m1] }));

    const lesson = await db.lesson.findUniqueOrThrow({ where: { id: l1 }, include: { resources: true } });
    expect(lesson).toMatchObject({ isPreview: true, duration: 600, transcript: "Texte de la leçon.", published: false });
    expect(lesson.resources).toHaveLength(1);
    expect(lesson.resources[0].kind).toBe("LINK");

    // nothing in the whole sequence published a thing
    expect((await db.course.findUniqueOrThrow({ where: { id: course.id } })).published).toBe(false);
    expect(await db.lesson.count({ where: { courseId: course.id, published: true } })).toBe(0);

    const audit = await db.auditLog.findMany({ where: { actorId: user.id, action: "mcp.write" } });
    expect(audit.length).toBe(13);
    expect(audit.every((a) => (a.metadata as { via?: string }).via === "mcp")).toBe(true);
  });

  it("returns warnings for filler without refusing the lesson", async () => {
    const user = await newInstructor();
    const client = await connect(user.id);
    const course = await createCourse({ instructorId: user.id, published: false });
    const moduleId = data(await call(client, "add_module", { courseId: course.id, title: "M" })).moduleId as string;
    const result = data(await call(client, "add_lesson", { moduleId, title: "L", content: "Il est essentiel de tout dire." }));
    expect(result.warnings.map((w: any) => w.rule)).toContain("filler");
  });
});

describe("what a write may never do", () => {
  it("refuses another instructor's course exactly like an unknown id", async () => {
    const mine = await newInstructor();
    const other = await newInstructor();
    const foreign = await createCourse({ instructorId: other.id, published: false });
    const client = await connect(mine.id);
    const denied = await call(client, "add_module", { courseId: foreign.id, title: "Intrus" });
    const missing = await call(client, "add_module", { courseId: "nope", title: "Intrus" });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toBe(text(missing));
    expect(await db.module.count({ where: { courseId: foreign.id } })).toBe(0);
  });

  it("refuses to write into a published course", async () => {
    const user = await newInstructor();
    const live = await createCourse({ instructorId: user.id, published: true });
    const client = await connect(user.id);
    const result = await call(client, "add_module", { courseId: live.id, title: "Trop tard" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("publiée");
    expect(await db.module.count({ where: { courseId: live.id } })).toBe(0);
  });

  it("cannot change price, offer or publication through update_course_info", async () => {
    const user = await newInstructor();
    const course = await createCourse({ instructorId: user.id, published: false, accessTier: "FREE" });
    const client = await connect(user.id);
    const onlyForbidden = await call(client, "update_course_info", { courseId: course.id, price: 999, accessTier: "PREMIUM", published: true });
    expect(onlyForbidden.isError).toBe(true);
    await call(client, "update_course_info", { courseId: course.id, title: "Nouveau titre", price: 999, accessTier: "PREMIUM", published: true, instructorId: "x" });
    const after = await db.course.findUniqueOrThrow({ where: { id: course.id } });
    expect(after).toMatchObject({ title: "Nouveau titre", published: false, accessTier: "FREE", instructorId: user.id });
    expect(after.price).toBeNull();
  });

  it("refuses active HTML and real-looking secrets, and writes nothing", async () => {
    const user = await newInstructor();
    const course = await createCourse({ instructorId: user.id, published: false });
    const client = await connect(user.id);
    const moduleId = data(await call(client, "add_module", { courseId: course.id, title: "M" })).moduleId as string;
    const script = await call(client, "add_lesson", { moduleId, title: "Piégée", content: "<p>x</p><script>alert(1)</script>" });
    const secret = await call(client, "add_lesson", { moduleId, title: "Clé", content: "AKIAABCDEFGHIJKLMNOP" });
    expect(script.isError).toBe(true);
    expect(secret.isError).toBe(true);
    expect(await db.lesson.count({ where: { courseId: course.id } })).toBe(0);
  });

  it("stops at the daily cap", async () => {
    const user = await newInstructor();
    const course = await createCourse({ instructorId: user.id, published: false });
    await db.auditLog.createMany({ data: Array.from({ length: DAILY_WRITE_CAP }, () => ({ actorId: user.id, action: "mcp.write", targetType: "Module" })) });
    const client = await connect(user.id);
    const result = await call(client, "add_module", { courseId: course.id, title: "Un de trop" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Plafond");
    expect(await db.module.count({ where: { courseId: course.id } })).toBe(0);
  });

  it("limits the number of drafts an account can own", async () => {
    const user = await newInstructor();
    for (let i = 0; i < 50; i++) await createCourse({ instructorId: user.id, published: false });
    const client = await connect(user.id);
    const result = await call(client, "create_course", { title: "Cinquante et unième", category: "AI", level: "BEGINNER" });
    expect(result.isError).toBe(true);
    expect(await db.course.count({ where: { instructorId: user.id } })).toBe(50);
  });
});

describe("dryRun", () => {
  it("writes nothing and leaves no audit row", async () => {
    const user = await newInstructor();
    const client = await connect(user.id);
    const preview = data(await call(client, "create_course", { title: "À blanc", category: "AI", level: "BEGINNER", dryRun: true }));
    expect(preview.dryRun).toBe(true);
    expect(await db.course.count()).toBe(0);
    expect(await db.auditLog.count({ where: { action: "mcp.write" } })).toBe(0);

    const course = await createCourse({ instructorId: user.id, published: false });
    const m = data(await call(client, "add_module", { courseId: course.id, title: "Réel" })).moduleId as string;
    const before = await db.auditLog.count({ where: { action: "mcp.write" } });
    data(await call(client, "add_lesson", { moduleId: m, title: "À blanc", dryRun: true }));
    expect(await db.lesson.count({ where: { moduleId: m } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "mcp.write" } })).toBe(before);
  });
});
