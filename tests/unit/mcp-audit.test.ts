import { describe, expect, it } from "vitest";
import {
  auditCourseData,
  MIN_FAQ,
  MIN_LESSONS_PER_MODULE,
  MIN_QUIZ_QUESTIONS,
  type AuditInput,
  type AuditLesson,
  type AuditModule,
} from "@/lib/mcp/audit";
import { AUTHORING_GUIDE, CREATE_COURSE_PROMPT, LAB_FORMAT, REVIEW_COURSE_PROMPT } from "@/lib/mcp/guide";
import { WRITE_TOOL_NAMES } from "@/lib/mcp/write-core";

const body = (extra = "") =>
  [
    "## Pourquoi",
    "Un appel au modèle échoue en silence quand la réponse dépasse la fenêtre de contexte.",
    "mot ".repeat(1500),
    "```python",
    "print('ok')",
    "```",
    "## Pièges courants",
    "Oublier le await produit une promesse affichée à la place du texte : erreur fréquente.",
    "## À retenir",
    "1. un 2. deux 3. trois",
    "## Sources",
    "Documentation officielle https://docs.example.test/guide, vérifié le 2026-12-01.",
    extra,
  ].join("\n");

const lab = [
  "## Objectif",
  "Mesurer la latence.",
  "## Prérequis",
  "Python 3.12",
  "## Énoncé",
  "1. Lancer le script.",
  "## Code de départ",
  "```python",
  "print(1)",
  "```",
  "## Critères de réussite",
  "- [ ] la sortie affiche 1",
  "## Solution",
  "<details><summary>Voir</summary>Piège : oublier le flush.</details>",
  "Sources https://docs.example.test/lab vérifié le 2026-12-01",
].join("\n");

const lesson = (id: string, overrides: Partial<AuditLesson> = {}): AuditLesson => ({
  id,
  title: `Leçon ${id}`,
  content: body(),
  duration: 600,
  isPreview: false,
  hasVideo: false,
  transcript: null,
  resources: 1,
  ...overrides,
});

const questions = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    options: ["a", "b", "c", "d"],
    correct: i % 4,
    explanation: "Parce que la réponse b est la seule cohérente avec le code.",
  }));

const goodModule = (id: string): AuditModule => ({
  id,
  title: `Module ${id}`,
  lessons: [lesson(`${id}-1`, { isPreview: id === "m1" }), lesson(`${id}-2`), lesson(`${id}-3`, { content: lab, title: "Lab" })],
  quizzes: [{ id: `q${id}`, questions: questions(MIN_QUIZ_QUESTIONS) }],
  supports: 1,
});

const goodInput = (): AuditInput => ({
  course: {
    title: "IA appliquée",
    description: "Construire des fonctions IA fiables. À relire. Dernière vérification : 2026-12-01",
    objectives: ["Évaluer un RAG avec 50 questions", "Mesurer la latence d'un appel", "Choisir un modèle selon son coût"],
    faq: Array.from({ length: MIN_FAQ }, (_, i) => ({ q: `Question numéro ${i}`, a: "Une réponse précise et vérifiable." })),
    publicPrerequisites: "Python de base",
    publicStructure: "3 modules",
    publicResources: "Dépôt de départ",
    publicEvaluation: "Quiz et projet",
    previewEnabled: true,
    thumbnail: null,
    tags: 1,
  },
  modules: [
    { ...goodModule("m1"), lessons: [...goodModule("m1").lessons, lesson("projet", { title: "Projet final", content: `${body()}\n## Critères de réussite\n- [ ] ok` })] },
    goodModule("m2"),
  ],
  exam: { questions: 4, passingScore: 70, timeLimit: 30, published: false },
});

const rules = (report: ReturnType<typeof auditCourseData>) => [
  ...report.course.map((f) => f.rule),
  ...report.modules.flatMap((m) => m.findings.map((f) => f.rule)),
  ...report.lessons.flatMap((l) => l.findings.map((f) => f.rule)),
];

describe("audit_course rules", () => {
  it("passes a course that has everything, and still lists what only a human can do", () => {
    const report = auditCourseData(goodInput());
    expect(report.required, JSON.stringify(report, null, 1)).toBe(0);
    expect(report.complete).toBe(true);
    expect(report.forHumans.join(" ")).toMatch(/Relire/);
    expect(report.forHumans.join(" ")).toMatch(/couverture/);
    expect(report.forHumans.join(" ")).toMatch(/examen/i);
    expect(report.note).toMatch(/pas la qualité/);
  });

  it("on an OPEN course, recommends marking the labs as paid lessons, and only then", () => {
    const input = goodInput();
    expect(rules(auditCourseData(input))).not.toContain("open-tier");
    input.course.accessTier = "OPEN";
    const open = auditCourseData(input);
    expect(rules(open)).toContain("open-tier");
    expect(open.required).toBe(0);
    for (const module of input.modules) for (const l of module.lessons) if (l.title === "Lab") l.paidOnly = true;
    expect(rules(auditCourseData(input))).not.toContain("open-tier");
  });

  it("fails an empty course on every front", () => {
    const report = auditCourseData({ ...goodInput(), course: { ...goodInput().course, objectives: [], faq: [], publicStructure: null, description: "x" }, modules: [], exam: null });
    expect(report.complete).toBe(false);
    expect(rules(report)).toEqual(expect.arrayContaining(["objectives", "faq", "public-fields", "last-verified", "modules", "preview", "final-project"]));
  });

  it("finds a module without a lab, support or quiz, and too few lessons", () => {
    const input = goodInput();
    input.modules[1] = { id: "m2", title: "Maigre", lessons: [lesson("a"), lesson("b")], quizzes: [], supports: 0 };
    const report = auditCourseData(input);
    const found = report.modules.find((m) => m.id === "m2")!.findings.map((f) => f.rule);
    expect(found).toEqual(expect.arrayContaining(["lessons", "support", "quiz", "lab"]));
    expect(MIN_LESSONS_PER_MODULE).toBe(3);
  });

  it("checks the quiz: size, coverage of the lessons, explanations, variety", () => {
    const input = goodInput();
    input.modules[1].lessons.push(lesson("x4"), lesson("x5"));
    input.modules[1].quizzes = [{ id: "q", questions: Array.from({ length: 4 }, () => ({ options: ["a", "b", "c"], correct: 0, explanation: "non" })) }];
    const found = auditCourseData(input).modules.find((m) => m.id === "m2")!.findings.map((f) => f.rule);
    expect(found).toEqual(expect.arrayContaining(["quiz", "quiz-coverage", "quiz-explanations", "quiz-variety"]));
  });

  it("flags a lab that lacks a section or its starting code", () => {
    const input = goodInput();
    input.modules[1].lessons[2] = lesson("lab2", { title: "Lab cassé", content: "## Objectif\nx\n## Énoncé\n1. y" });
    const found = auditCourseData(input).modules.find((m) => m.id === "m2")!.findings;
    expect(found.some((f) => f.rule === "lab-format" && f.message.includes("Critères de réussite"))).toBe(true);
    expect(found.some((f) => f.rule === "lab-format" && f.message.includes("bloc de code"))).toBe(true);
  });

  it("recognises a lab written as HTML headings", () => {
    const html = "<h2>Objectif</h2><p>x</p><h2>Énoncé</h2><ol><li>y</li></ol><h2>Critères de réussite</h2><h2>Solution</h2><pre>code</pre>";
    const input = goodInput();
    input.modules[1].lessons[2] = lesson("lab2", { content: html });
    expect(auditCourseData(input).modules.find((m) => m.id === "m2")?.findings.filter((f) => f.rule === "lab")).toBeUndefined();
  });

  it("flags a thin, unsourced, filler-ridden lesson", () => {
    const input = goodInput();
    input.modules[1].lessons[0] = lesson("poor", { content: "Il est essentiel de comprendre. Dans le monde d'aujourd'hui, c'est un puissant outil.", duration: null, resources: 0 });
    const poor = auditCourseData(input).lessons.find((l) => l.id === "poor")!;
    const found = poor.findings.map((f) => f.rule);
    expect(found).toEqual(expect.arrayContaining(["too-short", "filler", "failure-case", "pitfalls", "recap", "sources", "resources", "duration"]));
  });

  it("asks a transcript for a video lesson, and flags an empty lesson", () => {
    const input = goodInput();
    input.modules[1].lessons[0] = lesson("video", { hasVideo: true, transcript: null });
    input.modules[1].lessons[1] = lesson("blank", { content: "  " });
    const report = auditCourseData(input);
    expect(report.lessons.find((l) => l.id === "video")!.findings.map((f) => f.rule)).toContain("transcript");
    expect(report.lessons.find((l) => l.id === "blank")!.findings.map((f) => f.rule)).toEqual(["empty"]);
  });

  it("wants the exam to reach every module, and 1 or 2 preview lessons", () => {
    const input = goodInput();
    input.exam = { questions: 1, passingScore: 70, timeLimit: null, published: true };
    input.modules[0].lessons[0].isPreview = false;
    const report = auditCourseData(input);
    expect(report.course.map((f) => f.rule)).toEqual(expect.arrayContaining(["exam", "preview"]));
    expect(report.forHumans.join(" ")).not.toMatch(/Publier l'examen/);
  });
});

describe("the guides stay true to the tools", () => {
  const known = new Set<string>(["audit_course", "get_course_info", "get_curriculum", "get_final_exam", "get_lesson", "get_module_quiz", "get_module_support", "get_readiness", "lint_lesson", "list_courses", "list_tags", "review_course", "create_course_from_brief", ...WRITE_TOOL_NAMES]);
  const texts = [AUTHORING_GUIDE, LAB_FORMAT, CREATE_COURSE_PROMPT("un brief"), REVIEW_COURSE_PROMPT("c1")];

  it("only names tools that exist", () => {
    for (const text of texts) {
      for (const name of text.match(/\b(?:set|add|list|get|audit|lint|create|update|reorder|move|rename|review)_[a-z_]+\b/g) ?? []) {
        expect(known.has(name), name).toBe(true);
      }
    }
  });

  it("states the same thresholds as the audit", () => {
    expect(AUTHORING_GUIDE).toContain(`au moins ${MIN_QUIZ_QUESTIONS} questions par module`);
    expect(AUTHORING_GUIDE).toContain(`Au moins ${MIN_LESSONS_PER_MODULE} leçons`);
  });

  it("never asks for what the server cannot do", () => {
    for (const text of texts) expect(text).not.toMatch(/publish_|delete_|set_price/);
    expect(CREATE_COURSE_PROMPT("x")).toMatch(/AVANT la première écriture|N'écris RIEN avant/);
  });
});
