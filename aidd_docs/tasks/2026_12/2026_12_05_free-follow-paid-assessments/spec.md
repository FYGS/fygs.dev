# Suivi gratuit, évaluations payantes

## Target

Un cours peut être suivi gratuitement par tout apprenant inscrit, tandis que ses quiz, ses labs, son examen final et son certificat ne s'ouvrent qu'à celui qui a payé (achat du cours ou abonnement actif).

## Hard constraints

- Un apprenant inscrit sans droit payant lit toutes les leçons de cours et voit sa progression de lecture enregistrée.
- Sans droit payant, il ne peut ni répondre aux quiz, ni accéder aux labs, ni passer l'examen final, ni obtenir de certificat. Le refus est côté serveur, pas seulement masqué à l'écran.
- Les réponses, corrections et solutions des contenus payants ne sont jamais envoyées à un apprenant sans droit payant.
- Un apprenant sans droit payant voit clairement ce qui est payant, pourquoi, et comment le débloquer.
- Le droit payant existant garde son sens : un achat, un abonnement actif ou un accès accordé ouvrent tout ; un remboursement ou une contestation bancaire referment les contenus payants mais laissent la lecture gratuite.
- Les cours déjà gratuits ou premium se comportent exactement comme avant.
- Le niveau d'accès d'un cours se choisit dans le builder ; le serveur MCP d'écriture ne fixe ni niveau ni prix et marque seulement les leçons payantes.
- Le certificat n'est jamais délivré sans droit payant, même si l'apprenant a lu toutes les leçons.

## Non-goals

- Pas de changement de prix, de moyens de paiement ni de remboursement.
- Pas de nouveau type de contenu ni de modification du contenu des cours existants.
- Pas de période d'essai des contenus payants.
- Pas de migration des cours existants vers le nouveau niveau.

## Done-when

- Un cours au nouveau niveau, ouvert par un apprenant inscrit sans achat, laisse lire toutes ses leçons, avec progression, et refuse quiz, labs, examen et certificat avec un message expliquant l'offre.
- Le même apprenant, après achat ou avec un abonnement actif, accède à tout et peut obtenir le certificat.
- Après remboursement ou contestation, il garde la lecture et perd les contenus payants.
- La page publique du cours, le catalogue et le tableau de bord indiquent le niveau d'accès sans ambiguïté.
- Un administrateur peut mettre un cours dans ce niveau, et le serveur MCP peut marquer ses leçons payantes ; l'audit de cours recommande de marquer les labs.
- Les cours gratuits et premium existants ne changent pas de comportement.

## Open Questions

None. Résolues : un lab est une leçon marquée payante par l'auteur ; le certificat de parcours suit la règle de chaque cours ; les résultats de quiz passés sont conservés ; le prix n'est pas requis pour suivre, il l'est pour publier et acheter, comme pour un cours premium.

## Stakeholders

- Decider: propriétaire de la plateforme
- Owner: propriétaire de la plateforme
- Consumer: apprenants, formateurs, serveur MCP d'écriture

## Context

Aujourd'hui un cours est soit gratuit pour tous, soit premium : tout est fermé sans droit payant, hors leçons d'aperçu. Besoin issu des formations Frontend, Backend et Fullstack (plan `docs/research/plan-formations-FE-BE-FS.md`, section 6).
