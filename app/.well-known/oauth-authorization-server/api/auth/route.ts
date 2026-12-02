import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { auth } from "@/lib/auth";

/** RFC 8414 metadata of the authorization server (docs/specs/mcp-authoring.md, amendment 5). Public, no credentials. */
export const dynamic = "force-dynamic";

export const GET = oauthProviderAuthServerMetadata(auth, { headers: { "Access-Control-Allow-Origin": "*" } });
