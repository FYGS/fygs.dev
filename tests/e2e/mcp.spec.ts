import { randomUUID } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";

import { ADMIN_EMAIL } from "./support/global-setup";
import { createUser, PASSWORD } from "./support/db";
import { expect, signInViaApi, test } from "./support/fixtures";

/**
 * The whole path of an assistant (docs/specs/mcp-authoring.md): an administrator creates a token on /admin/mcp, the
 * assistant calls /api/mcp with it and writes a draft, the instructor finds that draft in the builder, and the
 * administrator revokes the token, which stops working at the next call.
 */

type Rpc = { result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[] } };

async function callTool(request: APIRequestContext, token: string, name: string, args: Record<string, unknown>) {
  const response = await request.post("/api/mcp", {
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as Rpc;
  expect(body.result?.isError, body.result?.content?.[0]?.text).toBeFalsy();
  return JSON.parse(body.result!.content![0].text) as Record<string, any>;
}

async function createTokenOnScreen(page: Page, email: string, name: string): Promise<string> {
  await page.goto("/fr/admin/mcp");
  await page.getByLabel("Compte INSTRUCTOR").fill(email);
  await page.getByLabel("Nom du jeton").fill(name);
  await page.getByLabel(/Écriture de brouillons/).check();
  await page.getByRole("button", { name: "Créer le jeton" }).click();
  const field = page.getByLabel("Jeton", { exact: true });
  await expect(field).toBeVisible();
  const token = await field.inputValue();
  expect(token).toMatch(/^fygs_mcp_/);
  return token;
}

test.describe("MCP authoring, end to end (fr)", () => {
  test("a token made in the admin writes a draft the instructor finds in the builder, and stops when revoked", async ({ page, browser, request }) => {
    const instructor = await createUser({ name: "Assistant E2E", role: "INSTRUCTOR" });
    const title = `Formation MCP ${randomUUID().slice(0, 6)}`;

    // 1. the administrator creates the token (shown once)
    await page.goto("/fr");
    await signInViaApi(page, ADMIN_EMAIL, PASSWORD);
    const tokenName = `e2e ${randomUUID().slice(0, 6)}`;
    const token = await createTokenOnScreen(page, instructor.email, tokenName);

    // 2. the assistant writes a draft with it
    const created = await callTool(page.request, token, "create_course", { title, category: "AI", level: "BEGINNER" });
    const courseId = created.courseId as string;
    const withModule = await callTool(page.request, token, "add_module", { courseId, title: "Premiers pas" });
    const moduleId = withModule.outline.modules[0].id as string;
    await callTool(page.request, token, "add_lesson", {
      moduleId,
      title: "Appeler un modèle",
      content: "Un appel à une API de modèle commence par une clé, une requête et une lecture de la réponse. ".repeat(6),
    });

    // 3. the instructor opens the builder: a draft, with the module and the lesson, nothing published
    const instructorContext = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
    const instructorPage = await instructorContext.newPage();
    await instructorPage.goto("/fr");
    await signInViaApi(instructorPage, instructor.email, instructor.password);
    await instructorPage.goto(`/fr/admin/courses/${courseId}?section=programme`);
    await expect(instructorPage.getByRole("region", { name: /Module 1 : Premiers pas/ })).toBeVisible();
    await expect(instructorPage.getByRole("button", { name: "Appeler un modèle", exact: true })).toBeVisible();
    // a visitor, with no session, cannot see a draft on the public site (its owner can preview it)
    const published = await request.get(`/fr/formations/${created.slug}`);
    expect(await published.text()).not.toContain(title);
    await instructorContext.close();

    // 4. the administrator revokes it: refused at the next call, with the pointer to the metadata
    await page.goto("/fr/admin/mcp");
    await page.getByRole("button", { name: `Révoquer le jeton ${tokenName}` }).click();
    // the row loses its button and shows the new state
    await expect(page.getByRole("row", { name: new RegExp(tokenName) }).getByText("Révoqué")).toBeVisible();
    const refused = await page.request.post("/api/mcp", {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    });
    expect(refused.status()).toBe(401);
    expect(refused.headers()["www-authenticate"]).toContain("resource_metadata=");
  });

  test("the endpoint publishes its OAuth metadata and refuses a call without a token", async ({ request }) => {
    const resource = await request.get("/.well-known/oauth-protected-resource/api/mcp");
    expect(resource.status()).toBe(200);
    const metadata = (await resource.json()) as { resource: string; authorization_servers: string[] };
    expect(metadata.resource).toMatch(/\/api\/mcp$/);

    const server = await request.get("/.well-known/oauth-authorization-server/api/auth");
    expect(server.status()).toBe(200);
    expect(await server.json()).toMatchObject({ code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"] });

    const anonymous = await request.post("/api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(anonymous.status()).toBe(401);
  });
});
