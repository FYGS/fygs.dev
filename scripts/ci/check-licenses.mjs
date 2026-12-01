#!/usr/bin/env node
/**
 * Licence gate of the dependency tree (replaces the `dependency-review` GitHub action, which needs GitHub Advanced
 * Security: on a private repository of a personal account its API answers 403 on every run).
 *
 *   node scripts/ci/check-licenses.mjs
 *
 * Reads `pnpm licenses list --json` (run after `pnpm install`). A package passes when its licence expression is
 * allowed (every `AND` part, and at least one `OR` alternative), or when `.github/license-exceptions.json` lists it
 * with the licence(s) it was reviewed under (a string, or a list when two versions differ). An exception whose licence changed no longer applies, so a new release that
 * switches licence fails the job until somebody looks at it. Known vulnerabilities are checked by audit.yml.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Permissive licences, plus the weak copyleft (MPL-2.0: file-level, fine for an unmodified dependency) and data licences. */
export const ALLOWED = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "CC0-1.0",
  "CC-BY-4.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "MPL-2.0",
  "Python-2.0",
  "Zlib",
  "WTFPL",
]);

/** True when the SPDX-like expression is acceptable: AND needs every part, OR needs one. */
export function expressionAllowed(expression, allowed = ALLOWED) {
  const clean = expression.trim().replace(/^\(+|\)+$/g, "");
  const alternatives = clean.split(/\s+OR\s+/i);
  return alternatives.some((alternative) =>
    alternative
      .replace(/[()]/g, "")
      .split(/\s+AND\s+/i)
      .every((part) => allowed.has(part.trim())),
  );
}

/** The exception of a package: its exact name, or a key ending with `*` that is a prefix of the name (platform binaries). */
function exceptionFor(exceptions, name) {
  if (exceptions[name]) return exceptions[name];
  const key = Object.keys(exceptions).find((k) => k.endsWith("*") && name.startsWith(k.slice(0, -1)));
  return key ? exceptions[key] : undefined;
}

/** `licenses` is the parsed `pnpm licenses list --json`; returns the packages that are neither allowed nor excepted. */
export function findViolations(licenses, exceptions, allowed = ALLOWED) {
  const violations = [];
  for (const [license, packages] of Object.entries(licenses)) {
    if (expressionAllowed(license, allowed)) continue;
    for (const pkg of packages) {
      const exception = exceptionFor(exceptions, pkg.name);
      if (exception && [].concat(exception.license).includes(license)) continue;
      violations.push({ name: pkg.name, versions: pkg.versions, license, excepted: Boolean(exception) });
    }
  }
  return violations;
}

function main() {
  const exceptions = JSON.parse(readFileSync(path.join(root, ".github", "license-exceptions.json"), "utf8")).packages ?? {};
  const output = execSync("pnpm licenses list --json", { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const licenses = JSON.parse(output);
  const violations = findViolations(licenses, exceptions);
  const total = Object.values(licenses).reduce((n, list) => n + list.length, 0);

  if (violations.length === 0) {
    console.log(`Licences: ${total} packages checked, none outside the allow-list (${Object.keys(exceptions).length} documented exceptions).`);
    return;
  }
  console.error(`Licences: ${violations.length} package(s) outside the allow-list:`);
  for (const v of violations) {
    console.error(`  - ${v.name}@${v.versions.join(",")}: ${v.license}${v.excepted ? " (an exception exists but for another licence: review it)" : ""}`);
  }
  console.error("Review each one, then add it to .github/license-exceptions.json with the licence and the reason, or replace the dependency.");
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
