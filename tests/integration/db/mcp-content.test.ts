import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createCourse, createQuiz, createUser } from "../../support/factories";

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
const text = (r: Call) => ((r.content as { text: string }[])[0]?.text ?? "");
const data = (r: Call) => {
  expect(r.isError, text(r)).toBeFalsy();
  return JSON.parse(text(r)) as any;
};

const BODY = "## Cas d'échec\n\nLe commit copié a une autre empreinte : `git branch --contains` ne liste pas main.\n\nUne phrase unique. Une phrase répétée. Une phrase répétée.\n";

async function setup(published = false) {
  const owner = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
  const course = await createCourse({ instructorId: owner.id, published });
  const mod = await db.module.create({ data: { courseId: course.id, title: "Module", slug: "module", order: 1 } });
  const lesson = await db.lesson.create({ data: { courseId: course.id, moduleId: mod.id, title: "Leçon", slug: "lecon", order: 1, content: BODY, published } });
  return { owner, course, mod, lesson };
}

describe("get_lesson and the other readers", () => {
  it("returns the stored text of a lesson of the account, and refuses a foreign one like a missing one", async () => {
    const { owner, lesson } = await setup();
    const client = await connect(owner.id, ["read"]);
    const read = data(await call(client, "get_lesson", { lessonId: lesson.id }));
    expect(read).toMatchObject({ id: lesson.id, title: "Leçon", content: BODY, characters: BODY.length });

    const other = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
    const stranger = await connect(other.id, ["read"]);
    const refused = await call(stranger, "get_lesson", { lessonId: lesson.id });
    const missing = await call(stranger, "get_lesson", { lessonId: "nope" });
    expect([refused.isError, missing.isError]).toEqual([true, true]);
    expect(text(refused)).toBe(text(missing));
  });

  it("reads a quiz, and an exam that does not exist answers plainly", async () => {
    const { owner, course, mod } = await setup();
    await createQuiz(course.id, [0, 1]);
    const quiz = await db.quiz.findFirstOrThrow({ where: { courseId: course.id } });
    await db.quiz.update({ where: { id: quiz.id }, data: { moduleId: mod.id } });
    const client = await connect(owner.id, ["read"]);
    const quizzes = data(await call(client, "get_module_quiz", { moduleId: mod.id }));
    expect(quizzes).toHaveLength(1);
    expect(quizzes[0].questions[0]).toHaveProperty("correct");
    expect(data(await call(client, "get_module_support", { moduleId: mod.id }))).toEqual([]);
    expect((await call(client, "get_final_exam", { courseId: course.id })).isError).toBe(true);
  });
});

describe("replace_in_lesson", () => {
  it("is offered only with draft:write", async () => {
    const { owner } = await setup();
    expect((await (await connect(owner.id, ["read"])).listTools()).tools.map((t) => t.name)).not.toContain("replace_in_lesson");
  });

  it("replaces exact passages once each, audits it, and writes nothing on a dry run", async () => {
    const { owner, lesson } = await setup();
    const client = await connect(owner.id);
    const edits = [{ find: "ne liste pas main", replace: "ne liste que release/1.0" }, { find: "Une phrase unique.", replace: "Une phrase corrigée." }];

    const preview = data(await call(client, "replace_in_lesson", { lessonId: lesson.id, edits, dryRun: true }));
    expect(preview.dryRun).toBe(true);
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).content).toBe(BODY);

    data(await call(client, "replace_in_lesson", { lessonId: lesson.id, edits }));
    const saved = (await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).content;
    expect(saved).toContain("ne liste que release/1.0");
    expect(saved).toContain("Une phrase corrigée.");
    expect(saved).not.toContain("Une phrase unique.");
    expect(await db.auditLog.count({ where: { action: "mcp.write", targetType: "Lesson", actorId: owner.id } })).toBe(1);
  });

  it("refuses a passage that is missing or ambiguous and then changes nothing, even for the edits before it", async () => {
    const { owner, lesson } = await setup();
    const client = await connect(owner.id);
    const missing = await call(client, "replace_in_lesson", { lessonId: lesson.id, edits: [{ find: "Une phrase unique.", replace: "X" }, { find: "absent du texte", replace: "Y" }] });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("Remplacement 2");
    const twice = await call(client, "replace_in_lesson", { lessonId: lesson.id, edits: [{ find: "Une phrase répétée.", replace: "Z" }] });
    expect(twice.isError).toBe(true);
    expect(text(twice)).toContain("2 fois");
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).content).toBe(BODY);
  });

  it("never writes a published course, a lesson of someone else, or an unchanged text", async () => {
    const live = await setup(true);
    const liveClient = await connect(live.owner.id);
    expect((await call(liveClient, "replace_in_lesson", { lessonId: live.lesson.id, edits: [{ find: "Une phrase unique.", replace: "X" }] })).isError).toBe(true);

    const { owner, lesson } = await setup();
    const other = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
    expect((await call(await connect(other.id), "replace_in_lesson", { lessonId: lesson.id, edits: [{ find: "Une phrase unique.", replace: "X" }] })).isError).toBe(true);
    expect((await call(await connect(owner.id), "replace_in_lesson", { lessonId: lesson.id, edits: [{ find: "Une phrase unique.", replace: "Une phrase unique." }] })).isError).toBe(true);
  });
});
