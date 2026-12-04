import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeArguments } from "./typography";

/**
 * A view of the server whose `registerTool` hands every handler the arguments with plain typography (see
 * lib/mcp/typography.ts). It wraps only the tools registered through it, that is the write tools: the readers and
 * `lint_lesson` receive their text untouched, so that a check reports what it was given.
 * When something was rewritten, a short note is added to the result so that the assistant knows its text was changed.
 */
export function withPlainText(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, property, receiver) {
      if (property !== "registerTool") return Reflect.get(target, property, receiver);
      return (name: string, config: unknown, handler: (args: unknown, extra: unknown) => Promise<unknown>) =>
        (target.registerTool as unknown as (n: string, c: unknown, h: unknown) => unknown).call(
          target,
          name,
          config,
          async (args: unknown, extra: unknown) => {
            const { value, changed } = normalizeArguments(args);
            const result = (await handler(value, extra)) as { isError?: boolean; content?: { type: string; text: string }[] };
            if (changed > 0 && !result.isError && Array.isArray(result.content)) {
              result.content.push({
                type: "text",
                text: `Typographie : ${changed} caractère(s) remplacé(s) par leur équivalent simple (tirets longs, guillemets et apostrophes courbes, points de suspension, flèches, espaces insécables). Écris directement avec - ' " et ...`,
              });
            }
            return result;
          },
        );
    },
  });
}
