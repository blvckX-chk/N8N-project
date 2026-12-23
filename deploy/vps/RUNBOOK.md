# Runbook de déploiement — Forge IA (VPS)

Procédure complète de déploiement et d'exploitation de Forge IA sur un VPS,
derrière Caddy + Cloudflare. Rédigé à partir du déploiement réel (toutes les
embûches rencontrées sont documentées dans « Dépannage »).

- **Panel** : `https://forge.<domaine>` → conteneur `forge-panel`
- **Apps générées** : `https://app.<domaine>` → `forge-deploy` (proxy « app active »)
- **Réseau privé** : `forge_net` (aucun port applicatif publié ; seul Caddy expose 80/443)

---

## 1. Architecture

```
Navigateur ──HTTPS──> Cloudflare (proxied) ──TLS──> Caddy (videos-gen-caddy-1)
                                                       │  tls internal (Full mode)
                                   ┌───────────────────┼─────────────────────┐
                                   │                   │                     │
                         forge.<domaine>       app.<domaine>         kora.<domaine>
                                   │                   │                     │
                            forge-panel:3000   forge-deploy:4099        web:80
                                   │                   │
                         (réseau forge_net)   (proxy -> app active 4100-4140)
```

Services sur `forge_net` (définis dans `docker-compose.vps.yml`) :
`forge-n8n` (orchestrateur + 22 agents), `forge-memory`, `forge-extractor`,
`forge-semgrep`, `forge-deploy`, `forge-panel`.

---

## 2. Pré-requis

- Docker + Docker Compose sur le VPS.
- Un domaine géré par **Cloudflare** (proxied / nuage orange), mode SSL/TLS = **Full**.
- Deux enregistrements DNS **proxied** vers l'IP du VPS :
  - `forge.<domaine>` (panel)
  - `app.<domaine>` (apps déployées)
- Le réseau `forge_net` doit exister (créé par `docker-compose.vps.yml`).

### 2.1 Fichier `.env.vps` (NE JAMAIS committer)

```bash
# Générer les secrets : openssl rand -hex 24
N8N_ENCRYPTION_KEY=   # STABLE — ne plus jamais changer après le 1er démarrage
TCHAVI_API_KEY=       # clé passerelle Tchavi (sk-tch-...)
MISTRAL_API_KEY=      # optionnel : uniquement pour les embeddings RAG
GROQ_API_KEY=         # optionnel (non utilisé par défaut)
MEMORY_TOKEN=
FORGE_USER=forge
FORGE_PASS=           # mot de passe du panel
FORGE_DOMAIN=forge.<domaine>
FORGE_APP_DOMAIN=app.<domaine>
```

⚠️ `--env-file` refuse les lignes de commentaire et les espaces : **que des `CLÉ=VALEUR`**.
Vérifier le nombre de clés : `grep -c '=' .env.vps`.

---

## 3. Déploiement initial

```bash
cd /root/infra/forge-ia
git pull origin <branche>

# Construire et démarrer tous les services
docker compose -f docker-compose.vps.yml --env-file .env.vps up -d --build

# Importer + activer les 22 workflows
bash deploy/vps/import-workflows.sh
```

Le script `import-workflows.sh` : copie les JSON → `n8n import:workflow` →
active chaque workflow → **redémarre n8n** (obligatoire pour enregistrer les
webhooks de production, dont `/webhook/pipeline`).

### 3.1 Redéploiement complet (workflows + socle d'épreuve)

Le socle d'épreuve vit dans l'image `forge-deploy` : les workflows seuls ne suffisent plus.

```bash
cd /root/infra/forge-ia
git pull origin claude/forge-ia-system-twbfql

# 1. Reconstruire le service de déploiement (il embarque désormais trial.js et
#    l'exécutif figé des instances d'épreuve) et redémarrer n8n pour qu'il voie
#    la variable TRIAL_URL.
docker compose -f docker-compose.vps.yml --env-file .env.vps up -d --build forge-deploy forge-n8n forge-panel

# 2. Le socle doit s'annoncer prêt. « runtime_modules » doit valoir 141.
curl -s http://127.0.0.1:4001/health | python3 -m json.tool

# 3. Importer et activer les workflows (IDs stables : met à jour, pas de doublon)
bash deploy/vps/import-workflows.sh

# 4. Contrôle : les cinq agents qui dépendent du socle doivent le voir
docker exec forge-n8n printenv TRIAL_URL        # -> http://forge-deploy:4001
```

À l'étape 2, `trial.ready` doit être `true`. S'il est `false`, l'image a été construite
sans son exécutif figé : reconstruire sans cache (`--no-cache forge-deploy`).

**Isolement, à savoir avant la soutenance.** `TRIAL_RUNNER=auto` cherche un démon Docker
*depuis l'intérieur* de `forge-deploy`. Il n'y en a pas tant que le mandataire de socket
n'est pas en place : le socle utilisera donc **le repli processus**, y compris sur le VPS.
Ce n'est pas un défaut caché — `GET /health` annonce le lanceur retenu et sa raison, et
chaque rapport d'agent porte l'isolement réellement obtenu. Pour passer au conteneur, voir
la tâche « proxy du socket Docker ».

### 3.2 Re-déploiement des workflows seuls (mise à jour rapide)

Les workflows ont des **IDs stables** → ré-importer **met à jour** (pas de doublon).
Simplement :
```bash
git pull origin <branche>
bash deploy/vps/import-workflows.sh
```

> **Wipe du volume n8n** : nécessaire UNIQUEMENT si un ancien import a créé des
> workflows à IDs aléatoires (doublons). Sinon, ne pas vider le volume.
> ```bash
> docker compose -f docker-compose.vps.yml --env-file .env.vps stop forge-n8n
> docker compose -f docker-compose.vps.yml --env-file .env.vps rm -f forge-n8n
> docker volume rm forge-ia_forge_n8n_data   # confirmer le nom : docker volume ls | grep n8n
> docker compose -f docker-compose.vps.yml --env-file .env.vps up -d forge-n8n
> # ATTENDRE ~10s puis réimporter
> bash deploy/vps/import-workflows.sh
> ```

---

## 4. Caddy (reverse-proxy TLS)

Caddy tourne dans un **autre projet** (ici `videos-gen`, conteneur
`videos-gen-caddy-1`). Le Caddyfile est **monté** depuis
`/root/infra/kora/videos-gen/Caddyfile`.

### 4.1 Blocs à ajouter au Caddyfile

```caddyfile
forge.<domaine> {
    encode zstd gzip
    request_body {
        max_size 50MB
    }
    tls internal
    reverse_proxy forge-panel:3000
}

app.<domaine> {
    encode zstd gzip
    request_body {
        max_size 50MB
    }
    tls internal
    reverse_proxy forge-deploy:4099
}
```

⚠️ **PIÈGES CADDY (vécus)** :
1. **`request_body` DOIT être multi-ligne.** `request_body { max_size 50MB }`
   sur une seule ligne → `Unexpected next token after '{' on same line` → Caddy
   **crash-loop silencieux** (lit la config, sort en code 1, sans erreur dans
   `docker logs --tail`). Diagnostiquer avec :
   `docker run --rm -e DOMAIN=<kora> -v .../Caddyfile:/etc/caddy/Caddyfile:ro caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`
2. **Ne PAS éditer le Caddyfile avec `sed -i` ou un éditeur qui réécrit le
   fichier** : un bind-mount de **fichier unique** s'attache à l'inode. `sed -i`
   change l'inode → le conteneur reste collé à l'ANCIEN contenu. Éditer avec
   `cat > fichier <<'EOF' … EOF` (tronque sur place, préserve l'inode) **ou**
   recréer le conteneur après édition.
3. **Pas de doublon de bloc** (`ambiguous site definition`). `{$DOMAIN}` se
   résout aussi en un domaine — ne pas le redéfinir explicitement.

### 4.2 Attacher Caddy au réseau `forge_net` (permanent)

Sinon : Caddy sert le TLS mais renvoie **502** (upstreams `forge-panel`/`forge-deploy`
injoignables). Rendre permanent dans le compose de Caddy (`docker-compose.prod.yml`) :

```yaml
  caddy:
    # ... (reste inchangé)
    networks:
      - default
      - forge_net

networks:
  forge_net:
    external: true
```

Puis : `docker compose up -d --force-recreate caddy`.

Vérifier : `docker inspect videos-gen-caddy-1 --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}'`
→ doit afficher `forge_net videos-gen_default`.

### 4.3 Recharger Caddy après modif du Caddyfile

```bash
docker exec videos-gen-caddy-1 caddy validate --config /etc/caddy/Caddyfile
docker exec videos-gen-caddy-1 caddy reload --config /etc/caddy/Caddyfile
```

---

## 5. Moteurs de langage — le sélecteur du panel

Les agents n'appellent **plus aucun fournisseur directement**. Ils s'adressent tous à une
passerelle interne du panel (`http://forge-panel:3001/llm/chat`, jamais publiée, jamais routée
par Caddy), qui :

- essaie les moteurs **dans l'ordre choisi dans le panel**, onglet « Moteurs » ;
- s'arrête au premier qui répond ; bascule sur le suivant en cas de quota atteint (429), de
  crédits épuisés (402), de clé refusée, de panne (5xx) ou de silence ;
- consigne, pour chaque appel, **quel moteur a réellement répondu**, pour quel agent, en combien
  de temps et pour combien de jetons.

### Conséquences, à connaître

- **Les clés ne vivent plus que dans le panel.** Une clé de fournisseur ne traverse plus jamais
  un workflow n8n. Les variables `TCHAVI_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`,
  `MISTRAL_API_KEY`, `OPENROUTER_API_KEY` et `FALLBACK_LLM_*` se déclarent sur `forge-panel`.
- **`switch-llm.sh` a été supprimé.** Il réécrivait le modèle dans les fichiers de workflow et
  exigeait un réimport : ce n'était pas un choix, c'était une manœuvre. Le panel fait mieux, à
  chaud, et dit ce qui s'est réellement passé.
- **Un moteur sans clé n'est jamais appelé** : il apparaît « clé absente » dans le panel.
- **`LLM_GATEWAY_TOKEN`** est une barrière interne. Sans lui, quiconque atteint `forge_net`
  relaierait des clés payantes. Le même jeton se donne à `forge-panel` et à `forge-n8n`.

### Les trois profils

Un agent ne nomme pas un modèle, il nomme un **profil** — et chaque moteur dit quel modèle il
met derrière. Un fournisseur qui renomme ses modèles ne casse donc rien.

| Profil | Qui l'emploie | Intention |
|---|---|---|
| `code` | Architect, QA, Frontend (amélioration) | Le meilleur modèle disponible |
| `rapide` | Spec Normalizer | Lecture d'un document : vitesse et coût |
| `doc` | Documentation | Rédaction : un modèle bavard suffit |

Chaque modèle se surcharge sans reconstruire d'image : `GROQ_MODEL_CODE`, `TCHAVI_MODEL_DOC`,
`CEREBRAS_MODEL_RAPIDE`, et ainsi de suite.

### Vérifier

```bash
# Depuis le VPS, sur le réseau interne :
docker exec forge-n8n wget -qO- http://forge-panel:3001/llm/etat | head -c 400
```

Dans le panel, onglet **Moteurs** : l'ordre d'essai, les moteurs sans clé, et la table
« Moteur réellement utilisé » par agent. Cette table est **mesurée**, pas déduite de la
configuration — c'est la différence entre croire qu'on tourne sur Tchavi et le savoir.

## 6. Stratégie soutenance

- **Pré-générer** la veille une app complexe sur **Sonnet** (preuve de qualité :
  ZIP + app déployée + scores de sécurité).
- Pour un **run live court** (< 3 min) : dans le panel, onglet **Moteurs**, placer un moteur
  gratuit et rapide (Groq, Cerebras) en tête — la bascule est immédiate, sans réimport.
- Une génération Sonnet complète peut dépasser 7 min → le panel attend **20 min**
  (ne jamais dépendre d'un run live long pendant la soutenance).

---

## 7. Dépannage

| Symptôme | Cause | Remède |
|---|---|---|
| Panel : `webhook "POST pipeline" is not registered` (404) | Orchestrateur inactif ou n8n non redémarré | `bash deploy/vps/import-workflows.sh` (ré-importe + active + redémarre) |
| Panel : « délai dépassé » mais ZIP généré | Sonnet > 7 min | Déjà corrigé (timeouts 20 min). Sinon profil `fast`. |
| `app.<domaine>` → **525** (SSL handshake failed) | Caddy ne sert pas ce domaine (bloc non chargé / reload échoué) | Vérifier nom conteneur Caddy, `validate`, `reload` |
| `app.<domaine>` → **502** | Caddy up mais upstream injoignable | Attacher Caddy à `forge_net` (§4.2) |
| Tous domaines → **521** | Caddy down (crash-loop) | Voir §4.1 piège 1 (`request_body` multi-ligne), `validate` |
| Caddy `Restarting (1)` sans erreur visible | Erreur d'adaptation avalée par `caddy run` | Lancer `caddy validate` (affiche l'erreur exacte) |
| `ambiguous site definition` | Bloc en double, ou `{$DOMAIN}` == domaine explicite | Dé-dupliquer le Caddyfile |
| App déployée : lien interne au lieu de `app.<domaine>` | App déployée avant l'ajout du proxy | Re-générer, ou `POST forge-deploy:4001/preview {"name":"..."}` |

### Commandes de diagnostic utiles
```bash
# Workflows actifs
docker exec forge-n8n n8n list:workflow --active=true
# Proxy preview actif ?
docker logs --tail 5 forge-deploy | grep 4099
# Logs n8n en direct pendant une génération
docker logs -f forge-n8n
# Tester les domaines
curl -s -o /dev/null -w "%{http_code}\n" https://forge.<domaine>
curl -s -o /dev/null -w "%{http_code}\n" https://app.<domaine>
```

---

## 8. Sécurité

- Aucun port applicatif publié (uniquement 80/443 via Caddy).
- Secrets uniquement dans `.env.vps` (gitignored) et lus par `$env` dans n8n.
- Cloudflare proxied → l'IP d'origine est masquée ; `tls internal` côté origine.
- **Durcissement SSH** (à faire en dernier, ordre anti-lockout) :
  1. Installer sa clé publique dans `~/.ssh/authorized_keys`.
  2. **Tester** une connexion par clé dans une 2e session.
  3. **Seulement ensuite** désactiver l'auth par mot de passe
     (`PasswordAuthentication no` dans `/etc/ssh/sshd_config`), puis
     `systemctl restart ssh`.

---

## 9. Changelog des agents (traçabilité des `_version`)

Chaque sortie d'agent porte un champ `_version`. Il est **incrémenté à chaque
changement fonctionnel** de l'agent, pour retracer quelle build a produit une sortie.

| Agent | Version | Date | Changement |
|---|---|---|---|
| Spec Normalizer | 1.28 | 2026-12-06 | **Le lecteur de structure jetait ce qu'il avait trouvé.** Deux gardes `return null` — moins de deux tableaux de champs — annulaient TOUTE la lecture : les acteurs et les exigences déjà rassemblés partaient avec. Or un document peut parfaitement déclarer ses rôles et ses règles sans porter un seul tableau de champs. Le lecteur RAPPORTE désormais ce qu'il a trouvé, et l'appelant conditionne les seules **ressources** — une ressource sans champ déclaré produirait une table vide, ce qui serait pire. Nouveau mode de lecture déclaré : `structure_partielle` (acteurs et règles lus, ressources déduites par mots-clés), et `structured_document` ne vaut plus vrai que si les ressources viennent vraiment de la structure. Ajout : un acteur annoncé par une **bannière en capitales** (« LE VOYAGEUR », « ADMIN ») est lu, y compris quand l'extraction PDF laisse devant un reste d'emoji (« nn ADMIN »). Et l'expression qui lit une ligne de tableau d'acteurs ne travaille plus que dans un vrai tableau, reconnu à son en-tête : appliquée à une liste à puces elle fabriquait de faux rôles (« Validation » depuis « • Validation KYC des voyageurs »). Mesuré sur DiaspoKoli : 0 acteur avant, les 3 exacts après (voyageur, expéditeur, admin) ; les neuf cahiers des charges financiers inchangés |
| Le modèle n'écrit plus de code nulle part | `Agent_Frontend_V6.41`, `bench/front.js`, `bench/agents-fixtures.js` | 2026-12-23 | **Refonte du mode amélioration du Frontend, seul endroit où Forge acceptait du code de modèle.** Le modèle ne reçoit plus le app.js : il traduit la demande en DIRECTIVES dans un vocabulaire fermé — colonnes, libellé, tri, taille de page, suppression, filtre — exactement comme il propose des types au Backend, et un nœud de vérification contrôle chacune (opération connue, écran et champ existants, valeurs bornées ; un refus ne réfléchit jamais la valeur refusée). Les gabarits les appliquent ; sans directive, chaque réglage garde sa valeur d'avant. Quatre nœuds retirés (le chemin d'écriture de code), cinq ajoutés. **La vérification contrôle la forme, le générateur décide de l'effet** : un filtre n'existe que sur un champ que le SERVEUR sait filtrer, et `_filterMeta` est le miroir de sa liste blanche — un menu ajouté côté interface seulement aurait été un filtre qui ne filtre rien. « Ajoute un filtre par statut » sur un champ texte est donc rendu « sans effet », avec sa raison : c'est un changement de modèle de données, qui relève du Backend et du gestionnaire de versions. Ce qui sort du vocabulaire est déclaré non applicable, jamais écrit en code libre ; tout manque rend WARN. Preuve par exécution dans Chromium (tâche 1.13) : colonnes et libellé dans l'ordre, 25 par page présélectionné, et `/emprunts?sort=date_retour_prevue&order=asc&page=1&limit=25` accepté par le serveur. Deux défauts de mes propres bancs en chemin : l'écoute des requêtes était posée APRÈS le chargement de la liste, donc vide — elle enregistre désormais depuis l'ouverture et force un rechargement ; et un premier correctif appelait `fixtures(os.tmpdir())`, qui aurait parcouru tout /tmp — les entrées qui ne dépendent d'aucune application sont passées au niveau du module. La règle `FORGE_IDENT` compte quatre copies identiques. **694 pour les treize bancs, 0 en échec, 0 faux succès** |
| Le banc de l'adversaire modèle | `bench/adversaire.js`, `bench/agents-fixtures.js`, Backend V6.60, Frontend V6.40, Architecte V5.21, Normaliseur V1.35 | 2026-12-23 | **Une injection SQL dans le schéma des applications générées, par un identifiant venu d'un modèle.** Le banc confronte chaque agent qui appelle un modèle — liste DÉRIVÉE des workflows — à huit comportements hostiles (muet, illisible, panne, tronqué, hors sujet, usurpation, scores extrêmes, injection) et vérifie six invariants. Premier passage : quatorze échecs sur trois agents. (1) **Le Normaliseur et l'Architecte transmettaient tels quels les noms de ressource du modèle**, et le Backend écrivait `CREATE TABLE IF NOT EXISTS livre; DROP TABLE users;-- (` dans `schema.sql`, exécuté au démarrage, en rendant PASS. **Les requêtes paramétrées ne protègent que les VALEURS : un identifiant ne se paramètre pas.** Frontière posée là où le code s'écrit — le Backend refuse tout identifiant porteur de syntaxe, quoi qu'aient fait les agents en amont — et les deux consommateurs du modèle écartent EN ENTIER une réponse qui échoue au contrôle. La règle `FORGE_IDENT`, dupliquée par nécessité dans trois workflows, est vérifiée identique par le banc. (2) **Le Frontend est le seul endroit où Forge acceptait du code de modèle** : un app.js était livré s'il MENTIONNAIT quatre noms de fonction — un commentaire suffisait. Le banc y a fait passer un code qui supprimait les données de l'utilisateur en même origine puis les exfiltrait par navigation, les deux classes que la CSP ne couvre pas. Contrôle désormais DÉRIVÉ de la base (toute fonction qu'elle définit doit rester définie ; aucune primitive dangereuse introduite ni plus fréquente qu'en base), présenté pour ce qu'il est : une défense en profondeur, la frontière restant la CSP. Décision de fond inscrite en tâche 3.8. (3) La panne du modèle **ne renvoyait aucune réponse** au webhook du Frontend (sortie d'erreur reliée à rien). (4) **L'Architecte reprenait son champ `agent` dans la réponse du modèle.** (5) Le Backend refusait une spécification… en livrant treize fichiers, et sans jamais dire pourquoi : `hasErrors` était calculé avant l'ajout de l'erreur. Deux conventions en sortent, écrites dans CLAUDE.md : `degraded` au premier niveau pour tous, et **PASS veut dire « tout ce qui a été demandé a été fait »** — c'est le détecteur de faux succès de la revue, plus ancien, qui l'a imposé. Deux défauts du banc lui-même, vus et corrigés : il affichait « ok » pour l'Architecte dont l'entrée **n'atteignait jamais le modèle**, et le contrôle R5 de `bench.js` passait à vide pour la même raison depuis le 10 décembre ; d'où l'invariant I0 — une réponse légitime doit être acceptée, sinon un garde-fou qui refuse tout passerait tout. Tâche 3.7 faite. 62 vérifications ; **667 pour les treize bancs, 0 faux succès** |
| Le modèle muet mais conforme | `Agent_QA_V5.18`, `Agent_Architect_V5.20`, `bench/bench.js` | 2026-12-10 | **La porte Go/No-Go pouvait être ouverte par un modèle qui ne répond rien.** En parcourant le chemin IV-b de bout en bout — banc → vraie passerelle `llm.js` → fournisseur de substitution — la chaîne est passée de 12 à 21 agents, la QA de ERROR à PASS et la porte de REWORK à CONTINUE… alors que le fournisseur ne renvoyait que `{}`. Les garde-fous R5 existants n'attrapaient que l'ILLISIBLE, jamais le VIDE : une réponse parsable sans contenu passait pour « analysé, rien trouvé ». Deux agents étaient concernés. La QA rend désormais ERROR (mon premier garde-fou se laissait défaire par `coverage: 0`, une valeur par défaut posée en amont — la couverture est MESURÉE, jamais fournie par le modèle, et n'avait rien à faire dans ce test). L'Architecte route vers son repli déterministe et **se déclare** : son `degraded: true` était effacé par DEUX nœuds de mise en forme successifs, au même endroit de la chaîne que la provenance du Backend trois jours plus tôt — la dernière marche reconstruit l'objet, et ce qu'elle n'énumère pas cesse d'exister. Le banc a gagné un mode `llm_vide` sur tous les agents, et il ne met en cause qu'un agent ayant **réellement appelé** le modèle : accuser sans savoir si le chemin a été emprunté, c'est accuser à tort — il l'a fait une fois avant d'être corrigé. **Conséquence à écrire : le résultat « 21 agents » avait été obtenu PAR le défaut ; corrigé, un modèle muet laisse la chaîne à 12 et la porte à REWORK.** Traçabilité ajoutée au passage : le journal consigne l'HÔTE réellement joint, car « groq » est un identifiant de registre qui peut désigner un substitut local. 2 vérifications ; **605 pour les douze bancs** |
| Deux modes de génération | `Agent_Backend_V6.59`, `bench/generation.js` | 2026-12-07 | **L'agent Backend n'avait aucun chemin LLM — et annonçait pourtant `generation_method: "groq"` EN DUR, soit un moteur qui n'avait jamais tourné.** Il a maintenant deux modes, `deterministe` (défaut) et `llm`, et le second est conçu pour ne RIEN affaiblir : **le modèle ne produit jamais de code dans le Backend** (le Frontend, lui, en acceptait — voir l'entrée du 23 décembre), il propose des descripteurs de type dans le vocabulaire fermé que `classifyField` accepte déjà. Tout le code exécuté reste écrit par les gabarits, donc une injection de prompt dans la spécification ne peut au mieux produire qu'un descripteur refusé. Un nœud de vérification refuse poste par poste et **nomme** la cause (type hors vocabulaire, bornes inversées, valeur piégée, champ inventé, champ protégé, clé étrangère, ressource inventée) ; passerelle muette ou réponse illisible → sortie déterministe, dégradée et déclarée (R5). Le gain mesuré est de sécurité : une énumération déclarée fait générer une **liste blanche côté serveur** avec rejet en 400, absente du déterministe. Quatre trouvailles en chemin : le SBOM portait `new Date()` sous un commentaire annonçant « deterministe » (l'horodatage est désormais fournissable, et la reproductibilité octet pour octet devient vérifiable) ; `Format Standard Output` perdait la provenance à la dernière marche ; les bornes numériques venaient déjà de la spécification, et une proposition qui la contredit ne gagne pas ; et `classifyField` typait déjà `disponible` en booléen — l'heuristique avait raison toute seule, ce que le banc dit au lieu de le taire. 31 vérifications ; **605 pour les douze bancs** |
| IV-b, contrôle préalable et relevé | `bench/orchestrateur-reel.js`, `bench/fausse-passerelle.js` | 2026-12-07 | **Deux manques avant de lancer IV-b, et une de mes affirmations corrigée.** (1) Le banc déclenche une vingtaine d'appels de modèle et l'ordre place le payant en dernier : tous les gratuits en panne, chaque appel cascade puis consomme des crédits, sans rien dire avant. Il interroge donc `/llm/epreuve` d'abord, imprime qui répond, et **s'arrête sans rien démarrer** si personne ne peut répondre (code 2) — `FORGE_LLM_PAYANT=1` pour inclure le payant en acceptant la dépense. (2) Un relevé final dit quel moteur a servi quel agent, pour combien de jetons : sans lui, « 21 agents fonctionnels » ne dit ni par quel moteur ni à quel coût. Mon premier jet lisait un `dernier_moteur` **inexistant** et aurait affiché « ? » partout — une colonne vide d'apparence crédible ; corrigé sur la forme réelle de `etat()`, lue dans le code. Les deux chemins sont rejouables sans clé par `bench/fausse-passerelle.js` (modes `muet` et `repond`). **Et la mesure a démenti mon pronostic : avec la passerelle branchée le banc tourne 12 agents, pas 21.** L'étendue de la chaîne dépend de la porte Go/No-Go, pas du LLM ; et seuls **6 agents sur 21 possèdent un chemin LLM** (Spec Normalizer, Architect, QA, Documentation, Frontend par son chemin « improve », Knowledge/Memory pour ses vecteurs) — `Agent_Backend`, le générateur de code, n'en a aucun. « 12 → 21 » était une projection jamais mesurée : **un nombre qu'on n'a pas mesuré n'est pas une mesure** |
| Surcharges sans fil | compose, `llm.js`, `bench/images.js` | 2026-12-07 | **Quatrième validation blanche, et le défaut le plus instructif de la série.** Le registre annonçait chaque nom de modèle « surchargeable par variable d'environnement », et CLES.md promettait une correction « sans reconstruire ». Les deux étaient faux : `--env-file` sert à la substitution `${VAR}` **dans le compose**, pas à peupler l'environnement du conteneur, et le compose ne transmettait que les clés. Les quatre noms de modèles corrigés dans `.env.vps` n'ont donc jamais quitté l'hôte, et l'épreuve a réannoncé les anciens. **Une surcharge qui ne peut pas atteindre le processus n'est pas une surcharge.** Et le banc de la passerelle ne pouvait pas le voir : il pose `process.env` lui-même, donc il prouve que le code LIT la variable sans jamais emprunter le chemin de production — R12, un défaut qui passe tous les bancs est en amont de tous les bancs. `llm.js` rend désormais la liste exhaustive des variables qu'il lit (`variablesLues()`, dérivée du registre, 35 entrées), les 25 surcharges sont câblées sur `forge-panel` seul, et le banc des images confronte les deux **dans les deux sens** : une variable lue sans fil échoue, une variable transmise que plus personne ne lit est signalée comme vestige. Échec et code de sortie 1 éprouvés en retirant une ligne. 2 vérifications ajoutées ; images 29, **945 pour les onze bancs** |
| Lecture de la liste servie | `CLES.md` | 2026-12-07 | **Ma propre commande de diagnostic était ambiguë.** Pour extraire les modèles gratuits d'OpenRouter, j'ai fait filtrer la réponse entière de `/llm/modeles` par `grep ':free'`. Or cette réponse contient aussi les noms **configurés**, dans `profils.<profil>.nom` : le nom périmé est donc réapparu dans la sortie, et j'ai failli le confirmer à partir d'une chaîne que j'avais moi-même écrite. **Un nom qu'on a écrit soi-même ne confirme rien** — c'est le même défaut que les numéros CWE de mémoire, déplacé dans le shell. Le seul champ qui tranche est `connu`, calculé contre la liste servie ; la preuve logique tenait d'ailleurs dans la sortie précédente (la variante sans `:free` marquait 7 fragments communs, une variante servie en aurait marqué 8 et aurait été reconnue). CLES.md dit maintenant de lire `servis` du moteur visé, et pourquoi ne pas filtrer la réponse entière |
| Candidats de modèles | `llm.js` (`proches`) | 2026-12-07 | **Premier emploi réel de `/llm/modeles` : quatre moteurs sur cinq portaient un nom périmé** — et mes candidats étaient en partie absurdes. La proximité par fragments proposait `llama-prompt-guard-2-86m` (classifieur de garde) pour remplacer un modèle de conversation, et `mistral-ocr-latest` puis `mistral-code-fim-latest` pour le profil « code » : de l'OCR et du remplissage de trou. **Une proximité de nom ne sait rien d'une capacité**, et les catalogues mêlent conversation, audio, vecteurs, modération et OCR sous la même route `/models`. Les familles non conversationnelles sont désormais écartées, par leur nom — ce qui est dit pour ce que c'est : une exclusion lexicale, pas un contrôle de capacité, donc le nombre d'écartés est rendu plutôt qu'effacé. Le choix final reste humain, et CLES.md le dit. 3 vérifications ajoutées ; passerelle 40, **945 pour les onze bancs** |
| Provenance des images | `*/Dockerfile`, compose, `bench/images.js` | 2026-12-07 | **Troisième validation blanche, et mon contrôle de la veille était creux.** J'avais fait vérifier que `llm.js` **existe** dans l'image du panel : il existait déjà avant le changement, donc le contrôle passait sur une image périmée sans rien apprendre. **Présence n'est pas version.** Et `git pull` manquait de la séquence que j'avais dictée — une construction depuis une source non mise à jour réussit parfaitement et produit une image sans le changement, sans aucun signal. Chaque image déclare désormais, par `ARG`/`ENV FORGE_COMMIT` fourni par le compose depuis git, **le commit dont elle est née** ; la valeur se relit par `docker exec <service> printenv FORGE_COMMIT`, donc sans passer par le code applicatif — un contrôle identique pour les cinq services, celui écrit en Python compris. La passerelle l'annonce aussi dans `/llm/etat` (`build`), pour qu'un diagnostic ne porte jamais sur un code qu'on croit déployé. Le banc vérifie que chaque Dockerfile le déclare, que le compose le transmet, et il imprime la séquence complète, constat compris. Il a fallu au passage lui apprendre la forme développée de `build:` — **un analyseur qui ne connaît que la forme du jour tombe au premier changement**. 10 vérifications ajoutées ; images 27, **945 pour les onze bancs** |
| Noms de modèles | `llm.js`, `/llm/modeles` | 2026-12-07 | **Première épreuve clés réelles : Tchavi répond, Mistral est à sec, et Groq, Cerebras et OpenRouter renvoient 404 le même matin.** Trois fournisseurs, le même code qui fonctionne par ailleurs : ce ne sont pas trois pannes. Sur une route compatible OpenAI, un 404 veut dire « ce modèle, je ne le connais pas » — et les noms du registre étaient écrits de ma mémoire. Même faute que les numéros CWE et que `pdf-extractor`. Deux correctifs : `classer()` **rend désormais la phrase du fournisseur** (elle était capturée puis jetée — on annonçait « 404 » en tenant « The model X does not exist »), clés masquées au passage ; et `/llm/modeles` **demande au fournisseur la liste de ce qu'il sert**, désigne nom par nom ceux qu'il ne connaît plus, nomme la variable à corriger et propose des candidats **pris dans sa liste**. Les noms étant lus à chaque appel, la correction ne demande aucune reconstruction. Le banc a aussi trouvé que `notre_faute` était compté pour le verdict global mais absent de chaque tentative : l'agent lisait « refusé » sans savoir de qui est la faute, seule information qui change ce qu'il doit faire. **Conséquence de coût relevée : les quatre gratuits en panne font tomber chaque appel sur le payant, dernier par construction — un nom périmé devient une dépense silencieuse.** 11 vérifications ajoutées ; passerelle 36, **945 pour les onze bancs** |
| Banc des images | `bench/images.js` | 2026-12-07 | **Deuxième validation blanche, et c'était encore ma faute.** La procédure disait `docker compose build forge-panel pdf-extractor` : le service s'appelle **`forge-extractor`**. Compose échoue sur un nom inconnu et **ne construit RIEN**, pas même le service correctement nommé — puis `up -d` redémarre les anciennes images sans rien signaler. L'utilisateur a donc vu le même 404 deux fois de suite. Le banc tire désormais la liste des services **du compose** et **imprime la commande de reconstruction** : un nom recopié est un nom qui finit par mentir, comme le total des bancs la semaine passée. Il part aussi des contextes de build du compose plutôt que d'un listage de dossiers, ce qui lui a fait découvrir `forge-semgrep` — un service **Python** qu'il ignorait : il suit maintenant les imports locaux d'un `server.py` comme les `require()` d'un `server.js`, parce qu'un service n'est pas moins déployé parce qu'il est écrit dans une autre langue. Et il signale un Dockerfile absent du compose : jamais déployé, donc jamais prouvé. **5 services, 17 vérifications, 0 en échec ; 945 pour les onze bancs** |
| Dockerfile du panel et de l'extracteur | `bench/images.js` (nouveau) | 2026-12-07 | **La passerelle et le correctif d'extraction étaient prouvés et INLIVRABLES.** L'utilisateur pose ses clés, lance la validation : **404** sur `/llm/etat`. Pas 401, pas un refus de connexion — le conteneur répondait sans contenir la passerelle. Cause : le `Dockerfile` du panel copie `server.js telemetry.js`, et **`llm.js` n'y a jamais été ajouté** depuis son écriture le 5 décembre. Comme `server.js` fait `require('./llm')`, une reconstruction aurait même planté au démarrage. Le même contrôle a trouvé le même défaut sur l'extracteur PDF : **`extraction.js` et `lisibilite.js` non copiés** — le correctif qui a rendu deux cahiers des charges lisibles (R12) tournait donc en production avec l'ANCIENNE extraction, celle qui colle les cellules de tableau. **Pourquoi aucun banc ne l'avait vu** : tous exécutent le code depuis le dépôt, où tous les fichiers sont là ; aucun ne regardait l'artefact de déploiement. C'est R10 appliquée au bon objet — en production, la condition d'usage est l'IMAGE. Nouveau banc `bench/images.js` : il lit chaque Dockerfile, suit les `require('./x')` de proche en proche depuis le point d'entrée, et exige que chaque fichier atteint soit copié. Instantané, aucune image construite, utilisable sans démon Docker. Il a constaté les deux défauts avant leur correction. **915 vérifications, 0 en échec** |
| Passerelle + Orchestrateur | llm.js (`epreuve`) / Orchestrateur 6.34 / `bench/llm.js` | 2026-12-07 | **Quatre clés posées : il fallait de quoi les valider, et le chemin IV-b est tombé dessus.** (1) Nouvelle épreuve `GET /llm/epreuve` : « configuré » n'est pas « répond » — une clé périmée, un quota déjà épuisé ou un modèle renommé ne se voient qu'en appelant. Huit jetons au plus par moteur, **payants écartés par défaut**, cause nommée pour chaque refus, et **non consignée** au journal des agents pour ne pas fausser la mesure « quel moteur a servi quel agent ». Huit contrôles l'éprouvent hors ligne contre de faux fournisseurs (banc passerelle : 18 → 26 vérifications). (2) **`bench/orchestrateur-reel.js` sait brancher le LLM** par une variable, et le chemin a été prouvé contre une **fausse passerelle**, sans aucune clé. Il y a aussitôt trouvé un défaut réel : `Build Cost Payload` appelait `.slice` sur `artifacts.stores`, qui est un **objet** quand il vient de l'Architecte et un **tableau** dans la table simulée. Le pipeline mourait là, et **le webhook ne répondait jamais** — l'appelant restait sans retour, le pire défaut possible. Invisible au banc simulé par construction. Corrigé en acceptant les deux formes. (3) Mesure du passage, désormais chiffrée : **12 agents LLM coupé → 21 agents LLM branché**, QA `ERROR` → `PASS`, barrière `REWORK` → `CONTINUE`, décision finale rendue. **Procédure de validation en quatre étapes dans `deploy/vps/CLES.md`. 902 vérifications, 0 en échec** |
| Orchestrateur × agents réels + Spec Linter | Linter 1.9 / `bench/orchestrateur-reel.js` (nouveau) | 2026-12-07 | **Pas IV-a : l'Orchestrateur pilote les VRAIS agents.** `bench/orchestrateur.js` les remplaçait par une table de réponses écrites à la main, toutes en `success: true`, `score: 100`, et toutes bien formées — exactement ce que R8 interdit. Deux choses lui échappaient par construction : la FORME réelle des réponses, et le comportement face à un agent dégradé. Le nouveau banc n'écrit aucune réponse : quand l'Orchestrateur appelle `/webhook/spec-linter`, il exécute le workflow réel. **12 agents réels pilotés par les 102 nœuds**, avec leurs contrats de sortie vérifiés sur de vraies réponses. **Deux défauts trouvés dans la minute.** (1) Le banc simulé envoyait `user_request` quand « Detect Input » lit `userRequest` : il faisait tourner les 102 nœuds **avec une demande vide depuis le 4 décembre**, sans que rien ne puisse le voir puisque aucun agent ne lisait l'entrée. (2) Le Linter refusait « Entités : dossiers, membres, pieces. » pour « aucun modèle de données » — le **point final** faisait rejeter le dernier item, et il n'en restait que deux sur les trois exigés. Corrigé dans le portier et dans la mesure, qui partageaient ce défaut. **Frontière nette, et c'est le résultat le plus utile** : LLM coupé, la revue qualité répond ERROR (R5), la barrière de sûreté rend REWORK, et la moitié dynamique — DevOps, DAST, supervision, décision de preuve — est **inatteignable par la chaîne**. Le scénario « socle injoignable » a donc été retiré plutôt que gardé : il aurait réussi sans jamais éprouver ce qu'il annonce. **19 vérifications, 0 en échec ; 894 pour les dix bancs** |
| Normalizer + couverture | Normalizer 1.34 / couverture.js | 2026-12-07 | **Deux cahiers des charges de plus — PharmaGarde (18 pages) et CrimeStopper (2 pages), tous deux écrits POUR Forge — et trois défauts de lecture.** (1) **Tâche 1.15** : sur une entité lue dans un tableau, le chemin « nom sur deux lignes » découpait les champs ligne par ligne au lieu de joindre le texte d'abord ; le journal d'audit d'Ekklesia rend maintenant ses sept champs exacts. (2) **PharmaGarde : huit faux rôles.** Son glossaire DÉFINIT le mot « Acteur », et sa ligne « Acteur | Role d'authentification interagissant avec le systeme, » passait pour un en-tête de tableau d'acteurs : les huit termes suivants — Ressource, Point d'acces, Idempotent, Moindre privilege — étaient lus comme des rôles, tandis que les deux vrais (Pharmacien, Gestionnaire de stock) n'étaient pas lus du tout, leur en-tête « Acteur Nature Droits principaux » n'étant pas reconnu. Un en-tête porte des libellés courts : seuil à 48 caractères, et pas de virgule finale. **Et la mesure n'a rien dit, parce qu'elle ne voyait que ce qui MANQUE** : nouveau signal `acteurs_inventes`, qui compare les acteurs lus aux acteurs déclarés, les deux ramenés à la même forme — la première version accusait sept documents parfaitement lus, et c'était la comparaison qu'il fallait corriger. Le piège s'est répété côté mesure : son propre lecteur de tableau tombait aussi sur la ligne de glossaire. (3) **CrimeStopper : 3 règles lues sur 11.** Elles vivent dans un tableau « Catégorie | Règle », et le moissonneur en prose cherche des marqueurs : « statut d'une intervention est parmi : affectee, en_route » n'en porte aucun. Le document dit lui-même que ce sont des règles — nouveau lecteur de tableau de règles, sur le texte brut pour que la catégorie ne pollue pas l'énoncé. **393 vérifications de chaîne sur quatorze documents, 0 en échec**, et les douze précédents n'ont pas bougé d'un chiffre |
| Spec Linter + Normalizer + couverture + banc | Linter 1.8 / Normalizer 1.31 / couverture.js / bench.js | 2026-12-07 | **Douzième cahier des charges : Ekklesia** (registre de présences d'une église, 14 pages). Quatre défauts réels, tous dans la LECTURE, et le document n'a pas été touché. (1) Le portier le **refusait** sur « aucun modèle de données » alors que sa section 7 s'intitule « Modèle de données » et annonce « La base compte six entités » : le détecteur exigeait une colonne « Type », or le tableau d'Ekklesia s'intitule « Entité | Champs principaux | Remarque ». Un `\b` placé après « é » n'y correspondait de surcroît jamais — en JavaScript, une lettre accentuée n'est pas un caractère de mot. (2) **Zéro acteur lu** sur un document qui en déclare trois en clair (« Fidèle : … », « Agent d'enregistrement : … ») : le lecteur n'attendait qu'une bannière en capitales ou une ligne de tableau. Forme « Nom : description » ajoutée — et les deux lecteurs rendus **exclusifs**, car appliquée à DiaspoKoli elle fabriquait six faux rôles (« Analytics », « Notifications push ») à partir des fonctions listées sous chaque bannière. (3) **Deux règles sur trente-deux** : ses exigences s'écrivent « 1. RG-01 : … », et le lecteur exigeait que la ligne commence par la référence. (4) Le plus grave : **six ressources inventées** — `son_logos`, `sa_places`, `administrateur_principals` — parce que le lecteur ne lisait pas le tableau d'entités et retombait sur son repli par mots-clés. L'application produite ne ressemblait pas au métier demandé, et **la mesure de couverture restait muette** faute de savoir lire cette forme de déclaration. Mesure étendue d'abord (`couverture.js` lit le tableau d'entités, la chaîne échoue alors sur Ekklesia), lecteur corrigé ensuite : le tableau est lu sur le texte BRUT, avant `flattenTables` qui joint les cellules par une espace. Ekklesia rend désormais ses six entités réelles — Fidèle, Culte, Présence, Utilisateur, Journal d'audit, Paramètre. **Au passage, R6 avait cessé d'être mesurée** : six agents annonçaient une version fausse (le Backend se présentait en 6.53 sous « V6.58 »), et la revue affichait « 0 » depuis le 24 novembre parce que le banc imprimait la version sans jamais échouer dessus. Contrôle ajouté sur les 22 workflows — il a attrapé ma propre dérive dans la minute. **333 vérifications de chaîne sur douze documents, 0 en échec** |
| Backend + ZIP Analyzer + Orchestrateur | Backend 6.58 / ZIP Analyzer 2.8 / Orchestrateur (différentiel) | 2026-12-07 | **Le cycle d'amélioration livrait une v1.1 où la ressource demandée répondait 404.** Premier passage de `bench/cycle.js` — générer, écrire de vraies données, améliorer, redéployer par-dessus la même base. Trois défauts réels, tous invisibles aux autres bancs car l'application démarrait, ses tests passaient et sa version montait. (1) **Rien ne chargeait les modules** : l'amélioration déposait `modules/010_litiges.routes.js`, dont l'en-tête annonçait « chargé automatiquement par le socle » — un socle jamais écrit. Chargeur ajouté dans `server.js`, SANS préfixe : les ressources de l'application sont à la racine (`/trajets`), seules l'authentification et les métadonnées vivent sous `/api`. (2) **L'ajout n'était déclaré nulle part** : `APP_META` ne connaissait pas la nouvelle ressource, `package.json` restait en 1.0.0, et l'analyseur du second tour l'aurait donc redemandée, réécrivant une table en place. Le module déclare maintenant sa ressource (`module.exports.meta`), le socle la fusionne au démarrage, l'analyseur lit les modules du livrable, et `APP_META.app_version` suit le paquet (règle **R14**). (3) **Le serveur imposait des énumérations déclarées nulle part** : il refusait `niveau: "standard"` avec « doit être parmi : faible, moyen, eleve » sans que cette liste figure ni dans `APP_META` ni dans `data_model` — un client ne pouvait la connaître qu'en provoquant l'erreur. `APP_META` porte désormais les contraintes réellement appliquées, champ par champ, calculées par la même fonction que la validation : énumérations, bornes (`poids_estime` ≤ 30, `note` de 1 à 5), dates, défauts (R9). **Résultat mesuré : 6 ressources sur 6 préservées valeur par valeur, sur les deux chemins (différentiel et régénération complète) et après deux améliorations successives. 785 vérifications, 0 en échec.** Réserve déclarée : la compréhension de la demande est au LLM et n'est pas mesurée |
| DAST + SAST + Backend + Orchestrateur | DAST 2.2 / SAST 5.10 / Backend 6.54 / Orchestrateur 6.33 | 2026-12-06 | **Un constat qu'on ne peut pas vérifier ailleurs ne vaut rien.** Le rapport ne portait qu'un code de catégorie (« A01 », « A03 »), sans lien : un jury ou un auditeur ne pouvait contrôler aucun constat à la source. Seul le SCA donnait une URL, parce qu'il interroge réellement OSV. Désormais chaque constat du DAST (19) et du SAST (17) repart avec **sa catégorie OWASP Top 10, sa fiche CWE, son aide-mémoire OWASP et l'exigence ASVS** — 55 URL distinctes, **toutes appelées et répondant en HTTP 200**. Les cinq règles SAST qui n'annonçaient aucune catégorie (JWT-001, CORS-001, HDR-001, TLS-001, LOG-001) en portent une. `SECURITY.md` gagne une section « Vérifier ces constats » et distingue enfin ce qui est **attesté par construction** (le tableau OWASP décrit le code écrit, vérifiable en le lisant) de ce qui est **prouvé par exécution** (DAST contre une instance vivante, SCA contre OSV) — la confusion des deux était la faiblesse de méthode la plus coûteuse du livrable. Les dix catégories du tableau généré sont des liens. **Le piège, et la leçon (R13)** : la première version du banc portait la liste des CWE interdits écrite **de mémoire**, dans le banc même censé empêcher de livrer une donnée inventée. Remplacée par un relevé daté de l'API de MITRE — qui a révélé que CWE-613, qu'on prendrait pour « jeton sans expiration », est **interdit** depuis sa dépréciation (MITRE renvoie vers CWE-1462). Huitième banc `bench/sources.js` : motifs canoniques, statut de mappage, câblage réel (`note()` et `_enrichir()` sont appelées, pas seulement relues), et contrôle en direct sur demande. **742 vérifications, 0 en échec** |
| Spec Linter + extraction + Orchestrateur | Linter 1.7 / lisibilite.js (nouveau) / Orchestrateur 6.32 | 2026-12-06 | **Le portier ne laissait rien passer de ce qu'il devait arrêter.** Deux manques, corrigés ensemble. (1) **Aucun modèle de données** : un cahier des charges peut être long, riche en règles et en acteurs, et ne décrire aucune donnée. Sur PickUp, Forge en tirait six « ressources » qui étaient des écrans (authentification, portefeuille, tableau de bord) : elle devinait. Le Linter reconnaît désormais quatre façons de déclarer un modèle — énumération, tableau de champs (« Donnée | Type | Obligatoire »), champs typés, routes HTTP explicites — calibrées sur les onze documents du corpus : **dix déclarent, PickUp est refusé**, avec les quatre formes acceptées écrites dans le remède. (2) **Document illisible** : un PDF scanné ressortait en « Spec trop courte (0 caractères) » — le message accusait le contenu alors que le fautif était le fichier, et ne disait pas quoi faire ; l'utilisateur relisait une spécification qui n'avait rien. Nouveau module **`pdf-extractor/lisibilite.js`** : aucune couche texte, couche trop pauvre (< 120 caractères par page contre 1 050–1 400 mesurés), texte collé (≥ 8 soudures pour mille contre 0–3 mesurés et 17,6–18,9 sur le témoin), encodage cassé — chacun avec son remède (réexport depuis la source, OCR, tableaux réels, incorporation des polices). Le diagnostic traverse l'Orchestrateur (`Build PDF Context` → `Build Spec Linter Payload` → corps de l'appel) jusqu'au Linter, et `P1-D1-SPEC_TOO_SHORT` ne se déclenche plus quand `P1-L0` a parlé. Le banc de chaîne ne désarme pas le portier : un refus y est un résultat attendu, et il est vérifié qu'il **nomme la cause ET le remède** (≥ 40 caractères de remède). Trois cas neufs au banc d'agents : `scanne`, `colle`, `sans_modele`. **724 vérifications, 0 en échec** |
| Extraction PDF + Normalizer + 3 bancs | extraction.js (nouveau) / Normalizer 1.29 | 2026-12-06 | **Deux cahiers des charges traversaient les 320 vérifications en étant lus presque à vide** — zéro acteur, zéro règle, des « ressources » tirées de puces d'écran — et la chaîne concluait « prouvé par exécution ». La cause n'était dans aucun agent : `pdf-parse` concatène les fragments d'une même ligne **sans séparateur**, ce qui colle les cellules des tableaux (`Tier 11Livraison express < 1 km5%200`) ; les vingt-deux agents lisaient fidèlement un texte déjà détruit. Mesure sur les onze documents : 11 400 écarts horizontaux sous 0,5 pt (continuation d'un mot) et 1 050 au-dessus de 15 pt (frontière de colonne), 45 entre les deux — deux populations nettes. Nouveau module **`pdf-extractor/extraction.js`** : tabulation au-delà de 15 points, espace entre 2 et 15, rien en deçà. Le service l'utilise, **et le banc de chaîne aussi : il extrait désormais les PDF lui-même** au lieu de recevoir un texte extrait à la main (R8, R12). Dans le Normalizer : le lecteur structuré jetait acteurs ET règles dès qu'il voyait moins de deux ressources (tout ou rien) — seules les ressources restent conditionnées ; lecture d'un bandeau d'acteurs en capitales ; moisson de règles en prose quand le document n'a aucune exigence numérotée. Trois défauts de bancs corrigés au passage : `bench.js` jetait une trace de pile au lieu de dire quel dossier il attend, `revue.js` écrivait « [object Object] » à la place des documents, et le tableau de bord citait un nom de signal périmé — une lecture vide s'y serait affichée comme lue. **Résultat : les onze documents se lisent, 741 vérifications, 0 en échec** |
| Panel + 5 agents | 7.4 / Normalizer 1.27, Architect 5.19, QA 5.17, Frontend 6.38, Documentation 5.13 | 2026-12-05 | **Sélecteur de moteur de langage.** Les neuf nœuds d'appel de modèle pointaient vers Tchavi **en dur**, avec un unique secours Groq ; changer de moteur exigeait de réécrire les workflows puis de les réimporter, et **personne ne savait quel moteur avait réellement répondu** — un agent dégradé et un agent servi par le secours gratuit rendaient la même sortie. Les neuf nœuds s'adressent désormais à une passerelle interne du panel (port 3001, jamais publié) qui essaie les moteurs dans l'ordre choisi à l'écran, bascule sur quota atteint, crédits épuisés, clé refusée, panne ou silence, et consigne qui a servi quel agent. Six moteurs au registre (Tchavi, Groq, Cerebras, Mistral, OpenRouter, emplacement libre) ; **un moteur sans clé n'est jamais appelé**. Un agent nomme un PROFIL (`code`, `rapide`, `doc`), jamais un modèle : un fournisseur qui renomme ses modèles ne casse rien. **Aucune clé ne traverse plus un workflow.** Banc dédié `bench/llm.js` : 18 vérifications contre de faux fournisseurs qui rendent les vrais codes (429, 500, silence, 400) — ordre respecté, bascule, échec honnête quand tous tombent, et **aucun relais ouvert** : ni URL, ni clé, ni en-tête de l'appelant ne traversent. `switch-llm.sh` supprimé |
| ZIP Analyzer | 2.7 | 2026-12-05 | **Il ne savait pas lire une archive compressée, et ne le disait pas.** La décompression DEFLATE passait par `require('zlib')` — or un nœud Code n8n n'a pas accès aux modules natifs (politique par défaut). Sur une archive produite par n'importe quel outil normal, l'agent lisait **1 entrée sur 22** et annonçait pourtant `extraction_ok: true`. En production le défaut dormait : le panel écrit ses ZIP **non compressés** (méthode 0). Mais le mode amélioration invite l'utilisateur à renvoyer son ZIP, et là l'état existant revenait presque vide — l'un des mécanismes du piège connu « une v1.0 vide se propage à ses v1.0.x ». Corrigé par un **décompresseur DEFLATE en JavaScript pur** (RFC 1951, blocs stockés, Huffman fixe et dynamique), éprouvé contre zlib sur 24 cas (tailles et niveaux variés, données aléatoires comprises) ; `require('zlib')` reste tenté en premier. L'agent **déclare** désormais `entries_seen`, `entries_unread` et passe `extraction_ok` à faux dès qu'une entrée lui échappe. Second défaut du même agent : la détection des magasins cherchait `app.post('membres'` alors que le code écrit `app.post('/membres'` — **la barre oblique manquait**, donc `existing_stores` était TOUJOURS vide. L'agent lit maintenant `APP_META`, le registre que l'application déclare pour cela, et ne retombe sur l'expression régulière (corrigée) que pour une application qui n'en porterait pas |
| Knowledge Memory | 2.3 | 2026-12-05 | **La boucle de mémoire était rompue à sa sortie.** La lecture trouvait bien les entrées (« 1 entrée pertinente »), mais la mise en forme ne retenait que `summary` : les entrées, leur score et le vectoriseur employé étaient jetés. L'Architecte, qui demande trois spécifications voisines pour s'en inspirer, ne recevait donc **jamais rien**. La réponse porte désormais `entries`, `count`, `stored`, `embedder` et `degraded` — ce dernier pour qu'un repli silencieux ne passe plus pour un succès (R5). Mesuré : 3 entrées rendues, similarité 1.000, vectoriseur `local-hash-512` déclaré |
| Frontend | 6.37 | 2026-12-05 | **L'interface a été ouverte dans un vrai navigateur pour la première fois, et elle ne fonctionnait pas.** (1) **Script embarqué refusé par la CSP** : toute la logique de `login.html` était dans un `<script>` que la politique du serveur généré (`script-src 'self'`) refuse. La page s'affichait et rien ne marchait : ni la bascule inscription, ni l'œil du mot de passe, ni l'envoi du formulaire — qui repartait en POST vers `login.html` servi en statique. **Aucune connexion possible, application inatteignable par son interface.** Le script vit désormais dans `login.js` ; la CSP n'est pas desserrée. (2) **Dix appels authentifiés avant de connaître la session** : les vingt gestionnaires `DOMContentLoaded` chargeaient les listes pendant que la garde interrogeait `/api/me`. L'amorçage est retenu jusqu'à la réponse ; une visite non connectée ne produit plus qu'un seul appel. Le flux d'événements (SSE) attend lui aussi la session. (3) **L'interface ne couvrait que les ressources nommées dans `priority_endpoints`** : un magasin du cahier des charges absent de cette liste disparaîssait de l'interface, sans un mot, alors que le serveur servait sa route (mesuré : 1 ressource sur 7). La spécification est désormais la source, les endpoints ne précisent que les chemins ; les chemins déduits par convention sont déclarés dans `routes_by_convention`. (4) Le bandeau de confirmation recouvrait le bouton « Déconnexion ». (5) **Documentation interactive** : nouvel onglet « API » qui lit `/openapi.json` servi par l'application et exécute chaque appel avec la session en cours — sans bibliothèque externe, la CSP n'autorisant que la même origine |
| Backend | 6.53 | 2026-12-05 | (1) **L'application sert enfin sa propre interface** (`express.static` + repli `index.html`). Elle ne le faisait pas : le service d'hébergement injectait le service statique dans `server.js` après coup, ce qui masquait le défaut — **le ZIP livré à l'utilisateur contenait une interface que son serveur ne servait pas**. (2) **Ce que le serveur impose, l'interface le propose** : les énumérations déduites de la spécification (`type_piece ∈ cni / passeport / carte_consulaire`) étaient validées à l'écriture mais absentes du modèle transmis au Frontend — champ de saisie libre, puis 400 pour une valeur que rien à l'écran n'interdisait. Le modèle de données sorti du générateur porte désormais ces énumérations, et le Frontend les rend en liste de choix. (3) **`GET /openapi.json`** (authentifié) dérivé à l'exécution d'`APP_META` : il décrit les routes réellement servies, et peut donc diverger de l'`openapi.json` de l'Architecte, qui est l'intention de conception — c'est précisément ce qu'on veut pouvoir constater |
| Backend | 6.50 | 2026-12-05 | **Quatre défauts révélés par les applications fidèles aux documents.** (1) **Contrôle réglementaire inversé** : la règle « les transactions ≥ 15 000 000 F CFA SONT DÉCLARÉES à la CENTIF » faisait dériver la condition `situation = 'declaree'` (le radical « declar » figure dans le texte) — la conséquence devenait la condition, donc le seuil ne se déclenchait jamais. Un champ de statut ne conditionne plus un seuil. (2) **Apostrophe échappée une fois de trop** dans les conditions passées par `JSON.stringify` : le SQL recevait `instrument = \\'especes\\'`, la requête échouait et le `catch` l'avalait — contrôle muet. Les deux autres emplois de `\\'` sont corrects (SQL dans une chaîne JS entre apostrophes). (3) Le test d'unicité n'envoyait pas la valeur à dupliquer quand le champ était facultatif : colonne `NULL`, et un index unique SQLite autorise plusieurs `NULL`. (4) Profondeur des fixtures portée de 2 à 4 niveaux de clés étrangères (`reponses → campagnes → solutions → editeurs`). Plus : le libellé d'une règle n'est plus coupé en plein mot, par une fonction partagée entre l'application et ses tests |
| Architect | 5.18 | 2026-12-05 | **Resserrage de la décision d'unicité**, qui s'était retournée contre elle-même : une règle citant « montant » faisait décréter `operations.montant` unique, et la deuxième écriture légitime recevait un 409 — exactement le risque annoncé dans son propre commentaire. Deux conditions ajoutées : une **mesure** n'est jamais un identifiant naturel (montant, prix, durée, taux, solde, note…, et tout nombre sans nom d'identifiant), et le mot qui dit l'unicité doit se trouver **près** du nom de champ, pas ailleurs dans la phrase. Mesuré : les 9 documents ne retiennent plus que de vrais identifiants (`numero_piece`, `numero_compte`, `numero_agrement`, `reference_inscription`…) |
| Backend | 6.46 | 2026-12-05 | **Deux constats du DAST dynamique corrigés à leur racine.** (1) **A01-PRIVESC** : quand la spécification ne déclarait aucun rôle, le système de rôles entier était absent — pas de colonne `role`, pas de `requireRole`, personne pour garder la route — et le journal d'audit, qui enregistre les actions et identifiants de TOUS les comptes, était lisible par n'importe quel compte authentifié. C'était un choix assumé du générateur (« admin si RBAC, sinon utilisateur authentifié ») et c'était le mauvais. Les rôles sont désormais activés d'office puisque ce journal est toujours émis, et la garde est inconditionnelle. Un test généré éprouve le 403. (2) **A01-IDOR** : le partage d'une ressource est maintenant DÉCIDÉ par l'Architect ; la déduction interne ne sert plus que de filet pour les entrées antérieures. `APP_META` déclare `shared_read` et son motif, pour qu'un contrôle dynamique distingue un choix d'architecture d'une faille — et qu'un lecteur humain voie ce qui est exposé |
| Architect | 5.17 | 2026-12-05 | **Quatrième décision : quelles ressources sont lisibles par tous.** Le générateur la prenait seul, au moment de la génération, et en silence : une ressource racine référencée par d'autres et sans donnée nominative perdait son filtre propriétaire. L'heuristique est défendable — un catalogue est fait pour être lu — mais c'est une décision d'architecture, pas un détail de génération. Elle est prise ici sur trois critères (racine sans parent, référencée ou nommée comme un catalogue, aucun champ nominatif), écrite dans `architecture.md` avec son motif et la mention qu'elle est à relire avant mise en service |
| DAST | 2.1 | 2026-12-05 | Lit `shared_read` dans le méta de l'application : une lecture croisée sur une ressource que l'application DÉCLARE lisible par tous n'est plus un constat (elle est reportée dans `inconclusive`, avec la décision à relire), mais une **modification** croisée reste critique — un catalogue partagé n'est modifiable que par son auteur. Nouveau contrôle **A01-PARTAGE-PII** : une ressource déclarée lisible par tous qui porte des champs nominatifs est un constat de gravité élevée. C'est la contrepartie du précédent : accepter la déclaration de l'application impose de vérifier qu'elle ne couvre pas l'exposition de données personnelles |
| Spec Normalizer | 1.26 | 2026-12-05 | **Lecture effective quelle que soit la forme de l'entrée.** Le lecteur attend une ligne par ligne de tableau, ce que produit l'extraction d'un PDF ; mais un `.docx`, une image ou du texte collé arrivent en tableaux Markdown (`| Nom | Texte | Oui |`), en cellules séparées par des tabulations, avec des titres `### 3.1` et de l'emphase `**Obligatoire**`. Toutes ces formes sont ramenées à celle qui marche AVANT toute lecture (`flattenTables`), au lieu d'écrire un analyseur par format ; un texte de PDF aplati la traverse inchangé. Mesuré sur 9 cahiers des charges : de 0 à 3 ressources génériques, on passe à 4 à 8 ressources du bon domaine, 23 à 45 règles métier et 3 à 5 acteurs par document ; les verdicts « prouvé par exécution » passent de 1 à 4 sur 9. Nouvel indicateur `read_as` (`structure_du_document` ou `mots_cles`) porté jusqu'à la réponse : rien ne distinguait auparavant une lecture de la structure d'un repli par mots-clés |
| Architect | 5.16 | 2026-12-04 | **Porte enfin des décisions.** Trois, déterministes et motivées : index (clés étrangères + colonne propriétaire), **unicité** des identifiants naturels (convention de nom, ou règle métier explicite qui l'emporte — la comparaison est insensible aux accents et exige tous les mots du nom de champ, car une règle dit « le numéro de compte » quand le champ s'appelle `numero_compte`), et cardinalités déduites des clés étrangères. Produit `openapi.json` (3.1 : schémas, `readOnly` sur les champs imposés par le serveur, énumérations, bornes, 401/403/409 réels, sécurité par cookie) et un `architecture.md` complet. `auth: 'none'` et `database: 'none'` étaient faux et contredisaient le code généré → `jwt-cookie` / `sqlite` |
| Backend | 6.44 | 2026-12-04 | **Applique les décisions de l'Architect.** `unique_fields` devient un INDEX UNIQUE dans `schema.sql` : la contrainte est dans la base, donc deux écritures simultanées ne la contournent pas, contrairement à une vérification applicative. Nouvelle fonction partagée `_erreur()` dans le serveur généré : une violation d'unicité répond **409** et non 500 « Erreur interne » — six gestionnaires y sont reliés. Les fixtures des tests générés suffixent les champs uniques par un compteur (`_uq`) : elles réutilisaient `'Exemple'` à chaque insertion, ce qui faisait échouer le test anti-IDOR dès la contrainte posée. Un test généré éprouve le 409 sur doublon |
| Orchestrateur | 6.31 | 2026-12-04 | Les fichiers de l'Architect (`architecture.md`, `openapi.json`) étaient produits puis **jetés** : ils n'entraient jamais dans le ZIP. Ils sont désormais livrés, et le banc vérifie leur présence |
| Go/No-Go | 1.8 | 2026-12-04 | **Deux phases, et un verdict à trois niveaux.** Phase `statique` : la barrière de sûreté, qui autorise ou interdit le déploiement d'épreuve à partir des seuls contrôles n'exigeant rien d'exécuté. Phase `preuve` : la décision finale, qui intègre les tests réellement exécutés, l'analyse dynamique (méthode lue ET corroborée par le nombre de requêtes envoyées) et les trois mesures d'observation. Verdict **prouvé par exécution** / **contrôlé par analyse** / **à retravailler**, le premier accordé seulement si rien ne manque. `proven` et `unproven` énumèrent les deux côtés ; les contrôles non concluants du DAST remontent en réserves visibles |
| Orchestrateur | 6.30 | 2026-12-04 | **Second appel au Go/No-Go** (phase preuve) après le démontage, avec ses nœuds « Build GoNoGo Preuve Payload » et « Agent Go/No-Go — Preuve ». Trois corrections dans la réponse finale : `success: true` était écrit en dur (source du faux succès relevé par le banc) ; `monitoring_status \|\| 'HEALTHY'` déclarait le service sain quand rien n'avait été mesuré (repli mensonger, contraire à R5) → « NON MESURÉ » ; versions `V6.22` et `V6.12` périmées en dur. Nouvelle page **PREUVES.md** dans le livrable : ce qui a été exécuté, le `curl` qui rejoue chaque constat, les contrôles non concluants, et ce qui n'a pas pu être prouvé. Jalons du panel alignés : `gonogo_statique`, `staging`, `observation` (remplace `monitoring`), `execution`, puis `gonogo` pour la décision finale |
| Panel | 7.3 | 2026-12-04 | Quatre étapes nouvelles ou renommées (barrière de sûreté, déploiement d'épreuve, observation, analyse dynamique) et le verdict porte son **niveau de preuve** à côté de la décision : ce sont deux axes distincts, et les confondre était le défaut. Le fondement du verdict est listé des deux côtés (prouvé / non prouvé). La méthode du DAST s'affiche telle qu'elle est — dynamique avec son nombre de requêtes, statique, simulée, ou pas encore conduite. `monitoring` reste accepté pour que les générations déjà enregistrées restent lisibles |
| Orchestrateur | 6.29 | 2026-12-04 | **Câblage des preuves, et quatre défauts trouvés par son premier passage de bout en bout.** (1) `If HEALTHY` routait vers le coût OU vers l'exploitation : l'exploitation ne tournait jamais quand le service était sain, et `Merge2` restait affamé dans les deux cas, donc **le workflow se bloquait et le webhook ne répondait jamais**. Les deux observations tournent maintenant en parallèle et `If HEALTHY` est supprimé. (2) Le DAST était appelé avant le Go/No-Go, donc avant tout déploiement : il n'avait rien à sonder. Il passe après l'observation. (3) Le DAST tournait même sur une décision STOP, contournant la barrière de sûreté. (4) `Merge1` passe à 2 entrées (SCA + Secrets). Nouveaux nœuds « Build Démontage » et « Démontage de l'instance » (DELETE, `continueRegularOutput` : un démontage raté n'emporte pas le pipeline, la durée de vie bornée reste le filet). Les quatre agents dynamiques reçoivent `trial`. Le Go/No-Go devient la barrière STATIQUE et rend `dast: {status:'PENDING'}` — et non `SKIP`, qui ferait croire l'analyse jugée inutile |
| Monitoring | 2.0 | 2026-12-04 | **Disponibilité mesurée.** Les chiffres étaient fabriqués et l'état du service DEVINÉ en cherchant « down », « fail » ou « slow » dans l'URL. L'agent lit désormais `GET /trial/:id/metrics` : disponibilité sur 8 sondes HTTP réelles, code de la route de santé, temps de réponse min/médiane/max, mémoire et processeur du processus. `simulate` supprimé du contrat ; ce qui n'a pas pu être mesuré vaut `null` et figure dans `unmeasured`. Le taux d'erreur des journaux n'est plus jugé ici (doublon contradictoire avec l'exploitation : seuil 5 % contre 10 % sur la même donnée). Sans instance → `ERROR`, aucun score |
| Cost & Performance | 2.0 | 2026-12-04 | **Performance mesurée sur les vraies routes.** 3 passages par route sur un échantillon des routes réelles de l'application (médiane et maximum par route, route la plus coûteuse nommée), taille des réponses, mémoire, processeur, taille de la base. **Un coût en dollars ne se mesure pas** : il est calculé depuis `COST_HOURLY_USD` et vaut `null` avec sa raison sans tarif déclaré. Les pistes d'optimisation nomment la route visée. Sans instance → `ERROR` |
| Runtime Feedback | 2.0 | 2026-12-04 | **Incidents observés.** L'agent répondait « aucun incident » quoi qu'il arrive, et les incidents étaient attendus en entrée donc jamais observés. Il lit maintenant l'état du processus et ses journaux : arrêt, exception non rattrapée, erreur technique, disponibilité partielle, taux d'erreur — chaque incident avec sa trace. « Aucun incident » reste une observation normale. Sans instance → `ERROR` |
| Monitoring / Coût / Exploitation / DevOps / DAST | — | 2026-12-04 | Sorties de repli des Switch recalées sur la branche la PLUS SÉVÈRE, désignée par son nom et non par sa position : dans l'agent d'exploitation la dernière branche était `monitor` (PASS), donc un `ERROR` ressortait par un webhook « PASS » |
| DAST | 2.0 | 2026-12-04 | **Analyse dynamique réelle.** L'agent interrogeait des motifs dans `server.js` et portait une base de vulnérabilités FICTIVES déclenchée par le mot « vulnerable » dans l'URL ; en production il renvoyait `PASS` sans rien analyser. Il interroge maintenant l'instance d'épreuve : trois comptes réels créés, découverte par `GET /api/_meta`, puis 14 contrôles — accès sans session, **IDOR à deux comptes**, élévation de privilège, injection SQL, script injecté puis relu, en-têtes, CORS, trace d'exécution, attributs du cookie, mot de passe faible, limitation de débit. ~48 requêtes réelles par analyse. Chaque constat porte le `curl` qui le rejoue ; `inconclusive` liste ce qui n'a pas pu être éprouvé. `simulate` et `dast_skipped` supprimés du contrat. Sans instance → `ERROR` |
| Backend | 6.43 | 2026-12-04 | **Constat du DAST dynamique (A05-CORS, gravité élevée)** : les applications générées portaient `cors({ origin: true, credentials: true })`, donc n'importe quel site pouvait interroger l'API avec la session de la victime et lire les réponses. Désormais aucune origine tierce par défaut (l'interface est servie par le même serveur) ; une origine distincte se déclare par `CORS_ORIGINS`. Quatre agents d'analyse statique n'avaient jamais vu ce défaut |
| DevOps/Deploy | 1.3 | 2026-12-04 | **Déploie réellement.** Appelle le socle d'épreuve (`POST /trial`), fait exécuter les tests de l'application (`POST /trial/:id/test`), et rend `trial_id`, l'URL de l'instance, l'isolement obtenu et le résultat des tests aux agents suivants. L'instance n'est pas démontée ici : elle doit survivre au DAST et à la supervision ; sa durée de vie bornée est le filet. `simulated: true` supprimé, remplacé par `proof: 'exécution réelle'`. Socle injoignable, instance non prête ou tests inexécutables → `ERROR` et score 0, jamais un succès (R5). Les trois nœuds « Format Response » étaient trois copies divergentes de la réponse standard (c'est ainsi que `_version` restait figé à 1.2 par endroits) : ils deviennent de simples passages |
| Backend | 6.42 | 2026-12-04 | Déclarer un seuil active le rôle administrateur : sans rôle, la route du registre des franchissements référençait une fonction inexistante et le serveur ne démarrait pas (régression du même jour). Test généré pour le cumul par acteur et par période ; chaque test de seuil ne compte que les franchissements de la règle qu'il éprouve |
| Backend | 6.41 | 2026-12-04 | **B4.1 colonnes calculées** : « le solde est la somme des dépôts validés diminuée des retraits validés » et « la variation vaut (courant − précédent) rapporté au précédent, en pourcentage » deviennent des colonnes calculées à la lecture, absentes de la base et jamais acceptées en écriture. **B4.2 seuils déclaratifs** : un montant ou un cumul par personne et par période au-delà d'un seuil est constaté, horodaté et tracé dans `seuils_franchis`, l'administrateur notifié, rien n'est bloqué ; registre `GET /api/seuils`. **B5 cloisonnement** : quand la spec déclare que toute donnée est rattachée à une organisation, le compte porte la sienne, la clé est imposée par le serveur et chaque lecture comme chaque écriture est filtrée ; un compte sans organisation ne voit aucune donnée nominative. Un champ marqué « imposé par le système » dans la spec n'est plus accepté en entrée. Trois tests générés de plus : non-falsification d'une colonne calculée, constat de seuil, cloisonnement croisé |
| Architect | 5.15 | 2026-12-04 | Les champs « imposés par le système » du cahier des charges sont transmis au Backend (`server_fields`) |
| Spec Normalizer | 1.25 | 2026-12-04 | **Lecture d'un cahier des charges structuré** : tableaux de champs reconstitués malgré l'aplatissement PDF (cellule qui déborde, en-tête replié ou reporté en haut de page), types et énumérations typés, obligatoire / imposé par le serveur, acteurs, exigences numérotées (RG, REG, ENF), hors-périmètre. Valeurs d'énumération normalisées en identifiants. Repli par mots-clés conservé pour les specs écrites au fil de l'eau |
| Architect | 5.14 | 2026-12-04 | Plafond de 6 à 8 ressources ; une ressource écartée par le plafond est déclarée (avertissement + `deferred`) au lieu d'être perdue ; règles métier et exigences non fonctionnelles transmises dans les artefacts |
| Backend | 6.39 | 2026-12-04 | Un champ typé « Fichier » dans la spec est traité comme pièce jointe quel que soit son nom ; le jeu d'essai généré crée les parents de ses clés étrangères (ordre de dépendance, profondeur 2) et envoie une adresse https pour une pièce jointe |
| Orchestrateur | 6.28 | 2026-12-04 | Jusqu'à 60 exigences transmises au Backend (40 auparavant) |
| Backend | 6.38 | 2026-12-04 | Statut « seul un administrateur peut le changer » lu dans la spec (valeur initiale et valeurs permises) ; listes de valeurs « le champ est a, b ou c » et dates « dans le futur » appliquées ; bornes appliquées à la ressource nommée dans la règle ; `numero_piece`/`type_piece` ne sont plus des pièces jointes ; noms réservés limités aux vraies collisions (`comptes` n'est plus renommé) ; filtre de doublons moins agressif |
| Normalizer | 1.24 | 2026-12-04 | Valeurs d'énumération cherchées sur la même ligne (plus de rôles pris pour des statuts) ; nom de projet accentué conservé |
| Backend | 6.37 | 2026-11-25 | Noms réservés : une ressource `users`/`utilisateurs`/`notifications`/`uploads`… est renommée (`profils`, `alertes`, `documents`) au lieu d'écraser la table interne ; règles de la spec : les cellules de tableau PDF, indicateurs et fragments ne sont plus repris en « À implémenter » ; express ^4.21.2, dotenv ^16.4.5 (CVE modérées d'express 4.18) |
| QA | 5.16 | 2026-11-25 | Réponse coupée (max_tokens) ou JSON entouré de texte : anomalies complètes récupérées au lieu d'un ERROR ; sortie 8000 jetons, 15 anomalies max ; modèle de secours sur extrait réduit (`FALLBACK_LLM_MAX_INPUT_CHARS`, 24 000 par défaut) ; analyse incomplète → jamais PASS |
| Tests L0 | 1.3 | 2026-11-25 | Corps illisible : `status` FAIL renvoyé (clé en double supprimée) |
| Spec_Normalizer | 1.19 | 2026-11-15 | Body LLM = objet `{{ $json }}` (fin du body vide/double-encodé) ; extraction générique d'entités « Nom : champ, champ » (fallback plus jamais aveugle au domaine) |
| Architect | 5.10 | 2026-11-15 | Body `{{ $json }}` ; le validateur d'entrée préserve `structured_context`/`specs_context` (le domaine atteint enfin l'Architect) |
| Backend | 6.30 | 2026-11-15 | Validate Specs préserve stores/data_model/rôles ; branche `llm_improve` morte neutralisée honnêtement ; `package.json name` = slug(project_name) |
| Frontend | 6.25 | 2026-11-15 | Payload LLM inline passé en objet (plus de JSON.stringify) |
| QA | 5.11 | 2026-11-15 | Body `{{ $json }}` ; fallback honnête WARN (plus de faux PASS/100) |
| Documentation | 5.7 | 2026-11-15 | Body `{{ $json }}` (reste sur llama-3.3-70b) |
| SCA | 5.3 | 2026-11-15 | Sévérité réelle par CVE via `/v1/vulns/{id}` (GHSA) ; critical/high bloquent (FAIL) |
| Cost / Runtime | 1.1 | 2026-11-15 | Adaptateurs d'entrée (service{}/incident{}/thresholds imbriqués) — seuils et matrice d'incident opérationnels |
| Panel / Normalizer | 7.3 / 1.23 | 2026-11-24 | Design thinking, piste A : « Ce que Forge a compris » (`/api/preview` : extraction → Linter → Normalizer, un seul appel LLM), corrections dans le panel, structure confirmée envoyée dans un bloc `STRUCTURE CONFIRMÉE` et reprise sans appel LLM par le Normalizer (aiguillage `IF Structure confirmée ?`) ; étape 08 libellée « motifs OWASP » |
| Revue des agents | — | 2026-11-24 | Banc d'essai `deploy/vps/bench/` (22 workflows exécutés tels qu'importés). Corrections : QA 5.15 (LLM en panne ou illisible ⇒ ERROR, plus jamais 100), Documentation 5.12 (README de secours, WARN), Runtime 1.2 (« aucun incident » ≠ escalade), DAST 1.6 / SAST 5.9 (analyse impossible ⇒ ERROR), Monitoring/Cost/Knowledge (entrée invalide ⇒ ERROR), Linter 1.6 / Tests L0 1.2 / Normalizer 1.22 / Frontend 6.31 (plus de plantage), Backend 6.36 (spec absente ⇒ ERROR), DevOps 1.2 (simulation déclarée), replis sur 11 Switch, délais sur 24 appels HTTP, versions alignées sur 21 agents, Orchestrateur 6.27 |
| Backend | 6.35 | 2026-11-24 | **Phase B · B3** : historique des statuts (`/<r>/:id/historique`) et notifications (`/api/notifications`, relais `NOTIFY_WEBHOOK_URL`) ; pièces jointes réelles (fichier personnel `/api/uploads/<id>` ou https, lisible par qui voit l'enregistrement) ; échéances de la spec (« libéré 48 h après livraison », seulement si payé) ; paiement : simulation par défaut, FedaPay sandbox/live (`PAYMENT_PROVIDER`, `FEDAPAY_SECRET_KEY`), webhook revérifié auprès de l'API ; libellés et genres corrects dans les messages ; `.env.example` complet |
| Frontend | 6.30 | 2026-11-24 | Cloche de notifications, bouton « Joindre un fichier », bouton « Payer », monogramme au lieu d'émoji, colonnes cohérentes (en-tête = lignes) avec champs calculés, libellés humains et valeurs formatées (30 000 FCFA, Payé, Mobile money) |
| Documentation | 5.11 | 2026-11-24 | Variables de configuration = `.env.example` réel (paiement, notifications) |
| QA | 5.14 | 2026-11-24 | Code assemblé par fichier et par priorité (fin de la troncature à 40 000 caractères) ; chaque anomalie doit citer un extrait exact du code, sinon elle est écartée ; couverture **mesurée** sur les tests générés ; score calculé à partir des anomalies prouvées |
| Code Review | 5.1 | 2026-11-24 | Analyse par fichier sans troncature, fichier attribué ; règle XSS limitée aux `innerHTML` alimentés par une donnée non échappée |
| SAST / Secrets / SCA | — | 2026-11-24 | Frontend inclus dans SAST et Secrets ; plus de `package.json` fictif pour la SCA (erreur honnête) |
| DAST / Go/No-Go | 1.5 / 1.6 | 2026-11-24 | Méthode « statique » transmise et affichée dans le panel |
| Documentation | 5.10 | 2026-11-24 | README de projet professionnel (fonctionnalités, démarrage, configuration, règles métier, API, modèle, sécurité, tests, limites) ; plus aucune mention de pipeline ni de prompts |
| Backend | 6.34 | 2026-11-24 | En-tête « Règles métier » rédigé ; test d'accès sur chaque ressource ; jeux de données réalistes ; SECURITY.md/DEPLOY.md accentués et exacts (uploads en BLOB, ressources partagées) |
| Frontend | 6.29 | 2026-11-24 | Pied de page « © année Projet » |
| Orchestrateur | 6.26 | 2026-11-24 | Nœuds « Finition livrable » : retire étiquettes internes, séparateurs, émojis, mentions de l'outil ; accents et typographie dans commentaires, messages et titres de tests |
| Backend | 6.33 | 2026-11-24 | **Phase B · B2** : règles de la spec typées (bornes, plafond « au plus N par X » hors statuts clos, unicité « un seul X par Y », champ calculé = produit de 2 champs du parent, règles non reconnues listées « à traiter à la main ») ; admin automatique si statuts réservés (1er compte) avec vue complète ; `?vue=recues|envoyees` ; `_peut_<statut>` et `_mine` par ligne ; `GET /<r>/:id` systématique ; 404 JSON ; dates d'événement non passées ; montants FCFA entiers ; `GET /api/utilisateurs` ; rôles et règles transmis en sortie |
| Frontend | 6.28 | 2026-11-24 | Badge + menu de changement de statut pour le tiers habilité, filtre « Reçues / Envoyées », actions Éditer/Supprimer masquées sur les lignes d'autrui, choix d'un utilisateur pour `cible_id`, libellés de listes lisibles |
| Orchestrateur | 6.24 | 2026-11-24 | `business_rules` transmises au Backend ; rôles du Backend transmis au Frontend ; REWORK/STOP livrent README (règles, points à reprendre, API) + `start.sh`/`start.bat` |
| Backend | 6.32 | 2026-11-23 | **Phase B · B1 — sémantique métier déduite du modèle** : catalogue partagé (ressource racine référencée, sans données personnelles), acteurs `<personne>_id` imposés = utilisateur connecté, personne héritée du parent, statuts protégés (tiers / admin) + `PATCH /<ressource>/:id/<statut>`, visibilité pour le propriétaire du parent, capacité restante (409), notes d'avis 1..5, accès au parent vérifié ; règles listées en tête de `server.js` ; test métier généré ; `stores[*].server_fields` transmis au Frontend |
| Frontend | 6.27 | 2026-11-23 | Les champs imposés par le serveur (`server_fields`) ne sont plus proposés dans les formulaires |
| Go/No-Go | 1.5 | 2026-11-23 | QA < 50/100 ⇒ REWORK ; QA 50–69, SAST/SCA en WARN ⇒ réserves visibles (`advisories`), le panel affiche « Validé avec réserves » |
| Knowledge Memory | 2.1 | 2026-11-23 | Embeddings : Mistral si la clé fonctionne, sinon vecteur lexical local 512 dims (fin du « 401 » non bloquant) |
| Panel | 7.2 | 2026-11-23 | ZIP conforme : CRC-32, date, noms UTF-8, `start.sh` exécutable, anti zip-slip (avant : CRC 0 ⇒ archive refusée par Windows/7-Zip) |
| Orchestrateur | 6.23 | 2026-11-16 | 13 nœuds Code « Body — X » construisent le corps de chaque appel d'agent (`$('…')` ne se résout pas dans un body HTTP) ; corps HTTP `={{ JSON.stringify($json) }}` ; réponse REWORK/STOP avec matrice, risque et code partiel |
| Go/No-Go | 1.4 | 2026-11-16 | Analyse en ERROR ⇒ REWORK (score ignoré) ; SAST/SCA/Secrets FAIL ⇒ REWORK ; risque ≥ 50 si analyse échouée, ≥ 90 si STOP ; champs `reliable`, `failed_analyses` |
| SAST | 5.8 | 2026-11-16 | Nœud « Semgrep Payload » : le scan Semgrep reçoit enfin les fichiers (objet `{{ $json }}`) |
| Normalizer / Architect / QA / Documentation | 1.21 / 5.12 / 5.13 / 5.9 | 2026-11-16 | Nœud « Fallback Payload » avant le retry Groq (corps non vide, `max_tokens` borné par `FALLBACK_LLM_MAX_TOKENS`, 8000 par défaut) |
| Orchestrateur | 6.19 | 2026-11-15 | Les appels d'agents envoient l'objet complet du nœud « Build X Payload » ; ré-injection des invariants en improve si app existante vide |

### Les onze bancs (à lancer avant tout import de workflow)

```bash
# 1. Les agents, exécutés tels qu'ils seront importés dans n8n
node deploy/vps/bench/bench.js /chemin/vers/une-app-generee     # -> report.json
# 2. Les applications générées : génération + syntaxe + leurs propres tests
node deploy/vps/bench/apps.js                                   # -> apps-report.json
# 3. Le socle d'épreuve : instances réelles, tests réels, démontage garanti
node deploy/vps/bench/socle.js                                  # -> socle-report.json
# 4. L'Orchestrateur de bout en bout (102 nœuds, agents simulés, 5 scénarios)
node deploy/vps/bench/orchestrateur.js                          # -> orchestrateur-report.json
# 5. L'interface générée, OUVERTE DANS UN VRAI NAVIGATEUR (Chromium)
node deploy/vps/bench/front.js                                  # -> front-report.json
# 6. La chaîne complète sur de vrais cahiers des charges (hors dépôt)
FORGE_SPECS_DIR=/chemin/vers/les/specs \
  node deploy/vps/bench/chaine.js                               # -> chaine-report.json
#    Le dossier contient les documents nommés CDC-*.pdf (ou .md / .txt) :
#    le banc EXTRAIT LUI-MÊME les PDF, par le module du service
#    (pdf-extractor/extraction.js), donc par le chemin de la production.
#    (la chaîne sollicite 21 des 22 workflows : le Spec Linter sur le document,
#     puis Normalizer, Architect, Backend, Frontend, les onze agents d'analyse
#     sur le code réellement généré, l'observation, le DAST et le Go/No-Go.
#     Elle démarre aussi le service de mémoire : (cd memory-service && npm install))
# 7. La passerelle de modèles (faux fournisseurs, vrais codes HTTP)
node deploy/vps/bench/llm.js                                    # -> llm-report.json
# 8. Les sources officielles citées par le rapport de sécurité
node deploy/vps/bench/sources.js                                # -> sources-report.json
#    Hors réseau : motifs canoniques, statut de mappage MITRE, câblage.
#    Pour appeler vraiment chaque URL (55 au 6/12) et exiger un HTTP 200 :
FORGE_SOURCES_RESEAU=1 node deploy/vps/bench/sources.js
# 9. Le cycle d'amélioration : v1.0 -> demande -> v1.1 -> v1.2
node deploy/vps/bench/cycle.js                                  # -> cycle-report.json
#    Génère une application, y écrit de vraies données, la remet en ZIP, la fait
#    améliorer, redéploie PAR-DESSUS la même base et vérifie valeur par valeur
#    que rien n'a été perdu. Trois scénarios : nouvelle ressource (différentiel),
#    second tour (le cycle est-il un cycle ?), nouveau champ (régénération).
#    Périmètre : le MÉCANISME. La compréhension de la demande est au LLM et
#    n'est pas mesurée ici — le banc le déclare dans son rapport.
# 10. IV-a : les 102 nœuds de l'Orchestrateur × les agents RÉELS
node deploy/vps/bench/orchestrateur-reel.js                     # -> orchestrateur-reel-report.json
#    Aucune réponse d'agent écrite à la main : chaque appel exécute le vrai
#    workflow. LLM coupé, la chaîne s'arrête à la barrière de sûreté — c'est
#    juste, et c'est la frontière du pas IV-b.
# 11. Chaque service embarque-t-il ce qu'il exige ? (instantané, aucun build)
node deploy/vps/bench/images.js                                 # -> images-report.json
#    À lancer AVANT toute reconstruction : il suit les require() de proche en
#    proche depuis le point d'entrée de chaque Dockerfile.
# 12. Réécrire la section mesurée de REVUE-AGENTS.md depuis les onze rapports
node deploy/vps/bench/revue.js        # sort en erreur s'il reste un échec
```

Au 23 décembre 2026, les **treize** bancs totalisent **694 vérifications, 0 en échec** dans un conteneur sans le Drive (total additionné par `revue.js`, jamais recopié), LLM coupé. La ligne « chaîne complète » n'y vaut que 23 : elle n'avait que 11 conversions Markdown, là où les **quatorze** PDF du Drive lui font produire **393** — c'est la mesure du 7 décembre au matin, et `FORGE_SPECS_DIR` suffit à la refaire. `sources.js` a de même tourné sans réseau (16 au lieu de 18). **Un total ne vaut que ce que valent ses entrées, et la revue imprime désormais la nature du corpus à côté du chiffre.**

**Le relevé des statuts CWE est une donnée, pas un souvenir.** `deploy/vps/bench/cwe-mappage.json`
porte sa source (l'API de MITRE), sa date et le statut de mappage de chaque CWE cité par le rapport.
Le banc des sources refuse tout CWE « Prohibited », « Discouraged » ou non relevé. Pour rafraîchir ce
relevé après une publication de CWE, rejouer la requête que le fichier documente, puis relancer
`sources.js` avec le réseau (règle R13).

**Le corpus d'épreuve est dans le Drive**, dossier « CDC — Forge IA » : onze cahiers des charges
professionnels. Pour le reconstituer, exporter chaque document en **PDF** sous le nom
`CDC-<Nom>.pdf` dans un dossier hors du dépôt, et pointer `FORGE_SPECS_DIR` dessus. Ne jamais
les committer : ce sont les documents d'épreuve, et le dépôt ne doit pas les contenir.

**L'extraction PDF est partagée, et ce n'est pas un détail.** `pdf-extractor/extraction.js` est
le seul endroit où le texte d'un PDF est assemblé : le service l'utilise, et les bancs doivent
l'utiliser aussi. Un banc qui extrait autrement mesure un autre document que la production
(R8), et c'est exactement ce qui a laissé deux cahiers des charges traverser toute la chaîne en
étant lus presque à vide (R12). Après toute modification de ce module, **reconstruire le
service** :

```bash
docker compose -f docker-compose.vps.yml build pdf-extractor
docker compose -f docker-compose.vps.yml up -d pdf-extractor
```

Le banc du Frontend ne simule pas le navigateur : il lance Chromium, s'inscrit par le
formulaire, ouvre chaque ressource du cahier des charges, crée un enregistrement par le
formulaire, vérifie qu'il apparaît dans la liste, exécute un appel depuis la page de
documentation et se déconnecte — sans une seule erreur de console. Sans Chromium il
**échoue** et le dit : un compte rendu d'interface sans navigateur ne vaut rien. Les captures
d'écran sont déposées dans `FORGE_FRONT_SHOTS` (par défaut à côté des applications générées).

Le banc de l'Orchestrateur n'appelle aucun agent réel : il les simule et vérifie le CÂBLAGE —
qu'une réponse soit toujours renvoyée, qu'aucun Merge ne reste affamé, que chaque agent soit
appelé une fois, que la barrière de sûreté tienne, que l'instance circule et soit démontée.

Le socle a besoin de son exécutif figé, installé une seule fois :

```bash
(cd deploy-service/trial-runtime && npm install)
```

Cet exécutif contient l'ensemble exact des dépendances que l'agent Backend émet (11 paquets).
**Les applications générées n'installent rien** : elles l'empruntent en lecture seule, et une
dépendance absente est signalée, jamais installée à la volée. Si le générateur se met à émettre
une dépendance de plus, mettre à jour `deploy-service/trial-runtime/package.json`, relancer
`npm install` et commiter le lockfile — sinon le socle répond `ERROR` en nommant le manque.

Ordre des étapes dynamiques, qui n'est pas indifférent : **déploiement d'épreuve → tests →
observation (nominal) → DAST (attaques) → démontage**. Les sondes d'attaque font journaliser des
erreurs par l'application : observer après aurait mesuré les conséquences d'une campagne
d'intrusion au lieu du fonctionnement normal (mesuré : 1 ligne d'erreur sur 12, et la supervision
passait l'application en « dégradée »).

Mesures d'une instance : `GET /trial/:id/metrics?samples=N` rend disponibilité et temps de réponse
(sondes réelles), mémoire et processeur du processus (`/proc`, ou `docker stats` en conteneur),
statistiques de journaux, taille de la base. Tout ce qui n'a pas pu être mesuré vaut `null`.

Variables utiles au socle : `TRIAL_URL` (adresse du socle vue par les agents, par défaut
`DEPLOY_URL`), `TRIAL_RUNNER` (`auto` | `docker` | `process`), `TRIAL_TTL_S`, `TRIAL_MAX`,
`TRIAL_UID`, `TRIAL_MEM_MB`, `TRIAL_IMAGE`. Côté agents : `COST_HOURLY_USD` (tarif horaire de
l'hébergement, sans lequel l'agent de coût ne rend aucun montant). `GET /health` du service de déploiement annonce
l'état du socle, le lanceur retenu et pourquoi.

### Rappels techniques (appels LLM Tchavi)
- **Clé** : `TCHAVI_API_KEY` doit être la clé COMPLÈTE (~40 car.), pas un placeholder tronqué.
- **Pas de `response_format`** (paramètre OpenAI-only, rejeté par Claude via la passerelle).
- **Body en mode RAW = L'OBJET, jamais `JSON.stringify`** : n8n (1.123.77) sérialise
  déjà la valeur du body. `body: ={{ $json }}` (ou l'objet préparé) → JSON correct ;
  une chaîne pré-sérialisée → double-encodage ; `$('Node').first()` dans un champ
  body → expression non résolue → **body de 0 octet** → 500 trompeur côté API.
  Règles complètes : `REGLES-INGENIERIE.md` § 2 (R1 à R7). Le mode « Using JSON »
  reste rejeté même avec une chaîne JSON valide.

### Choix du modèle LLM (important)
`claude-sonnet-5-5` est un modèle à **raisonnement** : via Tchavi il consomme
~90% du budget en `reasoning_tokens` → sorties JSON tronquées, erreurs **500**
sur gros prompts, coût élevé. **Utiliser `claude-sonnet-5` (sans le .5)** :
qualité Claude, **non-raisonnant** (`reasoning_tokens: 0`, `finish_reason: stop`),
JSON complet, ~3 crédits/appel. Alternative moins chère : `gpt-4o` (~1,5 crédit).
Agents concernés : Spec_Normalizer, Architect, Backend, Frontend, QA.
