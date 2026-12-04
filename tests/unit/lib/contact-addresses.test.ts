import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CONTACT_ADDRESSES } from "@/lib/contact-addresses";

/**
 * Cloudflare drops every address of fygs.dev that has no routing rule. A template or a page that promises
 * an address nobody reads loses a security report or a payment question without any error, so every
 * `@fygs.dev` address written in the shipped code must be one of the mailboxes that exist.
 */
const EXISTING = new Set<string>([...Object.values(CONTACT_ADDRESSES), "noreply@fygs.dev", "dmarc@fygs.dev"]);
const ROOTS = ["app", "lib", "components", "content", "messages"];
const SKIP = new Set(["node_modules", ".next", "generated"]);
const EXT = /\.(ts|tsx|mjs|js|json|mdx?)$/;

function files(dir: string): string[] {
  let out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(files(path));
    else if (EXT.test(name)) out.push(path);
  }
  return out;
}

describe("addresses at fygs.dev", () => {
  it("only names mailboxes that exist", () => {
    const unknown: string[] = [];
    for (const root of ROOTS) {
      let list: string[] = [];
      try {
        list = files(join(process.cwd(), root));
      } catch {
        continue;
      }
      for (const file of list) {
        const text = readFileSync(file, "utf8");
        for (const match of text.matchAll(/[A-Za-z0-9._+-]+@fygs\.dev\b/gi)) {
          if (!EXISTING.has(match[0].toLowerCase())) unknown.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(unknown).toEqual([]);
  });
});
