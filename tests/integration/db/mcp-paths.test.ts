import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createCourse, createUser } from "../../support/factories";

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));
vi.mock("@/lib/redis", () => ({ default: { eval: vi.fn(async () => { throw new Error("redis down"); }) } }));

import { createAuthoringServer } from "@/lib/mcp/server";
import { MAX_PATHS } from "@/lib/mcp/path-tools";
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
  return JSON.parse(text(r)) as Record<string, any>;
};

const DESCRIPTION = "Pour les développeurs web qui veulent livrer une application avec de l'IA : d'abord les bases, ensuite l'intégration.";
const OBJECTIVES = ["Appeler un modèle depuis une API", "Évaluer la qualité d'une réponse", "Mettre un agent en production"];

async function setup() {
  const assistant = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
  const first = await createCourse({ instructorId: assistant.id, published: false });
  const second = await createCourse({ instructorId: assistant.id, published: false });
  return { assistant, first, second };
}

const input = (first: string, second: string, extra: Record<string, unknown> = {}) => ({
  title: "IA appliquée au web",
  description: DESCRIPTION,
  level: "INTERMEDIATE",
  objectives: OBJECTIVES,
  courses: [{ courseId: first }, { courseId: second, optional: true }],
  ...extra,
});

describe("create_path", () => {
  it("writes an unpublished, unfeatured path in the order sent, owned by the account, and says what a human still does", async () => {
    const { assistant, first, second } = await setup();
    const client = await connect(assistant.id);
    const created = data(await call(client, "create_path", input(first.id, second.id)));

    const path = await db.path.findUniqueOrThrow({ where: { id: created.pathId }, include: { courses: { orderBy: { order: "asc" } } } });
    expect(path).toMatchObject({ slug: "ia-appliquee-au-web", published: false, featured: false, thumbnail: null, authorId: assistant.id, level: "INTERMEDIATE" });
    expect(path.courses.map((c) => [c.courseId, c.order, c.optional])).toEqual([[first.id, 1, false], [second.id, 2, true]]);
    expect(created.publishIssues.join(" ")).toContain("image de couverture");
    expect(created.publishIssues.join(" ")).toContain("n'est pas publiée");
    expect(created.forHumans.length).toBeGreaterThan(2);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "mcp.write", targetType: "Path" } });
    expect(audit).toMatchObject({ actorId: assistant.id, targetId: created.pathId });

    // a second path with the same title gets its own address
    const again = data(await call(client, "create_path", input(first.id, second.id)));
    expect(again.slug).toBe("ia-appliquee-au-web-2");
  });

  it("refuses a course that belongs to someone else or does not exist, and writes nothing", async () => {
    const { assistant, first } = await setup();
    const other = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
    const foreign = await createCourse({ instructorId: other.id });
    const client = await connect(assistant.id);

    const stranger = await call(client, "create_path", input(first.id, foreign.id));
    expect(stranger.isError).toBe(true);
    expect(text(stranger)).toContain(foreign.id);
    const missing = await call(client, "create_path", input(first.id, "nope"));
    expect(missing.isError).toBe(true);
    expect(await db.path.count()).toBe(0);
  });

  it("refuses fewer than two courses, a duplicate course, and a slug that is taken", async () => {
    const { assistant, first, second } = await setup();
    const client = await connect(assistant.id);
    expect((await call(client, "create_path", input(first.id, second.id, { courses: [{ courseId: first.id }] }))).isError).toBe(true);
    expect((await call(client, "create_path", input(first.id, first.id))).isError).toBe(true);

    data(await call(client, "create_path", input(first.id, second.id, { slug: "mon-parcours" })));
    const taken = await call(client, "create_path", input(first.id, second.id, { slug: "mon-parcours" }));
    expect(taken.isError).toBe(true);
    expect(await db.path.count()).toBe(1);
  });

  it("needs the draft:write scope, honours dryRun, and stops at the cap", async () => {
    const { assistant, first, second } = await setup();
    const readOnly = await connect(assistant.id, ["read"]);
    expect((await readOnly.listTools()).tools.map((t) => t.name)).not.toContain("create_path");

    const client = await connect(assistant.id);
    const preview = data(await call(client, "create_path", input(first.id, second.id, { dryRun: true })));
    expect(preview.dryRun).toBe(true);
    expect(await db.path.count()).toBe(0);

    for (let i = 0; i < MAX_PATHS; i++) await db.path.create({ data: { slug: `p-${i}`, title: `P ${i}`, description: DESCRIPTION, authorId: assistant.id } });
    const over = await call(client, "create_path", input(first.id, second.id));
    expect(over.isError).toBe(true);
    expect(text(over)).toContain(String(MAX_PATHS));
  });
});

describe("update_path", () => {
  it("replaces the fields and the whole list of courses of a draft", async () => {
    const { assistant, first, second } = await setup();
    const third = await createCourse({ instructorId: assistant.id, published: false });
    const client = await connect(assistant.id);
    const created = data(await call(client, "create_path", input(first.id, second.id)));

    data(await call(client, "update_path", { pathId: created.pathId, title: "IA appliquée, version 2", courses: [{ courseId: third.id }, { courseId: first.id }] }));
    const path = await db.path.findUniqueOrThrow({ where: { id: created.pathId }, include: { courses: { orderBy: { order: "asc" } } } });
    expect(path.title).toBe("IA appliquée, version 2");
    expect(path.slug).toBe("ia-appliquee-au-web");
    expect(path.courses.map((c) => c.courseId)).toEqual([third.id, first.id]);

    expect((await call(client, "update_path", { pathId: created.pathId })).isError).toBe(true);
    expect((await call(client, "update_path", { pathId: created.pathId, courses: [{ courseId: third.id }] })).isError).toBe(true);
  });

  it("never writes a published path, nor a path of someone else", async () => {
    const { assistant, first, second } = await setup();
    const client = await connect(assistant.id);
    const created = data(await call(client, "create_path", input(first.id, second.id)));

    await db.path.update({ where: { id: created.pathId }, data: { published: true } });
    const refused = await call(client, "update_path", { pathId: created.pathId, title: "Trop tard" });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain("publié");
    expect((await db.path.findUniqueOrThrow({ where: { id: created.pathId } })).title).toBe("IA appliquée au web");

    const other = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
    const foreign = await db.path.create({ data: { slug: "autre", title: "Autre", description: DESCRIPTION, authorId: other.id } });
    const stranger = await call(client, "update_path", { pathId: foreign.id, title: "Pris" });
    expect(stranger.isError).toBe(true);
    expect(text(stranger)).toContain("introuvable");
  });
});
