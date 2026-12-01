import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { expressionAllowed, findViolations } from "../../scripts/ci/check-licenses.mjs";

describe("licence expressions", () => {
  it("accepts permissive licences and combinations where every AND part is allowed", () => {
    expect(expressionAllowed("MIT")).toBe(true);
    expect(expressionAllowed("(MIT AND Zlib)")).toBe(true);
    expect(expressionAllowed("MIT AND ISC AND BSD-3-Clause")).toBe(true);
    expect(expressionAllowed("(MPL-2.0 OR Apache-2.0)")).toBe(true);
  });

  it("needs one allowed alternative for OR, and all parts for AND", () => {
    expect(expressionAllowed("EPL-2.0 OR GPL-3.0-or-later")).toBe(false);
    expect(expressionAllowed("GPL-3.0-only OR MIT")).toBe(true);
    expect(expressionAllowed("Apache-2.0 AND LGPL-3.0-or-later")).toBe(false);
  });

  it("refuses copyleft and unknown licences", () => {
    for (const license of ["GPL-3.0-only", "AGPL-3.0", "Unknown", "SSPL-1.0", "UNLICENSED"]) {
      expect(expressionAllowed(license), license).toBe(false);
    }
  });
});

describe("findViolations", () => {
  const licenses = {
    MIT: [{ name: "a", versions: ["1.0.0"] }],
    "GPL-3.0-only": [{ name: "copyleft", versions: ["2.0.0"] }],
    "SIL OPEN FONT LICENSE": [{ name: "geist", versions: ["1.0.0"] }],
    "LGPL-3.0-or-later": [{ name: "@img/sharp-libvips-linux-x64", versions: ["1.0.0"] }],
  };

  it("reports packages outside the allow-list", () => {
    expect(findViolations(licenses, {}).map((v: { name: string }) => v.name)).toEqual(["copyleft", "geist", "@img/sharp-libvips-linux-x64"]);
  });

  it("honours an exception only for the licence it was reviewed under", () => {
    const exceptions = {
      geist: { license: "SIL OPEN FONT LICENSE" },
      copyleft: { license: "MIT" },
      "@img/sharp-*": { license: ["Apache-2.0 AND LGPL-3.0-or-later", "LGPL-3.0-or-later"] },
    };
    const violations = findViolations(licenses, exceptions);
    expect(violations.map((v: { name: string }) => v.name)).toEqual(["copyleft"]);
    expect(violations[0].excepted).toBe(true);
  });
});
