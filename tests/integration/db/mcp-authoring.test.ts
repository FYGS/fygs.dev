import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createCourse, createUser } from "../../support/factories";

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));
vi.mock("@/lib/redis", () => ({ default: { eval: vi.fn(async () => { throw new Error("redis down"); }) } }));

import { POST, GET, DELETE } from "@/app/api/mcp/route";
import { createMcpToken, resolveMcpToken, revokeMcpToken, generateMcpToken, type McpPrincipal } from "@/lib/mcp/token";
import { createAuthoringServer } from "@/lib/mcp/server";

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.MCP_AUTHORING_ENABLED = "true";
  await resetDatabase(db);
});
afterAll(async () => {
  await resetDatabase(db);
  await db.$disconnect();
});

const newInstructor = (data: Parameters<typeof createUser>[0] = {}) => createUser({ role: "INSTRUCTOR", twoFactorEnabled: true, ...data });

async function tokenFor(userId: string, scopes: ("read" | "draft:write")[] = ["read"]) {
  const result = await createMcpToken({ userId, name: "test", scopes });
  if (!result.ok) throw new Error(result.error);
  return result;
}

const rpc = (token: string | null, body: unknown) =>
  new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list" };

describe("token lifecycle", () => {
  it("stores only a hash and resolves the token to its INSTRUCTOR", async () => {
    const user = await newInstructor();
    const { token, id, expiresAt } = await tokenFor(user.id);
    const row = await db.mcpToken.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(90 * 24 * 3600 * 1000 + 1000);
    const principal = await resolveMcpToken(token);
    expect(principal?.user.id).toBe(user.id);
    expect(principal?.scopes).toEqual(["read"]);
  });

  it("refuses to create a token for an administrator, a student, or for more than 90 days", async () => {
    const admin = await createUser({ role: "ADMIN", twoFactorEnabled: true });
    const student = await createUser({});
    expect((await createMcpToken({ userId: admin.id, name: "x", scopes: ["read"] })).ok).toBe(false);
    expect((await createMcpToken({ userId: student.id, name: "x", scopes: ["read"] })).ok).toBe(false);
    const instructor = await newInstructor();
    expect((await createMcpToken({ userId: instructor.id, name: "x", scopes: ["read"], days: 91 })).ok).toBe(false);
    expect((await createMcpToken({ userId: instructor.id, name: "x", scopes: [] })).ok).toBe(false);
  });

  it("stops resolving once revoked, expired, banned, demoted or without a second factor", async () => {
    const user = await newInstructor();
    const { token, id } = await tokenFor(user.id);
    expect(await resolveMcpToken(token)).not.toBeNull();

    expect(await resolveMcpToken(token, new Date(Date.now() + 91 * 24 * 3600 * 1000))).toBeNull();

    await db.user.update({ where: { id: user.id }, data: { twoFactorEnabled: false } });
    expect(await resolveMcpToken(token)).toBeNull();
    await db.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true, isBanned: true } });
    expect(await resolveMcpToken(token)).toBeNull();
    await db.user.update({ where: { id: user.id }, data: { isBanned: false, role: "ADMIN" } });
    expect(await resolveMcpToken(token)).toBeNull();
    await db.user.update({ where: { id: user.id }, data: { role: "INSTRUCTOR" } });
    expect(await resolveMcpToken(token)).not.toBeNull();

    expect(await revokeMcpToken(id)).toBe(true);
    expect(await revokeMcpToken(id)).toBe(false);
    expect(await resolveMcpToken(token)).toBeNull();
  });

  it("knows nothing of a well-formed token that was never issued", async () => {
    expect(await resolveMcpToken(generateMcpToken().token)).toBeNull();
  });
});

describe("POST /api/mcp", () => {
  it("is off (404) unless MCP_AUTHORING_ENABLED is true", async () => {
    process.env.MCP_AUTHORING_ENABLED = "false";
    const user = await newInstructor();
    const { token } = await tokenFor(user.id);
    expect((await POST(rpc(token, listTools))).status).toBe(404);
  });

  it("answers the same 401 for no token, a wrong token and a revoked token", async () => {
    const user = await newInstructor();
    const { token, id } = await tokenFor(user.id);
    await revokeMcpToken(id);
    const answers = await Promise.all([POST(rpc(null, listTools)), POST(rpc(generateMcpToken().token, listTools)), POST(rpc(token, listTools))]);
    expect(answers.map((r) => r.status)).toEqual([401, 401, 401]);
    const bodies = await Promise.all(answers.map((r) => r.text()));
    expect(new Set(bodies).size).toBe(1);
    expect(answers[0].headers.get("www-authenticate")).toContain("Bearer");
  });

  it("serves the tool list to a valid token, and only the read-only tools", async () => {
    const user = await newInstructor();
    const { token } = await tokenFor(user.id);
    const response = await POST(rpc(token, listTools));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] } };
    expect(payload.result.tools.map((t) => t.name).sort()).toEqual(["audit_course", "get_course_info", "get_curriculum", "get_final_exam", "get_lesson", "get_module_quiz", "get_module_support", "get_readiness", "lint_lesson", "list_courses", "list_tags"]);
    expect(payload.result.tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("refuses GET and DELETE", async () => {
    expect((await GET()).status).toBe(405);
    expect((await DELETE()).status).toBe(405);
  });
});

async function connect(principal: McpPrincipal) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAuthoringServer(principal).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}
const textOf = (result: unknown) => ((result as { content: { text: string }[] }).content[0]?.text ?? "");

describe("read tools", () => {
  it("lists only the courses of the account and reads only those", async () => {
    const mine = await newInstructor();
    const other = await newInstructor();
    const ownCourse = await createCourse({ instructorId: mine.id, published: false });
    const foreign = await createCourse({ instructorId: other.id, published: false });
    const client = await connect({ tokenId: "t", user: { id: mine.id, role: "INSTRUCTOR" }, scopes: ["read"] });

    const list = JSON.parse(textOf(await client.callTool({ name: "list_courses", arguments: {} }))) as { id: string }[];
    expect(list.map((c) => c.id)).toEqual([ownCourse.id]);

    const own = await client.callTool({ name: "get_curriculum", arguments: { courseId: ownCourse.id } });
    expect(own.isError).toBeFalsy();
    const denied = await client.callTool({ name: "get_curriculum", arguments: { courseId: foreign.id } });
    const missing = await client.callTool({ name: "get_curriculum", arguments: { courseId: "nope" } });
    expect(denied.isError).toBe(true);
    // a foreign course and a missing one are indistinguishable
    expect(textOf(denied)).toBe(textOf(missing));
    expect((await client.callTool({ name: "get_readiness", arguments: { courseId: foreign.id } })).isError).toBe(true);
  });

  it("reports what blocks publication", async () => {
    const mine = await newInstructor();
    const course = await createCourse({ instructorId: mine.id, published: false, description: "" });
    const client = await connect({ tokenId: "t", user: { id: mine.id, role: "INSTRUCTOR" }, scopes: ["read"] });
    const readiness = JSON.parse(textOf(await client.callTool({ name: "get_readiness", arguments: { courseId: course.id } }))) as { ready: boolean };
    expect(readiness.ready).toBe(false);
  });

  it("refuses a token without the read scope", async () => {
    const mine = await newInstructor();
    const client = await connect({ tokenId: "t", user: { id: mine.id, role: "INSTRUCTOR" }, scopes: [] });
    expect((await client.callTool({ name: "list_courses", arguments: {} })).isError).toBe(true);
  });

  it("lints a lesson without writing anything", async () => {
    const mine = await newInstructor();
    const client = await connect({ tokenId: "t", user: { id: mine.id, role: "INSTRUCTOR" }, scopes: ["read"] });
    const before = await db.lesson.count();
    const report = JSON.parse(textOf(await client.callTool({ name: "lint_lesson", arguments: { content: "Il est essentiel de tout dire." } }))) as {
      issues: { rule: string }[];
    };
    expect(report.issues.map((i) => i.rule)).toContain("filler");
    expect(await db.lesson.count()).toBe(before);
  });
});
