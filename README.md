# Forge IA

Un pipeline multi-agents (n8n) qui transforme un **cahier des charges** — texte, PDF, DOCX ou
image — en une **application web sécurisée**, déployée, interrogée dynamiquement et livrée avec
ses preuves.

Mémoire de Master en sécurité informatique — IFRI / UAC.

Ce que Forge produit aujourd'hui : une application Node.js / Express / SQLite, avec son interface,
sa suite de tests, sa documentation d'API interactive, son journal d'audit et son dossier de
preuves. Ce qu'elle produira : d'autres piles, et des cibles mobiles — aux conditions écrites
au chapitre 7 de `REGLES-INGENIERIE.md`.

---

## Le principe

> **Le LLM comprend, le déterministe écrit.**

Un modèle de langage lit le cahier des charges humain — là où il est irremplaçable. Le code, la
base, l'authentification, les rôles et la sécurité sortent de **générateurs déterministes
vérifiés**. Un LLM ne peut jamais relever un score de sécurité ni lever un blocage.

C'est ce choix qui rend les applications reproductibles et auditables, et c'est l'inverse des
générateurs qui confient tout au modèle.

---

## Par où commencer

| Je veux… | Document |
|---|---|
| comprendre **comment on travaille** ici, avant d'écrire une ligne | [`deploy/vps/REGLES-INGENIERIE.md`](deploy/vps/REGLES-INGENIERIE.md) |
| **déployer, mettre les clés, lancer les bancs** | [`deploy/vps/RUNBOOK.md`](deploy/vps/RUNBOOK.md) |
| **mettre les clés dans `.env.vps`**, et savoir laquelle va où | [`deploy/vps/CLES.md`](deploy/vps/CLES.md) |
| savoir **où en est chaque agent**, avec des chiffres mesurés | [`deploy/vps/REVUE-AGENTS.md`](deploy/vps/REVUE-AGENTS.md) |
| savoir **ce qui reste à faire**, par priorité | [`deploy/vps/FEUILLE-DE-ROUTE.md`](deploy/vps/FEUILLE-DE-ROUTE.md) |
| comprendre **pour qui** et **pourquoi** on construit ça | [`deploy/vps/DESIGN-THINKING.md`](deploy/vps/DESIGN-THINKING.md) |

Il n'y a **pas** d'autre document de pilotage dans ce dépôt, et c'est volontaire : au 5 décembre
2026 il y en avait dix-sept, dont deux procédures de déploiement contradictoires. L'historique et
le matériau de rédaction vivent dans le Drive (document « ARCHIVE — Forge IA »).

---

## Ce qu'il y a dans le dépôt

```
deploy/vps/workflows/     22 workflows n8n — les agents et l'Orchestrateur
deploy/vps/bench/         les onze bancs d'épreuve + leurs cas (cases/*.json)
deploy-service/           service de déploiement + socle d'épreuve (trial.js)
memory-service/           mémoire vectorielle (RAG)
pdf-extractor/            extraction PDF / DOCX / image, isolée de n8n (extraction.js : partagé avec les bancs)
frontend-forge-ia/        le panel
docker-compose.vps.yml    les six conteneurs — le SEUL compose de production
```

**Ce qui n'y est pas, et n'y sera jamais** : les cahiers des charges (ils vivent dans le Drive ;
les bancs les lisent par `FORGE_SPECS_DIR`) et les clés (lues par `$env` depuis `.env.vps`,
ignoré par git).

---

## Les onze bancs

Rien ne s'importe dans n8n sans être passé par eux. Chacun prouve une chose que les autres ne
peuvent pas prouver.

```bash
node deploy/vps/bench/bench.js /chemin/vers/une-app-generee   # les agents, tels qu'importés
node deploy/vps/bench/apps.js                                 # les applications + leurs tests
node deploy/vps/bench/socle.js                                # instances réelles, démontage
node deploy/vps/bench/orchestrateur.js                        # le câblage des 102 nœuds
node deploy/vps/bench/front.js                                # l'interface, dans Chromium
node deploy/vps/bench/llm.js                                  # la passerelle de modèles
node deploy/vps/bench/sources.js                              # les sources officielles du rapport
node deploy/vps/bench/cycle.js                                # v1.0 → amélioration → v1.1 → v1.2
node deploy/vps/bench/orchestrateur-reel.js                   # les 102 nœuds × les agents RÉELS
node deploy/vps/bench/images.js                               # chaque service embarque ce qu'il exige
FORGE_SPECS_DIR=… node deploy/vps/bench/chaine.js             # la chaîne, sur de vrais CDC
node deploy/vps/bench/revue.js                                # agrège, et échoue s'il reste un échec
```

Le détail de chaque banc est dans le RUNBOOK.

---

## L'état, en une ligne

Au 6 décembre 2026, sur **quatorze cahiers des charges professionnels** passés en PDF, comme en
production : **treize lectures sur quatorze couvrent leur document**, treize applications démarrent, passent leurs
tests et résistent au DAST — et **la quatorzième est refusée avant génération**, parce que son document
ne déclare aucun modèle de données. 7 interfaces sur 7 s'ouvrent et s'utilisent dans un vrai
navigateur. **694 vérifications des treize bancs, 0 en échec** — total calculé par `revue.js` lui-même, et non recopié : il avait dérivé de trente unités avant qu'on le lui fasse additionner.

> Ce chiffre dépend de ce que le banc a sous la main, et la revue le dit maintenant ligne par ligne. Ici, `chaine.js` n'a pu lire que **11 conversions Markdown** (23 vérifications) au lieu des **14 PDF** du Drive, qui en donnent **393** — dernière mesure sur le corpus complet le 7 décembre 2026 — et `sources.js` a tourné sans réseau (16 au lieu de 18). Les cahiers des charges ne sont pas dans le dépôt : ils vivent dans le Drive, et `FORGE_SPECS_DIR` désigne leur dossier.

Une application générée **s'améliore sans perdre ses données** : on demande une ressource ou un
champ de plus, la v1.1 se redéploie par-dessus la base existante, et chacune des six ressources
remplies en v1.0 est retrouvée **valeur par valeur** — y compris après deux améliorations
successives. Ce banc a trouvé trois défauts réels, dont un qui livrait une v1.1 où la ressource
demandée répondait 404 pendant que les tests passaient et que la version montait.

Et chaque constat de sécurité est désormais **vérifiable à la source** : catégorie OWASP Top 10,
fiche CWE, aide-mémoire OWASP, exigence ASVS — 55 URL, appelées une par une pour s'assurer qu'elles
répondent. Les CWE cités sont uniquement ceux dont MITRE autorise l'usage, d'après un relevé daté de
son API : CWE-613, qu'on prendrait pour « jeton sans expiration », est interdit depuis sa
dépréciation.

Ce refus de PickUp est le résultat le plus important de la journée : la Forge dit « ton document ne déclare
pas ses données, voici les quatre façons de le faire » au lieu de prendre des intitulés d'écran pour
des entités. De même, un PDF scanné ne s'entend plus répondre « spécification trop courte » : il
reçoit la cause (aucune couche texte) et le remède (réexport depuis la source, ou OCR).

Car une application qui tourne n'est pas une application fidèle. Depuis le 6 décembre, la chaîne
compare ce que le document **déclare** à ce qui en a été **lu**, et échoue sur une lecture
manifestement vide. C'est la mesure qui manquait le plus — et elle a trouvé, le jour même, un
défaut qui franchissait tous les autres bancs : l'extraction PDF collait les cellules des tableaux,
si bien que deux documents arrivaient détruits chez les vingt-deux agents, qui les lisaient
fidèlement. Corrigé dans `pdf-extractor/extraction.js`, désormais partagé par le service et les
bancs (règle R12).

**21 des 22 workflows travaillent sur du code issu de vrais documents** : la chaîne porte
désormais le Spec Linter, les onze agents d'analyse (QA, Documentation, Code Review, SAST, SCA,
Secrets, Tests L0, Version Manager, ZIP Analyzer, Knowledge Memory) et l'observation. Le seul
restant est l'Orchestrateur, éprouvé séparément avec des agents simulés.

Le choix du moteur de langage se fait dans le panel, onglet **Moteurs** : l'ordre d'essai, la
bascule automatique quand un gratuit est épuisé, et surtout **quel moteur a réellement répondu**
par agent — mesuré, pas déduit. Aucune clé de fournisseur ne traverse plus un workflow.

Une réserve reste, écrite sans l'atténuer : **tout est mesuré LLM coupé**. Depuis le 7 décembre,
en revanche, **l'Orchestrateur pilote les agents réels** : douze d'entre eux, par les 102 nœuds,
avec leurs contrats de sortie vérifiés sur de vraies réponses. Et cette mesure a établi une
frontière nette : LLM coupé, la revue qualité ne peut pas s'exécuter, la barrière de sûreté rend
REWORK, et **la moitié dynamique du pipeline est inatteignable par la chaîne**. C'est exactement
ce que les clés ouvriront. La troisième — « on mesure que l'application marche, pas qu'elle couvre la
spécification » — est levée depuis le 6 décembre.

Une limite subsiste, nommée plutôt que tue : sur PickUp, les « ressources » retenues viennent de
puces d'écran (authentification, portefeuille, tableau de bord) et non d'un modèle de données, que
ce document ne déclare nulle part. La mesure de couverture ne peut pas le reprocher au lecteur —
elle ne compare qu'à ce qui est déclaré. C'est au Spec Linter de réclamer un modèle de données
absent, et il ne le fait pas encore.

Une leçon du 7 décembre, qu'il faut dire : la passerelle de modèles et le correctif
d'extraction PDF étaient **prouvés par leurs bancs et inlivrables** — leurs fichiers n'étaient pas
copiés dans les images. Tous les bancs exécutaient le code depuis le dépôt, où tout est là. Aucun
ne regardait l'artefact de déploiement. `bench/images.js` le fait désormais, et c'est la règle R10
appliquée au bon objet : en production, la condition d'usage est l'image, pas le dépôt.

Les chiffres à jour sont dans `REVUE-AGENTS.md`, régénérés par les bancs eux-mêmes — ils ne
peuvent pas dériver.
