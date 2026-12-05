---
status: pending
---

# Instruction: Création et MCP

## Architecture projection

```txt
.
├── lib/curriculum/courses.ts             ✏️
├── lib/curriculum/curriculum.ts          ✏️
├── lib/curriculum/publish.ts             ✏️
├── lib/mcp/assessment-tools.ts           ✏️
├── lib/mcp/audit.ts                      ✏️
├── lib/mcp/guide.ts                      ✏️
├── app/[locale]/(admin)/admin/courses/_actions/course-actions.ts  ✏️
└── tests/unit/                           ✏️
```

## Test Scope

| Scenario | Action | Observable outcome | Actor |
| -------- | ------ | ------------------ | ----- |
| Setup | cours brouillon | prêt | api |
| Happy path | passer le cours à OPEN avec un prix | accepté | api |
| Edge case | OPEN publié sans prix | refus de publication comme PREMIUM, car il se vend | api |
| Edge case | marquer une leçon payante via MCP | drapeau posé | api |
| Edge case | audit d'un cours OPEN sans leçon payante | recommandation (les labs devraient l'être) | api |

## Tasks to do

### `1)` Niveau et drapeau

1. Écrire les tests (rouges).
2. Autoriser `OPEN` dans le patch de cours, garder le prix, exiger le prix minimum à la publication comme PREMIUM.
3. `paidOnly` dans la mise à jour de leçon et `set_lesson_flags`.

### `2)` Audit et guide

1. L'audit signale les labs non marqués payants dans un cours OPEN.
2. Le guide MCP explique le niveau OPEN et le drapeau.

## Test acceptance criteria

| Task | Acceptance criteria |
| ---- | ------------------- |
| 1 | un cours passe à OPEN, une leçon à payante, via le builder et via MCP |
| 2 | l'audit remonte la recommandation, sans bloquer |
