/**
 * The texts the MCP server hands to the model before it writes: the authoring standard, the lab format, and the two
 * prompts (docs/specs/mcp-authoring.md, sections 7 to 9). They live in code, not in a file read at run time, so the
 * standalone build ships them without a file-tracing rule. The wording of the checks matches lib/mcp/audit.ts and
 * lib/mcp/lint.ts; a test fails when the numbers drift apart.
 */
import { FILLER_PHRASES } from "./lint";
import {
  MAX_OBJECTIVES,
  MIN_EXAM_QUESTIONS_PER_MODULE,
  MIN_FAQ,
  MIN_LESSONS_PER_MODULE,
  MIN_OBJECTIVES,
  MIN_QUIZ_QUESTIONS,
} from "./audit";

const F = "```";

export const AUTHORING_GUIDE_URI = "fygs://guide/authoring";
export const LAB_FORMAT_URI = "fygs://guide/lab-format";

export const AUTHORING_GUIDE = `# Standard d'écriture d'une formation FYGS

Public : France et Afrique francophone, adultes en reconversion ou en montée en compétences, connexions parfois modestes. Une formation FYGS est lue, pas regardée : le texte et les labs portent tout.

## 1. Ce qu'on ne produit pas

- Du texte qui resterait vrai dans n'importe quelle formation. Test : si on peut changer le titre du cours sans changer la phrase, la phrase est à supprimer.
- Des formules creuses. Le lint les signale : ${FILLER_PHRASES.map((p) => `« ${p} »`).join(", ")}.
- Une introduction qui répète le titre, une conclusion qui répète le corps, une liste à puces sans phrase qui la porte, un adjectif sans preuve (« performant », « simple », « puissant »).
- Un chiffre, une version, une citation, une API ou une commande dont on n'a pas lu la source. Une lacune signalée vaut mieux qu'un détail faux.
- Une promesse d'emploi, de salaire ou de gain chiffré.
- Les caractères typographiques du texte généré : tirets longs (cadratin, demi-cadratin), guillemets et apostrophes courbes, points de suspension en un seul caractère, flèches, puces typographiques, espaces insécables. Écris avec le clavier normal : - ' " et ... Le serveur les remplace à l'écriture (jamais dans le code) et audit_course les signale. Les guillemets français « » restent permis.

## 2. Ce qu'on produit

- Le concret avant l'abstrait : chaque notion arrive avec un exemple réel, un cas d'échec observé, ou une mesure sourcée.
- Le spécifique : noms d'outils, versions, paramètres, messages d'erreur copiés tels quels, compromis assumés (coût, latence, limites).
- Une position : quand des approches s'opposent, comparer puis recommander, avec les raisons et le contexte où la recommandation change.
- Des limites dites : ce que la technique ne fait pas, quand elle échoue, ce qu'elle coûte.
- Un français clair, sans anglicisme gratuit, avec le terme anglais entre parenthèses la première fois s'il est d'usage. Exemples utilisables en France comme en Afrique francophone, labs réalisables sans carte bancaire ni GPU local quand c'est possible (offres gratuites, modèles locaux légers, notebooks hébergés), et le coût indiqué sinon.

## 3. Processus (dans cet ordre, validation de l'utilisateur à chaque porte)

1. Cadrage : public, prérequis, compétences visées, reliées à des offres d'emploi ou des besoins réels (rôles, outils demandés, avec source), niveau, durée.
2. Sources : pour chaque module, les sources primaires lues (documentation officielle, spécifications, articles de recherche, dépôts), avec la date de lecture. Pas de module écrit sans sources.
3. Plan : modules, leçons, un objectif mesurable par leçon, labs, quiz, projet final, examen. Présenté à l'utilisateur et validé AVANT la première écriture.
4. Écriture module par module, jamais la formation d'un bloc. Après chaque module : audit_course, correction, module suivant.
5. Code vérifié : tout code de leçon ou de lab est exécuté avant d'être écrit, avec la version des dépendances notée. Sans environnement d'exécution, le bloc est marqué « non exécuté » et la leçon reste « À relire ».
6. Relecture croisée : un passage distinct (prompt review_course) vérifie les faits, les versions, les liens et la cohérence entre leçons.

## 4. La fiche de la formation

- Objectifs : de ${MIN_OBJECTIVES} à ${MAX_OBJECTIVES}, mesurables, à l'infinitif de ce que l'apprenant saura faire (« Évaluer un RAG avec un jeu de 50 questions », pas « Comprendre le RAG »).
- Description : ce que la formation traite, pour qui, ce qu'elle ne couvre pas. Elle se termine par « Dernière vérification : AAAA-MM-JJ » et porte « À relire » tant qu'un humain n'a pas relu.
- FAQ : au moins ${MIN_FAQ} questions réelles (prérequis matériels, coût des outils, durée réelle, ce que l'apprenant saura faire à la fin), avec des réponses chiffrées ou vérifiables.
- Champs publics : prérequis, structure, ressources, évaluation. Chacun dit quelque chose de précis sur CETTE formation. Ils sont rendus en Markdown : une phrase d'introduction, puis une liste à puces ou numérotée (un élément par ligne, par exemple un module par ligne pour la structure), des paragraphes séparés par une ligne vide. Jamais un seul bloc de texte. La description suit la même règle : 2 à 4 paragraphes courts séparés par une ligne vide.
- Aperçu gratuit : 1 ou 2 leçons qui donnent envie, pas l'introduction administrative.
- Étiquettes : choisies dans list_tags ; create_tag seulement si aucune ne convient.

## 5. Un module

- Au moins ${MIN_LESSONS_PER_MODULE} leçons, un support visuel qui résume le module (idées à retenir, schéma en liste ou tableau, compromis), un quiz, au moins un lab.
- Le support n'est pas une copie du texte : c'est ce qu'on veut retrouver en 2 minutes avant un entretien ou une réunion.

## 6. Une leçon

- 8 à 12 minutes de lecture hors code (environ 1 400 à 2 200 mots), un seul concept.
- Structure : pourquoi ce concept existe (un problème réel), le concept avec un exemple exécutable, un cas d'échec avec son diagnostic, « Pièges courants », « À retenir » en 3 points, « Sources » avec les liens et « vérifié le AAAA-MM-JJ ».
- Blocs de code avec un langage reconnu (typescript, python, bash, json, yaml, sql…), complets et exécutables, jamais de « ... » à la place du code qui compte.
- Au moins une ressource (add_resource) : la source primaire. La durée en secondes (set_lesson_flags).
- Une leçon vidéo porte sa transcription (texte seul : sans objet).

## 7. Quiz et examen

- Quiz : au moins ${MIN_QUIZ_QUESTIONS} questions par module, au moins une par leçon, toutes les leçons couvertes. Les mauvaises réponses sont des erreurs que de vraies personnes font, pas des absurdités. Varier la position de la bonne réponse et le type de question (cas pratique, lecture de code, choix d'une approche).
- Chaque question a une explication qui dit pourquoi la bonne réponse est bonne ET pourquoi les autres sont fausses.
- Examen final (si la formation est certifiante) : au moins ${MIN_EXAM_QUESTIONS_PER_MODULE} questions par module, des questions de synthèse qui croisent des modules, un seuil et une durée justifiés auprès de l'utilisateur. Il reste non publié.

## 8. Projet final

Une leçon intitulée « Projet final » : énoncé, livrables, critères de réussite en cases à cocher, jeu de données ou dépôt de départ (lien), solution commentée.

## 9. Ce que le MCP ne fait pas, et qu'un humain fait

Relire, publier, fixer le prix, ajouter la vidéo, réassigner la formation au formateur réel, publier l'examen. audit_course les liste dans « forHumans ».

## 10. Parcours

Un parcours assemble 2 à 30 formations de ce compte dans l'ordre à suivre (create_path, update_path), en brouillon seulement. Avant de l'écrire : dire à l'utilisateur pour qui il est, pourquoi cet ordre, ce qui est facultatif, et faire valider. Chaque formation doit exister et être complète (audit_course) ; la description dit à qui il s'adresse et ce qu'il permet de faire ; 3 à 8 objectifs de compétences visibles. Le parcours n'a pas de vignette et reste à réassigner : create_path renvoie « publishIssues » et « forHumans », à remettre à l'utilisateur.

## 11. Cohérence de l'ensemble

Chaque leçon peut être juste et l'ensemble faux. Avant de rendre la main, relis la formation entière avec cette liste :
- Prérequis et versions : le prérequis annoncé (version d'un outil, d'un langage) n'est jamais inférieur à ce qu'une commande, une option ou un exemple plus loin exige. Relève chaque version citée dans la formation et compare-la au prérequis.
- Données d'exemple : adresses, noms et identifiants d'exemple sont fictifs, sur un domaine réservé (example.org, example.com), et ne reprennent ni le nom de l'auteur, ni celui d'une personne réelle ou d'un apprenant.
- Renvois : « la leçon précédente », « le module 4 », « voir plus haut » désignent la bonne leçon, vérifiée après chaque ajout ou déplacement. En cas de doute, nomme la leçon plutôt que de la numéroter.
- Répétitions : une phrase, une explication ou un exemple n'apparaît pas deux fois dans la même leçon (un ajout après coup en laisse souvent un doublon). Relis la leçon en entier après chaque update_lesson.
- Messages et comportements cités : un message d'erreur, une sortie ou un comportement d'outil entre guillemets est celui de la version testée, sinon il est marqué « à vérifier ».
- Même vocabulaire d'une leçon à l'autre pour la même notion, et aucune notion utilisée avant d'être introduite.

## 12. Boucle de travail avec les outils

- Toujours dryRun: true avant une écriture longue ou risquée.
- lint_lesson avant add_lesson ou update_lesson, puis corriger les avertissements.
- Pour relire ou corriger une leçon déjà écrite : get_lesson (le texte tel qu'enregistré), puis replace_in_lesson (remplacements exacts, chacun une seule fois) plutôt que de renvoyer toute la leçon. get_module_quiz, get_module_support et get_final_exam lisent les évaluations et les supports.
- Après chaque module : audit_course. Un « complete: true » dit que rien ne manque sur le papier, pas que c'est bon.
- Ne jamais écrire un texte dont la source n'a pas été lue dans la session : demander à l'utilisateur de fournir ou valider la source.
`;

export const LAB_FORMAT = `# Format d'un lab FYGS

Il n'existe pas de modèle « lab » dans la plateforme : un lab est une leçon de contenu structuré. L'audit reconnaît un lab à ses sections.

## Structure imposée (Markdown)

${F}\`markdown
## Objectif
Une phrase : ce que l'apprenant aura produit ou mesuré à la fin (un résultat vérifiable).

## Prérequis
Versions exactes des outils, comptes à créer (et leur coût, 0 € si possible), temps estimé.

## Énoncé
1. Étape courte et vérifiable.
2. Chaque étape dit comment constater qu'elle a réussi (sortie attendue, test qui passe).

## Code de départ
${F}python
# code complet, exécutable, version des dépendances en commentaire
${F}

## Critères de réussite
- [ ] Critère observable et binaire
- [ ] Un autre critère

## Solution
<details>
<summary>Voir la solution</summary>

Solution commentée : pourquoi ce choix plutôt qu'un autre, erreurs fréquentes rencontrées.

</details>

## Pour aller plus loin
Une extension réaliste, avec un lien source.
${F}\`

## Règles

- Les sections Objectif, Énoncé, Critères de réussite et Solution sont obligatoires ; l'audit en exige au moins deux pour reconnaître un lab, puis les quatre.
- Un bloc de code de départ est obligatoire, dans un langage reconnu.
- Le code a été exécuté avant d'être écrit ; la version des dépendances est notée. Sinon : « non exécuté » en tête du lab.
- Aucune clé d'API réelle, même d'exemple : utiliser une valeur factice évidente (VOTRE_CLE_API).
- Le jeu de données ou le dépôt de départ est un lien (add_resource), pas un fichier.
- Limites assumées : pas de correction automatique, pas d'exécution dans le navigateur. Les critères de réussite sont donc vérifiables à la main, en moins de 5 minutes.
`;

export const CREATE_COURSE_PROMPT = (brief: string): string => `Tu vas créer une formation FYGS à partir de ce brief :

${brief}

Commence par lire la ressource ${AUTHORING_GUIDE_URI} et la ressource ${LAB_FORMAT_URI}, puis suis ce processus dans l'ordre. Tu t'arrêtes à chaque porte et tu attends la validation de l'utilisateur dans le chat.

Porte 1, cadrage : pose les questions qui manquent (public, prérequis, niveau, durée, certifiante ou non). Relie les compétences visées à des offres d'emploi ou des besoins réels, avec leurs sources.
Porte 2, sources : liste, module par module, les sources primaires que tu as réellement lues dans cette session, avec la date. Ne cite que ce que tu as lu. Dis ce que tu n'as pas pu vérifier.
Porte 3, plan : modules, leçons (un objectif mesurable chacune), labs, quiz, projet final, examen. N'écris RIEN avant que l'utilisateur ait validé ce plan.
Cours « Suivi gratuit » (niveau OPEN, réglé par un humain dans le builder avec le prix) : les leçons se suivent gratuitement, les quiz, l'examen et le certificat sont payants. Marque les labs et leurs solutions avec set_lesson_flags (paidOnly: true) ; les leçons de cours restent libres. audit_course le recommande.

Porte 4, écriture : create_course puis set_course_extras, puis un module à la fois (add_module, add_lesson, add_resource, set_lesson_flags, set_module_support, set_module_quiz). Utilise lint_lesson avant chaque leçon, corrige les avertissements. Après chaque module, appelle audit_course, corrige, et présente le résultat avant de passer au suivant.
Porte 5, code : exécute chaque code avant de l'écrire si tu as un environnement pour cela, note les versions. Sinon marque le bloc « non exécuté ».
Porte 6, clôture : set_final_exam si la formation est certifiante, couverture avec set_course_cover : demande à l'utilisateur une vraie image, ou génères-en une si ton client sait le faire, et envoie-la avec imageBase64 (elle est recadrée en 1280 x 720) ; sans image, le serveur ne dessine qu'une couverture provisoire très simple, que l'audit fait remplacer, étiquettes avec list_tags puis set_course_tags (create_tag ajoute celle qui manque, après avoir vérifié qu'aucune étiquette existante ne convient), description avec « À relire » et « Dernière vérification : AAAA-MM-JJ », audit_course final, puis la liste « forHumans » à remettre à l'utilisateur.

Interdits : formules creuses, chiffres ou versions sans source, promesse d'emploi ou de salaire, contenu générique. Tu n'as aucun outil pour publier, supprimer ou fixer un prix : ne propose pas de contourner cela.`;

export const REVIEW_COURSE_PROMPT = (courseId: string): string => `Relis la formation ${courseId} comme un relecteur technique exigeant, sans rien modifier tant que l'utilisateur n'a pas validé tes constats.

1. get_curriculum et audit_course : liste ce qui manque. Lis ensuite chaque leçon avec get_lesson, les quiz avec get_module_quiz, les supports avec get_module_support et l'examen avec get_final_exam : une relecture sans le texte n'en est pas une.
2. Pour chaque leçon : les affirmations techniques ont-elles une source datée ? Les versions et les commandes existent-elles vraiment ? Le code s'exécute-t-il ? Y a-t-il une phrase qui resterait vraie dans n'importe quelle formation ? Un cas d'échec réel ? Une position argumentée là où des approches s'opposent ?
3. Entre les leçons : doublons, ordre de difficulté, notions utilisées avant d'être introduites ; prérequis inférieurs aux versions exigées plus loin ; renvois (« leçon précédente », numéros de module) qui pointent la bonne cible ; adresses ou noms d'exemple réels ou repris de l'auteur ; phrases répétées dans une même leçon.
4. Les quiz : une question a-t-elle une bonne réponse discutable ? Une explication est-elle fausse ou creuse ?
5. Rends un rapport classé par gravité (faux, creux, manquant, à améliorer), avec pour chaque constat la leçon, la citation fautive et le correctif proposé. Ne corrige qu'après accord.

Distingue ce que tu as vérifié (source lue, code exécuté) de ce que tu juges seulement plausible.`;
