# MCP authoring — OAuth requirements of the main clients (M5 groundwork)

Date: 2026-12-02. Status: first survey, to be confirmed against each client's live documentation before the M5 spec amendment.
Confidence is marked per line: **[official]** = vendor or MCP specification page, **[community]** = forum or third-party guide (verify before relying on it).

## What the MCP specification asks of the server

- The server is an OAuth *resource server*. It publishes Protected Resource Metadata (RFC 9728) and answers an unauthenticated call with `401` and a `WWW-Authenticate` header pointing to it. **[official]** (modelcontextprotocol.io, authorization, versions 2025-11-25 and 2026-07-28)
- Discovery of the authorization server goes through that metadata (RFC 8414 on the authorization server). **[official]**
- Client registration: Client ID Metadata Documents (CIMD) are a SHOULD, Dynamic Client Registration (RFC 7591) is a MAY, pre-registration is allowed. **[official]**
- PKCE with S256 is required; tokens must be bound to the MCP server (resource indicator). **[official]**

## Clients

| Client | Static bearer header | OAuth | Registration it uses |
|---|---|---|---|
| Claude Code | yes (`--header`) | yes | DCR / CIMD |
| ChatGPT (custom connector) | not documented as available | yes | CIMD preferred, DCR still supported **[official]**; reports of strict `/.well-known` path handling and unresolved callback errors **[community]** |
| Mistral Le Chat | yes (HTTP bearer / basic) **[official, Vibe docs]** | yes, "OAuth 2.1 with dynamic client registration" **[official, Vibe docs]**; an admin must add the connector | DCR |
| Gemini CLI | yes (headers) | unconfirmed | unconfirmed (one unofficial source says DCR through `mcp-remote`) |
| Cursor | yes (headers) | reported unstable for remote servers **[community]**; `mcp-remote` shim as workaround | DCR |
| VS Code | yes | yes: 401, then resource metadata, then authorization-server metadata **[community]** | DCR / CIMD |

Consequence: **a personal access token is enough for developer tools (Claude Code, Cursor, VS Code, Gemini CLI), but ChatGPT and Le Chat connectors need the OAuth flow.** DCR plus CIMD together cover every client above.

## Better Auth (installed: 1.7.27)

- `@better-auth/oauth-provider` implements an OAuth 2.1 / OIDC authorization server (authorization code + S256 PKCE, refresh tokens, RFC 8414 metadata) and has helpers for the resource-server side (`verifyAccessTokenRequest`, `createResourceServerChallenge`). **[official]**
- The older `mcp` plugin is announced as deprecated in favour of it; the 1.8 beta folds `mcp()` into the provider. **[official]**
- Warning from the beta docs: session JWTs share the signing key with access tokens, so a resource server checking only issuer and audience could accept a session JWT. Our verification must check the `aud` (resource) and a dedicated scope. **[official]**
- To check before choosing: compatibility of the plugin with 1.7.27 (or the upgrade needed), CIMD support, and whether DCR can be restricted.

## Constraints specific to fygs.dev (already decided in the spec)

- Only the dedicated INSTRUCTOR account, with 2FA, may authorize; the consent screen must refuse any other account.
- Scopes stay `read` and `draft:write`; an OAuth token never carries more than the PAT would. Lifetime: access token short, refresh token within the 90-day ceiling.
- Same limits as PAT (rate limit, 500 writes/24h, 50 courses), same audit trail, plus an audit row for each authorization and revocation, visible in `/admin/mcp`.
- Published courses are never written, whatever the authentication method.

## Proposed approach (to validate in the M5 spec amendment)

1. Keep the PAT path unchanged.
2. Add `@better-auth/oauth-provider` (or a minimal implementation if the plugin does not fit): metadata endpoints, `/authorize` with a consent page, `/token`, DCR, CIMD, PKCE S256 only, resource indicator `https://<host>/api/mcp`.
3. Serve `/.well-known/oauth-protected-resource` both at the root and at the `/api/mcp` path suffix (ChatGPT is strict about the path form).
4. The MCP route accepts either a PAT or an OAuth access token and maps both to the same `principal`.
5. Test with a real flow: MCP Inspector, then Claude Code, then ChatGPT and Le Chat on staging (these two require a public HTTPS URL, which staging has).

## Open questions for the owner

- Which clients must work on day one? Proposed minimum: Claude (web and Code), ChatGPT, Le Chat. Cursor, VS Code and Gemini CLI keep the PAT.
- ChatGPT and Le Chat accounts: does the owner have a plan that allows custom connectors (admin/developer mode)? It is needed for the staging test.
