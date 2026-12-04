import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import sharp from "sharp";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createCourse, createUser } from "../../support/factories";

const stored = vi.hoisted(() => ({ puts: [] as { name: string; type: string; size: number }[] }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));
vi.mock("@/lib/redis", () => ({ default: { eval: vi.fn(async () => { throw new Error("redis down"); }) } }));
vi.mock("@/lib/image-storage", () => ({
  isImageStorageConfigured: () => true,
  imageStorage: {
    initialize: async () => {},
    putImage: async (name: string, buffer: Buffer, type: string) => {
      stored.puts.push({ name, type, size: buffer.length });
      return `https://images.test/${name}`;
    },
  },
}));
vi.mock("@/lib/mcp/cover", () => ({ renderCover: async () => Buffer.from("png-bytes") }));

import { createAuthoringServer } from "@/lib/mcp/server";
import type { McpPrincipal } from "@/lib/mcp/token";

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  stored.puts.length = 0;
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

const instructor = () => createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });

describe("create_tag", () => {
  it("creates a tag once, answers with the existing one whatever the case, and previews with dryRun", async () => {
    const owner = await instructor();
    const client = await connect(owner.id);

    expect(data(await call(client, "create_tag", { name: "Git", dryRun: true })).dryRun).toBe(true);
    expect(await db.tag.count()).toBe(0);

    const created = data(await call(client, "create_tag", { name: "  Hands-On ", color: "#112233" }));
    expect(created).toMatchObject({ created: true, tag: { name: "Hands-On", color: "#112233" } });
    const again = data(await call(client, "create_tag", { name: "hands-on" }));
    expect(again).toMatchObject({ created: false, tag: { id: created.tag.id, name: "Hands-On" } });
    expect(await db.tag.count()).toBe(1);
    expect(await db.auditLog.count({ where: { action: "mcp.write", targetType: "Tag" } })).toBe(1);
  });

  it("refuses markup, odd names, a bad colour and a read-only token, and stops at the ceiling", async () => {
    const owner = await instructor();
    const client = await connect(owner.id);
    for (const name of ["<b>x</b>", "a", "x".repeat(31), "  "]) expect((await call(client, "create_tag", { name })).isError, name).toBe(true);
    expect((await call(client, "create_tag", { name: "Bonne", color: "rouge" })).isError).toBe(true);
    expect((await call(await connect(owner.id, ["read"]), "create_tag", { name: "Bonne" })).isError).toBe(true);

    await db.tag.createMany({ data: Array.from({ length: 80 }, (_, i) => ({ name: `Tag ${i}` })) });
    expect((await call(client, "create_tag", { name: "Une de trop" })).isError).toBe(true);
    expect(await db.tag.count()).toBe(80);
  });
});

describe("set_course_cover", () => {
  it("stores a cover drawn by the server and sets it as the thumbnail of the draft", async () => {
    const owner = await instructor();
    const course = await createCourse({ instructorId: owner.id, published: false });
    const client = await connect(owner.id);

    const result = data(await call(client, "set_course_cover", { courseId: course.id }));
    expect(result.thumbnail).toMatch(/^https:\/\/images\.test\/courses\/draft-cover_\d+_[a-f0-9]{12}\.png$/);
    expect((await db.course.findUniqueOrThrow({ where: { id: course.id } })).thumbnail).toBe(result.thumbnail);
    expect(stored.puts).toHaveLength(1);
    expect(await db.mediaObject.count({ where: { userId: owner.id, kind: "IMAGE" } })).toBe(1);
    // the audit asks a human to replace a cover drawn by the server
    const audit = data(await call(client, "audit_course", { courseId: course.id }));
    expect(JSON.stringify(audit.forHumans)).toContain("provisoire");
  });

  it("re-encodes a provided image to 1280 x 720 WebP and refuses what is not an image", async () => {
    const owner = await instructor();
    const course = await createCourse({ instructorId: owner.id, published: false });
    const client = await connect(owner.id);

    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#336699" } }).png().toBuffer();
    const result = data(await call(client, "set_course_cover", { courseId: course.id, imageBase64: png.toString("base64") }));
    expect(result.thumbnail).toMatch(/\/cover_\d+_[a-f0-9]{12}\.webp$/);
    expect(result.thumbnail).not.toContain("draft-cover");
    expect(stored.puts[0].type).toBe("image/webp");

    const bad = await call(client, "set_course_cover", { courseId: course.id, imageBase64: Buffer.from("<svg onload=alert(1)></svg>".repeat(10)).toString("base64") });
    expect(bad.isError).toBe(true);
    expect(stored.puts).toHaveLength(1);
  });

  it("refuses a published course, a foreign course and a read-only token, and writes nothing on dryRun", async () => {
    const owner = await instructor();
    const draft = await createCourse({ instructorId: owner.id, published: false });
    const live = await createCourse({ instructorId: owner.id, published: true });
    const client = await connect(owner.id);

    expect(data(await call(client, "set_course_cover", { courseId: draft.id, dryRun: true })).dryRun).toBe(true);
    expect(stored.puts).toHaveLength(0);
    expect((await call(client, "set_course_cover", { courseId: live.id })).isError).toBe(true);
    const stranger = await connect((await instructor()).id);
    expect((await call(stranger, "set_course_cover", { courseId: draft.id })).isError).toBe(true);
    expect((await call(await connect(owner.id, ["read"]), "set_course_cover", { courseId: draft.id })).isError).toBe(true);
    expect((await db.course.findUniqueOrThrow({ where: { id: draft.id } })).thumbnail).toBeNull();
  });
});
