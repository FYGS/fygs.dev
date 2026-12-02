import { protectedResourceMetadata } from "@/lib/mcp/oauth";

/** RFC 9728 metadata of the MCP endpoint, root form (docs/specs/mcp-authoring.md, amendment 5). */
export const dynamic = "force-dynamic";

export const GET = (): Response =>
  Response.json(protectedResourceMetadata(), { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
