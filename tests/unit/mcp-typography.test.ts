import { describe, expect, it } from "vitest";
import { findTypography, normalizeArguments, normalizeTypography } from "@/lib/mcp/typography";

// the marks are built from their code points: this file must not contain them
const c = (code: number) => String.fromCharCode(code);
const EM = c(0x2014);
const EN = c(0x2013);
const ELLIPSIS = c(0x2026);
const RSQ = c(0x2019);
const LDQ = c(0x201c);
const RDQ = c(0x201d);
const NBSP = c(0xa0);
const NNBSP = c(0x202f);
const ARROW = c(0x2192);
const BULLET = c(0x2022);
const ZWSP = c(0x200b);

describe("normalizeTypography", () => {
  it("turns long dashes into plain hyphens: spaced when spaced, glued when glued", () => {
    expect(normalizeTypography(`Git ${EM} un outil ${EN} simple`)).toBe("Git - un outil - simple");
    expect(normalizeTypography(`de 2${EN}3 jours, porte${EM}clés`)).toBe("de 2-3 jours, porte-clés");
    expect(normalizeTypography(`${EM} une réplique`)).toBe("- une réplique");
  });

  it("replaces curly quotes and apostrophes, the ellipsis, arrows, bullets and invisible or non-breaking spaces", () => {
    expect(normalizeTypography(`l${RSQ}index, ${LDQ}staged${RDQ}${ELLIPSIS}`)).toBe(`l'index, "staged"...`);
    expect(normalizeTypography(`a ${ARROW} b`)).toBe("a -> b");
    expect(normalizeTypography(`${BULLET} un`)).toBe("- un");
    expect(normalizeTypography(`Pourquoi${NBSP}: oui${NNBSP}!${ZWSP}`)).toBe("Pourquoi : oui !");
  });

  it("leaves code alone: fenced blocks, inline code, pre and code elements", () => {
    const fenced = "```bash\necho " + EM + " " + RSQ + "\n```";
    expect(normalizeTypography(`avant ${EM} ${fenced} après ${EM} fin`)).toBe(`avant - ${fenced} après - fin`);
    expect(normalizeTypography(`voir \`a${EM}b\` et a${EM}b`)).toBe(`voir \`a${EM}b\` et a-b`);
    expect(normalizeTypography(`<pre>x${EM}y</pre> z${EM}w`)).toBe(`<pre>x${EM}y</pre> z-w`);
  });

  it("keeps the French guillemets and plain text as they are", () => {
    const plain = "Une « citation » avec l'apostrophe droite, un tiret - normal et trois points...";
    expect(normalizeTypography(plain)).toBe(plain);
  });
});

describe("findTypography", () => {
  it("counts the marks of the prose only", () => {
    const report = findTypography(`a ${EM} b ${EM} c ${ELLIPSIS} \`x${EM}\``);
    expect(report.total).toBe(3);
    expect(report.found).toEqual([
      { mark: "tirets longs", count: 2 },
      { mark: "points de suspension en un caractère", count: 1 },
    ]);
    expect(findTypography("rien à signaler - vraiment...").total).toBe(0);
  });
});

describe("normalizeArguments", () => {
  it("rewrites nested texts but not identifiers, addresses, the text to find or the image", () => {
    const input = {
      courseId: `id${EM}1`,
      title: `Titre ${EM} test`,
      url: `https://exemple.org/a${EM}b`,
      imageBase64: `AA${EM}`,
      edits: [{ find: `avant ${EM} après`, replace: `avant ${EM} après` }],
      questions: [{ question: `Quoi${NBSP}?`, options: [`oui ${EN} non`, "plain"], correct: 0 }],
    };
    const { value, changed } = normalizeArguments(input);
    expect(value).toEqual({
      courseId: `id${EM}1`,
      title: "Titre - test",
      url: `https://exemple.org/a${EM}b`,
      imageBase64: `AA${EM}`,
      edits: [{ find: `avant ${EM} après`, replace: "avant - après" }],
      questions: [{ question: "Quoi ?", options: ["oui - non", "plain"], correct: 0 }],
    });
    expect(changed).toBe(4);
  });
});
