/**
 * Manage the personal access tokens of the MCP authoring server (docs/specs/mcp-authoring.md).
 *
 *   pnpm exec tsx scripts/mcp-token.ts create --email assistant@example.test --name "Claude.ai" [--days 90] [--scopes read,draft:write]
 *   pnpm exec tsx scripts/mcp-token.ts list
 *   pnpm exec tsx scripts/mcp-token.ts revoke --id <tokenId>
 *
 * It uses DATABASE_URL, so check the host printed first: the token is created in THAT database. The clear token is
 * printed once and never stored. The account must be a dedicated INSTRUCTOR with the second factor enrolled.
 * (An admin screen replaces this script in step M4.)
 */
import { db } from "../lib/db";
import { writeAudit } from "../lib/audit";
import { createMcpToken, revokeMcpToken, MCP_SCOPES, type McpScope } from "../lib/mcp/token";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function databaseHost(): string {
  try {
    return new URL(process.env.DATABASE_URL ?? "").host || "(unknown)";
  } catch {
    return "(unreadable DATABASE_URL)";
  }
}

async function main() {
  const command = process.argv[2];
  console.error(`Database: ${databaseHost()}`);

  if (command === "create") {
    const email = option("email");
    const name = option("name");
    if (!email || !name) throw new Error("create needs --email and --name");
    const scopes = (option("scopes") ?? "read,draft:write").split(",").map((s) => s.trim()) as McpScope[];
    if (scopes.some((s) => !MCP_SCOPES.includes(s))) throw new Error(`scopes must be among: ${MCP_SCOPES.join(", ")}`);
    const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, twoFactorEnabled: true } });
    if (!user) throw new Error("No account with that e-mail address.");
    const days = option("days") ? Number(option("days")) : undefined;
    const result = await createMcpToken({ userId: user.id, name, scopes, days });
    if (!result.ok) throw new Error(result.error);
    await writeAudit({
      actorId: null,
      action: "mcp.token_created",
      targetType: "McpToken",
      targetId: result.id,
      metadata: { userId: user.id, name, scopes, expiresAt: result.expiresAt.toISOString(), via: "script" },
    });
    if (!user.twoFactorEnabled) console.error("Warning: this account has no second factor yet; the token is refused until it enrols one.");
    console.error(`Token ${result.id}, expires ${result.expiresAt.toISOString()}. Copy it now, it is not shown again:`);
    console.log(result.token);
  } else if (command === "list") {
    const rows = await db.mcpToken.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, scopes: true, expiresAt: true, lastUsedAt: true, revokedAt: true, user: { select: { email: true } } },
    });
    console.table(rows.map((r) => ({ id: r.id, name: r.name, account: r.user.email, scopes: r.scopes.join(","), expires: r.expiresAt.toISOString(), lastUsed: r.lastUsedAt?.toISOString() ?? "never", revoked: Boolean(r.revokedAt) })));
  } else if (command === "revoke") {
    const id = option("id");
    if (!id) throw new Error("revoke needs --id");
    const done = await revokeMcpToken(id);
    if (done) await writeAudit({ actorId: null, action: "mcp.token_revoked", targetType: "McpToken", targetId: id, metadata: { via: "script" } });
    console.error(done ? "Revoked." : "No active token with that id.");
  } else {
    throw new Error("Usage: create | list | revoke (see the header of this file)");
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
