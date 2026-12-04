# Revue finale : « Git en pratique : un workflow moderne, fluide et limpide »

Relecture de la formation de test écrite via le MCP, sur staging (3 décembre 2026), avant l'activation en production.
Périmètre : 13 modules, 53 leçons (dont 12 labs et le projet final), 13 quiz (108 questions), l'examen (32 questions), les supports visuels.

## Statut (3 décembre 2026, fin de journée)

Appliqué sur staging avec `get_lesson` et `replace_in_lesson` : tout le § A (24 leçons), les lignes du § B (sauf 1.2, faux positif : l'adresse `git gc` était bien dans le Markdown), les points du § D marqués ci-dessous comme faits (12.2, 12.4, 3.3, grep des labs), le quiz du module 7 (Q8), du module 8 (Q6 réécrite) et du module 11 (Q1), et la diapo 5 du support du module 8. **§ C appliqué aussi** : examen réécrit (32 questions, la bonne réponse la plus longue dans 14 contre 27, positions 8/8/8/8, neuf questions proches des quiz reformulées, une question sur les objets et HEAD pour le module 1) et 78 questions de quiz rééquilibrées (bonne réponse nettement plus longue dans 3 questions contre 83 ; elle reste la plus longue dans 55 sur 108, contre 93). **Reste à faire** : le cosmétique restant du § D (empreintes `ls-remote`, continuité 7.2, 5.4, reflog 3.3, `cd` du lab 12.5). La formation est de nouveau au nom de Fernand Soualo.

## Verdict

Le fond est solide : les sorties de commandes sont réelles, les sources sont citées et exactes, les références externes vérifiées tiennent. **Une erreur de fond doit être corrigée avant publication** (§ A1). Une dizaine d'autres points sont des erreurs factuelles ou des incohérences qui se corrigent en une ligne. Les évaluations (quiz et examen) ont un biais de construction à traiter (§ C).

## Méthode

- Lecture intégrale du texte rendu des 53 leçons, des solutions des labs, des 108 questions de quiz (avec bonnes réponses et explications) et des 32 questions d'examen. L'examen a été passé en aperçu auteur (rien n'est enregistré) : 32/32, donc aucune clé manifestement fausse.
- Vérification par calcul : les empreintes des modules 1 et 2 (blob, tree) sont exactes.
- Vérification par expérience avec Git 2.56.1 (Windows) : `rerere`, `.gitignore`, `--amend --no-edit`, `git clean`, le one-liner de nettoyage de branches, le message de push avec suivi `upstream`, `cherry-pick` et `--contains`.
- Vérification aux sources : les 104 liens répondent (HTTP 200) ; la doc GitHub citée (rebase and merge, verrouillage des workflows) est fidèle ; `actions/checkout` 7.0.1 (publié le 2026-07-20), Git 2.56.1, git-filter-repo 2.47.0 et Git LFS 3.8.1 existent.

## A. Erreurs factuelles (à corriger avant publication)

### A1. `git branch --contains` ne prouve pas un report par cherry-pick (grave)

**Où** : leçon 8.2 (quatre endroits), quiz du module 8 (question 6), support du module 8 (diapo 5).
**Constat** : après `git cherry-pick -x`, la copie sur `main` a une autre empreinte. `git branch --contains <empreinte-d'origine>` ne liste donc **que** `release/1.0`, jamais `main`, même quand le report a été fait (testé). Le cours dit l'inverse : « la liste ne contient pas main : la correction n'y a jamais été reportée » et le quiz donne « main doit figurer dans la liste » comme bonne réponse (son explication se contredit d'ailleurs).
**Correctif** :
- Leçon 8.2, paragraphe sous le graphe : remplacer « Pour vérifier qu'un correctif est bien présent là où on l'attend, `git branch --contains 34f6938` liste les branches qui le contiennent (ici release/1.0) et `git tag --contains` les tags (v1.0.1). » par : « Attention : `git branch --contains 34f6938` ne liste que les branches qui contiennent l'original (ici `release/1.0`), jamais `main`, puisque le cherry-pick a créé une copie avec une autre empreinte. Pour vérifier un report, compare par contenu : `git cherry -v main release/1.0` précède chaque commit de `release/1.0` d'un « - » s'il a un équivalent sur `main` (reporté) ou d'un « + » sinon (oublié). Grâce à `-x`, `git log main --grep="cherry picked from commit 34f6938"` retrouve aussi la copie. `git tag --contains 34f6938` liste les tags (v1.0.1). »
- Leçon 8.2, « Un cas d'échec » : remplacer « Le diagnostic prend une minute avec `git branch --contains <empreinte-du-correctif>` : la liste ne contient pas main. La correction n'y a jamais été reportée. » par « Le diagnostic prend une minute avec `git cherry -v main release/1.0` : le commit du correctif apparaît avec un « + », donc `main` n'en a aucun équivalent. (`git branch --contains` ne convient pas ici : même après un cherry-pick réussi, il ne listerait pas `main`.) »
- Leçon 8.2, « Pièges courants » et « À retenir » : remplacer « Vérifie avec `git branch --contains` » par « Vérifie avec `git cherry -v main release/1.0` (« + » = pas reporté) ».
- Lab 8.4 : ajouter à l'étape 7 et au critère de réussite « `git cherry -v main release/1.0` affiche le commit précédé d'un « - » » ; le contrôle `--contains` existant reste juste (il liste `release/1.0` et `v1.0.1`).
- Quiz du module 8, question 6 : « Tu as reporté un correctif de `release/1.0` sur `main` avec `git cherry-pick -x`. Quelle commande vérifie que `main` en a bien un équivalent ? » Bonne réponse : « `git cherry -v main release/1.0` : un « - » devant le commit signale qu'il a un équivalent sur `main` ». Distracteurs : « `git branch --contains <empreinte-d'origine>` : `main` doit figurer dans la liste » (faux : la copie a une autre empreinte), « `git status` », « `git stash list` ». Explication : « Le cherry-pick crée une copie avec une autre empreinte : `--contains` ne la voit pas. `git cherry` compare le contenu des changements (patch-id), et `-x` permet aussi de chercher la mention de provenance avec `git log --grep`. »
- Support du module 8, diapo 5 : remplacer `git branch --contains <empreinte>` par `git cherry -v main release/1.0   # « + » = pas encore reporté`.

### A2. Leçon 4.3 (rerere) : l'extrait ne peut pas s'exécuter, et la ligne « Recorded resolution » est mal placée

**Constat** (testé) : `git merge feat`, résolution de `f.txt`, `git add f.txt`, `git commit -m "merge 1"` échoue avec « Committing is not possible because you have unmerged files », car le conflit modification/suppression sur `old.txt` n'est pas résolu. Par ailleurs `Recorded resolution for 'f.txt'.` s'affiche **au commit**, pas « dès le moment où tu indexes ».
**Correctif** : ajouter `git rm old.txt` avant `git commit -m "merge 1"` ; remplacer « Dès le moment où tu indexes, Git affiche une ligne qui confirme l'enregistrement : » par « Au moment du commit, Git affiche une ligne qui confirme l'enregistrement : ».

### A3. Leçon 7.3 : le message de Git cite le mauvais remote

**Constat** (testé) : avec une branche qui suit `upstream/main`, Git suggère `git push upstream HEAD:main` puis `git push upstream HEAD`. Le cours montre `git push origin HEAD:main`, ce qui, recopié, écrirait dans `main` du fork.
**Correctif** : remplacer la sortie par « … To push to the upstream branch on the remote, use `git push upstream HEAD:main` ; To push to the branch of the same name on the remote, use `git push upstream HEAD` », et ajouter « Ne recopie pas ces suggestions : elles visent le projet d'origine, où tu n'as pas les droits (et tu ne veux pas y écrire). La correction est `git push -u origin f3`. »

### A4. Prérequis de version trop bas

**Constat** : les labs 1.4, 2.5, 3.4, 10.4 et 11.4 annoncent « Git 2.23 ou plus récent » alors que leur code de départ utilise `git init -b main` (Git 2.28). La leçon 1.1 présente `init.defaultBranch` (2.28) et affirme « tout ce qui est présenté fonctionne depuis Git 2.23 ».
**Correctif** : « Git 2.28 ou plus récent » dans ces cinq labs ; leçon 1.1 : « fonctionne depuis Git 2.28 (2.23 a introduit `git switch` et `git restore`, 2.28 `git init -b` et `init.defaultBranch`) ». Les autres prérequis (2.34, 2.35) sont cohérents.

### A5. Hook non exécutable : « ignoré sans aucun message » est inexact

**Constat** : Git affiche un conseil (`advice.ignoredHook` : « Shown when a hook is ignored because the hook is not set as executable », documentation `git config`). Il est facile à manquer, et sous Windows il n'y a pas de bit d'exécution. Non reproduit en local (poste Windows), source documentaire.
**Où** : leçon 11.1 (corps et pièges), lab 11.4 (pièges), quiz du module 11 (question 1, explication).
**Correctif** : « Un fichier de hook non exécutable est ignoré : Git n'affiche qu'un simple conseil (« hint: The '.git/hooks/pre-commit' hook was ignored because it's not set as executable »), facile à manquer. »

### A6. Leçon 5.1 : deux inexactitudes

- Piège « Sans indexation, `--amend --no-edit` ne change que la date et le message » : faux (testé). Le message est conservé, seule la date du committer change. Correctif : « ne change que la date du commit (le message et le contenu restent ceux d'avant) ».
- « Il reste atteignable de trois façons : par son empreinte (…reflog), par ORIG_HEAD…, et par le journal de HEAD » : l'empreinte lue dans le reflog et le journal de HEAD sont la même voie, et `--amend` ne pose pas `ORIG_HEAD` (testé : absent avant et après un `--amend`, présent après un `reset`). Correctif : « Il reste atteignable par le reflog (`HEAD@{1}`, l'empreinte s'y relit). `ORIG_HEAD`, lui, ne sert que pour merge, rebase et reset. »

### A7. Leçon 2.3 : deux affirmations à corriger

- Après avoir créé `.gitignore`, `git status -s` affiche aussi `?? .gitignore` (testé) ; le cours montre seulement `?? important.log` et dit « seul ce fichier reste visible ». Correctif : ajouter la ligne `?? .gitignore` à la sortie et préciser « (`.gitignore` lui-même apparaît tant qu'il n'est pas commité) ».
- « N'exécute jamais `git clean` sans `-n` d'abord : sans lui, la commande supprime vraiment les fichiers (avec `-f`) » : sans `-n` ni `-f`, Git refuse (« clean.requireForce is true and -f not given », testé). Correctif : « sans `-n`, avec `-f`, la commande supprime vraiment les fichiers ».

### A8. Leçon 2.4 : le format des messages

- « Première ligne : 50 à 72 caractères » se lit comme un minimum. Correctif : « idéalement 50 caractères, 72 au maximum ».
- « Le format qui fait consensus (popularisé par la documentation de Git elle-même et la convention de nombreux projets) » : le format `type(portée): …` vient de la spécification Conventional Commits, pas de la documentation de Git (qui recommande un titre court à l'impératif). Correctif : « Le format le plus répandu est celui de la spécification Conventional Commits ; la documentation de Git recommande, elle, un titre court à l'impératif. »

### A9. Leçon 2.2 : auteur « Ibrahim » avec l'adresse d'Awa

La sortie de `git log` montre `Author: Ibrahim <awa@example.org>`. Correctif : `Ibrahim <ibrahim@example.org>`. Le `git shortlog -sn` (« 3 Awa / 1 Ibrahim ») reste cohérent.

### A10. Leçon 3.3 : le one-liner de nettoyage

`git branch --merged main | grep -v '\*' | grep -v 'main$' | xargs git branch -d` laisse à tort toute branche dont le nom finit par « main » (testé avec `feat/domain`) et ignore le marqueur `+` des branches extraites dans un worktree. Correctif : `git branch --merged main | grep -vE '^[*+]|^ *main$' | xargs git branch -d`. Dans le texte, « avant le premier `xargs` » devient « avant `xargs` » (il n'y en a qu'un).

### A11. Lab 10.4 : « quatorze commits »

La solution parle de « quatorze commits » ; le dépôt de départ en compte dix (1 + 5 + 1 refactor + 3). Correctif : « dix commits ».

### A12. Quiz du module 7, question 8 : `git pull --force` existe

L'explication dit « `pull --force` n'existe pas sous cette forme ». `git pull --force` existe (il force le fetch). Correctif : « `git pull --force` ne fait pas ce qu'on croit : il force seulement la mise à jour des branches de suivi pendant le fetch, il ne rapproche pas ta `main` d'`upstream/main`. »

## B. Incohérences internes et renvois

| Où | Constat | Correctif |
|---|---|---|
| 3.2 | La phrase sur `git log --merges` (« journal des fonctionnalités intégrées ») apparaît deux fois (« Lire un historique avec fusions » et « Écrire un message de fusion utile ») | Supprimer la reprise dans le second paragraphe |
| 3.2 | Le même commit a deux empreintes entre le cas 1 (`8d06c4b`) et le cas 2 (`8210892`) sans le dire | Ajouter « (dépôt de démonstration distinct : les empreintes diffèrent) » |
| 4.3 | « un fichier par élément chargés automatiquement » (accord) | « des fichiers, un par élément, chargés automatiquement » |
| 5.3 | « Tu n'as édité aucune liste » : avec `-i` l'éditeur s'ouvre tout de même | Ajouter « (l'éditeur s'ouvre avec la liste déjà triée : enregistre-la) » ou utiliser `GIT_SEQUENCE_EDITOR=true` comme en 9.2 |
| 6.1 | « le modèle de la leçon 1 » : c'est la leçon 1 du module 6 | « le modèle du module 1 » |
| 7.3 | Domaine `exemple.org` (orthographe française, pas un domaine réservé) | `example.org` |
| 8.1 | « Les deux leçons suivantes appliquent ces critères aux modèles » : seule la 8.2 le fait | « La leçon suivante » |
| 8.1 | « le modèle de fork de la leçon précédente » : la leçon précédente est le lab 7.4 | « le modèle de fork du module 7 » |
| 9.3 | « un historique qui mélange commits de fusion, squash et rebase est le plus pénible à lire (module 8) » | « (module 3) » |
| 12.4 | `git merge-base (module 3)` : introduit en 4.1 | « (module 4) » |

## C. Qualité pédagogique des évaluations

1. **Biais de longueur.** La bonne réponse est la plus longue dans 93 questions de quiz sur 108 (86 %) et dans 27 questions d'examen sur 32 (84 %). Un apprenant peut deviner sans connaître le sujet. Correctif : rééquilibrer les distracteurs (même longueur, même niveau de détail, au moins un distracteur long et plausible par question).
2. **Examen trop proche des quiz.** Neuf questions d'examen reprennent une question de quiz presque mot pour mot (Q20 bisect/125, Q22 job ignoré, Q28 revert : ratio ≥ 0,9 ; Q21, Q7, Q26, Q2, Q27, Q8 : 0,6 à 0,8). Comme le quiz révèle les bonnes réponses, l'examen certifiant se prépare par mémorisation. Correctif : reformuler ces neuf questions dans un autre contexte (autre fichier, autre scénario, même règle).
3. **Couverture annoncée.** L'examen annonce « au moins 2 questions par module » ; le module 1 n'en a qu'une (la Q2, sur `--amend`, relève du module 5). Correctif : ajouter une question sur les trois objets (blob, tree, commit) ou sur HEAD/refs.
4. Points positifs : la position de la bonne réponse est équilibrée (A 27, B 28, C 27, D 26 sur les quiz), les explications sont précises, et la clé de l'examen est cohérente (32/32 en réponse d'expert).

## D. Cosmétique (facultatif)

- 7.1 et 8.3 : `git ls-remote` affiche des empreintes de 40 caractères ; le cours en montre 8 sans le signaler.
- 7.2 : le `fetch` annonce `0dc1e24`, puis le graphe contient `ee1879d feat: z (bob)` sans explication (un second push de Bob entre les deux).
- 5.4 : `+ a80d34b...aec2229` : `a80d34b` est l'empreinte avant l'`--amend` de l'étape 5, pas celle du distant après le premier push.
- 3.3 : l'extrait de reflog saute `@{3}` et contient un `moving from main to main`.
- Labs 11.4 et 13.3 : `grep -qx '.env'` (le point est un joker) ; utiliser `grep -qxF .env`, comme le `'^\.env$'` de la leçon 11.1.
- 12.2 : « on estime que le secret a été vu en quelques minutes » n'est pas sourcé : « peut être copié en quelques minutes ».
- 12.5, solution, étape 4 : `cd ../monorepo` puis `cd ..` est redondant.

## E. Vérifié et conforme

- Empreintes des modules 1 et 2 recalculées : exactes (`1cd909e…`, `0df425e…`, `9db2754…`, `3110c4b`, `8ba3a16`).
- 104 liens : tous répondent. Les sources citées sont fidèles quand elles ont été relues (GitHub « rebase and merge », verrouillage des workflows, règles de protection de branche, Google « Small CLs »).
- Messages d'erreur et sorties testés : `fatal: Not possible to fast-forward`, `would be overwritten`, rejets de push, `cannot switch branch while merging`, `Resolved … using previous resolution`, `git stash` et `git worktree`.
- Versions : Git 2.56.1, `actions/checkout` 7.0.1, git-filter-repo 2.47.0, Git LFS 3.8.1 existent.
- Les corrections de cohérence relevées par la session précédente (prérequis 2.34/2.35 par lab, « leçon précédente » en 8.1 devenue module 7) sont en place, sauf les points ci-dessus.

## F. Limites de cette revue

- Les commandes de tous les labs n'ont pas été rejouées : seules celles qui prêtaient à doute l'ont été (§ A).
- OpenSSH 10.6 (leçon 12.1) n'a pas été vérifié.
- Les supports visuels ont été balayés (extraction du texte des 84 diapos, recherche des points relevés ailleurs) et non relus intégralement : seule l'erreur du support du module 8 en est ressortie.
- Le message de conseil des hooks non exécutables (§ A5) vient de la documentation, pas d'un essai (poste Windows).
