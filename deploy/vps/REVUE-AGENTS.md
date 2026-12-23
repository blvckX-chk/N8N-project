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
| **Frontend** 6.37 | **Oui depuis le 5/12** : `bench/front.js` ouvre chaque interface dans Chromium — inscription par le formulaire, ressources du cahier des charges, création d'un enregistrement, documentation exécutée, déconnexion. 7 cas, 154 vérifications, 0 échec. **Ce banc a trouvé cinq défauts dont deux bloquants** (voir plus bas) |
| **Orchestrateur** 6.29 | **Oui depuis le 4/12** : `bench/orchestrateur.js` exécute les 100 nœuds sur 5 scénarios, 27 vérifications, 0 échec |

Les deux trous sont comblés, et chacun cachait des défauts que l'analyse statique ne pouvait pas
voir : quatre pour l'Orchestrateur, cinq pour le Frontend — dont deux qui rendaient l'application
inutilisable par son interface. Aucun banc écrit avant eux ne pouvait les détecter : il fallait,
dans un cas exécuter les cent nœuds, dans l'autre ouvrir la page.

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

### Mesures du 2026-12-23

| Mesure | Valeur |
|---|---|
| Agents rejoués | 24 |
| Exécutions | 91 |
| Plantages | 0 |
| Versions annoncées différentes du nom du workflow (R6) | 0 |
| Faux succès (succès sur entrée dégradée, hors exceptions déclarées) | 0 |
| Applications générées rejouées | 7 |
| Tests des applications | 107 |
| Applications en échec | 0 |
| Socle d'épreuve — vérifications | 105 |
| Socle d'épreuve — en échec | 0 |
| Orchestrateur — vérifications (5 scénarios) | 37 |
| Orchestrateur — en échec | 0 |
| Orchestrateur — constats connus non résolus | 0 |
| Chaîne complète — cahiers des charges réels | 11 (11 ) |
| Chaîne complète — lectures qui couvrent leur document | 11 / 11 |
| Chaîne complète — vérifications | 23 |
| Chaîne complète — en échec | 0 |
| Adversaire modèle — agents à chemin LLM éprouvés | 6 × 8 comportements hostiles |
| Adversaire modèle — vérifications | 62 |
| Adversaire modèle — en échec | 0 |
| Modes de génération — vérifications | 31 |
| Modes de génération — en échec | 0 |
| Interface — cas ouverts dans un vrai navigateur (chromium (playwright)) | 8 |
| Interface — vérifications | 181 |
| Interface — en échec | 0 |
| Passerelle de modèles — vérifications | 41 |
| Passerelle de modèles — en échec | 0 |
| Sources officielles — URL citées par le rapport | 55 |
| Sources officielles — disponibilité vérifiée en direct | non — motifs canoniques seulement |
| Sources officielles — vérifications | 16 |
| Sources officielles — en échec | 0 |
| Cycle d'amélioration — scénarios (v1.0 → v1.1 → v1.2) | 3 |
| Cycle d'amélioration — données préservées | ressource 6/6, second tour 6/6, champ 6/6 |
| Cycle d'amélioration — vérifications | 43 |
| Cycle d'amélioration — en échec | 0 |
| Cycle d'amélioration — périmètre | le mécanisme du cycle ; la compréhension de la demande est LLM et n'est pas mesurée |
| Orchestrateur × agents RÉELS (IV-a) — scénarios | 2 |
| Orchestrateur × agents réels — agents exécutés pour de vrai | chaine-complete : 12, spec-inexploitable : 1 |
| Orchestrateur × agents réels — vérifications | 19 |
| Orchestrateur × agents réels — en échec | 0 |
| Orchestrateur × agents réels — périmètre | la jonction Orchestrateur × agents RÉELS ; les chemins LLM des agents ne sont pas exercés (pas IV-b) |
| Images — services contrôlés | 5 |
| Images — fichiers exigés mais non copiés | 0 |
| Images — vérifications | 29 |
| Images — en échec | 0 |
| **Total des bancs — vérifications** | **694** |
| **Total des bancs — en échec** | **0** |

**Statut de chaque agent, par cas d'entrée**

| Agent | Version(s) renvoyée(s) | Entrée → statut | Exception ou précision déclarée |
|---|---|---|---|
| **Architect** | `5.21` | ok+ok → PASS · ok+down → PASS · ok+garbage → PASS · ok+vide → PASS · sans_contexte+ok → PASS · sans_contexte+down → WARN · sans_contexte+garbage → FAIL · sans_contexte+vide → FAIL · vide+ok → PASS · illisible+ok → PASS | succès attendu : le modèle vide produit une architecture vide mais valide — le Linter bloque en amont |
| **Backend** | `6.60` | ok+ok → PASS · ok+down → WARN · ok+garbage → WARN · ok+vide → WARN · vide+ok → ERROR · illisible+ok → ERROR | — |
| **Code Review** | `5.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **Cost & Performance** | `2.0` | ok → ERROR · vide → ERROR · illisible → ERROR | ERROR partout est ATTENDU ici, pour la même raison que la supervision. Preuve réelle dans `bench/socle.js` : temps de réponse mesurés sur les vraies routes, mémoire et processeur lus sur le processus. |
| **DAST** | `2.2` | ok → ERROR · vide → ERROR · illisible → ERROR | ERROR partout est ATTENDU ici : l'agent n'analyse plus de motifs dans un fichier, il interroge une instance vivante, et ce banc ne lui en fournit aucune. Sa preuve réelle est produite par `bench/socle.js` : 14 contrôles et ~48 requêtes réelles contre l'instance que DevOps vient de déployer. |
| **DevOps** | `1.3` | ok → ERROR · vide → ERROR · illisible → ERROR | ERROR sur le cas nominal est ATTENDU ici : ce banc ne fournit pas de socle d'épreuve, et un déploiement qui n'a pas eu lieu n'est pas un succès (R5). Sa preuve réelle est produite par `bench/socle.js`, qui le rejoue contre un socle vivant. |
| **Documentation** | `5.13` | ok+ok → PASS · ok+down → WARN · ok+garbage → WARN · ok+vide → WARN · vide+ok → ERROR · illisible+ok → ERROR | — |
| **Frontend** | `6.41` | ok+ok → PASS · ok+down → WARN · ok+garbage → WARN · ok+vide → WARN · vide+ok → ERROR · illisible+ok → ERROR | — |
| **Go/No-Go** | `1.8` | ok → CONTINUE · erreurs → REWORK · vide → ERROR · illisible → ERROR | — |
| **Knowledge Memory** | `2.3` | ecriture → PASS · lecture → PASS · vide → ERROR · illisible → ERROR | — |
| **Monitoring** | `2.0` | ok → ERROR · vide → ERROR · illisible → ERROR | ERROR partout est ATTENDU ici : l'agent ne fabrique plus de métriques, il sonde une instance, et ce banc ne lui en fournit aucune. Sa preuve réelle est dans `bench/socle.js` (8 sondes HTTP par analyse). |
| **QA** | `5.18` | ok+ok → NEEDSIMPROVEMENT · ok+down → ERROR · ok+garbage → ERROR · ok+vide → ERROR · vide+ok → ERROR · illisible+ok → ERROR | — |
| **Runtime Feedback** | `2.0` | ok → ERROR · vide → ERROR · illisible → ERROR | ERROR partout est ATTENDU ici : les incidents sont désormais OBSERVÉS sur l'instance (journaux, arrêt, taux d'erreur) et non plus attendus en entrée. Preuve réelle dans `bench/socle.js`. |
| **SAST** | `5.10` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **SCA** | `5.5` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **Secrets** | `5.3` | ok → PASS · fuite → FAIL · vide → ERROR · illisible → ERROR | — |
| **Spec Linter** | `1.9` | ok → PASS · pauvre → FAIL · scanne → FAIL · colle → FAIL · sans_modele → FAIL · vide → FAIL · illisible → FAIL | — |
| **Spec Normalizer** | `1.35` | ok+ok → PASS · ok+down → WARN · ok+garbage → WARN · ok+vide → FAIL · vide+ok → PASS · illisible+ok → PASS | succès attendu : une spec vide reste acceptée si le LLM répond — le Spec Linter la bloque en amont |
| **Tests L0** | `1.3` | ok → PASS · vide → FAIL · illisible → FAIL | — |
| **Version Manager** | `1.2` | ok → PASS · vide → ERROR · illisible → ERROR | — |
| **ZIP Analyzer** | `2.8` | vide → PASS · illisible → PASS | succès attendu : n'est appelé qu'avec un ZIP ; sans ZIP il n'a rien à contredire |

**Applications générées** (banc `apps.js`)

| Cas | État | Tests | Échecs |
|---|---|---|---|
| `biblio` | ok | 14 | 0 |
| `diaspo` | ok | 17 | 0 |
| `seuil-sans-role` | ok | 14 | 0 |
| `sfd` | ok | 16 | 0 |
| `todo` | ok | 14 | 0 |
| `unicite` | ok | 15 | 0 |
| `v14` | ok | 17 | 0 |

**Socle d'épreuve** (banc `socle.js` — biblio, diaspo, seuil-sans-role, sfd, todo, unicite, v14)

| Vérification | Résultat |
|---|---|
| le socle s'annonce prêt sur /health | ok — lanceur « process » — démon Docker injoignable — repli processus, isolement réduit, 141 modules figés |
| biblio : l'instance éphémère démarre et répond | ok — 13 fichiers, port 41879, isolement « processus cloisonné (isolement réduit, déclaré) » |
| biblio : aucune dépendance absente de l'exécutif figé | ok |
| biblio : les tests s'exécutent vraiment | ok — 14 tests, 14 réussis, 0 en échec, 6410 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| biblio : l'application passe ses tests dans l'instance | ok |
| biblio : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| biblio : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:41879/api/me' |
| biblio : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| biblio : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| biblio : démontage effectif (processus, port, dossier) | ok — port 41879 |
| diaspo : l'instance éphémère démarre et répond | ok — 13 fichiers, port 41807, isolement « processus cloisonné (isolement réduit, déclaré) » |
| diaspo : aucune dépendance absente de l'exécutif figé | ok |
| diaspo : les tests s'exécutent vraiment | ok — 17 tests, 17 réussis, 0 en échec, 10668 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| diaspo : l'application passe ses tests dans l'instance | ok |
| diaspo : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| diaspo : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:41807/api/me' |
| diaspo : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| diaspo : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| diaspo : démontage effectif (processus, port, dossier) | ok — port 41807 |
| seuil-sans-role : l'instance éphémère démarre et répond | ok — 13 fichiers, port 40897, isolement « processus cloisonné (isolement réduit, déclaré) » |
| seuil-sans-role : aucune dépendance absente de l'exécutif figé | ok |
| seuil-sans-role : les tests s'exécutent vraiment | ok — 14 tests, 14 réussis, 0 en échec, 6333 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| seuil-sans-role : l'application passe ses tests dans l'instance | ok |
| seuil-sans-role : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| seuil-sans-role : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:40897/api/me' |
| seuil-sans-role : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| seuil-sans-role : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| seuil-sans-role : démontage effectif (processus, port, dossier) | ok — port 40897 |
| sfd : l'instance éphémère démarre et répond | ok — 13 fichiers, port 33869, isolement « processus cloisonné (isolement réduit, déclaré) » |
| sfd : aucune dépendance absente de l'exécutif figé | ok |
| sfd : les tests s'exécutent vraiment | ok — 16 tests, 16 réussis, 0 en échec, 7730 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| sfd : l'application passe ses tests dans l'instance | ok |
| sfd : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| sfd : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:33869/api/me' |
| sfd : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| sfd : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| sfd : démontage effectif (processus, port, dossier) | ok — port 33869 |
| todo : l'instance éphémère démarre et répond | ok — 13 fichiers, port 34421, isolement « processus cloisonné (isolement réduit, déclaré) » |
| todo : aucune dépendance absente de l'exécutif figé | ok |
| todo : les tests s'exécutent vraiment | ok — 14 tests, 14 réussis, 0 en échec, 6413 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| todo : l'application passe ses tests dans l'instance | ok |
| todo : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| todo : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:34421/api/me' |
| todo : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| todo : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| todo : démontage effectif (processus, port, dossier) | ok — port 34421 |
| unicite : l'instance éphémère démarre et répond | ok — 13 fichiers, port 43401, isolement « processus cloisonné (isolement réduit, déclaré) » |
| unicite : aucune dépendance absente de l'exécutif figé | ok |
| unicite : les tests s'exécutent vraiment | ok — 15 tests, 15 réussis, 0 en échec, 6657 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| unicite : l'application passe ses tests dans l'instance | ok |
| unicite : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| unicite : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:43401/api/me' |
| unicite : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| unicite : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| unicite : démontage effectif (processus, port, dossier) | ok — port 43401 |
| v14 : l'instance éphémère démarre et répond | ok — 13 fichiers, port 37909, isolement « processus cloisonné (isolement réduit, déclaré) » |
| v14 : aucune dépendance absente de l'exécutif figé | ok |
| v14 : les tests s'exécutent vraiment | ok — 17 tests, 17 réussis, 0 en échec, 8360 ms, réseau : non cloisonné — repli processus (voir la note sur unshare dans trial.js) |
| v14 : l'application passe ses tests dans l'instance | ok |
| v14 : un agent obtient de vraies réponses | ok — sante → 200, route-protegee-sans-jeton → 401, injection-sql-sur-connexion → 401, route-inconnue → 404 |
| v14 : chaque réponse repart avec la commande qui la rejoue | ok — curl -i -X GET 'http://127.0.0.1:37909/api/me' |
| v14 : l'injection SQL sur la connexion ne réussit pas (mesuré) | ok — réponse 401 |
| v14 : aucune trace d'exécution renvoyée sur erreur | ok — réponse 404 |
| v14 : démontage effectif (processus, port, dossier) | ok — port 37909 |
| (agent DevOps) l'agent DevOps s'exécute sans plantage | ok |
| (agent DevOps) l'agent DevOps déploie réellement et le prouve | ok — statut PASS, preuve « exécution réelle », score 100 |
| (agent DevOps) l'agent DevOps fait exécuter les tests de l'application | ok — 17/17 réussis en 8395 ms |
| (agent DevOps) l'agent DevOps transmet l'instance aux agents suivants | ok — 2fa84550ed2a → http://127.0.0.1:35359, isolement « processus cloisonné (isolement réduit, déclaré) » |
| (agent DevOps) la réponse ne contient plus de marqueur « simulated » | ok |
| (observation) Monitoring : s'exécute sans plantage | ok |
| (observation) Monitoring : mesure réellement l'instance et conclut | ok — statut PASS, score 100 |
| (observation) Monitoring : dit sur quoi repose sa mesure | ok — 8 sondes HTTP réelles sur l'instance 2fa84550ed2a |
| (observation) Monitoring : plus de marqueur « simulated » | ok |
| (observation) Monitoring : déclare ce qu'il n'a pas pu mesurer | ok — 0 incident(s) |
| (observation) Monitoring : sans instance → ERROR, aucun score inventé (R5) | ok — statut ERROR, score null |
| (observation) Coût & Performance : s'exécute sans plantage | ok |
| (observation) Coût & Performance : mesure réellement l'instance et conclut | ok — statut PASS, score 97 |
| (observation) Coût & Performance : dit sur quoi repose sa mesure | ok — 3 requêtes réelles sur 1 route(s) de l'instance 2fa84550ed2a, consommation lue sur le processus (/proc) |
| (observation) Coût & Performance : plus de marqueur « simulated » | ok |
| (observation) Coût & Performance : déclare ce qu'il n'a pas pu mesurer | ok — coût monétaire (aucun tarif déclaré) |
| (observation) Coût & Performance : sans instance → ERROR, aucun score inventé (R5) | ok — statut ERROR, score null |
| (observation) Exploitation : s'exécute sans plantage | ok |
| (observation) Exploitation : mesure réellement l'instance et conclut | ok — statut PASS, score 100 |
| (observation) Exploitation : dit sur quoi repose sa mesure | ok — état du processus et 2 ligne(s) de journal de l'instance 2fa84550ed2a, 5 sondes de santé |
| (observation) Exploitation : plus de marqueur « simulated » | ok |
| (observation) Exploitation : déclare ce qu'il n'a pas pu mesurer | ok — 0 incident(s) |
| (observation) Exploitation : sans instance → ERROR, aucun score inventé (R5) | ok — statut ERROR, score null |
| (agent DAST) l'agent DAST s'exécute sans plantage | ok |
| (agent DAST) le DAST envoie de vraies requêtes à l'instance | ok — 15 contrôles, 48 requêtes réelles |
| (agent DAST) le DAST conclut sur l'application générée | ok — statut PASS, score 100 |
| (agent DAST) aucun constat critique sur l'application générée | ok — 0 constat(s) non critique(s) :  |
| (agent DAST) chaque constat du DAST porte la commande qui le rejoue | ok — (aucun constat) |
| (agent DAST) le DAST déclare ce qu'il n'a PAS pu éprouver | ok — A03-XSS |
| (agent DAST) la réponse du DAST ne contient plus de marqueur « simulated » | ok |
| (décision finale) la décision finale s'exécute sans plantage | ok |
| (décision finale) sur des mesures réelles, le verdict est « prouvé par exécution » | ok — verdict « Prouvé par exécution », décision CONTINUE |
| (décision finale) chaque élément prouvé est énuméré (déploiement, tests, dynamique, trois observations) | ok — 6 élément(s) |
| (décision finale) la décision retient que l'analyse de sécurité a été dynamique | ok — méthode « dynamique », 48 requêtes |
| (décision finale) privée de preuves, la décision se dégrade au lieu de les supposer | ok — verdict « À retravailler », 6 élément(s) non prouvé(s) |
| (agent DAST) sans instance, le DAST répond ERROR et n'approuve rien (R5) | ok — statut ERROR — Analyse dynamique impossible : aucune instance d'épreuve fournie |
| (agent DevOps) l'agent DevOps ne plante pas quand le socle est injoignable | ok |
| (agent DevOps) socle injoignable → ERROR, jamais un succès (R5) | ok — statut ERROR, score 0 |
| (filets) une instance abandonnée meurt d'elle-même à l'échéance | ok |
| (filets) son port est refermé aussi | ok — port 39011 |
| (filets) l'extinction du service démonte les instances encore vivantes | ok — port 37607 |

**Interface générée** (banc `front.js` — parcours réel dans chromium (playwright), LLM coupé)

| Cas | Appels refusés avant connexion | Création par le formulaire | Console |
|---|---|---|---|
| `biblio` | 1 | 0 → 1, ligne affichée | propre |
| `biblio+amelioration` | 1 | 0 → 1, ligne affichée | propre |
| `diaspo` | 1 | 0 → 1, ligne affichée | propre |
| `seuil-sans-role` | 1 | 0 → 1, ligne affichée | propre |
| `sfd` | 1 | 0 → 1, ligne affichée | propre |
| `todo` | 1 | 0 → 1, ligne affichée | propre |
| `unicite` | 1 | 0 → 1, ligne affichée | propre |
| `v14` | 1 | 0 → 1, ligne affichée | propre |

<!-- MESURES:FIN -->

## Agent par agent

Note : A = fiable en production · B = fiable, réserves mineures · C = simulé ou à compléter.

### Amont (compréhension de la spécification)

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **Spec Linter** 1.6 | Bloque une spec inexploitable avant toute dépense LLM | Plantait sur un corps illisible ; réponse sans `agent`/`status`/`_version` | Corps illisible → `FAIL` motivé ; champs standard | — | A |
| **Spec Normalizer** 1.25 | Spec libre → modèle structuré (ressources, champs, règles). Depuis le 4/12 : **lecteur déterministe de cahier des charges professionnel** (tableaux « Donnée / Type / Obligatoire / Précision », cellules à la ligne, en-têtes répétés, énumérations, acteurs, règles métier) | Une réponse LLM illisible donnait `normalized:false` sans ressources (la suite partait à vide) ; plantage sur corps illisible ; LLM sans délai | Réponse illisible → même repli déterministe que LLM en panne, marqué `degraded` ; `status` explicite ; délai 3 min ; lecteur de document structuré intégré à `Parse Input` | Spec vide acceptée si le LLM répond (le Linter la bloque en amont). **Trou connu : sur le chemin réel, `Parse Output` écrase le lecteur de document par la sortie du LLM** — la structure lue dans le document devrait l'emporter | B |
| **Architect** 5.16 | **Porte de vraies décisions** : index, unicité, cardinalités — chacune motivée. Produit `openapi.json` (3.1) et un `architecture.md` complet | Était un passe-plat : convertissait mécaniquement ressources → stores et endpoints, sans décider. `architecture.md` contenait **une phrase**, `api_spec.json` une liste d'URL, et **aucun de ces fichiers n'atteignait le livrable**. `auth: 'none'`, `database: 'none'` contredisaient le code réellement généré | 4/12 : trois décisions déterministes et déclarées — index (clés étrangères, colonne propriétaire), **unicité** des identifiants naturels (par convention de nom, ou par règle métier explicite qui l'emporte), cardinalités déduites des clés étrangères. `openapi.json` complet (schémas, `readOnly` sur les champs imposés, énumérations, bornes, 401/403/409 réels, sécurité par cookie). `architecture.md` : champs, relations, décisions avec leur motif, interface, rôles, exigences non fonctionnelles, hors-périmètre. `auth: 'jwt-cookie'`, `database: 'sqlite'`. Ses fichiers entrent enfin dans le ZIP | Les décisions portent sur le modèle ; un arbitrage de performance mesuré (quel index sert vraiment) demanderait les mesures du socle | A |
| **Version Manager** 1.2 | Analyse une demande d'amélioration | Sortie sans version ni statut | Version et statut portés par la réponse | — | B |
| **ZIP Analyzer** 2.5 | Lit une app existante (mode amélioration) | Sortie sans version ni statut | Idem | Sans ZIP, répond PASS (n'est appelé qu'avec un ZIP) | B |

### Production du code

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **Backend** 6.42 | Génère serveur, base, tests (déterministe). Familles ajoutées le 4/12 : colonnes calculées (agrégat des enfants, expression de ligne), seuils déclaratifs (`seuils_franchis`, `GET /api/seuils`), cloisonnement par organisation, chacune avec son test de preuve généré | Entrée vide → application générique PASS 100 | Spécification invalide → `ERROR` ; version de l'app générée préservée ; banc dédié `apps.js` (6 cas, 84 tests) avant tout envoi | — | A |
| **Frontend** 6.37 | Génère l'interface (déterministe) | Exception non rattrapée sans `userRequest` (webhook en 500) ; entrée vide → PASS | Repli sur le nom du projet ; sans spécification → `ERROR` | Banc `front.js` depuis le 5/12 : navigateur réel, 154 vérifications. Reste non éprouvé : le chemin « amélioration par LLM » | — |
| **Tests L0** 1.3 | Contrôle statique de déployabilité | Plantage sur corps illisible ; pas de champ `status` | Corps illisible → `FAIL` ; `status` standard | — | A |

### Contrôle et sécurité

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **Code Review** 5.2 | Règles OWASP par fichier | (déjà corrigé le 24 : troncature, fichier « ? », XSS) ; repli Switch absent | Repli sur la sortie `error` | — | A |
| **QA** 5.16 | Revue qualité par LLM, preuves exigées | **LLM en panne → 100/100 ; LLM illisible → PASS 100** ; versions 5.6 dans les sorties | Analyse non exécutée → `ERROR`, score nul, message explicite ; versions alignées | Délai LLM 3 min (borne de coût). 25/11 : réponse coupée → anomalies récupérées, plus d'ERROR | A |
| **SAST** 5.9 | Règles + Semgrep | Code absent → `FAIL` (« vulnérabilités ») au lieu d'analyse impossible | → `ERROR` | — | A |
| **SCA** 5.5 | CVE des dépendances (OSV) | Appel OSV sans délai | Délai 20 s | — | A |
| **Secrets** 5.3 | Secrets dans le code (backend + frontend) | Fuite détectée → FAIL 52, Go/No-Go STOP : conforme | Repli Switch | — | A |
| **DAST** 2.0 | **Analyse dynamique réelle** : interroge l'instance d'épreuve (14 contrôles, ~48 requêtes) | Une base de vulnérabilités **fictives** se déclenchait quand l'URL contenait « vulnerable » ; le reste était de la recherche de motifs dans `server.js` ; sortie `simulated: true` ; en production, `PASS` sans aucune analyse | 4/12 : réécrit. Trois comptes réels créés, découverte de l'application par son méta, puis contrôles envoyés : accès sans session, **IDOR à deux comptes** (lecture, modification, suppression du bien d'autrui), élévation de privilège, injection SQL (contournement d'authentification, message du moteur, erreur 500), script injecté puis relu, en-têtes, CORS, trace d'exécution, attributs du cookie, mot de passe faible, limitation de débit. Chaque constat porte le `curl` qui le rejoue ; ce qui n'a pas pu être éprouvé est listé dans `inconclusive`. `simulate` et `dast_skipped` supprimés : la cible est toujours l'instance d'épreuve, donc le `PASS` de complaisance en production n'existe plus. Sans instance → `ERROR` | Rejeu de l'interface dans un navigateur (l'échappement côté affichage reste hors de portée d'un scan d'API) | A |
| **Go/No-Go** 1.8 | **Deux phases** : barrière de sûreté avant l'épreuve, puis décision finale prouvée par exécution | Conforme sur tous les cas (sain → CONTINUE, analyse en erreur → REWORK, secret → STOP), mais ne distinguait pas un verdict **prouvé** d'un verdict **supposé** | 4/12 : phase `statique` (autorise ou interdit le déploiement d'épreuve) et phase `preuve` (intègre les tests réellement exécutés, l'analyse dynamique et les trois mesures d'observation). Verdict à trois niveaux — **prouvé par exécution** / **contrôlé par analyse** / **à retravailler** — accordé seulement si RIEN ne manque. `proven` et `unproven` énumèrent ce qui est établi et ce qui ne l'est pas. La méthode du DAST est lue, et corroborée par le nombre de requêtes réellement envoyées | — | A |

### Exploitation (après décision)

| Agent | Rôle | Constat | Correction | Reste | Note |
|---|---|---|---|---|---|
| **DevOps** 1.3 | **Déploie réellement** l'application dans une instance d'épreuve isolée et fait exécuter ses tests | Annonçait « Déploiement réussi » sans rien déployer ; CI `echo Deploy` | 4/12 : appelle le socle d'épreuve, rend `trial_id`, l'URL de l'instance, l'isolement obtenu et le résultat des tests ; `simulated` supprimé, remplacé par `proof: 'exécution réelle'` ; socle injoignable → `ERROR` et score 0, jamais un succès | Vrai job CI dans le dépôt généré (tâche 2.5) | A |
| **Monitoring** 2.0 | **Disponibilité mesurée** : 8 sondes HTTP réelles sur l'instance d'épreuve | Chiffres fabriqués, et l'état du service était DEVINÉ en cherchant « down », « fail » ou « slow » dans l'URL ; `simulated: true` | 4/12 : disponibilité, code de la route de santé, temps de réponse (min / médiane / max), mémoire et processeur lus sur le processus. `simulate` supprimé du contrat. Ce qui n'a pas pu être mesuré vaut `null` et figure dans `unmeasured`. Le taux d'erreur des journaux n'est plus jugé ici (il appartient à l'exploitation) : le juger aux deux endroits donnait deux verdicts contradictoires sur la même donnée. Sans instance → `ERROR`, aucun score | — | A |
| **Cost & Performance** 2.0 | **Performance mesurée** sur les vraies routes de l'application | Toutes les métriques fabriquées, y compris un coût horaire en dollars ; scénario deviné d'après l'URL | 4/12 : 3 passages par route sur un échantillon des routes réelles (médiane et maximum par route, route la plus coûteuse nommée), taille des réponses, mémoire, processeur, taille de la base. **Un coût en dollars ne se mesure pas** : il est calculé depuis un tarif déclaré (`COST_HOURLY_USD`) et vaut `null` avec sa raison si aucun tarif n'est donné. Les pistes d'optimisation nomment la route visée. Sans instance → `ERROR` | — | A |
| **Runtime Feedback** 2.0 | **Incidents observés** sur l'instance : journaux, arrêt, taux d'erreur, santé intermittente | Répondait « aucun incident » quoi qu'il arrive, et les incidents étaient attendus en entrée — donc jamais observés | 4/12 : lit l'état réel du processus et ses journaux. Arrêt, exception non rattrapée, erreur technique journalisée, disponibilité partielle : chaque incident porte sa trace. « Aucun incident » reste une observation normale, pas une anomalie. Sans instance → `ERROR` | Journaux tronqués aux 200 dernières lignes (dit dans la réponse) | A |
| **Knowledge Memory** 2.2 | Mémoire vectorielle des générations | Entrée vide → PASS ; opération inconnue traitée comme une écriture | `operation` READ/WRITE exigée ; validation → `ERROR` | Vecteurs Mistral et locaux non comparables (réindexer si la clé revient) | B |
| **Documentation** 5.12 | README professionnel | LLM en panne → `FAIL` mais score 100 ; LLM illisible → **aucun README** | README de secours dans les deux cas, `WARN` 50, `degraded` ; message sans « clés Groq » | — | A |

### Orchestrateur 6.29

Délais d'attente sur les 22 appels d'agents (15 min) ; URL fictives remplacées par `PUBLIC_APP_URL`.

**Exécuté de bout en bout pour la première fois le 4 décembre** (`bench/orchestrateur.js`, 100 nœuds,
5 scénarios, 27 vérifications). Ce qu'il cachait :

| Défaut | Gravité |
|---|---|
| `If HEALTHY` routait vers le coût (branche vraie) **ou** vers l'exploitation (branche fausse). L'agent d'exploitation ne tournait donc **jamais** quand le service était sain — et `Merge2`, qui attend ses deux entrées, restait affamé **dans les deux cas** : le workflow se bloquait là et **le webhook ne répondait jamais** | Le pipeline ne pouvait pas se terminer |
| Le DAST était appelé **avant** le Go/No-Go, donc avant tout déploiement : il n'avait rien à sonder. C'est la cause première de sa simulation | Explique le lot B |
| Le DAST tournait **même quand la décision était STOP**, ce que la barrière de sûreté est censée interdire | Contournement de la barrière |
| Chaque agent était appelé une fois dans le mini-moteur du banc parce que celui-ci laissait passer les Merge au lieu de les attendre : corrigé, le banc a montré que le Go/No-Go aurait été appelé 7 fois et le DAST 3 fois si la sémantique réelle n'était pas respectée | Le banc aurait décrit un pipeline inexistant |

Ordre retenu après correction : contrôles statiques → **barrière de sûreté (Go/No-Go statique)** →
déploiement d'épreuve + tests réels → observation (nominal) → DAST dynamique → **démontage** →
documentation. Le Go/No-Go ne voit plus le DAST (`status: 'PENDING'`, et non `SKIP` : l'analyse
n'a pas été jugée inutile, elle n'a pas encore eu lieu).

### Lot D : la décision cesse de confondre « prouvé » et « contrôlé »

Le constat connu du 4 décembre est **résolu**. Le pipeline répondait `success: true, CONTINUE`
alors que cinq agents étaient en erreur, parce que trois choses le lui permettaient :

| Défaut | Correction |
|---|---|
| `success: true` était **écrit en dur** dans la réponse finale | Le succès suit la décision, et il est qualifié par son niveau de preuve |
| `monitoring_status \|\| 'HEALTHY'` : une supervision qui n'avait rien mesuré déclarait le service **sain** (repli mensonger, contraire à R5) | « NON MESURÉ » |
| Un seul Go/No-Go, appelé avant tout déploiement : il ne pouvait rien prouver | Deux phases : barrière de sûreté, puis décision finale après exécution |

Mesuré sur une instance réelle : « **Prouvé par exécution** — instance démarrée, 15/15 tests
exécutés et réussis, 47 requêtes réelles contre l'instance, supervision / coût / exploitation
mesurés ». La même décision privée de ses preuves tombe à « À retravailler » avec ses six
éléments non prouvés énumérés.

Le livrable gagne une page **PREUVES.md** : ce qui a été exécuté, la commande `curl` qui rejoue
chaque constat, les contrôles non concluants nommés comme tels, et ce qui n'a pas pu être prouvé.
Le panel affiche le niveau de preuve à côté du verdict, et liste le fondement des deux côtés.

Reste : 6 appels envoient encore `=={{ JSON.stringify(...) }}` (préfixe « = » toléré mais fragile) ;
vocabulaire de statut encore hétérogène entre agents d'exploitation.

## Ce qui reste simulé, et ce que « fonctionnel » veut dire

Six agents sont notés C. Leur défaut commun n'est pas un bogue : ils **n'ont rien de réel à
observer**, parce qu'aucune instance de l'application générée ne tourne au moment où ils passent.
Tant que ce socle manque, les rendre « meilleurs » un par un ne change rien. Pour un mémoire de
sécurité informatique, un DAST qui lit des motifs dans un fichier ne démontre rien : il faut une
instance qui réponde, et des constats rejouables.

**Fait le 4 décembre : le socle d'épreuve existe** (`deploy-service/trial.js`). Une instance éphémère
de l'application générée démarre, isolée, sans aucune installation (exécutif figé en lecture seule),
ses tests s'exécutent réellement, les agents peuvent l'interroger et chaque réponse repart avec le
`curl` qui la rejoue ; trois filets indépendants garantissent le démontage. Mesuré par
`bench/socle.js` : 65 vérifications sur les 6 applications du banc, 0 échec. **DevOps 1.3 l'utilise
déjà** — il ne se déclare plus simulé. Les cinq lignes restantes attendent leur câblage.

| Agent | Aujourd'hui | « Fonctionnel » signifie |
|---|---|---|
| ~~**DevOps**~~ 1.3 | **Fait** : déploie réellement, fait exécuter les tests, rend l'instance aux agents suivants | — |
| ~~**DAST**~~ 2.0 | **Fait** : 14 contrôles dynamiques, ~48 requêtes réelles, IDOR à deux comptes, chaque constat rejouable. **Première exécution réelle = une vraie faille trouvée** (voir ci-dessous) | — |
| ~~**Monitoring**~~ 2.0 | **Fait** : 8 sondes HTTP réelles par analyse | — |
| ~~**Cost & Performance**~~ 2.0 | **Fait** : temps de réponse par route, mémoire et processeur mesurés | — |
| ~~**Runtime Feedback**~~ 2.0 | **Fait** : journaux et état du processus relevés, incidents constatés avec leur trace | — |
| **Tests (QA)** — prouvés par analyse | La QA juge le code | ~~Tests exécutés dans l'instance~~ **fait** : exécutés par DevOps 1.3 ; reste à remonter le résultat au Go/No-Go |

**Les six lignes sont traitées.** Reste le câblage dans l'orchestrateur (A.6) pour que le pipeline
réel en bénéficie, et la remontée des preuves au Go/No-Go.

### Un ordre qui n'est pas indifférent : observer avant d'attaquer

L'observation passe **avant** le DAST, et ce n'est pas une préférence. Les sondes d'attaque font
journaliser des erreurs par l'application visée : observer après aurait mesuré les conséquences
d'une campagne d'intrusion au lieu du fonctionnement normal. Mesuré : une ligne d'erreur sur
douze apparaissait ainsi, et la supervision classait l'application en « dégradée » alors qu'un
démarrage propre ne journalise aucune erreur. L'ordre retenu est donc : déploiement d'épreuve →
tests → observation (nominal) → DAST (attaques) → démontage.

Le prérequis commun est donc levé. Ce qui reste n'est plus un problème de conception mais de
câblage : chaque agent doit cesser d'inventer un score et aller interroger l'instance. Reste à
câbler : supervision, coût, exploitation, puis l'intégration dans l'orchestrateur avec démontage
en fin de parcours.

### Ce que la première analyse dynamique réelle a trouvé

Dès sa première exécution contre une instance vivante, le DAST 2.0 a produit un constat
**A05-CORS, gravité élevée**, sur l'application générée :

```
app.use(cors({ origin: true, credentials: true }));
```

`origin: true` renvoie à l'appelant sa propre origine, et `credentials: true` autorise l'envoi
des cookies : **n'importe quel site pouvait donc interroger l'API avec la session de la victime
et lire les réponses.** Le défaut était présent dans *toutes* les applications générées, et
quatre agents d'analyse statique (Code Review, SAST, QA, l'ancien DAST) ne l'avaient jamais vu —
parce qu'on ne le voit pas en lisant le code ligne à ligne, on le voit en envoyant une requête
avec une origine étrangère et en regardant la réponse.

Correction dans le générateur Backend : aucune origine tierce par défaut (l'interface générée
est servie par le même serveur), et une origine distincte doit être déclarée explicitement par
`CORS_ORIGINS`. Les 6 applications du banc repassent leurs 84 tests, et le DAST confirme la
disparition du constat. **C'est l'argument central du mémoire** : une analyse dynamique réelle
trouve ce qu'aucune lecture de code n'avait vu.

### Lot E : ce que l'absence de décisions cachait

Faire décider l'Architect a mis au jour trois défauts qui n'avaient rien à voir avec lui :

| Défaut | Portée |
|---|---|
| Les applications générées n'avaient **aucune contrainte d'unicité métier** : deux comptes pouvaient porter le même numéro, deux membres la même pièce d'identité. Seul `users.username` était unique | Intégrité des données |
| Une violation de contrainte ressortait en **500 « Erreur interne »** : le client ne pouvait pas distinguer « déjà pris » d'une panne du serveur | Six gestionnaires concernés, désormais reliés à une fonction partagée qui répond **409** |
| Les tests générés réutilisaient la **même valeur littérale** (`'Exemple'`) à chaque insertion. Poser une contrainte d'unicité les faisait échouer pour une raison étrangère à ce qu'ils éprouvent | Les fixtures suffixent désormais les champs uniques par un compteur |

À noter sur la méthode : les index sur les clés étrangères, eux, **existaient déjà** — je les avais
crus absents en cherchant dans `server.js` alors que le schéma vit dans `schema.sql`. L'Architect
les déclare donc et les motive, mais ne les introduit pas.

La contrainte est posée dans la **base** (index unique) et non seulement dans le code : une
vérification applicative faite avant l'insertion laisse passer deux écritures simultanées, un
index unique non. Un test généré éprouve le 409, et un septième cas de banc (`unicite`) le garde
en non-régression.

## Première exécution de la chaîne complète sur de vrais cahiers des charges (5 décembre)

`bench/chaine.js` exécute, pour chaque document : Normalizer → Architect → Backend → Frontend →
instance d'épreuve → **tests réellement exécutés** → observation → DAST dynamique → décision
prouvée → démontage. LLM volontairement coupé, donc chemin déterministe seul.

**Ce qui a tenu.** Le socle, les tests réels, les trois agents d'observation, le DAST dynamique et
la décision à trois niveaux ont fonctionné sur les 9 documents, sans intervention. Un document
(VigiFlux) ressort même « Prouvé par exécution ». Le démontage n'a rien laissé derrière lui.

**Ce qui ne tient pas, et c'est la racine.** La lecture des documents :

| Document | Ressources lues | Lecture structurée |
|---|---|---|
| ÉtatsSFD, GrilleSIG, MutuelleDigitale | **0** — rien n'est généré | non |
| BailPro, CapDigital | 1, et le nom est une phrase : `la_direction_dispose`, `le_chef_de_projet_dispose` | non |
| Dormance, RéférenceCrédit, VigiFlux | 1, générique : `intervention`, `produit`, `paiement` | non |
| CaisseNumérique | 3, mais génériques — le document parle de membres, comptes, opérations, crédits | non |

`structured_document: false` sur **les neuf**. Le lecteur déterministe de cahier des charges, conçu
pour du texte de PDF aplati, ne reconnaît pas la forme de ces documents. Conséquence à énoncer
sans détour : **les 143 tests mesurés le 4 décembre portaient sur des applications génériques, pas
sur des applications correspondant aux documents.** Le chiffre était juste, sa lecture était
flatteuse.

**Deux vulnérabilités réelles, trouvées par le DAST et confirmées à la main.**

| Constat | Vérification | Cause |
|---|---|---|
| **A01-IDOR, critique** — un compte lit l'enregistrement d'un autre : `GET /produits/1` → 200 | `curl` rejoué : compte de rôle `user` (sub 3) lisant un enregistrement créé par un autre | Le générateur a une heuristique « catalogue partagé » déclenchée par une **expression sur le nom** (`produits`, `trajets`, `annonces`…). Elle retire le filtre propriétaire — mais n'est déclarée nulle part : `shared: false` dans les artifacts, rien dans `architecture.md`, rien au DAST |
| **A01-PRIVESC, élevé** — `/api/audit` atteint par un compte ordinaire | Vérifié : avec rôles déclarés la route répond 403 ; **sans rôles déclarés, elle est émise sans aucune garde** | `app.get('/api/audit', authMiddleware, (req,res) =>` : `requireRole('admin')` disparaît quand la spécification ne déclare pas de rôles. Le journal qui trace les actions de tous les comptes devient lisible par n'importe lequel |

Le second défaut touche **4 documents sur 9**. Aucun des agents d'analyse statique ne l'avait vu,
pour la même raison que le CORS permissif : il ne se lit pas, il se constate en interrogeant.

### Correction de la lecture (5 décembre) — mesurée

Le lecteur n'était pas en cause : **la forme l'était**. Il attend une ligne par ligne de tableau
(« Nom Texte Oui Unique dans la base »), ce que produit l'extraction d'un PDF. Or le pipeline
annonce accepter aussi un `.docx`, une image et du texte écrit directement, qui arrivent en
tableaux Markdown (`| Nom | Texte | Oui | |`), en cellules séparées par des tabulations, avec des
titres `### 3.1 …` et de l'emphase `**Obligatoire**`.

Plutôt qu'un second analyseur par format, toutes ces formes sont **ramenées à celle qui marche**,
avant toute lecture. Un texte de PDF aplati ne contient ni barre verticale ni tabulation de
cellule : il traverse cette normalisation inchangé, donc le chemin éprouvé n'est pas touché.

| Mesure | Avant | Après |
|---|---|---|
| Ressources lues par document | 0 à 3, **génériques** (`intervention`, `produit`, `la_direction_dispose`) | 4 à 8, **du bon domaine** (`membre`, `compte`, `operation`, `credit`, `echeance`, `reclamation`) |
| Documents donnant zéro ressource | **3 sur 9** | 0 |
| Règles métier lues | 0 | 23 à 45 par document |
| Acteurs lus | 0 | 3 à 5 par document |
| Décisions d'architecture (index) | 0 à 5 | 10 à 24 |
| Tests exécutés dans l'instance | 7 à 14 | 14 à 19 |
| Verdict « prouvé par exécution » | **1 sur 9** | **4 sur 9** |
| A01-PRIVESC (`/api/audit` sans garde) | 4 documents | **0** |

Le privesc a disparu **par effet de bord** : les documents déclarant maintenant leurs acteurs, les
rôles existent et la garde est émise. Le défaut de fond demeure donc entier — une spécification
peut légitimement ne déclarer aucun rôle — et il reste à corriger pour lui-même.

**Correction d'un diagnostic que j'avais posé.** J'avais écrit « `structured_document: false` sur
les neuf ». Ce champ n'existe pas sur ce chemin : je lisais une valeur absente. Le vrai signal
était le nom des ressources. Un indicateur explicite est désormais porté jusqu'à la réponse,
`read_as` : `structure_du_document` ou `mots_cles`. Vérifié : un document structuré donne le
premier, un texte libre le second.

### Les deux vulnérabilités, corrigées à leur racine (5 décembre)

**A01-PRIVESC.** Le journal d'audit est désormais toujours gardé. La cause n'était pas une garde
oubliée : quand la spécification ne déclarait aucun rôle, le système de rôles **entier** était
absent — pas de colonne `role`, pas de `requireRole`, personne pour garder quoi que ce soit. Le
générateur l'assumait (« admin si RBAC, sinon utilisateur authentifié ») et c'était le mauvais
choix : un journal qui enregistre les actions et les identifiants de tous les comptes n'a pas de
lecteur légitime autre qu'un administrateur. Les rôles sont donc activés d'office, et un test
généré éprouve le 403 dans chaque application.

**A01-IDOR.** Le partage devient une décision d'architecture, déclarée à trois endroits :

| Niveau | Ce qui change |
|---|---|
| Architect 5.17 | Décide sur trois critères (racine sans parent, référencée ou nommée comme un catalogue, aucun champ nominatif) et l'écrit dans `architecture.md` avec son motif et la mention « à relire avant toute mise en service » |
| Backend 6.46 | **Obéit** à cette décision ; sa déduction interne ne sert plus que de filet pour les entrées antérieures. `APP_META` déclare `shared_read` et son motif |
| DAST 2.1 | Lit cette déclaration : une lecture croisée assumée n'est plus un constat, mais une **modification** croisée reste critique. Nouveau contrôle **A01-PARTAGE-PII** : une ressource déclarée publique qui porte des champs nominatifs est un constat de gravité élevée |

Le point de méthode : le DAST avait **raison** de signaler le doute, puisque rien ne lui disait que
l'exposition était voulue. On ne l'a pas fait taire — on a rendu la décision explicite, et on a
ajouté le contrôle qui vérifie qu'elle ne couvre pas une fuite de données personnelles.

Mesuré sur les 9 documents : **0 constat du DAST** (contre 2 documents avec un IDOR critique), et
les verdicts « prouvé par exécution » passent de 4 à **6 sur 9**.

### Les deux familles de tests en échec : quatre défauts, dont deux sérieux

Les quatre documents qui échouaient ont livré quatre causes distinctes, et deux d'entre elles
n'avaient rien à voir avec les tests.

| Cause | Nature | Correction |
|---|---|---|
| **Le contrôle réglementaire était INVERSÉ** | La règle « les transactions en espèces d'un montant ≥ 15 000 000 F CFA **sont déclarées** à la CENTIF » faisait dériver la condition `situation = 'declaree'`, parce que le radical « declar » figure dans le texte. La **conséquence** devenait la **condition** : le seuil ne se déclenchait que sur une opération *déjà* déclarée, donc jamais | Un champ de statut ne conditionne plus un seuil. L'asymétrie tranche : un seuil qui se déclenche trop produit un constat — jamais un blocage, par conception — alors qu'un seuil muet est une obligation réglementaire manquée |
| **Une apostrophe échappée une fois de trop** | Les conditions SQL partaient dans un tableau produit par `JSON.stringify`, mais portaient `\'` : le SQL recevait `instrument = \'especes\'`, la requête échouait, le `catch` l'avalait — **le contrôle ne se déclenchait jamais, en silence**. Les deux autres emplois de `\'` dans le générateur sont corrects : là, le SQL est bien dans une chaîne JS entre apostrophes | Apostrophe simple dans ce contexte |
| Un champ unique mais **facultatif** | Le test n'envoyait pas la valeur qu'il prétendait dupliquer : la colonne restait `NULL`, et un index unique SQLite autorise plusieurs `NULL`. Les deux écritures passaient, et le test affirmait un doublon qu'il n'avait jamais créé | Le champ unique est toujours envoyé |
| Chaîne de clés étrangères trop profonde | `reponses → campagnes → solutions → editeurs` : la limite de 2 niveaux laissait `solutions` recevoir une clé littérale, donc un 404 à la création. Le test échouait pour une raison étrangère à ce qu'il éprouve | Limite portée à 4 ; la carte `seen` empêchait déjà les cycles |

Et un défaut de qualité au passage : le libellé d'une règle était coupé à 220 caractères **en plein
mot** (« … ou paraissant sans justification économique ni objet licite, fait l »). Une trace
réglementaire qui ne dit pas quelle règle a été franchie ne vaut rien : la coupe se fait désormais
sur une frontière de mot, par une fonction partagée entre l'application et ses tests — sinon les
deux libellés divergent et la vérification ne retrouve plus le franchissement.

### Résultat : la chaîne complète sur les neuf documents

| Cahier des charges | Ressources | Index | Unicité | Tests | Requêtes DAST | Constats | Verdict |
|---|---|---|---|---|---|---|---|
| BailPro | 6 | 14 | 2 | 16 | 47 | 0 | Prouvé par exécution |
| CaisseNumérique | 6 | 12 | 2 | 20 | 42 | 0 | Prouvé par exécution |
| CapDigital | 8 | 16 | 0 | 15 | 49 | 0 | Prouvé par exécution |
| Dormance | 6 | 15 | 2 | 16 | 47 | 0 | Prouvé par exécution |
| ÉtatsSFD | 5 | 10 | 0 | 15 | 46 | 0 | Prouvé par exécution |
| GrilleSIG | 8 | 21 | 1 | 17 | 49 | 0 | Prouvé par exécution |
| MutuelleDigitale | 7 | 24 | 5 | 16 | 48 | 0 | Prouvé par exécution |
| RéférenceCrédit | 5 | 14 | 1 | 16 | 46 | 0 | Prouvé par exécution |
| VigiFlux | 4 | 11 | 1 | 18 | 40 | 0 | Prouvé par exécution |

**153 vérifications, 0 en échec.** Neuf documents professionnels, lus tels qu'ils sont écrits,
produisent neuf applications qui démarrent dans une instance isolée, passent leurs propres tests,
résistent à une cinquantaine de requêtes d'attaque réelles, et obtiennent un verdict prouvé par
exécution — puis sont démontées sans rien laisser.

### Ce qui reste

Le banc fait son travail : des applications fidèles aux documents échouent là où des applications
génériques passaient.

| Défaut | Portée | État |
|---|---|---|
| **A01-IDOR** sur `categories` et `institutions` | 2 documents | L'heuristique « catalogue partagé » reste non déclarée — à corriger |
| Test généré **E.3 unicité** en échec | BailPro (`numero_registre_commerce`), GrilleSIG (`reference_sfd_production`) | À diagnostiquer |
| Test généré **B4 seuil cumulé** en échec | CaisseNumérique, VigiFlux (`operations.montant` par jour) | À diagnostiquer |

### Ordre de priorité qui en découle

1. **Lecture des documents** — tant qu'elle échoue, tout le reste génère des applications qui ne
   correspondent pas au besoin. C'est le point le plus coûteux du projet.
2. **A01-PRIVESC** — une route d'administration sans garde est une faille, pas une imperfection.
3. **A01-IDOR et l'heuristique de partage** — la décision de rendre une ressource lisible par tous
   appartient à l'Architect, doit être écrite dans `architecture.md` avec son motif, et transmise
   au DAST ; le Backend doit l'appliquer au lieu de la reprendre par expression sur un nom.

## Première ouverture de l'interface dans un navigateur (5 décembre)

Tout le reste était éprouvé : les agents, le socle, l'enchaînement des cent nœuds, la chaîne
complète sur neuf cahiers des charges réels. L'interface, non. Elle était générée, livrée,
comptée en nombre de fichiers — et jamais ouverte. `bench/front.js` lance Chromium et refait,
pour chaque cas, ce que fait un utilisateur : s'inscrire, se connecter, parcourir les ressources,
créer un enregistrement par le formulaire, le retrouver dans la liste, interroger la
documentation, se déconnecter.

**Le premier passage a trouvé cinq défauts, dont deux rendaient l'application inutilisable.**

| # | Défaut | Pourquoi aucun banc ne pouvait le voir | Correction |
|---|---|---|---|
| 1 | **Le serveur généré ne servait pas sa propre interface.** Le service d'hébergement injectait `express.static` dans `server.js` après la génération — donc le panel fonctionnait, et le **ZIP livré à l'utilisateur contenait une interface que son serveur ne servait pas** | Le rattrapage se faisait en aval du générateur : tout banc qui passait par l'hébergement voyait une application correcte | `express.static` + repli `index.html` émis par le Backend (6.51). Le rattrapage reste comme filet pour les applications antérieures |
| 2 | **Toute la logique de la page de connexion était un `<script>` embarqué**, que la politique de sécurité du contenu de la même application (`script-src 'self'`) refuse. La page s'affichait ; la bascule inscription, l'œil du mot de passe et l'envoi du formulaire étaient morts. Le formulaire, privé de son gestionnaire, repartait en POST vers `login.html` servi en statique : **aucune connexion possible** | Le fichier est syntaxiquement valide et le serveur démarre. Seul un navigateur applique une CSP | Le script sort dans `login.js`, servi depuis la même origine. **La CSP n'est pas desserrée** |
| 3 | **Dix appels authentifiés avant de savoir si la session existe** : les vingt gestionnaires `DOMContentLoaded` chargeaient les listes pendant que la garde interrogeait `/api/me`. Dix 401 et dix erreurs de console à chaque visite non connectée, et du code de tableau de bord qui tournait sans session | Il faut un navigateur pour observer l'ordre réel des événements | L'amorçage est retenu jusqu'à la réponse de `/api/me` ; le flux SSE attend la même promesse. Mesuré : un seul appel |
| 4 | **L'interface ne couvrait que les ressources nommées dans `priority_endpoints`.** Un magasin du cahier des charges absent de cette liste disparaissait de l'interface, en silence, alors que le serveur servait sa route. Mesuré sur un cas à sept magasins : **une ressource affichée sur sept** | Le défaut était masqué par le banc lui-même : en partageant un seul objet d'entrée entre Backend et Frontend, le Backend l'enrichissait au passage. Dans n8n ce sont deux requêtes HTTP distinctes. *Un banc qui avantage le produit ne mesure rien* | La spécification est la source, les endpoints ne précisent que les chemins ; les chemins déduits sont déclarés dans `routes_by_convention`. Le banc donne désormais à chaque agent sa propre copie |
| 5 | **Le serveur imposait des énumérations que l'interface ignorait** : `type_piece ∈ cni / passeport / carte_consulaire` était validé à l'écriture, mais le modèle transmis au Frontend portait « string ». Champ de saisie libre, puis 400 pour une valeur que rien, à l'écran, n'interdisait de taper | Les deux côtés sont corrects pris séparément ; seul le remplissage du formulaire comme un utilisateur révèle le désaccord | Le modèle de données sorti du Backend porte les énumérations réellement appliquées ; le Frontend savait déjà les rendre en liste de choix |

Le banc a aussi trouvé **trois défauts dans le banc lui-même** — formulaire cherché sous un mauvais
identifiant, lignes du tableau comptées au lieu des lignes de données (une liste vide en occupe
une), date écrite en dur devenue passée. Ils sont notés ici parce qu'ils rappellent la règle : un
échec de banc n'est pas une preuve de défaut du produit, et un banc trop indulgent n'est pas une
preuve de son absence. Deux exigences du banc étaient d'ailleurs infondées et ont été retirées
après vérification dans le code généré : le montant d'une transaction est réellement **calculé par
le serveur** (poids estimé × prix au kilo, règle de la spécification) et n'a rien à faire dans un
formulaire ; le magasin `users` est délibérément rendu sous le nom `profils`, des deux côtés, pour
ne pas heurter la table des comptes.

**Documentation interactive.** L'application décrit désormais elle-même ce qu'elle sert :
`GET /openapi.json`, authentifié, **dérivé à l'exécution d'`APP_META`** — donc des routes réellement
servies, énumérations comprises. Un onglet « API » lit cette description et exécute chaque appel
avec la session en cours : ce qui s'affiche est la réponse de cette instance, pas un exemple rédigé.
Aucune bibliothèque externe : la CSP n'autorise que la même origine, et on ne la desserre pas pour
une page de documentation. Cet `openapi.json` peut diverger de celui que livre l'Architecte, qui est
l'intention de conception — c'est précisément ce qu'on veut pouvoir constater.

**Reste non éprouvé** : le chemin « amélioration par LLM » du Frontend, et tout ce qui précède est
mesuré **LLM coupé**.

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
