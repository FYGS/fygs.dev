import { APIError, isAPIError } from "better-auth/api";
import { requestToResourceInput, verifyAccessTokenRequest } from "better-auth/oauth2";
import { db } from "@/lib/db";
import { MCP_SCOPES, type McpPrincipal, type McpScope } from "./token";

/**
 * OAuth 2.1 for the MCP authoring server (docs/specs/mcp-authoring.md, amendment 5). Better Auth plays the authorization
 * server (lib/auth.ts); this file holds what is ours: the resource it protects, who may authorize, and how /api/mcp turns
 * an access token into the same principal a personal access token gives.
 */

/** Scopes a client may ask for. `offline_access` is what makes the authorization server issue a refresh token. */
export const OAUTH_SCOPES = [...MCP_SCOPES, "offline_access"] as const;

export const ACCESS_TOKEN_SECONDS = 15 * 60;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

/** The public address of the site, without a trailing slash. */
export function publicBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.BETTER_AUTH_URL || env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
}

/** The protected resource (RFC 8707): the address of the MCP endpoint, the audience of every access token. */
/** The OAuth side of the MCP connectors is part of the same switch: off, none of its routes answers (404). */
export const mcpOauthEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.MCP_AUTHORING_ENABLED === "true";

/** Paths under /api/auth that belong to the OAuth provider (as normalizeAuthPath gives them). */
const OAUTH_PROVIDER_PATH = /^\/(oauth2\/|jwks$)/;
export const oauthRouteDisabled = (authPath: string, env: NodeJS.ProcessEnv = process.env): boolean => !mcpOauthEnabled(env) && OAUTH_PROVIDER_PATH.test(authPath);

export const MCP_OAUTH_OFF = (): Response => Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });

export const mcpResourceUrl = (env: NodeJS.ProcessEnv = process.env): string => `${publicBaseUrl(env)}/api/mcp`;

/** The authorization server issuer (RFC 8414): Better Auth's base path. */
export const authorizationIssuer = (env: NodeJS.ProcessEnv = process.env): string => `${publicBaseUrl(env)}/api/auth`;

/** Where a client finds the metadata of the resource (RFC 9728), the form that carries the path of the endpoint. */
export const protectedResourceMetadataUrl = (env: NodeJS.ProcessEnv = process.env): string =>
  `${publicBaseUrl(env)}/.well-known/oauth-protected-resource/api/mcp`;

/** The document of RFC 9728: what the resource is, which server authorizes it, and which scopes exist. */
export function protectedResourceMetadata(env: NodeJS.ProcessEnv = process.env) {
  return {
    resource: mcpResourceUrl(env),
    authorization_servers: [authorizationIssuer(env)],
    scopes_supported: [...MCP_SCOPES, "offline_access"],
    bearer_methods_supported: ["header"],
    resource_name: "FYGS MCP authoring",
  };
}

/** What the plugin hands over is a record of unknown values; the three fields read here are checked, not trusted. */
type AccountFacts = Record<string, unknown>;

/**
 * The rule of the personal access token, unchanged: the dedicated INSTRUCTOR account with a second factor. An ADMIN is
 * refused on purpose, and so is an INSTRUCTOR who has not enrolled (every other page demotes it to a student).
 */
export function mayAuthorizeMcp(user: AccountFacts | null | undefined): boolean {
  return !!user && user.role === "INSTRUCTOR" && user.twoFactorEnabled === true && !user.isBanned;
}

/** The options of `oauthProvider()` that belong to this project, kept apart so a test can read them. */
export function oauthProviderSettings(env: NodeJS.ProcessEnv = process.env) {
  const resource = mcpResourceUrl(env);
  const scopes = [...OAUTH_SCOPES];
  return {
    // The plugin appends the signed query of the authorization request to these two addresses
    loginPage: "/api/mcp-oauth/login",
    consentPage: "/mcp/consent",
    scopes,
    // a connector acts for a signed-in account: no client_credentials (a client with no account, no consent)
    grantTypes: ["authorization_code", "refresh_token"] as ("authorization_code" | "refresh_token")[],
    accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
    refreshTokenExpiresIn: REFRESH_TOKEN_SECONDS,
    // A refresh token is single use: a reuse window would let a stolen one be replayed
    refreshTokenReuseInterval: 0,
    allowDynamicClientRegistration: true,
    // ChatGPT, Le Chat and Claude register themselves without a credential; the limits are the plugin's (5 a minute) and
    // what a registered client can do is nothing until the account holder consents
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationDefaultScopes: scopes,
    clientRegistrationAllowedScopes: scopes,
    clientRegistrationDefaultResources: [resource],
    clientRegistrationAllowedResources: [resource],
    resources: [{ identifier: resource, name: "FYGS MCP authoring", allowedScopes: scopes }],
    advertisedMetadata: { scopes_supported: scopes },
    // Who may authorize: not a page that explains it, the answer is also enforced when the token is issued
    postLogin: {
      page: "/mcp/denied",
      shouldRedirect: ({ user }: { user: AccountFacts }) => !mayAuthorizeMcp(user),
      consentReferenceId: () => undefined,
    },
    customAccessTokenClaims: ({ user }: { user?: AccountFacts | null }) => {
      if (!mayAuthorizeMcp(user)) throw new APIError("FORBIDDEN", { message: "Ce compte ne peut pas autoriser d'assistant." });
      return {};
    },
  };
}

export type McpAuthResult = { ok: true; principal: McpPrincipal } | { ok: false; response: Response };

const NO_STORE = { "Cache-Control": "no-store" };

/** Pure part of the verification: the principal for a verified payload, null when the account may not use the endpoint. */
export async function principalForClaims(claims: { sub?: unknown; azp?: unknown; scope?: unknown }): Promise<McpPrincipal | null> {
  if (typeof claims.sub !== "string" || typeof claims.azp !== "string") return null;
  const user = await db.user.findUnique({ where: { id: claims.sub }, select: { id: true, role: true, twoFactorEnabled: true, isBanned: true } });
  if (!mayAuthorizeMcp(user) || !user) return null;
  const granted = typeof claims.scope === "string" ? claims.scope.split(/\s+/) : [];
  const scopes = MCP_SCOPES.filter((scope): scope is McpScope => granted.includes(scope));
  if (scopes.length === 0) return null;
  return { tokenId: `oauth:${claims.azp}`, user: { id: user.id, role: "INSTRUCTOR" }, scopes };
}

/** Verifies the access token of a request (signature, issuer, audience, type, authorized party) and loads its principal. */
export async function resolveOAuthRequest(request: Request, env: NodeJS.ProcessEnv = process.env): Promise<McpAuthResult> {
  const resource = mcpResourceUrl(env);
  const issuer = authorizationIssuer(env);
  try {
    const claims = await verifyAccessTokenRequest(requestToResourceInput(request), {
      jwksUrl: `${issuer}/jwks`,
      // typ and azp: without them a session JWT signed with the same keys would pass
      verifyOptions: { issuer, audience: resource, typ: "at+jwt", requiredClaims: ["azp"] },
    });
    const principal = await principalForClaims(claims);
    if (principal) return { ok: true, principal };
  } catch (error) {
    // an invalid token is an APIError; anything else (keys unreachable) is ours to see, and still answers 401
    if (!isAPIError(error)) console.error("mcp oauth verification failed", error instanceof Error ? error.message : error);
  }
  // Every refusal is the same 401 whatever the reason; it points to the metadata so that a client can start the flow
  const challenge = `Bearer resource_metadata="${protectedResourceMetadataUrl(env)}"`;
  return {
    ok: false,
    response: Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { ...NO_STORE, "WWW-Authenticate": challenge, "Access-Control-Expose-Headers": "WWW-Authenticate" } },
    ),
  };
}
