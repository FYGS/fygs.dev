import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createAuthoringServer } from "@/lib/mcp/server";
import { protectedResourceMetadataUrl, resolveOAuthRequest } from "@/lib/mcp/oauth";
import { bearerTokenOf, looksLikeMcpToken, resolveMcpToken, type McpPrincipal } from "@/lib/mcp/token";

/**
 * POST /api/mcp: the MCP authoring server (docs/specs/mcp-authoring.md), stateless streamable HTTP.
 *
 * Off unless MCP_AUTHORING_ENABLED=true. Every refusal (no token, unknown, expired, revoked, wrong role, second factor
 * missing) is the same 401, so the answer says nothing about why.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

// The challenge points to the metadata of the resource (RFC 9728): that is how ChatGPT, Le Chat and Claude start the OAuth flow
const unauthorized = () =>
  NextResponse.json(
    { error: "Unauthorized" },
    {
      status: 401,
      headers: {
        ...NO_STORE,
        "WWW-Authenticate": `Bearer realm="fygs-mcp", resource_metadata="${protectedResourceMetadataUrl()}"`,
        "Access-Control-Expose-Headers": "WWW-Authenticate",
      },
    },
  );

/** A personal access token (developer tools) or an OAuth access token (connectors): both give the same principal. */
async function principalOf(request: Request): Promise<McpPrincipal | null> {
  const token = bearerTokenOf(request.headers);
  if (!token) return null;
  if (looksLikeMcpToken(token)) return resolveMcpToken(token);
  // an OAuth access token is a JWT: anything else is refused before the keys are looked at
  if (token.split(".").length !== 3) return null;
  const verdict = await resolveOAuthRequest(request);
  return verdict.ok ? verdict.principal : null;
}

export async function POST(request: Request): Promise<Response> {
  if (process.env.MCP_AUTHORING_ENABLED !== "true") {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }
  // counted per client address before any lookup, so guessing tokens is as expensive as guessing a password
  const limited = await enforceRateLimit(request, "mcp", { limit: 120, windowSeconds: 60, failMode: "closed" });
  if (limited) return limited;

  const principal = await principalOf(request);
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
