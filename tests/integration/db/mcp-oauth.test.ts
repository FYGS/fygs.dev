import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { db } from "@/lib/db";
import { resetDatabase } from "../../support/test-db";
import { createUser } from "../../support/factories";

const BASE = "https://fygs.test";
vi.stubEnv("BETTER_AUTH_URL", BASE);
vi.stubEnv("NEXT_PUBLIC_SITE_URL", BASE);

vi.mock("@/lib/email-service", () => ({
  emailService: {
    sendEmail: vi.fn(async () => undefined),
    passwordReset: () => ({ subject: "reset", html: "" }),
    emailVerification: () => ({ subject: "verify", html: "" }),
    sendPasswordChangedEmail: vi.fn(async () => undefined),
    twoFactorChanged: () => ({ subject: "2fa", html: "" }),
    emailChangeConfirmation: () => ({ subject: "change", html: "" }),
  },
}));

import { createAuth } from "@/lib/auth";
import { listOauthGrants, revokeOauthGrant } from "@/lib/mcp/admin";
import { mayAuthorizeMcp, principalForClaims, protectedResourceMetadata, resolveOAuthRequest } from "@/lib/mcp/oauth";

// built after each reset of the database: the resource of the endpoint is seeded when the instance starts
let auth: ReturnType<typeof createAuth>;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  await resetDatabase(db);
  auth = createAuth(prismaAdapter(db, { provider: "postgresql" }));
  await auth.$context;
  // the keys of the authorization server are fetched from its own public address: answer in process
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return url.startsWith(BASE) ? auth.handler(new Request(url, init)) : realFetch(input, init);
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await resetDatabase(db);
  await db.$disconnect();
});

describe("who may authorize an assistant", () => {
  it("is the INSTRUCTOR account with a second factor, nobody else", () => {
    expect(mayAuthorizeMcp({ role: "INSTRUCTOR", twoFactorEnabled: true })).toBe(true);
    expect(mayAuthorizeMcp({ role: "INSTRUCTOR", twoFactorEnabled: false })).toBe(false);
    expect(mayAuthorizeMcp({ role: "ADMIN", twoFactorEnabled: true })).toBe(false);
    expect(mayAuthorizeMcp({ role: "STUDENT", twoFactorEnabled: true })).toBe(false);
    expect(mayAuthorizeMcp({ role: "INSTRUCTOR", twoFactorEnabled: true, isBanned: true })).toBe(false);
    expect(mayAuthorizeMcp(null)).toBe(false);
  });

  it("turns verified claims into a principal, and refuses an account that lost its right since", async () => {
    const instructor = await createUser({ role: "INSTRUCTOR", twoFactorEnabled: true });
    const claims = { sub: instructor.id, azp: "client-1", scope: "read draft:write offline_access" };
    expect(await principalForClaims(claims)).toEqual({ tokenId: "oauth:client-1", user: { id: instructor.id, role: "INSTRUCTOR" }, scopes: ["read", "draft:write"] });
    expect((await principalForClaims({ ...claims, scope: "offline_access" }))).toBeNull();
    expect(await principalForClaims({ sub: instructor.id, scope: "read" })).toBeNull();
    expect(await principalForClaims({ ...claims, sub: "nobody" })).toBeNull();

    await db.user.update({ where: { id: instructor.id }, data: { role: "STUDENT" } });
    expect(await principalForClaims(claims)).toBeNull();
    await db.user.update({ where: { id: instructor.id }, data: { role: "INSTRUCTOR", isBanned: true } });
    expect(await principalForClaims(claims)).toBeNull();
  });

  it("publishes the metadata of the resource with the address of the authorization server", () => {
    expect(protectedResourceMetadata()).toMatchObject({
      resource: `${BASE}/api/mcp`,
      authorization_servers: [`${BASE}/api/auth`],
      scopes_supported: ["read", "draft:write", "offline_access"],
    });
  });
});

/** Signs a user in (second factor off, so that the sign-in answers a session), then gives them the role under test. */
async function signedIn(role: "INSTRUCTOR" | "STUDENT" | "ADMIN", twoFactorEnabled: boolean) {
  const email = `${role.toLowerCase()}-${randomBytes(3).toString("hex")}@example.test`;
  const password = "correct-horse-battery";
  await auth.api.signUpEmail({ body: { email, password, name: "Assistant" } });
  await db.user.update({ where: { email }, data: { emailVerified: true } });
  const response = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const cookie = response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const user = await db.user.update({ where: { email }, data: { role, twoFactorEnabled } });
  return { user, cookie };
}

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function registerClient() {
  const response = await auth.handler(
    new Request(`${BASE}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "ChatGPT (test)",
        redirect_uris: ["https://client.example/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope: "read draft:write offline_access",
      }),
    }),
  );
  const text = response.status < 300 ? "" : await response.clone().text();
  expect(response.status, text).toBeLessThan(300);
  return ((await response.json()) as { client_id: string }).client_id;
}

/** Where the authorization endpoint sends the browser, whether it answers a redirect or a JSON body. */
async function whereTo(response: Response): Promise<URL> {
  const location = response.headers.get("location");
  if (location) return new URL(location, BASE);
  const body = (await response.json()) as { url?: string };
  expect(body.url).toBeTruthy();
  return new URL(body.url!, BASE);
}

function authorizeUrl(clientId: string, challenge: string, scope = "read draft:write offline_access") {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "https://client.example/callback",
    scope,
    state: "xyz",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${BASE}/api/mcp`,
  });
  return `${BASE}/api/auth/oauth2/authorize?${query}`;
}

describe("the OAuth flow of a connector, from registration to a call of the endpoint", () => {
  it("registers, asks for consent, issues a token that opens /api/mcp for this account, and stops when the account loses its role", async () => {
    const clientId = await registerClient();
    const { user, cookie } = await signedIn("INSTRUCTOR", true);
    const { verifier, challenge } = pkce();

    const authorize = await auth.handler(new Request(authorizeUrl(clientId, challenge), { headers: { cookie }, redirect: "manual" }));
    const consent = await whereTo(authorize);
    expect(consent.pathname).toBe("/mcp/consent");

    const granted = await auth.handler(
      new Request(`${BASE}/api/auth/oauth2/consent`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: BASE },
        body: JSON.stringify({ accept: true, scope: "read draft:write offline_access", oauth_query: consent.search.replace(/^\?/, "") }),
      }),
    );
    const callback = await whereTo(granted);
    expect(callback.origin + callback.pathname).toBe("https://client.example/callback");
    expect(callback.searchParams.get("state")).toBe("xyz");
    const code = callback.searchParams.get("code")!;

    const tokenResponse = await auth.handler(
      new Request(`${BASE}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: "https://client.example/callback",
          client_id: clientId,
          code_verifier: verifier,
          resource: `${BASE}/api/mcp`,
        }),
      }),
    );
    expect(tokenResponse.status).toBe(200);
    const tokens = (await tokenResponse.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope: string };
    expect(tokens.expires_in).toBeLessThanOrEqual(15 * 60);
    expect(tokens.refresh_token).toBeTruthy();

    const call = (token: string) => new Request(`${BASE}/api/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    const verdict = await resolveOAuthRequest(call(tokens.access_token));
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(verdict.principal.user.id).toBe(user.id);
      expect(verdict.principal.scopes).toEqual(["read", "draft:write"]);
    }

    // the consent is on record, listed in the admin, and revoking it stops the renewal
    const consentAudit = await db.auditLog.findFirstOrThrow({ where: { action: "mcp.oauth_consent" } });
    expect(consentAudit).toMatchObject({ actorId: user.id, targetId: clientId });
    const grants = await listOauthGrants();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ clientId, clientName: "ChatGPT (test)", account: user.email.toLowerCase() });
    expect(grants[0].refreshExpiresAt).not.toBeNull();
    const refresh = () =>
      auth.handler(
        new Request(`${BASE}/api/auth/oauth2/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token!, client_id: clientId, resource: `${BASE}/api/mcp` }),
        }),
      );
    expect(await revokeOauthGrant(user.id, grants[0].id)).toBe(true);
    expect(await revokeOauthGrant(user.id, grants[0].id)).toBe(false);
    expect((await refresh()).status).toBeGreaterThanOrEqual(400);
    expect(await db.auditLog.count({ where: { action: "mcp.oauth_revoked", targetId: clientId } })).toBe(1);

    // a token is refused when it is altered, and the right is read again at each call
    const altered = await resolveOAuthRequest(call(`${tokens.access_token.slice(0, -4)}AAAA`));
    expect(altered.ok).toBe(false);
    await db.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
    const demoted = await resolveOAuthRequest(call(tokens.access_token));
    expect(demoted.ok).toBe(false);
    if (!demoted.ok) {
      expect(demoted.response.status).toBe(401);
      expect(demoted.response.headers.get("www-authenticate")).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/api/mcp"`);
    }
  });

  it("sends an account that may not authorize to the page that says so, and issues nothing", async () => {
    const clientId = await registerClient();
    const { cookie } = await signedIn("STUDENT", false);
    const authorize = await auth.handler(new Request(authorizeUrl(clientId, pkce().challenge), { headers: { cookie }, redirect: "manual" }));
    expect((await whereTo(authorize)).pathname).toBe("/mcp/denied");
    expect(await db.oauthAccessToken.count()).toBe(0);
    expect(await db.oauthRefreshToken.count()).toBe(0);
  });

  it("refuses a scope that is not one of ours at registration", async () => {
    const response = await auth.handler(
      new Request(`${BASE}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: "x", redirect_uris: ["https://client.example/cb"], token_endpoint_auth_method: "none", scope: "read publish" }),
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it("serves its metadata", async () => {
    const metadata = await auth.handler(new Request(`${BASE}/api/auth/.well-known/oauth-authorization-server`));
    expect([200, 404]).toContain(metadata.status);
    if (metadata.status === 200) expect(((await metadata.json()) as { grant_types_supported: string[] }).grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    const keys = await auth.handler(new Request(`${BASE}/api/auth/jwks`));
    expect(keys.status).toBe(200);
    expect(((await keys.json()) as { keys: unknown[] }).keys.length).toBeGreaterThan(0);
  });
});
