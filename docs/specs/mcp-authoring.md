# Spec — Serveur MCP d'écriture de formations

Statut : **décisions Q1 à Q4 prises, exigence d'exhaustivité ajoutée (amendement 1)**, en attente de relecture finale (2026-12-01). Une fois validée, elle est figée et toute évolution passe par un amendement daté en bas.
Branche : `feat/mcp-authoring-spec` (depuis `develop`). Implémentation : après validation, sur une branche `feat/mcp-authoring`.

## 1. Objectif

Permettre de **créer et d'enrichir des formations depuis un chat LLM** (Claude.ai, Claude Code, tout client MCP), sans passer par le builder pour la saisie. Le builder reste l'outil de relecture et de **publication**.

- **Cible éditoriale initiale** : formations **texte + labs** sur l'**IA appliquée**, pour la France et l'Afrique francophone.
- **Gain attendu** : passer d'un brief à un brouillon complet en quelques sessions, au lieu d'une saisie leçon par leçon.
- **Exigence de complétude** (décision du propriétaire) : une formation créée par le MCP doit **exploiter toutes les fonctionnalités de la plateforme** et être **exhaustive, riche et profonde**, sans contenu générique ni « bouillie d'IA ». Le MCP expose donc **toute la surface d'écriture du builder**, sauf les actes interdits du §2, et fournit un audit de complétude et de profondeur (§6, §8) qui va **au-delà** de la liste de contrôle de publication, laquelle ne vérifie que titre, description, vignette, présence de leçons, supports et prix.
- **Honnêteté sur la limite** : aucun outil ne garantit la profondeur. Le MCP rend la profondeur **obligatoire à produire** (processus, sources, code exécuté) et **vérifiable** (audit) ; la relecture humaine reste le garde-fou final.
- **Hors objectif** : publier, fixer un prix, ouvrir des accès, supprimer, gérer les apprenants ou les paiements. Un humain garde ces actes.

## 2. Principes

1. **Brouillons uniquement.** Aucun tool ne rend un contenu visible du public. La publication, la dépublication, la suppression, les prix, les accès et les remboursements n'existent pas dans le MCP.
2. **Aucune règle dupliquée.** Chaque tool appelle `lib/curriculum/*` (ordres, slugs, plafonds, garde de publication). Le MCP ne parle jamais à Prisma directement.
3. **Même droits que le builder.** `canEditCourse` s'applique : un formateur ne modifie que ses formations.
4. **Tout est tracé.** Chaque écriture produit une ligne `AuditLog` (acteur = le compte MCP, `metadata.via = "mcp"`).
5. **Le contenu n'est jamais une instruction.** Ce que le modèle écrit passe par le nettoyage HTML existant (`lib/learning/sanitize-html.ts`) comme dans le builder.

## 3. Compte dédié

- Un compte **`INSTRUCTOR`** dédié, nom affiché « Assistant IA FYGS », e-mail technique sous le domaine du site. Il n'a **jamais** le rôle `ADMIN`.
- **2FA obligatoire** comme tout compte staff : `effectiveRole` le rétrograde en étudiant tant que la 2FA n'est pas enrôlée, et le MCP refuse alors toute requête (même message que `requireAuthor`).
- Les formations créées via le MCP ont `instructorId` = ce compte. Pour qu'un humain les reprenne ou les publie, un administrateur les réassigne (ou les publie lui-même : le bouton admin ignore l'`instructorId`). **À trancher (§11, Q1)** : qui apparaît comme formateur affiché sur la page publique.
- Rotation et révocation : voir §5.

## 4. Transport et exposition

- **MCP distant**, transport HTTP streamable, route `app/api/mcp/route.ts` (même déploiement que le site, donc `https://fygs.dev/api/mcp`). Un serveur stdio ne servirait que Claude Code, pas un chat web.
- SDK : `@modelcontextprotocol/sdk` (à ajouter ; version exacte épinglée et vérifiée à l'implémentation).
- **Sans état** (une requête = un appel) : pas de session serveur à stocker, compatible avec plusieurs instances.
- La route est exclue des caches, du `proxy.ts` d'i18n et soumise au CSP/limiteur existants (`lib/anti-automation`, Redis).
- Désactivable par variable d'environnement (`MCP_AUTHORING_ENABLED=false` par défaut). **Activé d'abord sur staging.**

## 5. Authentification

Vérifié le 2026-12-01 :
- Le plugin `mcp` de Better Auth est **absent** de la version installée (`better-auth` 1.7.27 : pas de `mcp`, pas d'`oauth-provider` dans `dist/plugins`). Le fournisseur OAuth passe par un paquet distinct (`@better-auth/oauth-provider`) dont l'API est en mouvement (docs 1.6 et beta divergent). Source : [docs Better Auth MCP](https://better-auth.com/docs/plugins/mcp).
- Claude.ai documente deux modes pour un connecteur personnalisé : OAuth avec enregistrement dynamique de client, **ou des identifiants fixes saisis dans « Request headers »**. Source : [Claude, authentification des connecteurs](https://www.claude.com/docs/connectors/building/authentication). Des retours utilisateurs signalent des échecs OAuth selon le fournisseur d'identité (non confirmés officiellement).

**Décision : deux phases.**

- **Phase 1 (MVP) : jeton d'accès personnel (PAT)** envoyé en `Authorization: Bearer <jeton>` via les « Request headers » du connecteur.
  - Table `McpToken` : `id`, `userId` (le compte INSTRUCTOR dédié), `name`, `tokenHash` (SHA-256 ; le jeton en clair n'est affiché qu'une fois), `scopes`, `expiresAt` (≤ 90 jours), `lastUsedAt`, `revokedAt`.
  - Format `fygs_mcp_` + 32 octets aléatoires (base64url). Comparaison à temps constant (même approche que `lib/bearer.ts`).
  - Création, liste et révocation dans l'admin (`/admin/...`), réservées à `ADMIN` avec 2FA. Une révocation agit à la requête suivante.
  - Scopes : `read`, `draft:write`. Aucun scope de publication n'existe.
- **Phase 2 : OAuth 2.1** (PKCE + enregistrement dynamique) si le connecteur de Claude.ai ou un autre client l'exige, ou pour supprimer le jeton long. Décision et choix du paquet après une revue de `@better-auth/oauth-provider` au moment venu.
- Les jetons ne sont jamais journalisés (`lib/log-redaction.ts` à étendre au préfixe `fygs_mcp_`).

## 6. Tools

Toutes les entrées sont validées par Zod. Toutes les réponses renvoient l'état résultant (identifiants, ordre, `readiness`), pour que le modèle puisse poursuivre sans relire. Les messages d'erreur reprennent ceux de `lib/curriculum` (en français).

Chaque tool d'écriture accepte `dryRun: true` : il valide et renvoie ce qui serait créé, sans rien écrire.

### Lecture (scope `read`)

| Tool | Rôle |
|---|---|
| `list_courses` | Formations modifiables par le compte (id, slug, titre, publiée ou non, nombre de leçons) |
| `get_curriculum(courseId)` | Modules, leçons, quiz, examen, via `getCurriculum` |
| `get_readiness(courseId)` | Liste de contrôle de publication (`loadReadiness`) : ce qui manque |
| `lint_lesson(content)` | Signale HTML interdit, liens invalides, langage de code inconnu, longueur hors cible, **phrases génériques** (§8.2), sans rien écrire |
| `audit_course(courseId)` | **Matrice de complétude et de profondeur** (§8.3) : fonctionnalités de la plateforme utilisées ou non, couverture par module, leçons sous les seuils, sources manquantes. Plus exigeant que `get_readiness` ; ne remplace pas la relecture |

### Écriture de brouillons (scope `draft:write`)

| Tool | Appelle |
|---|---|
| `create_course` | `createCourseDraft` (titre, catégorie, niveau) puis `updateCourseInfo` pour les objectifs ; l'offre reste celle par défaut du brouillon |
| `update_course_info` | `updateCourseInfo`, **liste blanche** : `title`, `description`, `objectives`, `faq`, `level`, `category`, `publicPrerequisites`, `publicStructure`, `publicResources`, `publicEvaluation`. `CoursePatch` contient aussi `price`, `accessTier`, `thumbnail`, `trailerUrl`, `previewEnabled`, `tagIds`, `duration` et `AdminCoursePatch` `featured`, `instructorId` : le schéma Zod du tool les **refuse** (un test le fige) |
| `add_module` / `rename_module` / `reorder_modules` | `createModule`, `renameModule`, `reorderModules` |
| `add_lesson` / `update_lesson` | `createLesson`, `updateLesson` (Markdown ou HTML ; `published` reste faux) |
| `reorder_lessons` / `move_lesson` | `reorderLessons`, `moveLesson` |
| `add_resource` / `reorder_resources` | `addResource`, `reorderResources` (liens externes ; l'envoi de fichier n'est pas exposé) |
| `set_lesson_flags` | `isPreview` (leçon d'aperçu gratuit), `paidOnly` (leçon payante d'un cours « Suivi gratuit » : labs et solutions ; le niveau d'accès et le prix restent humains), `duration` (secondes), `transcript` (texte, jusqu'à `TRANSCRIPT_MAX_LENGTH`) |
| `set_module_support` | `createSupport` / `updateSupport` / `reorderSupports` : supports visuels (diapositives titre + contenu) par module |
| `set_course_extras` | FAQ (`faq`), `objectives`, champs publics (`publicPrerequisites`, `publicStructure`, `publicResources`, `publicEvaluation`), `previewEnabled` |
| `list_tags` / `set_course_tags` | choisit parmi les **étiquettes existantes** (pas de création : elles sont partagées par tout le site) |
| `set_module_quiz` | `createQuiz` / `updateQuiz` (≥ 1 question, 2 à `MAX_OPTIONS` options, explication obligatoire côté standard §8) |
| `set_final_exam` | `saveExam` |

### Hors MVP

`create_path` : les parcours sont **réservés aux administrateurs** (`lib/paths/admin.ts`). Décision Q3 : ouverture **après le MVP** (étape M6), pas avant. D'ici là, le MCP **propose** une composition de parcours en texte et la création reste manuelle dans l'admin.

**Non exposé car non textuel** (action humaine dans le builder) : vignette, vidéo, bande-annonce, fichiers de sous-titres (`captionsUrl`), envoi de ressources en fichier. Une formation « texte et labs » n'en a pas besoin ; l'audit les signale comme **à compléter par un humain** sans bloquer.

### Jamais exposés

Publier / dépublier (cours, module, leçon, parcours), supprimer (`deleteCourse`, `deleteModule`, `deleteLesson`, `deleteQuiz`, `deleteExam`), dupliquer, prix, accès, apprenants, avis, paiements, envoi de fichiers, `renameCourseSlug` (casserait des URLs).

## 7. Ressources et prompts MCP

- **Ressource `fygs://guide/authoring`** : le standard de qualité (§8), servi tel quel au modèle avant qu'il écrive. Source unique dans le dépôt (`content/authoring-guide.md`), testée (existence, taille).
- **Ressource `fygs://guide/lab-format`** : le format d'un lab (§9).
- **Prompts** : `create_course_from_brief` (brief → plan → validation par l'humain → écriture), `review_course` (relit un brouillon contre le standard et la liste de contrôle).
- Le prompt impose un **plan validé par l'utilisateur dans le chat avant la première écriture**.

## 8. Standard de qualité (contenu du guide)

Pour toute formation écrite via le MCP :

- **Objectifs mesurables** (« à la fin, vous savez… ») ; 3 à 8 par formation.
- **Leçon** : 8 à 12 minutes de lecture, un seul concept, exemple exécutable, section « Pièges courants », récapitulatif de 3 points.
- **Un lab par leçon ou par module** (§9) ; **un projet final** par formation.
- **Quiz par module** (≥ 4 questions, une explication par question) ; **examen final** quand la formation est certifiante.
- **Sources** : chaque affirmation technique datée ou susceptible de changer cite sa source officielle (documentation, spécification) avec **date de vérification**. Aucun chiffre sans source (règle §4 de la spec d'accueil).
- **Mise à jour** : la description porte « Dernière vérification : AAAA-MM-JJ ».
- **Langue** : français clair, public France et Afrique francophone (exemples sans références locales exclusives, coûts et réseau pensés pour des connexions modestes : labs exécutables sans carte bancaire ni GPU local quand c'est possible).
- **Honnêteté** : aucune promesse d'emploi, de salaire ou de gain chiffré.
- **Relecture humaine obligatoire avant publication** : le brouillon est marqué « À relire » dans sa description jusqu'à ce qu'un humain le retire. La liste de contrôle de publication n'est pas un substitut à la relecture technique.

### 8.1 Processus obligatoire (profondeur par construction)

Le prompt `create_course_from_brief` impose, dans cet ordre, avec validation de l'utilisateur à chaque porte :
1. **Cadrage** : public, prérequis, compétences visées **reliées à des offres d'emploi réelles** (rôles, outils demandés, avec sources), niveau, durée totale.
2. **Veille et sources** : pour chaque module, liste des sources primaires lues (documentation officielle, spécifications, articles de recherche, dépôts) avec **date de lecture**. Pas de module écrit sans sources.
3. **Plan détaillé** : modules, leçons, un objectif mesurable par leçon, labs, évaluations, projet final, validé par l'utilisateur **avant la première écriture**.
4. **Écriture module par module**, jamais la formation d'un bloc. Après chaque module : `audit_course`, correction, puis passage au suivant.
5. **Code vérifié** : tout code d'un lab ou d'une leçon est **exécuté** avant d'être écrit (dans un environnement qui le permet, par exemple Claude Code), avec la version des dépendances notée. Un chat sans exécution marque le bloc « non exécuté » et la leçon reste « À relire ».
6. **Relecture croisée** : un passage `review_course` distinct vérifie faits, versions, liens et cohérence entre leçons.

### 8.2 Contre le contenu générique

Règles testables (mêmes critères dans `lint_lesson` et `audit_course`) :
- **Concret avant abstrait** : chaque notion apparaît avec un exemple réel, un cas d'échec observé, ou un chiffre mesuré et sourcé. Pas de définition de dictionnaire seule.
- **Spécifique** : noms d'outils, versions, paramètres, messages d'erreur réels, compromis assumés. Une phrase qui resterait vraie dans n'importe quelle formation est supprimée.
- **Interdits (signalés par le lint)** : formules creuses (« dans le monde d'aujourd'hui », « il est essentiel de », « de plus en plus », « révolutionne », « puissant outil », « n'hésitez pas »), introductions qui répètent le titre, conclusions qui répètent le corps, listes à puces sans phrase porteuse, adjectifs sans preuve.
- **Cas d'échec** : chaque leçon montre au moins une erreur courante réelle et son diagnostic.
- **Positions** : quand il existe des approches concurrentes, la leçon compare et **recommande** avec ses raisons, au lieu de tout lister à égalité.
- **Aucun contenu inventé** : pas de citation, d'étude, de chiffre, de version ou d'API dont la source n'est pas donnée. Mieux vaut une lacune signalée qu'un détail faux (cf. les ~150 corrections de TM-7 sur TechMastery).

### 8.3 Matrice de complétude (`audit_course`)

Une formation est « complète » seulement si tout est vrai ou **justifié absent** :

| Fonctionnalité | Attendu |
|---|---|
| Objectifs, FAQ, champs publics (prérequis, structure, ressources, évaluation) | renseignés, pas de texte générique |
| Modules | chacun avec objectif, ≥ 3 leçons, **un support visuel** résumant le module |
| Leçons | seuils du §8 (8 à 12 min de lecture), exemple exécutable, pièges, récapitulatif, `duration` renseignée |
| Aperçu gratuit | 1 à 2 leçons `isPreview` choisies pour donner envie, `previewEnabled` décidé |
| Labs | ≥ 1 par module, format du §9 |
| Ressources | par leçon, au moins la source primaire |
| Transcript | renseigné si la leçon est vidéo (texte seul : sans objet) |
| Quiz | un par module, ≥ 6 questions variées, explications, couvrant **toutes** les leçons du module |
| Examen final | présent si la formation est certifiante : couvre tous les modules, `passingScore` et `timeLimit` justifiés |
| Projet final | présent, avec critères de réussite |
| Étiquettes | choisies parmi l'existant |
| Sources | chaque leçon technique porte ses sources et la date de vérification |
| Mise à jour | « Dernière vérification : AAAA-MM-JJ » |

L'audit renvoie un tableau par module et la liste précise de ce qui manque. Il **n'attribue pas de note de qualité** : il vérifie la présence et les seuils, pas le talent.

## 9. Format d'un lab

Il n'existe **pas de modèle « lab »** dans le schéma (`Lesson` : titre, description, contenu, vidéo, durée, ressources). Décision MVP : **un lab est une leçon de contenu structuré**, sans changement de schéma.

Structure imposée (Markdown) : `## Objectif` · `## Prérequis` · `## Énoncé` (étapes numérotées) · `## Code de départ` (bloc de code, langage de `CODE_LANGUAGES`) · `## Critères de réussite` (cases à cocher) · `## Solution` (dans un bloc `<details>`, à confirmer avec le nettoyeur HTML) · `## Pour aller plus loin`.

- Le jeu de données ou le dépôt de départ est un lien (`add_resource`).
- `lint_lesson` vérifie la présence des sections, un langage de code reconnu et l'absence de secrets (clés d'API factices au format réel).
- Limites connues, acceptées : pas de correction automatique du code, pas d'exécution dans le navigateur. Un vrai environnement de lab est une évolution séparée.

## 10. Sécurité et modèle de menace

| Menace | Réponse |
|---|---|
| Vol du jeton | Compte INSTRUCTOR : au pire des brouillons. Jeton expirant, révocable, haché. Alerte sur usage anormal (volume) |
| Injection de prompt (contenu web lu par le modèle, puis écrit dans une leçon) | Nettoyage HTML serveur, `lint_lesson`, relecture humaine avant publication, rien de publiable par le MCP |
| Dégâts par boucle ou erreur du modèle | Plafonds par requête et par jour (nombre d'écritures, taille de contenu), limiteur Redis, `dryRun` |
| Écrasement de contenu humain | Les tools d'écriture n'agissent que sur les formations dont `instructorId` = compte MCP. Une formation reprise par un humain n'est plus modifiable |
| Montée de privilèges | Le compte n'a pas `ADMIN`. Pas de tool sur les rôles, accès, prix, paiements |
| Fuite d'informations privées | Aucune lecture d'apprenants, d'avis ou de paiements |
| Exposition publique de l'endpoint | Réponse `401` uniforme sans jeton valide, journal des échecs (`lib/anti-automation`), désactivable d'une variable |
| Contenu non véridique (hallucination) | Standard §8 : sources datées, relecture obligatoire, marque « À relire » |

## 11. Décisions (2026-12-01)

- **Q1** : la formation est **réassignée à Fernand avant publication** ; le nom affiché publiquement est celui du formateur réel, pas « Assistant IA FYGS ».
- **Q2** : brouillons **directement en production** (invisibles), MCP activé **d'abord sur staging** pour valider l'outil. Pas d'import/export de formation en MVP.
- **Q3** : tool de création de parcours **après le MVP** (M6), avec assouplissement ciblé de la règle administrateur.
- **Q4** : jeton valable **90 jours** au plus.
- **Q5** (ouverte) : le connecteur Claude.ai accepte-t-il un jeton en en-tête sur le plan et le client utilisés ? Test réel de bout en bout en M1.

## 12. Plan de livraison

| Étape | Contenu | Critère de fin |
|---|---|---|
| M0 | Cette spec validée | Réponses Q1 à Q4 |
| M1 | Route MCP + `McpToken` + auth PAT + 4 tools de lecture + audit + limiteur | Tests d'intégration (401 sans jeton, jeton révoqué ou expiré, rôle ou 2FA manquants) ; vérifié contre staging avec Claude.ai |
| M2 | Tools d'écriture (cours, modules, leçons, ressources) + `dryRun` + plafonds | Tests d'intégration sur PostgreSQL jetable ; une formation complète créée de bout en bout |
| M3 | Quiz, examen, supports, FAQ et champs publics, étiquettes, drapeaux de leçon, prompts MCP, `lint_lesson`, `audit_course`, guide d'écriture | Une formation d'essai écrite via le chat, matrice §8.3 au vert, relue dans le builder |
| M4 | Écran admin des jetons, doc d'exploitation (`docs/SECURITY-OPERATIONS.md`), CHANGELOG | Rotation et révocation testées ; activation en production par variable |
| M5 (si besoin) | OAuth 2.1 | Revue de `@better-auth/oauth-provider`, spec amendée |
| M6 | Tool `create_path` (Q3) : règle des parcours assouplie pour le compte MCP, toujours en brouillon | Spec amendée, test d'intégration du refus de publication |

Définition de fini, comme les autres chantiers : `tsc` 0, `eslint` 0, tests unitaires et d'intégration verts, e2e si un parcours change, CHANGELOG, commit.

## 13. Tests

- **Intégration** (PostgreSQL jetable) : chaque tool, chaque refus (formation d'un autre formateur, jeton expiré, jeton sans scope, 2FA non enrôlée, `ADMIN` interdit comme compte MCP).
- **Contrat** : la liste des tools exposés est figée par un test ; l'ajout d'un tool de publication ou de suppression fait échouer la CI.
- **Unitaire** : validation Zod, `lint_lesson`, hachage et comparaison des jetons, plafonds.
- **E2E** : création d'un jeton dans l'admin, appel du MCP avec ce jeton, vérification du brouillon dans le builder.

## Amendements

**Amendement 1 (2026-12-01)** : réponses Q1 à Q4 (§11) ; exigence de complétude et de profondeur (§1) ; ajout des tools de supports, FAQ, champs publics, étiquettes, drapeaux de leçon et `audit_course` (§6) ; processus obligatoire, règles anti-contenu générique et matrice de complétude (§8.1 à 8.3) ; étape M6.

**Amendement 2 (2026-12-01), étape M2** : les tools d'écriture (`create_course`, `update_course_info`, `add_module`, `rename_module`, `reorder_modules`, `add_lesson`, `update_lesson`, `reorder_lessons`, `move_lesson`, `add_resource`, `reorder_resources`, `set_lesson_flags`) ne sont **enregistrés que pour un jeton portant `draft:write`** ; un jeton `read` ne les voit pas. Précisions de comportement non écrites plus haut :
- une formation **publiée est refusée** en écriture (« le MCP n'écrit que dans des brouillons ») : une modification y serait visible des apprenants sur le champ ; il faut la dépublier dans le builder ;
- plafonds : 5 000 écritures par compte (variable `MCP_DAILY_WRITE_CAP`, `0` pour désactiver) et par 24 h glissantes (comptées dans `AuditLog`, action `mcp.write`), 50 formations par compte, 100 000 caractères par leçon ;
- le texte d'une leçon est contrôlé par `lint_lesson` : HTML actif et clé d'API réelle **refusent** l'écriture, les autres constats reviennent en `warnings` ;
- `dryRun` vérifie le schéma, la propriété de la formation, son état (brouillon) et le plafond, mais **pas** les règles métier fines (longueurs, adresses, ordre), vérifiées à l'appel réel ;
- `update_course_info` couvre titre, description, catégorie, niveau, objectifs ; `faq`, champs publics, étiquettes et `previewEnabled` restent pour M3 (`set_course_extras`, `list_tags`, `set_course_tags`) ; les quiz, l'examen et les supports aussi ;
- chaque écriture réussie renvoie le plan résultant (`outline` : modules et leçons avec identifiants, ordre, statut).

**Amendement 3 (2026-12-01), étape M3** : cinq tools d'écriture (`set_module_quiz`, `set_final_exam`, `set_module_support`, `set_course_extras`, `set_course_tags`) et deux de lecture (`audit_course`, `list_tags`), deux ressources et deux prompts. Précisions :
- le guide d'écriture et le format de lab sont **dans le code** (`lib/mcp/guide.ts`) et non dans `content/authoring-guide.md` : le build standalone les embarque sans règle de traçage de fichiers ; un test vérifie que les guides ne nomment que des tools existants et reprennent les seuils de l'audit ;
- `set_module_quiz` et `set_module_support` **créent** ou, avec `quizId` / `supportId`, **remplacent** ; sans identifiant et avec un quiz ou un support déjà présent, l'appel est refusé (pas de doublon sur un nouvel essai du modèle) ;
- la **explication de chaque question est obligatoire** (20 caractères au moins), plus stricte que le builder ;
- `set_final_exam` enregistre toujours l'examen **non publié** ; un humain le publie. `set_course_extras` ne porte ni `objectives` (déjà dans `update_course_info`) ni prix, offre, vignette ; un champ inconnu est ignoré par le schéma, et un appel sans champ connu est refusé ;
- `set_course_tags` : 8 étiquettes au plus, toutes existantes, sinon refus sans rien écrire ;
- `audit_course` renvoie des constats `required` / `recommended` (aucune note), par formation, module et leçon, plus `forHumans` (relecture, réassignation, publication, vignette, prix, examen). Seuils : 3 à 8 objectifs, 3 questions de FAQ, 3 leçons par module, 6 questions de quiz et au moins une par leçon, 2 questions d'examen par module, 8 à 12 minutes de lecture hors lab. Un lab est reconnu à deux de ses sections (Objectif, Énoncé, Critères de réussite, Solution) ; la couverture des leçons par le quiz est mesurée par le nombre de questions, non par leur sens.

**Amendement 4 (2026-12-01), étape M4** : écran `/admin/mcp` (administrateurs seulement, vérifié à nouveau dans les actions) pour créer, lister et révoquer les jetons : le jeton en clair s'affiche une fois ; création refusée pour une adresse inconnue ou un compte non INSTRUCTOR (même message), pour un compte sans 2FA, une portée inconnue ou plus de 90 jours ; chaque création et révocation laisse une ligne `AuditLog` au nom de l'administrateur (`via: "admin"`). Doc d'exploitation : `docs/SECURITY-OPERATIONS.md` §7 (interrupteur, rotation, révocation, surveillance, liste avant production). Test d'intégration : création, refus, liste, rotation et révocation (`mcp-admin.test.ts`). Le test e2e « jeton → appel MCP → brouillon dans le builder » reste à écrire avec M5.

**Amendement 5 (2026-12-02), étape M5 : OAuth 2.1 pour les connecteurs ChatGPT, Le Chat et Claude** (état des lieux : `docs/research/mcp-oauth-clients.md`). Le jeton personnel reste pour Claude Code, Cursor, VS Code et Gemini CLI ; les connecteurs de ChatGPT et de Le Chat n'acceptent que le flux OAuth.
- **Paquet** : `@better-auth/oauth-provider` 1.7.29 (serveur d'autorisation OAuth 2.1, PKCE S256 seul) et `@better-auth/cimd` (Client ID Metadata Documents), avec le plugin `jwt` de Better Auth (clés de signature, table `jwks`). Le plugin `mcp` de Better Auth n'est **pas** retenu : il exige le SDK MCP v2, la route reste sur le SDK 1.x et vérifie elle-même le jeton d'accès.
- **Découverte** : `/.well-known/oauth-protected-resource` (RFC 9728), servi à la racine **et** avec le suffixe `/api/mcp` (ChatGPT est strict sur la forme du chemin) ; `/.well-known/oauth-authorization-server/api/auth` (RFC 8414). Un appel sans jeton à `/api/mcp` répond `401` avec `WWW-Authenticate: Bearer resource_metadata="…"`.
- **Enregistrement** : CIMD (préféré par ChatGPT) et enregistrement dynamique RFC 7591 (Le Chat, Claude), ce dernier ouvert sans authentification parce que les clients l'exigent, donc limité : 5 par minute et par adresse, portées autorisées `read` et `draft:write` seulement, redirections en HTTPS (boucle locale admise), PKCE obligatoire. Un client enregistré ne peut rien tant qu'un humain n'a pas consenti.
- **Qui peut autoriser** : seulement un compte INSTRUCTOR avec double authentification (la règle du jeton personnel). Contrôle à trois endroits : après connexion (page de refus), à l'émission du jeton (le plugin refuse d'émettre), et à **chaque appel** de `/api/mcp` (le compte est relu : un compte rétrogradé ou banni perd l'accès sans attendre l'expiration).
- **Jetons** : jeton d'accès JWT de 15 minutes, lié à la ressource `https://<hôte>/api/mcp` (RFC 8707), vérifié avec `typ: "at+jwt"`, `azp` obligatoire, audience et émetteur ; refresh de 30 jours. Le refresh se renouvelant à chaque usage, le plafond de 90 jours est tenu par la révocation : l'écran `/admin/mcp` liste les autorisations OAuth (client, compte, portées, dernier usage) et les révoque ; un jeton d'accès déjà émis vit au plus 15 minutes.
- **Mêmes garde-fous** que le jeton personnel : limiteur 120/min, 5 000 écritures par 24 h (réglable), 50 formations, aucune écriture sur une formation publiée, journal `mcp.write` (le client OAuth est nommé dans les métadonnées), plus `mcp.oauth_consent` et `mcp.oauth_revoked`.
- **Migration** : sept tables du plugin et `jwks`, purement additives (`20261202100000_oauth_provider`).
- **Test réel** : MCP Inspector, puis Claude, puis ChatGPT et Le Chat sur staging (adresse publique HTTPS), avant tout passage en production.

**Amendement 6 (2026-12-02), étape M6 : parcours en brouillon** (décision Q3). Deux tools d'écriture, `create_path` et `update_path`, pour le compte INSTRUCTOR dédié. L'éditeur de parcours de l'admin reste réservé aux administrateurs (`lib/paths/admin.ts` n'est pas modifié) : le MCP a un droit plus étroit, sa propre fonction.
- Un parcours se compose de 2 à 30 formations **dont le compte est le formateur** (publiées ou non) ; une formation inconnue ou étrangère refuse l'appel entier, avec le même message, sans rien écrire.
- Le parcours est **toujours non publié, jamais mis à la une, sans vignette** (le MCP n'écrit pas les vignettes). `update_path` n'agit que sur un parcours que ce compte a créé et qui n'est pas publié ; l'écriture est conditionnée à `published = false` dans la transaction, donc un parcours publié entre-temps n'est pas modifié. Un parcours publié est refusé avec un message qui dit de le dépublier dans l'administration.
- Plafond : 20 parcours par compte, en plus du plafond d'écritures par 24 h. Un seul `slug` : déduit du titre (suffixe `-2`, `-3`) ou donné, refusé s'il est pris.
- La réponse porte `publishIssues` (les règles de publication de `lib/paths/rules.ts` qui manquent encore : vignette, formations non publiées…) et `forHumans` (relire l'ordre, ajouter la couverture, réassigner l'auteur, publier les formations puis le parcours). Le guide d'écriture a une section « Parcours ».
- Journal : une ligne `mcp.write` par appel, `targetType: "Path"`. Test d'intégration (`mcp-paths.test.ts`) : création dans l'ordre, refus d'une formation étrangère, de moins de deux formations, d'un doublon, d'un slug pris, d'un parcours publié ou d'un autre compte, plafond et `dryRun`. Aucun nom d'outil ne contient publish, delete, price, access : le test qui le garantit couvre les deux nouveaux.

**Amendement 7 (2026-12-02), test de bout en bout** : `tests/e2e/mcp.spec.ts` (le serveur e2e démarre avec `MCP_AUTHORING_ENABLED=true`) suit le parcours réel : un administrateur crée un jeton sur `/admin/mcp`, l'assistant écrit une formation, un module et une leçon avec, le formateur retrouve le brouillon dans le builder (un visiteur ne le voit pas sur le site public), l'administrateur révoque le jeton, l'appel suivant répond 401 avec le lien vers les métadonnées. Un second scénario vérifie les métadonnées OAuth publiées et le refus sans jeton. Le flux OAuth complet reste couvert par l'intégration (`mcp-oauth.test.ts`) et par les essais sur staging avec ChatGPT et Le Chat.

**Amendement 8 (2026-12-03)** : lire et corriger ce qui a été écrit. Les outils de lecture ne renvoyaient jamais le texte d'une leçon : la consigne de relecture (`review_course`) demandait de lire des leçons que l'assistant ne pouvait pas lire, et une correction obligeait à renvoyer la leçon entière. Quatre lectures (portée `read`) : `get_lesson` (texte tel qu'enregistré et ressources), `get_module_quiz`, `get_module_support`, `get_final_exam` (réponses, bonne réponse, explications) ; mêmes règles d'accès que les autres lectures (formation du compte, publiée ou non, réponse identique pour un identifiant absent ou étranger). Une écriture étroite (`draft:write`) : `replace_in_lesson`, des remplacements exacts dont chacun doit correspondre une seule fois, appliqués dans l'ordre, tout ou rien ; mêmes garde-fous que `update_lesson` (brouillon seulement, contrôle du contenu, plafond quotidien, ligne d'audit, `dryRun`). Les quiz, supports et examens se corrigent en relisant puis en renvoyant la structure à `set_module_quiz`, `set_module_support` ou `set_final_exam`. Rien ne publie, ne supprime ni ne touche aux prix.

**Amendement 9 (2026-12-04), étiquettes et couverture** : deux tools d'écriture de plus, `create_tag` et `set_course_cover` (le gel de liste des tools d'écriture passe à 22). Précisions :

- `create_tag` lève le « pas de création » du §6 : les étiquettes restent partagées par tout le site, donc la création est étroite (2 à 30 caractères, lettres, chiffres, espace et `+ # . & ' /  -`), refuse un doublon à la casse près (elle renvoie alors l'existante), plafonne le vocabulaire à 80 et passe par le plafond d'écritures et l'audit. `list_tags` doit être lu d'abord ;
- `set_course_cover` ne touche que les brouillons du compte. Sans image, le serveur dessine la couverture (`next/og`, PNG 1280 x 720, dégradé par catégorie, titre, catégorie, niveau) ; avec `imageBase64` (4 Mo de texte au plus), le type est lu dans les octets (`detectImageType`), l'image est recadrée et réencodée en WebP par `sharp` (limite de pixels, métadonnées perdues) puis stockée comme les envois du builder (dossier `courses`, quota `reserveMedia`). `update_course_info` refuse toujours `thumbnail` ;
- la couverture dessinée par le serveur n'est qu'un dépannage : elle est nommée `draft-cover_…`, le guide demande une vraie image (`imageBase64`) et la liste « forHumans » de l'audit demande de remplacer une couverture `draft-cover_` avant publication ;
- les parcours (`create_path`, `update_path`) existaient déjà depuis l'étape M6 ; ils n'ont toujours pas de couverture dessinée.

**Amendement 10 (2026-12-04), typographie simple et lecture de la fiche** :

- `lib/mcp/typography.ts` réécrit, avant que le tool ne les reçoive (`withPlainText`, appliqué à tous les tools d'écriture), tous les textes : tirets longs, tirets typographiques, apostrophes et guillemets courbes, point de suspension en un caractère, flèches, puces typographiques, espaces insécables ou fines et caractères invisibles. Le code (blocs, code en ligne, `pre`, `code`) n'est jamais modifié ; les guillemets français « » restent. Les identifiants, adresses, `imageBase64` et le texte `find` de `replace_in_lesson` (qui doit correspondre au texte stocké) sont transmis tels quels. Le résultat porte une note quand quelque chose a été remplacé ;
- `lint_lesson` signale ces caractères (avertissement `typography`) et `audit_course` les exige absents de la fiche et des leçons ;
- `get_course_info` (lecture) renvoie la fiche d'une formation du compte, publiée ou non ;
- le guide demande les champs publics en Markdown aéré (introduction, puis listes, paragraphes séparés par une ligne vide).
