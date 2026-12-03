import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createUser } from "../../support/factories";

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));

import { createMcpTokenAsAdmin, listMcpTokens, revokeMcpTokenAsAdmin, tokenStatus } from "@/lib/mcp/admin";
import { resolveMcpToken } from "@/lib/mcp/token";

beforeEach(async () => {
  await resetDatabase(db);
});
afterAll(async () => {
  await resetDatabase(db);
  await db.$disconnect();
});

async function setup() {
  const admin = await createUser({ role: "ADMIN", twoFactorEnabled: true });
  const assistant = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
  return { admin, assistant };
}

describe("creating a token as an administrator", () => {
  it("returns the clear token once, stores only its hash, and leaves an audit row naming the administrator", async () => {
    const { admin, assistant } = await setup();
    const created = await createMcpTokenAsAdmin({ actorId: admin.id, email: assistant.email.toUpperCase(), name: " Claude Code ", scopes: ["read", "draft:write"], days: 30 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const row = await db.mcpToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(row).toMatchObject({ userId: assistant.id, name: "Claude Code", scopes: ["read", "draft:write"] });
    expect(row.tokenHash).not.toContain(created.token);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "mcp.token_created", targetId: created.id } });
    expect(audit.actorId).toBe(admin.id);
    expect(JSON.stringify(audit.metadata)).not.toContain(created.token);
    expect((await resolveMcpToken(created.token))?.scopes).toEqual(["read", "draft:write"]);
  });

  it("refuses an account that is not an instructor, an unknown address (same answer), and a missing second factor", async () => {
    const { admin } = await setup();
    const student = await createUser({ role: "STUDENT" });
    const otherAdmin = await createUser({ role: "ADMIN", twoFactorEnabled: true });
    const noFactor = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: false });
    const ask = (email: string) => createMcpTokenAsAdmin({ actorId: admin.id, email, name: "t", scopes: ["read"], days: 10 });

    const unknown = await ask("personne@example.test");
    const studentResult = await ask(student.email);
    const adminResult = await ask(otherAdmin.email);
    expect(unknown).toMatchObject({ ok: false });
    expect(studentResult).toEqual(unknown);
    expect(adminResult).toEqual(unknown);
    expect(await ask(noFactor.email)).toMatchObject({ ok: false, error: expect.stringContaining("double authentification") });
    expect(await db.mcpToken.count()).toBe(0);
  });

  it("refuses an unknown scope, more than 90 days, and an empty name", async () => {
    const { admin, assistant } = await setup();
    const base = { actorId: admin.id, email: assistant.email, name: "t", scopes: ["read"], days: 10 };
    expect((await createMcpTokenAsAdmin({ ...base, scopes: ["publish"] })).ok).toBe(false);
    expect((await createMcpTokenAsAdmin({ ...base, days: 91 })).ok).toBe(false);
    expect((await createMcpTokenAsAdmin({ ...base, name: "  " })).ok).toBe(false);
    expect(await db.mcpToken.count()).toBe(0);
  });
});

describe("listing, revoking and rotating", () => {
  it("lists active, expired and revoked tokens with the account, never the hash", async () => {
    const { admin, assistant } = await setup();
    const active = await createMcpTokenAsAdmin({ actorId: admin.id, email: assistant.email, name: "actif", scopes: ["read"], days: 10 });
    const revoked = await createMcpTokenAsAdmin({ actorId: admin.id, email: assistant.email, name: "révoqué", scopes: ["read"], days: 10 });
    const expired = await createMcpTokenAsAdmin({ actorId: admin.id, email: assistant.email, name: "expiré", scopes: ["read"], days: 10 });
    if (!active.ok || !revoked.ok || !expired.ok) throw new Error("setup");
    await revokeMcpTokenAsAdmin(admin.id, revoked.id);
    await db.mcpToken.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    const rows = await listMcpTokens();
    expect(Object.fromEntries(rows.map((r) => [r.name, r.status]))).toEqual({ actif: "active", révoqué: "revoked", expiré: "expired" });
    expect(rows.every((r) => r.account === assistant.email.toLowerCase())).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("tokenHash");
  });

  it("rotates: the new token works, the revoked one is refused at the next request, and revoking twice says no", async () => {
    const { admin, assistant } = await setup();
    const first = await createMcpTokenAsAdmin({ actorId: admin.id, email: assistant.email, name: "v1", scopes: ["read"], days: 10 });
    const second = await createMcpTokenAsAdmin({ actorId: admin.id, email: assistant.email, name: "v2", scopes: ["read"], days: 10 });
    if (!first.ok || !second.ok) throw new Error("setup");
    expect(await resolveMcpToken(first.token)).not.toBeNull();

    expect(await revokeMcpTokenAsAdmin(admin.id, first.id)).toBe(true);
    expect(await resolveMcpToken(first.token)).toBeNull();
    expect(await resolveMcpToken(second.token)).not.toBeNull();
    expect(await revokeMcpTokenAsAdmin(admin.id, first.id)).toBe(false);

    const audits = await db.auditLog.findMany({ where: { action: "mcp.token_revoked" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorId: admin.id, targetId: first.id });
  });

  it("computes the status from the dates", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(tokenStatus({ expiresAt: new Date("2027-01-01"), revokedAt: null }, now)).toBe("active");
    expect(tokenStatus({ expiresAt: new Date("2026-11-30"), revokedAt: null }, now)).toBe("expired");
    expect(tokenStatus({ expiresAt: new Date("2027-01-01"), revokedAt: now }, now)).toBe("revoked");
  });
});
