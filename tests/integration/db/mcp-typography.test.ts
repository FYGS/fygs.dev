import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createCourse, createUser } from "../../support/factories";

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));
vi.mock("@/lib/redis", () => ({ default: { eval: vi.fn(async () => { throw new Error("redis down"); }) } }));

import { createAuthoringServer } from "@/lib/mcp/server";
import type { McpPrincipal } from "@/lib/mcp/token";

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await resetDatabase(db);
});
afterAll(async () => {
  await resetDatabase(db);
  await db.$disconnect();
});

async function connect(userId: string, scopes: McpPrincipal["scopes"] = ["read", "draft:write"]) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAuthoringServer({ tokenId: "t", user: { id: userId, role: "INSTRUCTOR" }, scopes }).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}
type Call = Awaited<ReturnType<Client["callTool"]>>;
const call = (client: Client, name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
const texts = (r: Call) => (r.content as { text: string }[]).map((c) => c.text);
const data = (r: Call) => {
  expect(r.isError, texts(r)[0]).toBeFalsy();
  return JSON.parse(texts(r)[0]) as any;
};

// the marks are built from their code points: this file must not contain them
const EM = String.fromCharCode(0x2014);
const RSQ = String.fromCharCode(0x2019);
const ELLIPSIS = String.fromCharCode(0x2026);

const setup = async () => {
  const owner = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
  const course = await createCourse({ instructorId: owner.id, published: false });
  const mod = await db.module.create({ data: { courseId: course.id, title: "Module", slug: "module", order: 1 } });
  return { owner, course, mod };
};

describe("plain typography on every write", () => {
  it("rewrites the texts of a lesson and tells the assistant, but never the code", async () => {
    const { owner, mod } = await setup();
    const client = await connect(owner.id);
    const content = `## Titre ${EM} test\n\nL${RSQ}index${ELLIPSIS}\n\n\`\`\`bash\necho "a ${EM} b"\n\`\`\`\n`;
    const result = await call(client, "add_lesson", { moduleId: mod.id, title: `Leçon ${EM} un`, description: `L${RSQ}essentiel`, content });
    expect(texts(result).some((t) => t.startsWith("Typographie :"))).toBe(true);
    const lesson = await db.lesson.findFirstOrThrow({ where: { moduleId: mod.id } });
    expect(lesson.title).toBe("Leçon - un");
    expect(lesson.content).toBe(`## Titre - test\n\nL'index...\n\n\`\`\`bash\necho "a ${EM} b"\n\`\`\`\n`);
  });

  it("rewrites course info, tags, quizzes and the replacement of replace_in_lesson, and matches the text to find as sent", async () => {
    const { owner, course, mod } = await setup();
    const lesson = await db.lesson.create({ data: { courseId: course.id, moduleId: mod.id, title: "L", slug: "l", order: 1, content: `Un ancien texte ${EM} exact.` } });
    const client = await connect(owner.id);

    data(await call(client, "update_course_info", { courseId: course.id, description: `Une formation ${EM} complète${ELLIPSIS}` }));
    expect((await db.course.findUniqueOrThrow({ where: { id: course.id } })).description).toBe("Une formation - complète...");
    expect(data(await call(client, "create_tag", { name: "Hands-On" })).tag.name).toBe("Hands-On");
    data(await call(client, "set_module_quiz", { moduleId: mod.id, title: "Quiz", questions: [{ question: `Que fait git add${ELLIPSIS} vraiment ?`, options: [`Il copie ${EM} rien`, "Il indexe"], correct: 1, explanation: `Il met à jour l${RSQ}index, rien d${RSQ}autre.` }] }));
    const stored = JSON.stringify(await db.quizQuestion.findMany({ where: { quiz: { moduleId: mod.id } } }));
    expect(stored).not.toContain(EM);
    expect(stored).not.toContain(RSQ);
    expect(stored).toContain("Il copie - rien");

    data(await call(client, "replace_in_lesson", { lessonId: lesson.id, edits: [{ find: `ancien texte ${EM} exact`, replace: `nouveau texte ${EM} propre` }] }));
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).content).toBe("Un nouveau texte - propre.");
  });

  it("is reported by lint_lesson and audit_course, without touching what the readers return", async () => {
    const { owner, course, mod } = await setup();
    await db.lesson.create({ data: { courseId: course.id, moduleId: mod.id, title: "L", slug: "l", order: 1, content: `Texte ${EM} ancien.` } });
    const client = await connect(owner.id);
    const lint = data(await call(client, "lint_lesson", { content: `Texte ${EM} ancien.` }));
    expect(lint.issues.some((i: { rule: string }) => i.rule === "typography")).toBe(true);
    const audit = data(await call(client, "audit_course", { courseId: course.id }));
    expect(JSON.stringify(audit)).toContain("typography");
  });
});

describe("get_course_info", () => {
  it("returns the sheet of a course of the account, whatever its state, and refuses a foreign course", async () => {
    const { owner, course } = await setup();
    await db.course.update({ where: { id: course.id }, data: { title: "Titre humain", publicStructure: "- un\n- deux", published: true } });
    const client = await connect(owner.id, ["read"]);
    const info = data(await call(client, "get_course_info", { courseId: course.id }));
    expect(info).toMatchObject({ title: "Titre humain", publicStructure: "- un\n- deux", published: true, tags: [] });

    const stranger = await connect((await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true })).id, ["read"]);
    expect((await call(stranger, "get_course_info", { courseId: course.id })).isError).toBe(true);
  });
});
