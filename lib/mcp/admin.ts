import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { createMcpToken, revokeMcpToken, MCP_SCOPES, type McpScope } from "./token";

/**
 * What the admin screen of the MCP tokens does (docs/specs/mcp-authoring.md, step M4). The pages and actions only check
 * who is asking; the rules (INSTRUCTOR accounts only, 90 days at most, hashed storage) stay in lib/mcp/token.ts.
 */

export interface McpTokenRow {
  id: string;
  name: string;
  account: string;
  scopes: string[];
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  status: "active" | "expired" | "revoked";
}

export function tokenStatus(row: { expiresAt: Date; revokedAt: Date | null }, now: Date = new Date()): McpTokenRow["status"] {
  if (row.revokedAt) return "revoked";
  return row.expiresAt <= now ? "expired" : "active";
}

/** Most recent first. The hash is never read. */
export async function listMcpTokens(now: Date = new Date()): Promise<McpTokenRow[]> {
  const rows = await db.mcpToken.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, name: true, scopes: true, expiresAt: true, lastUsedAt: true, revokedAt: true, createdAt: true, user: { select: { email: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    account: r.user.email,
    scopes: r.scopes,
    expiresAt: r.expiresAt,
    lastUsedAt: r.lastUsedAt,
    revokedAt: r.revokedAt,
    createdAt: r.createdAt,
    status: tokenStatus(r, now),
  }));
}

export type AdminCreateResult = { ok: true; id: string; token: string; expiresAt: Date } | { ok: false; error: string };

/** Creates a token for the INSTRUCTOR account with this e-mail address. The clear token is returned once, never stored. */
export async function createMcpTokenAsAdmin(input: {
  actorId: string;
  email: string;
  name: string;
  scopes: readonly string[];
  days: number;
}): Promise<AdminCreateResult> {
  const scopes = input.scopes.filter((s): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s));
  if (scopes.length !== input.scopes.length) return { ok: false, error: "Portée inconnue." };
  const user = await db.user.findUnique({
    where: { email: input.email.trim().toLowerCase() },
    select: { id: true, role: true, twoFactorEnabled: true },
  });
  // the same wording whether the address is unknown or not an instructor: the form does not tell who exists
  if (!user || user.role !== "INSTRUCTOR") return { ok: false, error: "Aucun compte INSTRUCTOR avec cette adresse." };
  if (!user.twoFactorEnabled) return { ok: false, error: "Ce compte n'a pas activé la double authentification : son jeton serait refusé." };

  const result = await createMcpToken({ userId: user.id, name: input.name, scopes, days: input.days });
  if (!result.ok) return result;
  await writeAudit({
    actorId: input.actorId,
    action: "mcp.token_created",
    targetType: "McpToken",
    targetId: result.id,
    metadata: { userId: user.id, name: input.name.trim(), scopes, expiresAt: result.expiresAt.toISOString(), via: "admin" },
  });
  return result;
}

export async function revokeMcpTokenAsAdmin(actorId: string, id: string): Promise<boolean> {
  const done = await revokeMcpToken(id);
  if (done) await writeAudit({ actorId, action: "mcp.token_revoked", targetType: "McpToken", targetId: id, metadata: { via: "admin" } });
  return done;
}

/** True when the endpoint answers at all (it is a 404 otherwise). */
export const mcpEnabled = (): boolean => process.env.MCP_AUTHORING_ENABLED === "true";
