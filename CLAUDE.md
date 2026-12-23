# Forge IA — consignes permanentes

## La règle qui commande les autres

**Toujours choisir la meilleure solution sur le long terme.** Jamais le
contournement qui fait passer la mesure du jour. Devant deux chemins, prendre
celui qui tiendra dans six mois et devant un jury — même s'il coûte une heure
de plus aujourd'hui. Un raccourci qui fonctionne est une dette qui ment plus
tard : les quatre validations blanches de décembre 2026 venaient toutes d'un
détail recopié au lieu d'être dérivé.

Conséquences pratiques, apprises à chaque fois dans la douleur :

- Un nombre doit être **produit** par quelque chose qui peut échouer dessus,
  jamais recopié à la main. Total des bancs, noms de services, numéros CWE,
  noms de modèles : à chaque fois que l'un a été transcrit, il a fini par
  mentir.
- Un garde-fou doit pouvoir **échouer** et on doit l'avoir vu échouer. Une
  mesure incapable d'échec a cessé de mesurer.
- Préférer la dérivation à la duplication : la liste des services vient du
  compose, la liste des variables vient du registre, le total vient des
  rapports.

## Le projet

Pipeline n8n d'environ 22 agents (n8n 1.123.77) qui produit des applications
Node.js / Express / SQLite sécurisées à partir de cahiers des charges. Support
d'un mémoire de master en sécurité informatique (IFRI/UAC).

**La thèse que les mesures soutiennent** : dans la génération de code assistée
par IA, les propriétés de sécurité viennent de la partie déterministe ; la
contribution du modèle doit être bornée, vérifiée et déclarée.

**Le modèle n'écrit de code nulle part.** Il propose des données dans un
vocabulaire fermé — des types de champs au Backend, des directives d'interface
au Frontend — qu'un nœud de vérification contrôle et que les gabarits
appliquent. Depuis le 23 décembre 2026, c'est vrai sans exception, et
l'invariant I3 du banc de l'adversaire le mesure : une charge hostile glissée
par le modèle n'atteint jamais les fichiers livrés.

## Intentions permanentes

- **Les spécifications vivent dans le Drive, jamais dans le dépôt.**
- **Ne jamais adapter une spécification pour plaire au pipeline.** Chaque
  échec est un défaut de Forge à corriger sans régression.
- **Tous les agents doivent être réellement fonctionnels.** Un agent qui
  simule n'a pas sa place dans un mémoire de sécurité.
- Consigner l'avancement dans le document de suivi du Drive.
- Travailler en expert senior, avec la finalité en tête : la soutenance.

## Règles d'ingénierie (R1–R14), les plus coûteuses d'abord

- **R5** — Un échec se dit. La passerelle, les agents et les bancs ne
  fabriquent jamais de réponse : ils rendent l'erreur, se déclarent dégradés,
  et nomment la cause. Un repli muet est un mensonge par omission.
- **R10** — Ce qui n'est pas exécuté n'est pas prouvé. Trois niveaux de
  verdict : `prouve_par_execution`, `controle_par_analyse`, `a_retravailler`.
- **R12** — Un défaut qui passe tous les bancs est en amont de tous les bancs.
  Le banc doit recevoir son entrée **par le chemin de la production**.
- **R13** — Une référence qu'on n'a pas appelée n'est pas une référence
  vérifiée.
- **R14** — Ce qu'une itération ajoute, elle le déclare pour la suivante.

## Contraintes de sécurité, sans exception

- Développer, committer et pousser **uniquement** sur la branche
  `claude/forge-ia-system-twbfql`. Portée du dépôt : `blvckx-chk/n8n-project`.
- **Ne jamais écrire ni committer une clé.** Les clés vivent dans `$env` de
  n8n et dans `.env.vps` (ignoré par git), et seulement sur le conteneur qui
  en a besoin.
- Ne pas pousser de balises git. Ne pas désactiver TLS ni retirer
  `HTTPS_PROXY`.
- Ne jamais demander à l'utilisateur de coller une clé dans la conversation.

## Les bancs

Treize bancs, agrégés par `deploy/vps/bench/revue.js`, **qui calcule le
total** :

```
bench.js  apps.js  socle.js  orchestrateur.js  front.js  chaine.js
llm.js    couverture.js  sources.js  cycle.js  orchestrateur-reel.js
images.js  generation.js  adversaire.js
```

Les entrées d'épreuve des agents vivent dans `bench/agents-fixtures.js`,
partagé par `bench.js` et `adversaire.js` : une seule source, pas deux vérités.

`adversaire.js` confronte chaque agent qui appelle un modèle — liste **dérivée**
des workflows — à huit comportements hostiles. Un agent qui gagne un chemin LLM
y entre sans qu'on y pense ; s'il n'a pas d'entrée qui atteint son modèle, le
banc échoue. Toute règle dupliquée par nécessité entre workflows (n8n n'importe
pas de module) doit être vérifiée **identique** par un banc : c'est le cas de
`FORGE_IDENT`, la règle des identifiants.

Deux conventions communes à tous les agents :
- **`degraded: true` au premier niveau** pour dire « je me suis dégradé » —
  pas un dialecte par agent ;
- **PASS veut dire « tout ce qui a été demandé a été fait »** : un résultat
  dégradé rend WARN, transmis au pipeline si le livrable est sain.

Un total ne vaut que ce que valent ses entrées : `chaine.js` exige
`FORGE_SPECS_DIR` pointant les quatorze PDF du Drive, `sources.js` exige
`FORGE_SOURCES_RESEAU=1` pour ses contrôles réseau. La revue imprime la nature
du corpus à côté du chiffre.

## Messages de commit

Finir par les deux lignes d'attribution fournies par la session. Ne jamais
faire figurer un identifiant de modèle dans un commit, une PR ou un artefact
poussé.
