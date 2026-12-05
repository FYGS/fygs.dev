---
status: pending
---

# Instruction: Règle et données

## Architecture projection

```txt
.
├── prisma/schema.prisma                         ✏️
├── prisma/migrations/20261205100000_open_tier/  ✅
├── lib/access/entitlement.ts                    ✏️
├── lib/access/offer.ts                          ✏️
└── tests/unit/access/                           ✏️
```

## Test Scope

| Scenario | Action | Observable outcome | Actor |
| -------- | ------ | ------------------ | ----- |
| Setup | faits d'un cours OPEN, apprenant inscrit sans achat | prêt | system |
| Happy path | décider l'accès | suivi ouvert, évaluations fermées | system |
| Edge case | achat, abonnement actif, accès accordé, personnel | évaluations ouvertes | system |
| Edge case | achat remboursé ou contesté | évaluations fermées, suivi ouvert | system |
| Edge case | cours FREE et PREMIUM | décision inchangée | system |

## Tasks to do

### `1)` Verrouiller l'existant

> Les tests de FREE et PREMIUM décrivent le comportement actuel avant toute modification.

1. Lire les tests unitaires d'accès existants et compléter les cas manquants pour FREE et PREMIUM.

### `2)` Données

> Une valeur d'enum et une colonne.

1. Ajouter `OPEN` à `CourseAccessTier` et `paidOnly Boolean @default(false)` à `Lesson`.
2. Écrire la migration SQL additive.

### `3)` Règle

> `decideEntitlement` dit aussi si les évaluations sont ouvertes.

1. Écrire les tests (rouges) des scénarios ci-dessus.
2. Ajouter `assessmentsUnlocked` à la décision et à `CourseEntitlement` : tier OPEN, vrai si achat, abonnement actif, accès accordé ou personnel ; pour FREE et PREMIUM, égal à `entitled`.
3. `courseOffer` : variante `open` (prix optionnel) ; libellés et état du spectateur.

## Test acceptance criteria

| Task | Acceptance criteria |
| ---- | ------------------- |
| 1 | les tests FREE et PREMIUM passent avant et après |
| 2 | la base accepte la valeur et la colonne, les lignes existantes valent false |
| 3 | un apprenant OPEN inscrit sans droit payant : `entitled` vrai, `assessmentsUnlocked` faux ; avec droit payant : vrai ; remboursé : faux |
