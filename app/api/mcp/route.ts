import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createAuthoringServer } from "@/lib/mcp/server";
import { bearerTokenOf, resolveMcpToken } from "@/lib/mcp/token";

/**
 * POST /api/mcp: the MCP authoring server (docs/specs/mcp-authoring.md), stateless streamable HTTP.
 *
 * Off unless MCP_AUTHORING_ENABLED=true. Every refusal (no token, unknown, expired, revoked, wrong role, second factor
 * missing) is the same 401, so the answer says nothing about why.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

const unauthorized = () =>
  NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { ...NO_STORE, "WWW-Authenticate": 'Bearer realm="fygs-mcp"' } });

export async function POST(request: Request): Promise<Response> {
  if (process.env.MCP_AUTHORING_ENABLED !== "true") {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }
  // counted per client address before any lookup, so guessing tokens is as expensive as guessing a password
  const limited = await enforceRateLimit(request, "mcp", { limit: 120, windowSeconds: 60, failMode: "closed" });
  if (limited) return limited;

  const token = bearerTokenOf(request.headers);
  const principal = token ? await resolveMcpToken(token) : null;
  if (!principal) return unauthorized();

  const server = createAuthoringServer(principal);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await transport.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

const methodNotAllowed = () =>
  NextResponse.json({ error: "Method not allowed" }, { status: 405, headers: { ...NO_STORE, Allow: "POST" } });

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
