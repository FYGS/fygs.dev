import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";

/**
 * Personal access tokens of the MCP authoring server (docs/specs/mcp-authoring.md, section 5).
 *
 * A token is `fygs_mcp_` + 32 random bytes (base64url). Only its SHA-256 is stored, so a leaked database does not leak
 * a usable token; the clear text is returned once, by `createMcpToken`.
 */

export const MCP_TOKEN_PREFIX = "fygs_mcp_";
/** `read` lists and reads; `draft:write` writes drafts. No scope can publish: the server has no such tool. */
export const MCP_SCOPES = ["read", "draft:write"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
/** Longest lifetime of a token (decision Q4). */
export const MCP_TOKEN_MAX_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
/** `lastUsedAt` is written at most this often per token, so reads do not turn into writes. */
const LAST_USED_GRANULARITY_MS = 60_000;

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateMcpToken(): { token: string; hash: string } {
  const token = `${MCP_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashMcpToken(token) };
}

/** Cheap shape check done before any database lookup. */
export function looksLikeMcpToken(value: string): boolean {
  return /^fygs_mcp_[A-Za-z0-9_-]{43}$/.test(value);
}

export function bearerTokenOf(headers: Headers): string | null {
  const header = headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export type CreateMcpTokenResult = { ok: true; id: string; token: string; expiresAt: Date } | { ok: false; error: string };

/**
 * Creates a token for a dedicated INSTRUCTOR account. An administrator account is refused: a stolen token must not be
 * able to do more than drafts.
 */
export async function createMcpToken(input: {
  userId: string;
  name: string;
  scopes: readonly McpScope[];
  days?: number;
  now?: Date;
}): Promise<CreateMcpTokenResult> {
  const name = input.name.trim();
  if (!name || name.length > 80) return { ok: false, error: "Le nom du jeton doit faire de 1 à 80 caractères." };
  const scopes = [...new Set(input.scopes)];
  if (scopes.length === 0 || scopes.some((s) => !MCP_SCOPES.includes(s))) return { ok: false, error: "Portée inconnue ou vide." };
  const days = input.days ?? MCP_TOKEN_MAX_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MCP_TOKEN_MAX_DAYS) {
    return { ok: false, error: `La durée doit être de 1 à ${MCP_TOKEN_MAX_DAYS} jours.` };
  }
  const user = await db.user.findUnique({ where: { id: input.userId }, select: { role: true } });
  if (!user) return { ok: false, error: "Compte introuvable." };
  if (user.role !== "INSTRUCTOR") return { ok: false, error: "Un jeton MCP ne peut appartenir qu'à un compte INSTRUCTOR dédié." };

  const { token, hash } = generateMcpToken();
  const expiresAt = new Date((input.now ?? new Date()).getTime() + days * DAY_MS);
  const row = await db.mcpToken.create({
    data: { userId: input.userId, name, tokenHash: hash, scopes, expiresAt },
    select: { id: true },
  });
  return { ok: true, id: row.id, token, expiresAt };
}

export async function revokeMcpToken(id: string, now: Date = new Date()): Promise<boolean> {
  const result = await db.mcpToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  return result.count > 0;
}

export interface McpPrincipal {
  tokenId: string;
  user: { id: string; role: "INSTRUCTOR" };
  scopes: readonly McpScope[];
}

/**
 * The principal behind a token, or null for any reason it cannot be used (unknown, revoked, expired, wrong role,
 * second factor not enrolled, banned). The caller answers the same 401 whatever the reason.
 */
export async function resolveMcpToken(token: string, now: Date = new Date()): Promise<McpPrincipal | null> {
  if (!looksLikeMcpToken(token)) return null;
  const row = await db.mcpToken.findUnique({
    where: { tokenHash: hashMcpToken(token) },
    select: {
      id: true,
      scopes: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      user: { select: { id: true, role: true, twoFactorEnabled: true, isBanned: true } },
    },
  });
  if (!row || row.revokedAt || row.expiresAt <= now) return null;
  if (row.user.isBanned) return null;
  // ADMIN is refused on purpose; an INSTRUCTOR without a second factor is demoted everywhere else (lib/auth-policy.ts)
  // and is refused here too
  if (row.user.role !== "INSTRUCTOR" || !row.user.twoFactorEnabled) return null;

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_GRANULARITY_MS) {
    await db.mcpToken.update({ where: { id: row.id }, data: { lastUsedAt: now } }).catch(() => undefined);
  }
  const scopes = row.scopes.filter((s): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s));
  return { tokenId: row.id, user: { id: row.user.id, role: "INSTRUCTOR" }, scopes };
}
