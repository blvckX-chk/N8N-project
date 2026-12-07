# Règles d'ingénierie — Forge IA

Ce document porte la **doctrine** : ce qui ne change pas quand les versions changent. Toute
nouvelle capacité, tout nouvel agent, toute nouvelle pile cible s'y conforme. Chaque règle vient
d'un défaut réel, daté, dont le coût a été payé une fois — l'intérêt du document est de ne pas
le payer deux fois.

Les trois autres documents du dépôt disent *où on en est* (`REVUE-AGENTS.md`), *comment on
l'exploite* (`RUNBOOK.md`) et *ce qui reste* (`FEUILLE-DE-ROUTE.md`). Celui-ci dit *comment on
travaille*.

---

## 1. Le principe central : le LLM comprend, le déterministe écrit

C'est le choix d'architecture dont tout le reste découle, et la raison pour laquelle les
applications générées sont reproductibles et auditables.

| Étape | LLM ? | Rôle |
|---|---|---|
| **Spec Normalizer** | Oui, + enrichissement déterministe | Lit un cahier des charges humain (prose, tableaux, ambiguïtés) et en extrait un modèle structuré. Irremplaçable : aucun analyseur déterministe ne comprend du texte libre |
| **Architect** | Oui, + repli déterministe | Dérive le modèle, les décisions (index, unicité, cardinalités, partage). Quand la spécification est déjà structurée, le chemin déterministe fait le travail |
| **Amélioration** | Oui | Interprète une demande libre (« ajoute une ressource avis avec note ») en intention structurée |
| **Documentation, QA, Code Review** | Oui | Rédaction et avis — jamais autorité sur un verdict de sécurité |
| **Backend, Frontend (le code)** | **Non** | `server.js`, `schema.sql`, l'authentification, les rôles, l'interface : **générateurs déterministes vérifiés** |
| **Sécurité (SAST, SCA, Secrets, DAST)** | **Non** | Scanners déterministes + Semgrep + OSV + requêtes réelles |
| **Compacteur, linter, différentiel** | **Non** | Code |

> Forge place le LLM en **front de compréhension** du besoin humain — là où il est irremplaçable —
> et confie la génération du code et la sécurité à des générateurs déterministes vérifiés.

Conséquence pratique : **un LLM ne peut jamais relever un score de sécurité ni lever un blocage.**
Un avis de LLM sur du code déjà passé aux scanners devient un avertissement visible, jamais un
échec. Et en mode amélioration, le `server.js` réécrit par le LLM n'est accepté que s'il ne
contient aucun motif SAST critique ; sinon on reprend la version déterministe.

---

## 2. Les règles n8n (R1 à R7)

Sorties de la traque du bug « domaine jamais généré » (novembre 2026), établies par capture des
octets réellement envoyés. **Non négociables pour tout nœud futur.**

| # | Règle | Pourquoi |
|---|---|---|
| **R1** | Corps d'un `httpRequest` = **l'objet**, jamais `JSON.stringify(...)` | n8n sérialise déjà ; une chaîne pré-sérialisée est ré-encodée |
| **R2** | Dans un champ **body** : **uniquement `$json`**. Toute référence `$('Nœud')` se construit dans un nœud Code « Body — X » juste avant l'appel | `$('Nœud').first()` ne se résout pas dans un body : 0 octet part, prouvé par capture. Appels d'agents : `={{ JSON.stringify($json) }}` ; appels LLM et services : `={{ $json }}` |
| **R3** | Un nœud de validation doit **préserver** les champs du pipeline, listés explicitement | Deux validateurs jetaient `structured_context` / `stores` : le domaine mourait en silence |
| **R4** | L'appel d'un agent envoie **l'objet complet** du nœud « Build X Payload » | Les corps qui reconstruisaient un payload minimal jetaient le travail du nœud Build |
| **R5** | **Jamais de repli qui ment.** Une analyse qui n'a pas pu tourner n'est jamais un succès | Un échec produit `WARN`/`ERROR` + `errors[]`, et le Go/No-Go le traite comme non concluant. C'est la règle la plus importante du projet |
| **R6** | Chaque agent émet `_version` ; le `name` du workflow porte la même version | On doit voir, dans la liste n8n **et** dans les sorties, quelle version a tourné |
| **R7** | Un `Switch` a toujours une sortie de repli, choisie par **sévérité**, jamais « la dernière règle » | Dans Runtime Feedback, la dernière règle était `monitor` (PASS) : une ERREUR sortait par un webhook « PASS » |

---

## 3. Les règles de preuve (R8 à R14)

Établies du 4 au 6 décembre 2026, en rendant les agents réellement fonctionnels.

| # | Règle | D'où elle vient |
|---|---|---|
| **R8** | **Un banc qui avantage le produit ne mesure rien.** Le banc doit reproduire les conditions de production, y compris ses contraintes | Le banc partageait un objet d'entrée entre Backend et Frontend ; le Backend l'enrichissait au passage. En production ce sont deux requêtes HTTP distinctes. Le banc cachait ainsi que l'interface ne couvrait qu'une ressource sur sept |
| **R9** | **Ce qu'un générateur impose, il le déclare.** Une contrainte appliquée d'un côté et ignorée de l'autre est un défaut, même si chaque côté est correct isolément | Le serveur validait `type_piece ∈ cni / passeport / carte_consulaire` ; l'interface offrait un champ libre. L'utilisateur recevait un 400 pour une valeur que rien à l'écran n'interdisait |
| **R10** | **Un artefact livré doit être éprouvé dans les conditions de son usage.** Un fichier valide n'est pas un fichier qui marche | La page de connexion était syntaxiquement parfaite et le serveur démarrait. Seul un navigateur applique une politique de sécurité du contenu — et elle refusait tout le script de la page |
| **R11** | **Une déduction se dit.** Ce que le générateur a choisi faute d'information est nommé dans sa sortie | `routes_by_convention`, `shared_reason`, `proof_level`, `unmeasured`, `inconclusive`. Sans cela, un contrôle dynamique ne distingue pas un choix d'architecture d'une faille |
| **R12** | **Un défaut qui franchit tous les bancs est en amont de tous les bancs.** Quand chaque étape se dit correcte et que le résultat est faux, le fautif est dans ce que toutes les étapes reçoivent en commun — et le banc doit recevoir son entrée par le même chemin que la production | Deux cahiers des charges professionnels traversaient les 320 vérifications avec zéro acteur et zéro règle. Aucun agent n'était en cause : `pdf-parse` collait les cellules des tableaux faute de séparateur, et les onze lecteurs lisaient fidèlement un texte déjà détruit. La correction tient en un module d'extraction partagé par le service et les bancs |
| **R13** | **Une référence qu'on n'a pas appelée n'est pas une référence vérifiée.** Toute donnée empruntée à une autorité extérieure — URL, identifiant de taxonomie, statut — est relevée à la source, datée, et contrôlée par un banc ; jamais écrite de mémoire | En écrivant le banc des sources, j'ai d'abord posé la liste des CWE interdits **de mémoire** : deux cent cinquante numéros, dans le banc même qui devait empêcher de livrer une donnée inventée. Remplacée par un relevé daté de l'API de MITRE (`bench/cwe-mappage.json`). Il a révélé que CWE-613, qu'on prendrait spontanément pour « jeton sans expiration », est **interdit** depuis sa dépréciation |
| **R14** | **Ce qu'une itération ajoute, elle le déclare pour la suivante.** Un pipeline qui relit sa propre sortie n'a d'autre connaissance que ce que cette sortie déclare : un incrément muet rend l'itération suivante aveugle, et elle refait ce qui existe déjà | Une amélioration déposait `modules/010_litiges.routes.js` et sa migration. Trois conséquences, toutes trouvées par `bench/cycle.js` : rien ne chargeait le module (la ressource répondait 404 pendant que les tests passaient et que la version montait) ; l'application ne déclarait la ressource nulle part, donc l'analyseur du second tour la croyait absente et l'aurait réécrite ; et elle s'annonçait encore en 1.0.0. Le module déclare maintenant sa ressource, le socle la fusionne, l'analyseur lit les modules, et la version suit le paquet |

---

## 4. La sémantique métier, déduite du modèle — jamais du LLM

Ces règles s'appliquent automatiquement à partir de la forme du modèle de données. Elles sont ce
qui sépare « un CRUD par utilisateur » d'une vraie application métier.

| Règle | Déclencheur | Effet |
|---|---|---|
| **Catalogue partagé** | Ressource racine référencée par une autre, sans donnée nominative | Lecture par tous, écriture par l'auteur (`created_by`) — **décidée par l'Architect** et déclarée dans `architecture.md` |
| **Acteur** | `<personne>_id` sans table dédiée (voyageur, expéditeur, auteur…) | Valeur = utilisateur connecté, ignorée dans le corps, immuable |
| **Personne héritée** | Même rôle que l'acteur du parent | Recopiée depuis le propriétaire du parent |
| **Statut protégé** | Statut lié à un tiers, ou sensible (KYC, transaction, paiement, litige) | Valeur initiale imposée ; changement par le tiers ou l'administrateur via `PATCH /<r>/:id/<statut>` ; 403 sinon |
| **Visibilité** | Enfant d'un parent partagé | Visible par son auteur et par le propriétaire du parent (chaîne ≤ 2) |
| **Capacité** | Un champ quantité ↔ un champ capacité du parent | 409 si dépassement du restant |
| **Notes** | `note` / `rating` d'une ressource d'avis | Bornée 1..5 (+ `CHECK` SQL) ; pas d'auto-évaluation |
| **Unicité** | Règle de la spécification citant « unique », « un seul », « jamais deux » **à proximité du champ**, hors champ de mesure | `CREATE UNIQUE INDEX` — la contrainte est dans la base, donc deux écritures simultanées ne la contournent pas. Violation → **409**, jamais 500 |
| **Seuil réglementaire** | Règle citant un montant et un déclenchement | Condition SQL — **un champ de statut ne conditionne jamais un seuil** : « les transactions ≥ 15 M sont déclarées » décrit une conséquence, pas un filtre |

---

## 5. Contrat inter-agents : la méthode avant un import groupé

Avant d'importer plusieurs agents modifiés, on vérifie **ce qui change × qui le consomme**. La
méthode, en quatre contrôles :

1. **Les chemins de webhook sont-ils inchangés ?** Sinon l'Orchestrateur ne retrouve plus l'agent.
2. **La forme des sorties modifiées est-elle préservée** pour chaque consommateur en aval ?
   Lister les consommateurs nommément, pas « les agents suivants ».
3. **Les agents non modifiés le restent-ils vraiment ?** Un agent qui propage un enrichissement
   sans le lire (`Object.assign`) n'a pas besoin de changer — et ne doit pas changer.
4. **Les six bancs passent-ils ?** Un import se fait après `revue.js`, jamais avant.

---

## 6. Avant tout import : les neuf bancs

| Banc | Ce qu'il prouve | Niveau de preuve |
|---|---|---|
| `bench.js` | Chaque agent répond comme il répondra dans n8n, sur entrée réelle, vide et illisible | Comportement |
| `apps.js` | Les applications générées se compilent et passent **leurs propres tests** | Exécution |
| `socle.js` | Le socle d'épreuve : instances réelles, tests réels, démontage garanti par trois filets | Exécution |
| `orchestrateur.js` | Le câblage des 102 nœuds : réponse toujours rendue, aucun Merge affamé, barrière de sûreté | Câblage (agents simulés) |
| `front.js` | L'interface, **ouverte dans Chromium** : inscription, ressources, création, documentation, déconnexion | Exécution dans les conditions d'usage |
| `chaine.js` | La chaîne complète sur de **vrais cahiers des charges** (hors dépôt, dans le Drive) | Exécution de bout en bout |

`revue.js` agrège les six et **sort en erreur** s'il reste un échec — ou si le banc d'interface
n'a pas pu lancer de navigateur. Un compte rendu d'interface sans navigateur ne vaut rien.

**Le verdict à trois niveaux** qui en découle, rendu par le Go/No-Go :
`prouve_par_execution` > `controle_par_analyse` > `a_retravailler`. On ne dit jamais « validé »
quand on veut dire « rien n'a contredit ».

---

## 7. Étendre Forge : autre pile, autre cible, mobile

La finalité est un système qui produit **tout type d'application**, mobile comprise. La doctrine
ci-dessus est la condition d'entrée, pas un obstacle : elle dit exactement ce qu'une nouvelle
cible doit apporter pour être prise au sérieux.

**Ce qui est déjà indépendant de la pile** — et ne sera pas à refaire :
le Spec Normalizer, l'Architect (modèle, décisions, OpenAPI), le socle d'épreuve, les trois agents
d'observation, le DAST (il parle HTTP, pas JavaScript), le Go/No-Go, l'Orchestrateur, et cinq des
six bancs dans leur structure.

**Ce qu'une nouvelle pile cible doit apporter**, et rien de moins :

1. **Un générateur déterministe**, au même titre que le Backend Node/Express actuel. Pas un
   prompt : un générateur. Si le LLM écrit le code, la pile n'entre pas (§1).
2. **Les mêmes garanties par construction** : requêtes paramétrées, authentification, rôles,
   en-têtes de sécurité, journal d'audit, et une suite de tests générée avec l'application.
3. **Un exécutif figé** équivalent à `trial-runtime` : l'application d'épreuve n'installe rien.
4. **Son propre banc d'applications** (l'équivalent de `apps.js`), branché dans `revue.js`.
5. **Déclarer ce qu'elle ne sait pas faire** (R11), au lieu de dégrader en silence.

**Mobile.** L'interface générée est déjà une PWA installable (`manifest.json` + service worker qui
ne met en cache que la coquille, jamais l'API ni les données métier — aucune fuite hors ligne).
C'est la première marche et elle est franchie. Une cible **native** suivra la même grille : un
générateur déterministe, un banc qui ouvre réellement l'application sur un appareil ou un
émulateur (R10), et des contraintes de sécurité déclarées. Tant que ce banc n'existe pas, une
cible native reste annoncée, jamais prouvée — et le document le dira ainsi.

---

## 8. Deux pièges d'usage, à ne pas réapprendre

- **Après un correctif de pipeline, toujours régénérer en frais** (nouveau nom de projet). Régénérer
  le même projet déclenche le **mode amélioration**, qui saute les invariants déterministes : une
  v1.0 vide se propage alors à toutes ses v1.0.x.
- **Les cahiers des charges ne sont jamais dans le dépôt.** Ils vivent dans le Drive ; les bancs
  les lisent par `FORGE_SPECS_DIR`.
- **Les clés de modèle ne vivent que dans le panel.** Depuis le 5 décembre, aucun workflow n'en
  porte : les agents appellent la passerelle interne du panel, qui seule détient les clés et
  choisit le moteur. Les clés se déclarent dans `.env.vps`, ignoré par git, et sont données au
  seul conteneur `forge-panel`. Un workflow part dans le dépôt ; une clé, non.

---

*Document de doctrine — Forge IA, 5 décembre 2026. Il change quand une règle naît d'un défaut
réel, pas quand une version change.*
