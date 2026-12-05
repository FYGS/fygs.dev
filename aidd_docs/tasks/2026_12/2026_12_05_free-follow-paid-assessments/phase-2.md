---
status: pending
---

# Instruction: Application côté serveur

## Architecture projection

```txt
.
├── lib/access-service.ts                 ✏️
├── lib/learning/access.ts                ✏️
├── app/actions/quiz-actions.ts           ✏️
├── app/actions/exam-actions.ts           ✏️
├── lib/certificate-service.ts            ✏️
└── tests/unit/                           ✏️
```

## Test Scope

| Scenario | Action | Observable outcome | Actor |
| -------- | ------ | ------------------ | ----- |
| Setup | cours OPEN, apprenant inscrit sans achat | prêt | system |
| Happy path | ouvrir une leçon non payante | accès, progression enregistrée | api |
| Edge case | répondre à un quiz, le soumettre | « Accès refusé », aucune correction renvoyée | api |
| Edge case | ouvrir une leçon `paidOnly`, démarrer l'examen | refusé | api |
| Edge case | demander le certificat après lecture complète | refusé | api |
| Edge case | même apprenant après achat | tout accepté | api |
| Edge case | cours FREE et PREMIUM | comportement inchangé | api |

## Tasks to do

### `1)` Accès

> Un seul nouveau champ lu par toutes les couches.

1. Écrire les tests (rouges).
2. `UserAccess.canAccessAssessments` et `LearnerAccess.assessmentsUnlocked`, issus de `assessmentsUnlocked`.
3. `canOpenItem` : en mode complet, quiz, examen et leçons `paidOnly` exigent `assessmentsUnlocked`.

### `2)` Actions

> Refus côté serveur avant tout accès aux réponses.

1. Quiz : réponse et soumission refusées sans `canAccessAssessments`.
2. Examen : démarrage et envoi refusés de même.
3. Certificat : exiger le droit payant, après le verrou existant.
4. Aucune donnée de correction n'est renvoyée avant le refus (relire les sélections).

## Test acceptance criteria

| Task | Acceptance criteria |
| ---- | ------------------- |
| 1 | `canOpenItem` refuse quiz, examen et leçon payante sans droit payant, accepte les autres |
| 2 | les trois actions renvoient un refus clair et n'écrivent rien sans droit payant ; avec droit : comportement actuel |
