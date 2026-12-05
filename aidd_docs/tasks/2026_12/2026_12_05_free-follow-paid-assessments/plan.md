---
objective: "Un cours de niveau OPEN se suit gratuitement ; quiz, labs, examen final et certificat exigent un droit payant, appliqué côté serveur."
status: pending
---

# Plan: Suivi gratuit, évaluations payantes

Source: aidd_docs/tasks/2026_12/2026_12_05_free-follow-paid-assessments/spec.md

## Phases

| #   | Phase        | File                         | Depends on |
| --- | ------------ | ---------------------------- | ---------- |
| 1   | Règle et données | [`phase-1.md`](./phase-1.md) | none |
| 2   | Application côté serveur | [`phase-2.md`](./phase-2.md) | 1 |
| 3   | Création et MCP | [`phase-3.md`](./phase-3.md) | 1 |
| 4   | Interface et documentation | [`phase-4.md`](./phase-4.md) | 1, 2 |

## External sources

| URL   | What it settled   |
| ----- | ----------------- |
| none | none |

## Impact

| Category | Verdict and evidence | Handled in |
| -------- | -------------------- | ---------- |
| runtime | Migration Prisma additive (une valeur d'enum, une colonne booléenne par défaut false) : les cours existants ne changent pas ; non exécutée, à vérifier sur staging | 1 |
| regression | Haute : `decideEntitlement`, `AccessService`, `canOpenItem`, quiz, examen et certificat lisent `entitled` ; les tests unitaires existants de ces modules verrouillent le comportement FREE et PREMIUM avant changement | 1, 2 |
| architecture | Une seule règle d'accès (`lib/access/entitlement.ts`) reste la source ; on y ajoute `assessmentsUnlocked`, lu par les autres couches, sans seconde règle | 1, 2 |
| documentation | CHANGELOG, guide MCP (`lib/mcp/guide.ts`), spec MCP `docs/specs/mcp-authoring.md` | 4 |

## Rules

| Rule | Why it applies |
| ---- | -------------- |
| Le serveur MCP ne publie ni ne fixe de prix | le niveau OPEN reste réglable, le prix reste humain |
| Aucun secret ni donnée personnelle dans les tests | fixtures fictives |

## Decisions

| Decision | Why |
| -------- | --- |
| Niveau `OPEN` plutôt qu'un second champ booléen | un seul axe d'accès, lisible par le catalogue, les parcours et l'audit |
| Drapeau de leçon `paidOnly` posé par l'auteur pour les labs | un lab est une leçon sans type propre ; le repérer par son contenu serait fragile |
| Résultats de quiz conservés quand l'accès payant se referme | cohérent avec « progression conservée » des autres cas |
