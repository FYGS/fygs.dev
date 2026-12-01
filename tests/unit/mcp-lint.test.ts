import { describe, expect, it } from "vitest";
import { FILLER_PHRASES, lintLesson } from "@/lib/mcp/lint";
import { generateMcpToken, hashMcpToken, looksLikeMcpToken, bearerTokenOf, MCP_TOKEN_PREFIX } from "@/lib/mcp/token";

const words = (n: number) => Array.from({ length: n }, (_, i) => `mot${i}`).join(" ");
const rules = (content: string) => lintLesson(content).issues.map((i) => i.rule);

describe("lintLesson", () => {
  it("flags a lesson that is too short and one that is too long", () => {
    expect(rules(words(100))).toContain("too-short");
    expect(rules(words(3000))).toContain("too-long");
    expect(rules(`${words(1700)} erreur`)).not.toContain("too-short");
  });

  it("does not count code blocks as reading time", () => {
    const report = lintLesson(`${words(50)}\n\`\`\`python\n${words(5000)}\n\`\`\``);
    expect(report.words).toBe(50);
  });

  it("flags every filler phrase, whatever the case", () => {
    for (const phrase of FILLER_PHRASES) {
      expect(rules(`Texte. ${phrase.toUpperCase()} voilà. erreur`), phrase).toContain("filler");
    }
  });

  it("flags active HTML and real-looking secrets as errors", () => {
    const unsafe = lintLesson(`<p>x</p><script>alert(1)</script>`).issues.find((i) => i.rule === "unsafe-html");
    expect(unsafe?.severity).toBe("error");
    expect(lintLesson(`<img src=x onerror=alert(1)>`).issues.some((i) => i.rule === "unsafe-html")).toBe(true);
    expect(lintLesson("clé AKIAABCDEFGHIJKLMNOP").issues.find((i) => i.rule === "secret")?.severity).toBe("error");
  });

  it("flags an unknown code language but accepts the platform's and common aliases", () => {
    expect(rules("```cobol\nx\n```")).toContain("code-language");
    expect(rules("```python\nx\n```")).not.toContain("code-language");
    expect(rules("```ts\nx\n```")).not.toContain("code-language");
  });

  it("asks for a failure case", () => {
    expect(rules("Une leçon sans souci.")).toContain("no-failure-case");
    expect(rules("Piège courant : oublier le await.")).not.toContain("no-failure-case");
  });
});

describe("MCP token format", () => {
  it("generates a prefixed token whose hash is stable and different from the token", () => {
    const { token, hash } = generateMcpToken();
    expect(token.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect(looksLikeMcpToken(token)).toBe(true);
    expect(hash).toBe(hashMcpToken(token));
    expect(hash).not.toContain(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(generateMcpToken().token).not.toBe(token);
  });

  it("rejects anything that is not the exact shape before any lookup", () => {
    for (const bad of ["", "fygs_mcp_", "fygs_mcp_short", "Bearer x", `${MCP_TOKEN_PREFIX}${"a".repeat(44)}`, `x${generateMcpToken().token}`]) {
      expect(looksLikeMcpToken(bad), bad).toBe(false);
    }
  });

  it("reads only a well-formed Authorization: Bearer header", () => {
    expect(bearerTokenOf(new Headers({ authorization: "Bearer abc" }))).toBe("abc");
    expect(bearerTokenOf(new Headers({ authorization: "bearer abc" }))).toBe("abc");
    expect(bearerTokenOf(new Headers({ authorization: "Basic abc" }))).toBeNull();
    expect(bearerTokenOf(new Headers({ authorization: "Bearer a b" }))).toBeNull();
    expect(bearerTokenOf(new Headers())).toBeNull();
  });
});
