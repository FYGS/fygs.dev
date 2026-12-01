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

const question = (n: number) => ({
  question: `Question numéro ${n} sur le comportement observé ?`,
  options: ["Une promesse", "Une chaîne", "Un tableau", "Une erreur"],
  correct: n % 4,
  explanation: "La bonne réponse est celle qui correspond à la sortie réellement observée en exécutant le code.",
});

async function setup() {
  const user = await newInstructor();
  const client = await connect(user.id);
  const course = await createCourse({ instructorId: user.id, published: false });
  const moduleId = data(await call(client, "add_module", { courseId: course.id, title: "Fondations" })).moduleId as string;
  return { user, client, course, moduleId };
}

describe("quiz", () => {
  it("creates a quiz, refuses a second one without its id, and replaces it by id", async () => {
    const { client, moduleId } = await setup();
    const created = data(await call(client, "set_module_quiz", { moduleId, title: "Quiz 1", questions: [question(1), question(2)] }));
    expect(created.questions).toBe(2);
    const quizId = created.quizId as string;

    const duplicate = await call(client, "set_module_quiz", { moduleId, title: "Quiz bis", questions: [question(1)] });
    expect(duplicate.isError).toBe(true);
    expect(text(duplicate)).toContain(quizId);
    expect(await db.quiz.count({ where: { moduleId } })).toBe(1);

    data(await call(client, "set_module_quiz", { moduleId, quizId, title: "Quiz 1 révisé", questions: [question(3)] }));
    const stored = await db.quiz.findUniqueOrThrow({ where: { id: quizId }, include: { questions: true } });
    expect(stored.title).toBe("Quiz 1 révisé");
    expect(stored.questions).toHaveLength(1);
  });

  it("rejects a question without a useful explanation, a bad answer index and a quiz id of another module", async () => {
    const { client, moduleId, course } = await setup();
    expect((await call(client, "set_module_quiz", { moduleId, title: "Quiz", questions: [{ ...question(1), explanation: "ok" }] })).isError).toBe(true);
    expect((await call(client, "set_module_quiz", { moduleId, title: "Quiz", questions: [{ ...question(1), correct: 5 }] })).isError).toBe(true);
    const other = data(await call(client, "add_module", { courseId: course.id, title: "Autre" })).moduleId as string;
    const quizId = data(await call(client, "set_module_quiz", { moduleId: other, title: "Quiz autre", questions: [question(1)] })).quizId as string;
    const wrong = await call(client, "set_module_quiz", { moduleId, quizId, title: "Quiz", questions: [question(1)] });
    expect(wrong.isError).toBe(true);
  });

  it("answers a foreign module like an unknown one", async () => {
    const { client } = await setup();
    const stranger = await newInstructor();
    const foreign = await createCourse({ instructorId: stranger.id, published: false });
    const mod = await db.module.create({ data: { courseId: foreign.id, title: "M", slug: "m", order: 1 } });
    const denied = await call(client, "set_module_quiz", { moduleId: mod.id, title: "Quiz", questions: [question(1)] });
    const missing = await call(client, "set_module_quiz", { moduleId: "nope", title: "Quiz", questions: [question(1)] });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toBe(text(missing));
    expect(await db.quiz.count({ where: { moduleId: mod.id } })).toBe(0);
  });
});

describe("final exam", () => {
  it("saves the exam and never publishes it", async () => {
    const { client, course } = await setup();
    data(await call(client, "set_final_exam", { courseId: course.id, title: "Examen final", passingScore: 70, timeLimit: 45, questions: [question(1), question(2), question(3)] }));
    const exam = await db.finalExam.findUniqueOrThrow({ where: { courseId: course.id } });
    expect(exam).toMatchObject({ passingScore: 70, timeLimit: 45, published: false });
    expect(Array.isArray(exam.questions) && exam.questions.length).toBe(3);
    // saving again replaces it
    data(await call(client, "set_final_exam", { courseId: course.id, title: "Examen v2", passingScore: 80, timeLimit: null, questions: [question(4)] }));
    expect(await db.finalExam.count({ where: { courseId: course.id } })).toBe(1);
    expect((await db.finalExam.findUniqueOrThrow({ where: { courseId: course.id } })).title).toBe("Examen v2");
  });

  it("refuses a score out of range", async () => {
    const { client, course } = await setup();
    expect((await call(client, "set_final_exam", { courseId: course.id, title: "Examen", passingScore: 0, timeLimit: null, questions: [question(1)] })).isError).toBe(true);
  });
});

describe("visual support", () => {
  const slides = [{ title: "À retenir", content: "<ul><li>Un point</li></ul>" }, { title: "Compromis", content: "<p>Coût contre latence.</p>" }];

  it("creates a support, refuses a duplicate, replaces by id, and refuses active HTML", async () => {
    const { client, moduleId } = await setup();
    const supportId = data(await call(client, "set_module_support", { moduleId, title: "Résumé", slides })).supportId as string;
    expect((await call(client, "set_module_support", { moduleId, title: "Autre", slides })).isError).toBe(true);
    data(await call(client, "set_module_support", { moduleId, supportId, title: "Résumé 2", slides: [slides[0]] }));
    const stored = await db.visualSupport.findUniqueOrThrow({ where: { id: supportId } });
    expect(stored.title).toBe("Résumé 2");
    expect((stored.content as { slides: unknown[] }).slides).toHaveLength(1);

    const unsafe = await call(client, "set_module_support", { moduleId, supportId, title: "X", slides: [{ title: "t", content: "<script>alert(1)</script>" }] });
    expect(unsafe.isError).toBe(true);
  });
});

describe("course extras and tags", () => {
  it("writes the FAQ and the public fields, and leaves the rest alone", async () => {
    const { client, course } = await setup();
    const before = await db.course.findUniqueOrThrow({ where: { id: course.id } });
    data(await call(client, "set_course_extras", {
      courseId: course.id,
      faq: [{ q: "Faut-il une carte bancaire ?", a: "Non, tous les labs tournent sur des offres gratuites." }],
      publicPrerequisites: "Python de base",
      publicEvaluation: "Un quiz par module et un projet final.",
      previewEnabled: false,
    }));
    const after = await db.course.findUniqueOrThrow({ where: { id: course.id } });
    expect(after.faq).toEqual([{ q: "Faut-il une carte bancaire ?", a: "Non, tous les labs tournent sur des offres gratuites." }]);
    expect(after).toMatchObject({ publicPrerequisites: "Python de base", previewEnabled: false, publicStructure: before.publicStructure });
    expect(after).toMatchObject({ price: before.price, accessTier: before.accessTier, published: false });
  });

  it("refuses a field it does not know (price cannot slip in)", async () => {
    const { client, course } = await setup();
    const result = await call(client, "set_course_extras", { courseId: course.id, price: 99, accessTier: "PREMIUM" });
    expect(result.isError).toBe(true);
    expect((await db.course.findUniqueOrThrow({ where: { id: course.id } })).accessTier).toBe("FREE");
  });

  it("lists tags and sets only existing ones", async () => {
    const { client, course } = await setup();
    const tag = await db.tag.create({ data: { name: "IA" } });
    expect(data(await call(client, "list_tags", {}))).toEqual([{ id: tag.id, name: "IA" }]);
    data(await call(client, "set_course_tags", { courseId: course.id, tagIds: [tag.id] }));
    expect(await db.courseTag.count({ where: { courseId: course.id } })).toBe(1);
    const unknown = await call(client, "set_course_tags", { courseId: course.id, tagIds: ["inconnue"] });
    expect(unknown.isError).toBe(true);
    expect(await db.courseTag.count({ where: { courseId: course.id } })).toBe(1);
    expect(await db.tag.count()).toBe(1);
  });
});

describe("audit_course, guides and prompts", () => {
  it("reports what is missing on a bare draft, for the owner only", async () => {
    const { client, course } = await setup();
    const report = data(await call(client, "audit_course", { courseId: course.id }));
    expect(report.complete).toBe(false);
    expect(report.required).toBeGreaterThan(5);
    expect(report.modules[0].findings.map((f: any) => f.rule)).toEqual(expect.arrayContaining(["quiz", "support", "lab"]));
    expect(report.forHumans.length).toBeGreaterThan(2);

    const stranger = await newInstructor();
    const other = await connect(stranger.id);
    expect((await call(other, "audit_course", { courseId: course.id })).isError).toBe(true);
  });

  it("serves the guides as resources and the two prompts", async () => {
    const { client } = await setup();
    const resources = (await client.listResources()).resources.map((r) => r.uri).sort();
    expect(resources).toEqual(["fygs://guide/authoring", "fygs://guide/lab-format"]);
    const guide = await client.readResource({ uri: "fygs://guide/authoring" });
    expect((guide.contents[0] as { text: string }).text).toContain("Standard d'écriture");
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name).sort();
    expect(prompts).toEqual(["create_course_from_brief", "review_course"]);
    const prompt = await client.getPrompt({ name: "create_course_from_brief", arguments: { brief: "IA appliquée au support client" } });
    expect(JSON.stringify(prompt.messages)).toContain("IA appliquée au support client");
  });

  it("gives a read-only token the audit and the tags but no write tool", async () => {
    const user = await newInstructor();
    const names = (await (await connect(user.id, ["read"])).listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["audit_course", "list_tags"]));
    expect(names).not.toContain("set_module_quiz");
  });
});
