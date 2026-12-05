---
status: pending
---

# Instruction: Interface et documentation

## Architecture projection

```txt
.
├── app/_components/payment/course-offer-panel.tsx                       ✏️
├── app/[locale]/(main)/formations/[slug]/_components/locked-notice.tsx  ✏️
├── app/[locale]/(main)/formations/[slug]/_components/course-curriculum.tsx ✏️
├── app/[locale]/(admin)/admin/courses/[id]/_components/builder/         ✏️
├── CHANGELOG.md                                                          ✏️
└── docs/specs/mcp-authoring.md                                          ✏️
```

## Test Scope

| Scenario | Action | Observable outcome | Actor |
| -------- | ------ | ------------------ | ----- |
| Setup | cours OPEN publié | prêt | browser |
| Happy path | ouvrir la page du cours | « Suivi gratuit, évaluations et certificat payants » | browser |
| Edge case | apprenant sans droit payant ouvre un quiz | message d'offre avec bouton d'achat | browser |
| Edge case | personne non connectée | invitation à se connecter | browser |
| Edge case | builder | sélecteur de niveau avec OPEN, case « payante » par leçon | browser |

## Wireframe

```txt
┌─────────────────────────────────────┐
│ (1) Titre du cours · niveau · durée  │
├───────────────────────┬─────────────┤
│ (2) Programme          │ (3) Offre    │
│  Leçon        libre    │  Suivi       │
│  Lab        🔒 payant  │  gratuit     │
│  Quiz       🔒 payant  │ [S'inscrire] │
│  Examen     🔒 payant  │ (4) Débloquer│
│                        │  quiz, labs, │
│                        │  certificat  │
└───────────────────────┴─────────────┘
```

1. Titre : informations du cours.
2. Programme : chaque étape montre si elle est libre ou payante.
3. Offre : ce qui est gratuit, avec le bouton d'inscription.
4. Déblocage : ce que l'achat ajoute, avec le prix et le bouton d'achat.

## Tasks to do

### `1)` Écrans

1. Panneau d'offre et page du cours : variante OPEN.
2. Programme : verrous sur les étapes payantes.
3. Avis de blocage dans l'espace d'apprentissage.
4. Builder : choix du niveau et case « payante ».

### `2)` Documentation

1. CHANGELOG et spec MCP.

## Test acceptance criteria

| Task | Acceptance criteria |
| ---- | ------------------- |
| 1 | un cours OPEN affiche gratuit pour le suivi et payant pour les évaluations, partout où l'offre s'affiche |
| 2 | les documents décrivent le niveau et le drapeau |
