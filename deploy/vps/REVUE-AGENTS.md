# Revue des agents Forge IA

*Revue initiale : 24 novembre 2026. Jugements révisés le 4 décembre 2026 ; la section mesurée est
réécrite par `bench/revue.js` à chaque passage des bancs (voir « Méthode »).*

Revue de chacun des 22 workflows : lecture du code, puis **exécution réelle** de chaque workflow
tel qu'il est importé dans n8n, avec le banc d'essai `deploy/vps/bench/` (voir « Méthode »).
Chaque agent est rejoué sur une entrée réelle (application DiaspoKoli générée), une entrée vide
et un corps illisible ; les agents à LLM le sont aussi avec un LLM en panne et un LLM qui répond
n'importe quoi.

**Couverture des bancs, à dire franchement.** Sur 21 agents (22 workflows moins l'Orchestrateur),
19 sont rejoués par `bench.js`. Les trois absents :

| Absent du banc d'agents | Couvert ailleurs ? |
|---|---|
| **Backend** 6.42 | Oui, et mieux : `bench/apps.js` rejoue toute sa chaîne de nœuds sur 6 cahiers des charges, écrit les applications, contrôle la syntaxe du serveur et exécute leurs tests |
| **Frontend** 6.31 | **Non.** Aucun banc. Les interfaces générées n'ont jamais été ni rejouées automatiquement ni ouvertes dans un navigateur |
| **Orchestrateur** 6.28 | **Non.** Jamais exécuté de bout en bout : chaque agent est prouvé seul, leur enchaînement ne l'est pas |

Ces deux trous sont les plus coûteux du projet : ils portent sur le seul assemblage que le jury
verra fonctionner. Ils sont inscrits en tête du lot « preuves en conditions réelles ».

## Synthèse

| Mesure | Avant la revue | Après |
|---|---|---|
| Plantages (pas de réponse ou exception) | 3 agents (Linter, Normalizer, Tests L0) + Frontend | 0 |
| Faux succès (PASS sur entrée vide, LLM en panne ou analyse impossible) | 9 agents | 0 |
| Switch sans sortie de repli (webhook muet si statut imprévu) | 11 | 0 |
| `_version` absent ou différent du nom du workflow | 15 agents | 0 |
| Appels HTTP sans délai d'attente | 24 nœuds | 0 |
| Résultats simulés non déclarés | DevOps | 0 (Cost, Monitoring, DAST, DevOps déclarés) |
| URL fictives (`monprojet.com`) | 7 nœuds | 0 |

Règle appliquée partout (R5) : **une analyse qui n'a pas pu s'exécuter n'est jamais un succès** ;
elle répond `ERROR` (ou `WARN` si un livrable de secours existe), et le Go/No-Go la traite comme telle.

<!-- MESURES:DEBUT (produit par bench/revue.js — ne pas éditer à la main) -->

### Mesures du 2026-12-04

| Mesure | Valeur |
|---|---|
| Agents rejoués | 19 |
| Exécutions | 68 |
| Plantages | 0 |
| Faux succès (succès sur entrée dégradée, hors exceptions déclarées) | 0 |
| Applications générées rejouées | 6 |
| Tests des applications | 84 |
| Applications en échec | 0 |

**Statut de chaque agent, par cas d'entrée**

| Agent | Version(s) renvoyée(s) | Entrée → statut | Exception déclarée |
|---|---|---|---|
| **Architect** | `5.15` | ok+ok → PASS · ok+down → PASS · ok+garbage → PASS · vide+ok → PASS · illisible+ok → PASS | succès attendu : le modèle vide produit une architecture vide mais valide — le Linter bloque en amont |
| **Code Review** | `5.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **Cost & Performance** | `1.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **DAST** | `1.6` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **DevOps** | `1.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **Documentation** | `5.12` | ok+ok → PASS · ok+down → WARN · ok+garbage → WARN · vide+ok → ERROR · illisible+ok → ERROR | — |
| **Go/No-Go** | `1.7` | ok → CONTINUE · erreurs → REWORK · vide → ERROR · illisible → ERROR | — |
| **Knowledge Memory** | `2.2` | ecriture → PASS · lecture → PASS · vide → ERROR · illisible → ERROR | — |
| **Monitoring** | `1.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **QA** | `5.16` | ok+ok → NEEDSIMPROVEMENT · ok+down → ERROR · ok+garbage → ERROR · vide+ok → ERROR · illisible+ok → ERROR | — |
| **Runtime Feedback** | `1.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **SAST** | `5.9` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **SCA** | `5.5` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **Secrets** | `5.3` | ok → PASS · fuite → FAIL · vide → ERROR · illisible → ERROR | — |
| **Spec Linter** | `1.6` | ok → PASS · pauvre → FAIL · vide → FAIL · illisible → FAIL | — |
| **Spec Normalizer** | `1.25` | ok+ok → PASS · ok+down → WARN · ok+garbage → WARN · vide+ok → PASS · illisible+ok → PASS | succès attendu : une spec vide reste acceptée si le LLM répond — le Spec Linter la bloque en amont |
| **Tests L0** | `1.3` | ok → PASS · vide → FAIL · illisible → FAIL | — |
| **Version Manager** | `1.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **ZIP Analyzer** | `2.5` | vide → PASS · illisible → PASS | succès attendu : n'est appelé qu'avec un ZIP ; sans ZIP il n'a rien à contredire |

**Applications générées** (banc `apps.js`)

| Cas | État | Tests | Échecs |
|---|---|---|---|
| `biblio` | ok | 12 | 0 |
| `diaspo` | ok | 16 | 0 |
| `seuil-sans-role` | ok | 13 | 0 |
| `sfd` | ok | 15 | 0 |
| `todo` | ok | 12 | 0 |
| `v14` | ok | 16 | 0 |

<!-- MESURES:FIN -->

## Agent par agent

Note : A = fiable en production · B = fiable, réserves mineures · C = simulé ou à compléter.

### Amont (compréhension de la spécification)

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **Spec Linter** 1.6 | Bloque une spec inexploitable avant toute dépense LLM | Plantait sur un corps illisible ; réponse sans `agent`/`status`/`_version` | Corps illisible → `FAIL` motivé ; champs standard | — | A |
| **Spec Normalizer** 1.25 | Spec libre → modèle structuré (ressources, champs, règles). Depuis le 4/12 : **lecteur déterministe de cahier des charges professionnel** (tableaux « Donnée / Type / Obligatoire / Précision », cellules à la ligne, en-têtes répétés, énumérations, acteurs, règles métier) | Une réponse LLM illisible donnait `normalized:false` sans ressources (la suite partait à vide) ; plantage sur corps illisible ; LLM sans délai | Réponse illisible → même repli déterministe que LLM en panne, marqué `degraded` ; `status` explicite ; délai 3 min ; lecteur de document structuré intégré à `Parse Input` | Spec vide acceptée si le LLM répond (le Linter la bloque en amont). **Trou connu : sur le chemin réel, `Parse Output` écrase le lecteur de document par la sortie du LLM** — la structure lue dans le document devrait l'emporter | B |
| **Architect** 5.15 | Modèle → architecture (stores, endpoints). Plafond porté à 8 ressources, les ressources écartées sont déclarées (`warnings` + `deferred`) au lieu d'être perdues en silence ; transmet règles métier, exigences non fonctionnelles et champs serveur | Chemin déterministe sain (aucun appel LLM quand le contexte est riche) ; prompt LLM encore « auth: none, database: none » ; retry sans délai ; plafond de 6 ressources silencieux | Prompt aligné (JWT, SQLite) ; `status` explicite ; délai ; plafond 8 + omissions déclarées | Reste proche d'un passe-plat : ne décide ni index, ni unicité, ni cardinalité, et ne produit ni `openapi.json` ni `architecture.md` (tâche 2.3 de la feuille de route) | B |
| **Version Manager** 1.2 | Analyse une demande d'amélioration | Sortie sans version ni statut | Version et statut portés par la réponse | — | B |
| **ZIP Analyzer** 2.5 | Lit une app existante (mode amélioration) | Sortie sans version ni statut | Idem | Sans ZIP, répond PASS (n'est appelé qu'avec un ZIP) | B |

### Production du code

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **Backend** 6.42 | Génère serveur, base, tests (déterministe). Familles ajoutées le 4/12 : colonnes calculées (agrégat des enfants, expression de ligne), seuils déclaratifs (`seuils_franchis`, `GET /api/seuils`), cloisonnement par organisation, chacune avec son test de preuve généré | Entrée vide → application générique PASS 100 | Spécification invalide → `ERROR` ; version de l'app générée préservée ; banc dédié `apps.js` (6 cas, 84 tests) avant tout envoi | — | A |
| **Frontend** 6.31 | Génère l'interface (déterministe) | Exception non rattrapée sans `userRequest` (webhook en 500) ; entrée vide → PASS | Repli sur le nom du projet ; sans spécification → `ERROR` | **Aucun banc** : ni rejeu automatique, ni ouverture dans un navigateur ; chemin « amélioration par LLM » non rejoué | C |
| **Tests L0** 1.3 | Contrôle statique de déployabilité | Plantage sur corps illisible ; pas de champ `status` | Corps illisible → `FAIL` ; `status` standard | — | A |

### Contrôle et sécurité

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **Code Review** 5.2 | Règles OWASP par fichier | (déjà corrigé le 24 : troncature, fichier « ? », XSS) ; repli Switch absent | Repli sur la sortie `error` | — | A |
| **QA** 5.16 | Revue qualité par LLM, preuves exigées | **LLM en panne → 100/100 ; LLM illisible → PASS 100** ; versions 5.6 dans les sorties | Analyse non exécutée → `ERROR`, score nul, message explicite ; versions alignées | Délai LLM 3 min (borne de coût). 25/11 : réponse coupée → anomalies récupérées, plus d'ERROR | A |
| **SAST** 5.9 | Règles + Semgrep | Code absent → `FAIL` (« vulnérabilités ») au lieu d'analyse impossible | → `ERROR` | — | A |
| **SCA** 5.5 | CVE des dépendances (OSV) | Appel OSV sans délai | Délai 20 s | — | A |
| **Secrets** 5.3 | Secrets dans le code (backend + frontend) | Fuite détectée → FAIL 52, Go/No-Go STOP : conforme | Repli Switch | — | A |
| **DAST** 1.6 | Motifs OWASP sur `server.js` | Sans code → PASS 100 ; `ERROR` n'avait aucune sortie (webhook muet) | Sans code → `ERROR` ; repli Switch ; méthode « statique » affichée | Pas de test dynamique réel : motifs statiques seulement (tâche 1.2) | C |
| **Go/No-Go** 1.7 | Décision CONTINUE / REWORK / STOP | Conforme sur tous les cas (sain → CONTINUE, analyse en erreur → REWORK, secret → STOP) | Repli Switch ; version | — | A |

### Exploitation (après décision)

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **DevOps** 1.2 | Prépare Dockerfile, CI, variables | Annonçait « Déploiement réussi » sans rien déployer ; CI `echo Deploy` | Déclaré `simulated`, résumé exact (configuration préparée, déploiement via le service du panel) | Ne déploie rien : `simulated` (tâche 1.1) ; vrai job CI (tâche 2.5) | C |
| **Monitoring** 1.2 | Santé du service | Entrée vide → PASS 100 ; URL fictive | Validation → `ERROR` ; URL réelle (`PUBLIC_APP_URL`) | Simulé : à brancher sur l'instance déployée (tâche 1.3) | C |
| **Cost & Performance** 1.2 | Coût et performances | Idem | Idem | Simulé : aucune mesure réelle (tâche 1.3) | C |
| **Runtime Feedback** 1.2 | Réaction aux incidents | **« Aucun incident » → FAIL / ESCALATE à chaque génération** ; entrée vide → PASS | Aucun incident → surveillance normale (PASS) ; validation → `ERROR` | Simulé : aucune mesure réelle (tâche 1.3) | C |
| **Knowledge Memory** 2.2 | Mémoire vectorielle des générations | Entrée vide → PASS ; opération inconnue traitée comme une écriture | `operation` READ/WRITE exigée ; validation → `ERROR` | Vecteurs Mistral et locaux non comparables (réindexer si la clé revient) | B |
| **Documentation** 5.12 | README professionnel | LLM en panne → `FAIL` mais score 100 ; LLM illisible → **aucun README** | README de secours dans les deux cas, `WARN` 50, `degraded` ; message sans « clés Groq » | — | A |

### Orchestrateur 6.28

Délais d'attente sur les 22 appels d'agents (15 min) ; URL fictives remplacées par `PUBLIC_APP_URL`.
Reste : 6 appels envoient encore `=={{ JSON.stringify(...) }}` (préfixe « = » toléré par les agents
mais fragile) ; vocabulaire de statut encore hétérogène entre agents d'exploitation
(`HEALTHY`, `NEEDSIMPROVEMENT`…). **Jamais exécuté de bout en bout**, ni au banc ni en réel :
c'est le dernier maillon non prouvé.

## Ce qui reste simulé, et ce que « fonctionnel » veut dire

Six agents sont notés C. Leur défaut commun n'est pas un bogue : ils **n'ont rien de réel à
observer**, parce qu'aucune instance de l'application générée ne tourne au moment où ils passent.
Tant que ce socle manque, les rendre « meilleurs » un par un ne change rien. Pour un mémoire de
sécurité informatique, un DAST qui lit des motifs dans un fichier ne démontre rien : il faut une
instance qui réponde, et des constats rejouables.

| Agent | Aujourd'hui | « Fonctionnel » signifie |
|---|---|---|
| **DevOps** 1.2 | `simulated: true`, prépare des fichiers | Déploie réellement l'application d'épreuve et rend son URL |
| **DAST** 1.6 | Motifs OWASP lus dans `server.js` | Requêtes réelles sur l'instance : en-têtes, cookies, 401/403, IDOR avec deux comptes, injection SQL/XSS, limitation de débit — chaque constat accompagné du `curl` qui le rejoue |
| **Monitoring** 1.2 | Score inventé | Interroge `/health` de l'instance, mesure la disponibilité |
| **Cost & Performance** 1.2 | Score inventé | Mesure les temps de réponse et la mémoire du processus réel |
| **Runtime Feedback** 1.2 | Score inventé | Lit les journaux et le taux d'erreur de l'instance |
| **Tests (QA)** — prouvés par analyse | La QA juge le code | `npm test` exécuté dans l'instance, résultat remonté au Go/No-Go |

Prérequis unique et commun : un **socle d'épreuve** — déploiement éphémère isolé de l'application
générée, exécution de ses tests, démontage garanti. Il conditionne les six lignes ci-dessus et les
tâches 1.1 à 1.3 de la feuille de route. C'est pour cette raison qu'il passe avant toute autre
amélioration.

## Méthode : le banc d'essai

```bash
# 1. Décompresser une app générée (ZIP du panel) dans un dossier
# 2. Rejouer tous les agents (ou un seul)
node deploy/vps/bench/bench.js /chemin/vers/app
node deploy/vps/bench/bench.js /chemin/vers/app "QA"
```

Second banc, celui des applications générées : `node deploy/vps/bench/apps.js` rejoue la chaîne du
générateur Backend sur les cas de `bench/cases/`, contrôle la syntaxe du serveur produit et exécute
les tests de chaque application. 6 cas, 84 tests. Il sort en erreur au premier échec.

`bench/n8nrun.js` exécute les workflows avec la sémantique de n8n (nœuds Code, If, Switch avec repli,
Merge, Wait, Respond ; `$json`, `$('Nœud')`, `$env`), les LLM et services externes étant simulés
(réponse valide, panne 503, réponse illisible). Résultat final de la revue : **68 exécutions, 0 plantage,
0 faux succès**. Le banc sert de test de non-régression avant chaque import.
