import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { auth } from "@/lib/auth";
import { MCP_OAUTH_OFF, mcpOauthEnabled } from "@/lib/mcp/oauth";

/** RFC 8414 metadata of the authorization server (docs/specs/mcp-authoring.md, amendment 5). Public, no credentials. */
export const dynamic = "force-dynamic";

const metadata = oauthProviderAuthServerMetadata(auth, { headers: { "Access-Control-Allow-Origin": "*" } });

export const GET = (request: Request): Response | Promise<Response> => (mcpOauthEnabled() ? metadata(request) : MCP_OAUTH_OFF());
