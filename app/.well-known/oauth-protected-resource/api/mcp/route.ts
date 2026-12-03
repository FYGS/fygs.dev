import { MCP_OAUTH_OFF, mcpOauthEnabled, protectedResourceMetadata } from "@/lib/mcp/oauth";

/** RFC 9728 metadata of the MCP endpoint, form with the path of the endpoint (docs/specs/mcp-authoring.md, amendment 5). */
export const dynamic = "force-dynamic";

export const GET = (): Response =>
  !mcpOauthEnabled() ? MCP_OAUTH_OFF() : Response.json(protectedResourceMetadata(), { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
