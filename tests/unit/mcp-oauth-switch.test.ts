import { describe, expect, it } from "vitest";
import { mcpOauthEnabled, oauthRouteDisabled } from "@/lib/mcp/oauth";

const on = { MCP_AUTHORING_ENABLED: "true" } as NodeJS.ProcessEnv;
const off = {} as NodeJS.ProcessEnv;

describe("the OAuth routes of the MCP connectors follow the same switch as the endpoint", () => {
  it("is on only for the exact value true", () => {
    expect(mcpOauthEnabled(on)).toBe(true);
    expect(mcpOauthEnabled(off)).toBe(false);
    expect(mcpOauthEnabled({ MCP_AUTHORING_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("closes the provider paths (registration, authorization, token, consent, keys) when it is off", () => {
    for (const path of ["/oauth2/register", "/oauth2/authorize", "/oauth2/token", "/oauth2/consent", "/oauth2/public-client", "/jwks"]) {
      expect(oauthRouteDisabled(path, off), path).toBe(true);
      expect(oauthRouteDisabled(path, on), path).toBe(false);
    }
  });

  it("never touches the ordinary sign-in routes", () => {
    for (const path of ["/sign-in/email", "/sign-up/email", "/get-session", "/two-factor/verify-totp", "/sign-out", "/callback/google"]) {
      expect(oauthRouteDisabled(path, off), path).toBe(false);
    }
  });
});
