# Feuille de route Forge IA (mise à jour le 5 décembre 2026)

**La seule feuille de route du projet.** Elle absorbe toutes les listes précédentes : P0/P1/P2 de
l'audit, roadmap « L99 » (phases A à E), lots B1 à B4, améliorations futures (thèmes A à D) et le
reste de la revue des agents. Les documents d'origine ont été retirés du dépôt le 5 décembre et
archivés dans le Drive — deux feuilles de route concurrentes, c'est aucune feuille de route.

Comment on travaille est écrit ailleurs, une fois pour toutes : `REGLES-INGENIERIE.md`. Chaque
ligne ci-dessous a un statut vérifié, et l'effort est noté S ≈ une demi-journée, M ≈ un à deux
jours, L ≈ plus de deux jours.

## 1. Bilan de ce qui est fait

| Domaine | Livré | Preuve |
|---|---|---|
| **A · Fiabilité du pipeline** | Transport des appels d'agents (nœuds « Body »), failover LLM gratuit, Go/No-Go honnête, ZIP conforme (CRC), noms de paquets, mode amélioration protégé, SCA à sévérité réelle, adaptateurs Cost/Runtime, Normalizer générique | Générations DiaspoKoli réelles + banc d'essai |
| **Revue des 22 agents** | 0 plantage, 0 faux succès, versions alignées, délais, replis de Switch, simulations déclarées | `REVUE-AGENTS.md`, 68 exécutions au banc |
| **Contrôles fiables** | QA sur le code complet avec preuves et couverture mesurée ; Code Review par fichier ; SAST/Secrets sur le frontend | Anomalies inventées écartées au rejeu |
| **B1 · Sémantique métier** | Catalogue partagé, acteurs imposés, statuts protégés, visibilité du tiers, capacité, notes bornées | 15 scénarios rejoués |
| **B2 · Interactions** | Statut changé par le tiers, vues reçues/envoyées, admin automatique, règles de la spec typées, REWORK livrable | Parcours navigateur |
| **B3 · Suivi et paiement** | Notifications, historique, pièces jointes, échéances, paiement simulé et FedaPay | Parcours navigateur complet |
| **Livrables sans traces de fabrication** | Finition automatique, README professionnel, SECURITY.md exact, libellés humains | 0 étiquette, 0 émoji, 0 mention de l'outil |
| **E · Panel** | Refonte v7 clair/sombre, suivi réel par étape, verdicts honnêtes, crédits Tchavi | Panel 7.2 |
| **A · Socle d'épreuve** | Instance éphémère isolée, exécutif figé, tests réellement exécutés, démontage garanti par trois filets | `bench/socle.js` : 105 vérifications |
| **B · DAST dynamique** | 15 contrôles, ~40 requêtes réelles par application, IDOR à témoin, chaque constat rejouable par un `curl` | Quatre vulnérabilités réelles trouvées et corrigées à leur racine |
| **C · Observation réelle** | Supervision, coût et exploitation mesurent l'instance ; aucun montant sans tarif déclaré | `ERROR` sans instance, jamais de chiffre inventé |
| **D · Verdict prouvé** | Go/No-Go en deux phases, verdict à trois niveaux, `PREUVES.md` dans le livrable | 9 cahiers des charges sur 9 en « prouvé par exécution » |
| **E · Architecte réel** | Index, unicité, cardinalités, décision de partage motivée, `openapi.json` et `architecture.md` | `bench/chaine.js` : 153 vérifications |
| **F · Interface éprouvée** | L'application sert sa propre interface ; parcours complet dans Chromium ; documentation d'API exécutable | `bench/front.js` : 154 vérifications, cinq défauts trouvés |
| **Chaîne complète** | Quatorze cahiers des charges professionnels, du document à l'application interrogée | 667 vérifications des treize bancs sans le Drive (393 pour la chaîne avec ses quatorze PDF), 107 tests d'applications, 0 échec |

## 2. Reste à faire, par priorité

### Les cinq prochains pas, dans l'ordre (5 décembre 2026)

Cet ordre n'est pas arbitraire : chaque pas rend le suivant mesurable.

| # | Pas | Pourquoi maintenant | Effort |
|---|---|---|---|
| **I** | ~~**Mettre les documents au même niveau**~~ **Fait le 5/12** : un `README.md` de carte, `REGLES-INGENIERIE.md` pour la doctrine, neuf documents périmés retirés vers le Drive, `docker-compose.forge.yml` mort supprimé | Deux procédures de déploiement contradictoires ne s'expliquent pas devant un jury | — |
| **II** | ~~**Les onze agents d'analyse dans la chaîne**~~ **Fait le 5/12** : la chaîne sollicite désormais **21 des 22 workflows** sur le code réellement issu des neuf documents — 253 vérifications, 0 échec (contre 153). **Deux défauts réels trouvés** : le ZIP Analyzer ne savait pas lire une archive compressée et annonçait pourtant une extraction réussie (1 entrée sur 22), et la mémoire jetait les entrées qu'elle venait de retrouver — l'Architecte ne recevait jamais les spécifications voisines qu'il demande | revue | — |
| **III** | ~~**Sélecteur de moteur LLM**~~ **Fait le 5/12** : passerelle interne du panel, six moteurs au registre, bascule automatique sur quota atteint ou panne, et une table **« moteur réellement utilisé »** par agent, mesurée et non déduite. Aucune clé de fournisseur ne traverse plus un workflow. Banc `bench/llm.js` : 18 vérifications, dont l'absence de relais ouvert. `switch-llm.sh` supprimé | revue | — |
| **IV-a** | ~~**Orchestrateur × vrais agents**~~ **Fait le 7/12** : `bench/orchestrateur-reel.js`. Aucune réponse d'agent n'est plus écrite à la main — chaque appel exécute le workflow réel. **12 agents réels pilotés par les 102 nœuds**, leurs contrats de sortie vérifiés sur de vraies réponses, le vrai portier arrêtant une demande inexploitable. Deux défauts trouvés : le banc simulé envoyait `user_request` là où l'Orchestrateur lit `userRequest` — il tournait **à demande vide depuis le 4/12** — et le Linter refusait « Entités : a, b, c. » à cause du **point final**. Réserve 2 levée pour la moitié déterministe | revue | — |
| **IV-b** | **Les chemins LLM, branchés.** Le harnais est **écrit et éprouvé** : une variable suffit (`FORGE_LLM_GATEWAY=…`), et le chemin a été prouvé le 7/12 contre une **fausse passerelle**, sans aucune clé — il y a trouvé un défaut réel, un nœud de l'Orchestrateur qui plantait en laissant le webhook **sans réponse** (corrigé en 6.34). Mesure du passage : **12 agents LLM coupé → 21 agents LLM branché**, QA `ERROR` → `PASS`, barrière `REWORK` → `CONTINUE`. Reste à le lancer avec de vraies clés : procédure en quatre étapes dans [`CLES.md`](CLES.md) | **attend le lancement sur le VPS** | S |
| **V** | ~~**Mesure de couverture de la spécification**~~ **Faite le 6/12** : `bench/couverture.js` compare ce que le document DÉCLARE à ce qui en a été LU, et fait **échouer la chaîne** sur une lecture manifestement vide. Calibré sur les onze cahiers des charges, il a bloqué les deux qui se lisaient mal — et le défaut n'était dans aucun agent : l'extraction PDF collait les cellules des tableaux, les vingt-deux agents lisaient fidèlement un texte déjà détruit (règle **R12**). Corrigé dans `pdf-extractor/extraction.js`, partagé par le service et les bancs ; le lecteur de spécification sait désormais lire un bandeau d'acteurs en capitales et moissonner des règles en prose. **Les onze documents se lisent, aucun signal bloquant** | revue | — |

Le proxy du socket Docker (tâche 24, isolement par conteneur) reste à faire sur le VPS : sans lui,
`TRIAL_RUNNER=auto` retombe sur le lanceur par processus, dont l'isolement est déclaré honnêtement
mais partiel.


### Priorité 1 — Preuves en conditions réelles (prochain lot)
| # | Tâche | Origine | Effort |
|---|---|---|---|
| 1.19 | ~~**Un service embarque-t-il ce qu'il exige ?**~~ **Fait le 7/12** : `bench/images.js` suit les `require()` de proche en proche depuis le point d'entrée de chaque Dockerfile. Il a trouvé que **`llm.js` (la passerelle, 5/12) et `extraction.js`/`lisibilite.js` (le correctif R12, 6–7/12) n'étaient copiés dans aucune image** : deux lots prouvés par leurs bancs et inlivrables. Tous les bancs exécutaient le code depuis le dépôt ; aucun ne regardait l'artefact de déploiement | validation des clés, 7/12 | — |
| 1.18 | ~~**Éprouver les clés : « configuré » n'est pas « répond »**~~ **Fait le 7/12** : `GET /llm/epreuve` sur la passerelle interne envoie une question de huit jetons à chaque moteur gratuit configuré et nomme la cause de chaque refus (quota, clé refusée, crédits, modèle disparu). Les moteurs **payants sont écartés** par défaut, l'épreuve n'est **pas consignée** au journal des agents, et huit contrôles l'éprouvent hors ligne contre de faux fournisseurs | clés posées le 7/12 | — |
| 1.16 | ~~**La mesure ne voyait que ce qui manque, jamais ce qui est inventé**~~ **Fait le 7/12** : signal `acteurs_inventes`, qui compare les acteurs LUS à ceux que le document DÉCLARE, les deux ramenés à la même forme. Il a trouvé huit faux rôles sur PharmaGarde, tirés de son glossaire. `acteursDeclares` sait maintenant lire un tableau `Acteur \| Nature \| Droits` et la forme « Nom : description » | PharmaGarde, 7/12 | — |
| 1.17 | ~~**Un tableau `Catégorie \| Règle` n'était pas lu**~~ **Fait le 7/12** : CrimeStopper déclare onze règles ainsi, Forge en lisait trois — le moissonneur cherchait des marqueurs (« doit », un pourcentage) et « statut est parmi : … » n'en porte aucun. Le document dit lui-même que ce sont des règles : on lit sa structure au lieu de deviner le sens | CrimeStopper, 7/12 | — |
| 1.15 | ~~**Un champ coupé en deux par un retour à la ligne**~~ **Fait le 7/12** : le chemin « nom d'entité sur deux lignes » découpait les champs ligne par ligne au lieu de joindre le texte d'abord. Le journal d'audit d'Ekklesia rend désormais ses sept champs exacts — `identifiant_entite`, `ancienne_valeur`, `nouvelle_valeur`, `date_et_heure` | Ekklesia, 7/12 | — |
| 1.12 | ~~**Cycle d'amélioration des applications générées**~~ **Fait le 7/12** : `bench/cycle.js` génère une application, y écrit de vraies données, la remet en ZIP, la fait améliorer et **redéploie par-dessus la même base**. Trois scénarios — nouvelle ressource (différentiel), **second tour** (le cycle est-il un cycle ?), nouveau champ (régénération complète). **6 ressources sur 6 préservées valeur par valeur**, y compris après deux améliorations. Trois défauts réels trouvés : rien ne chargeait les modules d'amélioration (ressource en 404 avec tests verts), l'ajout n'était déclaré nulle part (le second tour l'aurait réécrit — règle **R14**), et le serveur imposait des énumérations qu'il ne déclarait pas (R9). **Périmètre déclaré : le mécanisme ; la compréhension de la demande est au LLM** | demandé le 6/12 | — |
| 1.13 | **Éprouver l'interface d'une application AMÉLIORÉE dans un vrai navigateur.** `bench/cycle.js` vérifie que la ressource ajoutée entre dans `index.html` et reçoit son `frontend/ui_<x>.js`, mais c'est un contrôle sur les fichiers livrés. `bench/front.js` ouvre Chromium sur des applications de première génération seulement : le parcours réel sur une v1.1 (le nouvel écran s'ouvre, le formulaire crée, la ligne apparaît) n'est pas mesuré | banc du cycle, 7/12 | M |
| 1.14 | **Version sémantique cohérente** : le gestionnaire de versions et l'analyseur de ZIP travaillent en `1.0` → `1.1`, le paquet généré naît en `1.0.0`. Le livrable annonce donc `1.1` là où on attendrait `1.1.0`. Sans conséquence mesurée, mais à aligner avant soutenance | banc du cycle, 7/12 | S |
| 1.10 | ~~**Dire pourquoi un document est illisible, et quoi y changer**~~ **Fait le 6/12** : un PDF scanné ressortait en « spec trop courte (0 caractères) » — on accusait le contenu alors que le fautif était le fichier, sans aucun conseil. `pdf-extractor/lisibilite.js` diagnostique le document (aucune couche texte, couche trop pauvre, texte collé, encodage cassé), le diagnostic traverse l'Orchestrateur jusqu'au Linter, et chaque refus porte son remède : réexport depuis la source, OCR, tableaux réels, incorporation des polices. Seuils mesurés sur les onze documents et deux témoins réels | question posée le 6/12 | — |
| 1.11 | ~~**Le rapport de sécurité doit renvoyer aux sources officielles**~~ **Fait le 6/12** : chaque constat du DAST (19) et du SAST (17) porte sa catégorie OWASP Top 10, sa fiche CWE, son aide-mémoire OWASP et l'exigence ASVS — **55 URL, toutes appelées et répondant en HTTP 200**. Les cinq règles SAST sans catégorie en ont reçu une. Les CWE cités sont uniquement ceux dont MITRE **autorise** le mappage, d'après un relevé daté de son API (`bench/cwe-mappage.json`) : CWE-613 est interdit depuis sa dépréciation. Quand aucun CWE autorisé ne correspond, l'absence est **déclarée** (R11). `SECURITY.md` gagne une section « Vérifier ces constats » et distingue enfin ce qui est **attesté par construction** de ce qui est **prouvé par exécution**. Huitième banc : `bench/sources.js` | question posée le 6/12 | — |
| 1.9 | ~~**Le Spec Linter doit réclamer un modèle de données absent**~~ **Fait le 6/12** : quatre façons reconnues de déclarer un modèle (énumération, tableau de champs, champs typés, routes explicites), calibrées sur les onze cahiers des charges — dix déclarent, **PickUp est refusé** avec les quatre formes acceptées écrites dans le remède. La Forge ne devine plus un modèle de données. Trois règles de lisibilité du document ajoutées au passage (voir 1.10) | banc de couverture, 6/12 | — |
| 1.7 | ~~**Décision prouvée par exécution**~~ **Fait le 4/12** (lot D) : Go/No-Go 1.8 en deux phases, verdict à trois niveaux, page PREUVES.md dans le livrable, panel aligné. Le faux succès relevé par le banc (`success: true` avec cinq agents en erreur) est corrigé à sa racine — y compris un repli `monitoring_status || 'HEALTHY'` qui déclarait le service sain sans l'avoir mesuré | revue, banc orchestrateur | — |
| 1.6 | ~~**Câblage dans l'Orchestrateur**~~ **Fait le 4/12** : barrière de sûreté avant le déploiement d'épreuve, instance transmise aux quatre agents dynamiques, DAST après l'observation, démontage en fin de parcours. Banc `bench/orchestrateur.js` (100 nœuds, 5 scénarios, 27 vérifications) : **trou V3 comblé**, et il cachait quatre défauts dont un bloquant — `Merge2` affamé par `If HEALTHY`, donc le webhook ne répondait jamais | revue V3 | — |
| 1.8 | ~~**L'interface, ouverte dans un vrai navigateur**~~ **Fait le 5/12** (lot F) : `bench/front.js` lance Chromium et refait le parcours d'un utilisateur sur les 7 cas — inscription, ressources du cahier des charges, création par le formulaire, documentation exécutée, déconnexion. 154 vérifications, 0 échec. **Trou V4 comblé, et il cachait cinq défauts dont deux bloquants** : le serveur généré ne servait pas sa propre interface (le ZIP livré était inutilisable seul) et la page de connexion était entièrement morte, son script étant refusé par la CSP de l'application elle-même | revue V4 | — |
| 1.0 | ~~**Socle d'épreuve**~~ **Fait le 4/12** : `deploy-service/trial.js` — instance éphémère isolée de l'application générée, exécutif figé (l'app n'installe rien), interrogation par les agents avec `curl` rejouable, démontage garanti par trois filets. Banc `bench/socle.js` : 65 vérifications sur 6 applications, 0 échec. Chemin conteneur écrit mais **non éprouvé ici** (pas de démon Docker) : à valider sur le VPS | revue | — |
| 1.1 | ~~**Exécuter `npm test`**~~ **Fait le 4/12** : DevOps 1.3 fait exécuter les tests de l'application dans son instance (12 à 16 tests selon le cas, tous verts) et rend le résultat. **Reste** : remonter ce résultat au Go/No-Go pour que la QA devienne prouvée par exécution | B4, roadmap B | S |
| 1.2 | ~~**DAST dynamique**~~ **Fait le 4/12** : DAST 2.0 — 14 contrôles, ~48 requêtes réelles contre l'instance, IDOR à deux comptes, chaque constat rejouable par un `curl`. **Première exécution réelle : une vraie faille trouvée** (CORS permissif avec cookies, présent dans toutes les applications générées, invisible aux quatre agents statiques) et corrigée dans le Backend 6.43 | B4, revue (DAST note C) | — |
| 1.3 | ~~**Monitoring / Cost / Runtime**~~ **Fait le 4/12** : les trois mesurent l'instance (8 sondes de disponibilité ; temps de réponse par route, mémoire et processeur ; journaux et incidents avec leur trace). Un coût en dollars n'est rendu que si un tarif est déclaré (`COST_HOURLY_USD`) — jamais inventé. Sans instance : `ERROR`, aucun score | revue (notes C) | — |
| 1.4 | **Valider FedaPay en sandbox** avec ta clé ; ajouter Kkiapay ou Mobile Money si nécessaire | B4 | S |
| 1.5 | ~~Rejouer une génération DiaspoKoli réelle~~ **Fait le 25/11** : 4 défauts trouvés et corrigés (table `users` en double, lignes de tableau PDF dans les règles, QA en ERROR sur réponse coupée, express 4.18 vulnérable) ; à rejouer après import | revue | S |

### Priorité 2 — Qualité des applications générées
| # | Tâche | Origine | Effort |
|---|---|---|---|
| 2.1 | Rôles exclusifs déclarés dans la spec (voyageur / expéditeur) et écrans dédiés | B4 | M |
| 2.2 | Règles « avant » (annulation gratuite 24 h avant le départ) et remboursements | B4 | M |
| 2.3 | ~~**OpenAPI généré**~~ **Fait le 4/12** (lot E), ~~**documentation interactive**~~ **faite le 5/12** (lot F) : l'application sert `GET /openapi.json` **dérivé à l'exécution de ses propres routes** (il peut donc diverger de celui de l'Architecte, qui est l'intention — et c'est ce qu'on veut pouvoir constater), et un onglet « API » exécute chaque appel avec la session en cours. Pas de Swagger UI : la politique de sécurité du contenu n'autorise que la même origine, et on ne la desserre pas pour une page de documentation | roadmap B, revue Architect | — |
| 2.4 | i18n français / anglais des interfaces générées | roadmap B | M |
| 2.5 | Vrai job CI dans le dépôt généré (tests, construction d'image, déploiement) à la place de `echo Deploy` | revue DevOps | S |

### Priorité 2 bis — Richesse des applications générées (repris de `ameliorations-futures`, retiré du dépôt)

Chaque ligne garde le principe : **générateur déterministe**, et « plus riche » ne veut jamais dire
« moins sûr ». Les entrées livrées depuis (actions groupées, filtres par colonne, PWA, OpenAPI,
colonne calculée, pièces jointes) ont été retirées de la liste.

| # | Tâche | Garantie de sécurité associée | Effort |
|---|---|---|---|
| 2.6 | **Workflows de statut** : transitions déclarées (`nouveau → en_cours → resolu`, jamais l'inverse) | Validation serveur des transitions, 409 sinon | M |
| 2.7 | **Concurrence optimiste** : contrôle de `updated_at` sur les écritures | 409 au lieu d'écraser en silence la modification d'un autre | S |
| 2.8 | **Suppression douce + corbeille** : `deleted_at` au lieu d'un `DELETE` dur, restauration par l'administrateur | Purge planifiée, corbeille scopée propriétaire | M |
| 2.9 | **Relations affichées en ligne** dans la vue détail (les commandes d'un client) | Requêtes scopées propriétaire | M |
| 2.10 | **Journal structuré + identifiant de requête** par appel | Traçabilité exploitable par un agrégateur, corrèle avec le journal d'audit | S |
| 2.11 | **Arrêt gracieux** + `/ready` distinct de `/health` | Fermeture propre de la base au `SIGTERM` | S |
| 2.12 | **Jeton CSRF double-submit** en défense en profondeur du `SameSite=strict` déjà posé | Jeton non-HttpOnly comparé à un en-tête sur les écritures | S |
| 2.13 | **Gestion des sessions** : lister ses sessions actives, en révoquer une précise | Au-delà du « se déconnecter révoque tout » actuel (`token_version`) | M |
| 2.14 | **2FA / TOTP** optionnel (RFC 6238, HMAC-SHA1 natif, zéro dépendance) + codes de secours | Aucune requête externe | M |
| 2.15 | **Force du mot de passe** : jauge, refus des mots de passe trop faibles (liste embarquée) | Vérification hors ligne, aucune fuite vers un service tiers | S |
| 2.16 | **Bulletin d'en-têtes de sécurité** : page récapitulant CSP, HSTS, nosniff et leur état | Matériau d'audit directement lisible | S |
| 2.17 | **Finitions d'interface** : en-têtes de tableau collants, états vides illustrés, squelettes de chargement, graphiques d'évolution | SVG en ligne, zéro dépendance externe — la CSP stricte reste intacte | M |
| 2.18 | **Export `.xlsx`** en plus du CSV | Générateur déterministe, neutralisation de formule déjà en place | M |

### Priorité 3 — Robustesse et hygiène du pipeline
| # | Tâche | Origine | Effort |
|---|---|---|---|
| 3.1 | Vocabulaire de statut unique PASS / WARN / FAIL / ERROR (+ champ métier : HEALTHY, REWORK…) | P2 audit, revue | S |
| 3.2 | Passer les 6 appels `=={{ JSON.stringify(...) }}` au format « Body » | revue Orchestrateur | S |
| 3.3 | Renommer les nœuds historiques « Mistral / Groq » en « LLM principal / secours » (références `$()` comprises) | P2 audit | S |
| 3.4 | ~~Banc d'essai de bout en bout de l'Orchestrateur~~ **Fait le 4/12** : `bench/orchestrateur.js`, 102 nœuds, 5 scénarios, 37 vérifications | revue | — |
| 3.5 | Intégration continue GitHub : banc + tests des générateurs à chaque push | revue | S |
| 3.6 | Mémoire : réindexer si la clé d'embeddings revient (vecteurs Mistral et locaux non comparables) | revue Knowledge | S |
| ~~3.7~~ | ~~Rejouer au banc le chemin « amélioration par LLM » du Frontend~~ — **fait le 23 décembre 2026** par `bench/adversaire.js` et `bench.js` ; il a révélé que ce chemin livrait du code de modèle non vérifié | revue Frontend | S |
| **3.8** | **Décider du mode amélioration du Frontend.** C'est le SEUL endroit où Forge accepte du code écrit par un modèle. Il est désormais contenu (contrôle d'ajout, CSP) et déclaré, mais un contrôle statique d'un JavaScript arbitraire n'est jamais sûr. La correction de fond est celle du Backend : le modèle propose des changements d'interface dans un vocabulaire fermé (filtre, colonne, tri, regroupement), les gabarits écrivent le code. Elle retire la retouche libre d'app.js : c'est une décision de produit, à prendre avant soutenance | banc de l'adversaire, 23/12 | L |

### Priorité 4 — Multi-plateforme (phase C)
| # | Tâche | Effort |
|---|---|---|
| 4.1 | PWA installable de première classe : cache hors ligne en lecture, icônes adaptatives, ergonomie tactile | M |
| 4.2 | Option « API seule » (backend sans interface) pour Flutter / React Native | S |
| 4.3 | Export Capacitor (application mobile native) comme artefact optionnel | L |
| 4.4 | Piles TypeScript (NestJS) et Python (FastAPI) annoncées dans le panel | L |

### Priorité 5 — Efficience (phase D)
| # | Tâche | Effort |
|---|---|---|
| 5.1 | Cache de normalisation : même spec → réutiliser le modèle structuré (économie de crédits) | S |
| 5.2 | Paralléliser QA et Documentation avec les scanners | M |
| 5.3 | Budget de jetons par agent, documenté et affiché dans le panel | S |
| 5.4 | Profils « rapide » (démonstration) et « qualité » dans le panel | S |

### Priorité 6 — Panel (phase E, reste)
| # | Tâche | Effort |
|---|---|---|
| 6.1 | Lien d'aperçu de l'app déployée directement dans le livrable | S |
| 6.2 | Comparaison de deux versions d'une application (ce qui a changé) | M |
| 6.3 | Affichage du résultat de `npm test` et du DAST dynamique (après 1.1 et 1.2) | S |

### Priorité 7 — Mémoire de Master
| # | Tâche | Effort |
|---|---|---|
| 7.1 | Jeu de spécifications de référence (bibliothèque, DiaspoKoli, marketplace, tâches) et tableau de mesures : durée, crédits, tests, scores, défauts trouvés | M |
| 7.2 | Chapitre méthode : règles d'ingénierie R1–R7, principe « LLM = compréhension, déterministe = code sûr », banc d'essai | M |
| 7.3 | Chapitre résultats : avant / après de la revue (tableau de synthèse de `REVUE-AGENTS.md`) | S |

Effort : S ≈ une demi-journée, M ≈ un à deux jours, L ≈ plus de deux jours.

### Priorité 0 — Design thinking (voir `DESIGN-THINKING.md`)
| # | Tâche | Statut | Effort |
|---|---|---|---|
| 0.1 | **« Ce que Forge a compris »** : aperçu corrigeable avant génération ; génération confirmée sans nouvel appel LLM | **Prototype fait** (panel 7.3, Normalizer 1.23) — à valider en réel | — |
| 0.2 | Tests utilisateurs (5 personnes, 5 tâches, SUS) | À faire après déploiement | M |
| 0.3 | Parcours par rôle dans l'app générée (« Mes trajets », « Réservations reçues ») | À prototyper | M |
| 0.4 | Page « Preuves » dans le livrable (tests exécutés, DAST, règles appliquées ou non) | Après 1.1–1.2 | S |
| 0.5 | Gabarits de spécification par domaine ; estimation coût/durée avant lancement | Plus tard | S |

### Priorité 0 bis — Banc de cas réels : neuf cahiers des charges (4 décembre 2026)

Neuf cahiers des charges professionnels ont été rédigés à partir d'un corpus réglementaire réel
(microfinance UEMOA et Bénin). Ils vivent dans le Drive du projet, **jamais dans ce dépôt**, et ne
sont **jamais réécrits pour plaire au pipeline** : chaque échec de lecture ou de génération est un
défaut de Forge à corriger, pas un défaut du document.

| # | Cahier des charges | Ce qu'il met à l'épreuve | État |
|---|---|---|---|
| C1 | **CaisseNumérique** — épargne et crédit d'un SFD | Forme complète d'un cahier des charges : tableaux de champs, exigences numérotées, glossaire | **Lu et généré** : 6 ressources, 44 règles appliquées, 17/17 tests |
| C2 | **VigiFlux** — surveillance LBC/FT et déclarations CENTIF | Règles d'agrégat : cumul par personne et par jour, opérations liées, fractionnement, seuils datés | **Lu et généré** : 4 ressources, 33 règles appliquées, 16/16 tests |
| C3 | **Dormance** — comptes dormants et restitution des avoirs | Échéances en années (8, 10, 20, 30), pénalité en pourcentage d'un solde, preuve documentaire obligatoire, acteurs externes | **Lu et généré** : 6 ressources, 42 règles appliquées, 14/14 tests |
| C4 | **Référence Crédit** — consentements et rapports BIC | Délais en cascade entre trois parties (5, 15, 10, 30, 60 jours), quota annuel par personne, purge par ancienneté | **Lu et généré** : 5 ressources, 50 règles appliquées, 14/14 tests |
| C5 | **ÉtatsSFD** — rapport annuel réglementaire | Colonnes calculées (variation, ratios), saisie de masse, contrôles de cohérence, validation hiérarchique, consolidation d'un réseau | **Lu et généré** : 5 ressources, 50 règles appliquées, 14/14 tests |
| C6 | **BailPro** — contrats de crédit-bail | Validité conditionnelle d'un enregistrement (nullité si une mention manque), relation tripartite, calculs financiers, délais légaux d'inscription | **Lu et généré** : 6 ressources, 61 règles appliquées, 14/14 tests |
| C7 | **Grille SIG** — évaluation comparative des SIG | Notation pondérée, questionnaire dynamique, comparaison côte à côte : forme non-CRUD | **Lu et généré** : 8 ressources, 38 règles appliquées, 16/16 tests |
| C8 | **Mutuelle Digitale** — plateforme mutualisée multi-SFD | Cloisonnement multi-institutions : Forge cloisonne par utilisateur, jamais par organisation | **Lu et généré** : 7 ressources, 43 règles appliquées, 15/15 tests |
| C9 | **Cap Digital** — pilotage d'un projet de digitalisation | Hiérarchie à trois niveaux, dépendances, avancement calculé, application sans aucun montant | **Lu et généré** : 8 ressources, 39 règles appliquées, 16/16 tests |

**Protocole, pour chaque cas :** passer le document dans le pipeline tel quel → relever chaque écart
(lecture de la spec, modèle compris, code généré, contrôles) → corriger l'agent fautif → **rejouer le
banc complet et les tests des applications de référence** (DiaspoKoli, bibliothèque, tâches,
CaisseNumérique) pour prouver l'absence de régression → consigner la correction dans `RUNBOOK.md`.
L'optimisation (coût, durée, parallélisme) vient **après** que les neuf cas passent, pas avant.

**Mesuré le 4 décembre 2026** (extraction PDF réelle par `pdf-parse`, chaîne Normalizer → Architect →
Backend rejouée au banc, LLM coupé donc chemin déterministe seul) : les neuf documents sont lus, les
neuf applications se génèrent et **passent la totalité de leurs tests de sécurité et métier
(136 tests, 0 échec)**. Les quatre applications de référence et les 68 exécutions du banc des agents
restent au vert.

**Repris en entier le 5 décembre 2026**, cette fois jusqu'à l'application interrogée et démontée
(`bench/chaine.js` : Normalizer → Architect → Backend → Frontend → instance isolée → tests réels →
observation → DAST dynamique → Go/No-Go → démontage) : **153 vérifications, 0 échec, les neuf
documents en « prouvé par exécution »**, 40 à 48 requêtes réelles du DAST par application, 0 constat
critique ou élevé. Toujours LLM coupé — c'est le pire cas, et c'est celui qu'il fallait connaître.

**Les trois familles manquantes ont été construites** (Backend 6.41, mesuré le 4 décembre 2026) :

| Famille | Mécanisme | Cas servis | Preuve |
|---|---|---|---|
| Colonne calculée | Agrégat sur les lignes filles (`somme des X validés diminuée des Y`) et expression dans la ligne (`(A − B) × 100 / B`). La colonne n'existe pas en base : elle est calculée à la lecture et jamais acceptée en écriture | C1 (solde), C5 (variation), C8 (solde) | Test généré : la valeur envoyée par le client est ignorée |
| Seuil déclaratif | Montant unitaire ou cumul par personne et par période au-delà d'un seuil : franchissement constaté, horodaté, tracé dans `seuils_franchis`, administrateur notifié. Rien n'est bloqué — la règle est déclarative. Registre `GET /api/seuils`, réservé à l'administrateur | C1 (LBC/FT), C2 (CENTIF) | Test généré : rien sous le seuil, constat au seuil |
| Cloisonnement | Le compte porte son organisation ; la clé est imposée par le serveur et chaque lecture comme chaque écriture est filtrée par une sous-requête sur le compte connecté. Un compte sans organisation ne voit aucune donnée nominative | C8 | Test généré : un compte d'une autre organisation ne voit ni la liste ni la ligne par identifiant (404) |

**Ce qui reste :** chaque application liste encore 26 à 55 exigences en « À implémenter » dans l'en-tête
de son `server.js` — délais réglementaires en années (C3), chaînes de délais entre trois parties (C4),
nullité conditionnelle d'un contrat (C6), notation pondérée (C7). Elles sont déclarées, jamais passées
sous silence.

**Écarts déjà connus, à traiter comme défauts de Forge :**
- ~~L'extraction aplatit les tableaux~~ **Corrigé (Normalizer 1.25)** : les tableaux de champs sont
  reconstitués, y compris cellule qui déborde, en-tête replié et en-tête reporté en haut de page.
- ~~Ressources parasites tirées des titres~~ **Corrigé** : une phrase d'introduction n'est plus prise
  pour un en-tête, une ligne numérique n'est plus prise pour un titre, un sigle ne nomme plus une
  ressource. Le chemin LLM réel reste à mesurer : seul le chemin déterministe est prouvé ici.
- Règle d'agrégat (C2), cloisonnement par organisation (C8) et colonne calculée (C5) restent à
  construire dans le générateur.
- `server.js` atteint 149 ko sur C7, pour un plafond de lecture QA de 170 ko : le serveur est donc lu
  en entier, seul le frontend généré est tronqué, et la QA le déclare (`analysis_scope` « partiel »).
  Au-delà de huit ressources, le backend lui-même serait tronqué.

## 3. Ordre conseillé

1. **Les cinq pas** en tête de la section 2 : I est fait, II à V ferment les trois réserves que le
   `README.md` affiche sans les atténuer. C'est l'argument le plus fort pour la soutenance, et il
   se construit dans cet ordre.
2. **3.5** (intégration continue sur chaque poussée) dès que II est fait : six bancs lancés à la
   main finissent par ne plus être lancés.
3. **Priorité 2 et 2 bis** : qualité perçue et richesse des applications. 2.12 à 2.16 d'abord —
   ce sont les lignes que le jury d'un mémoire de sécurité lira en premier.
4. **Priorité 4** (multi-plateforme) à la lumière du chapitre 7 de `REGLES-INGENIERIE.md` : une
   nouvelle cible entre avec son générateur déterministe et son banc, ou n'entre pas.
5. **Priorité 7** (mémoire) en continu, alimentée par les mesures des étapes précédentes — et non
   rédigée à la fin à partir de souvenirs.
