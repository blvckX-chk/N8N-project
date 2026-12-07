# Mettre les clés dans `.env.vps`

Un seul fichier, sur le VPS, **jamais dans git** (`.gitignore` le couvre déjà).
Ce document est écrit depuis `docker-compose.vps.yml` et `frontend-forge-ia/llm.js` :
si vous voulez vérifier une ligne, ce sont les deux seules sources qui font foi.

---

## 1. Le strict nécessaire

Forge démarre et génère avec **une seule clé de modèle**. Prenez-en une gratuite
pour commencer — Groq suffit.

```bash
cd /root/infra/forge-ia
cp .env.vps .env.vps.sauvegarde-$(date +%F)   # si le fichier existe déjà
nano .env.vps
```

Le contenu minimal :

```
N8N_ENCRYPTION_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
MEMORY_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
LLM_GATEWAY_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
FORGE_USER=forge
FORGE_PASS=votre-mot-de-passe-du-panel
FORGE_DOMAIN=forge.votredomaine
FORGE_APP_DOMAIN=app.votredomaine
GROQ_API_KEY=gsk_...
```

Les trois secrets internes se tirent au sort, pas à la main :

```bash
openssl rand -hex 24      # une fois par secret
```

> **`N8N_ENCRYPTION_KEY` est définitive.** n8n chiffre ses identifiants avec
> elle au premier démarrage : la changer ensuite rend illisible tout ce qui a
> été enregistré. Notez-la ailleurs que sur le VPS.

⚠️ **`--env-file` de Docker ne tolère ni commentaire ni espace autour du `=`.**
Que des lignes `CLÉ=VALEUR`. Pour contrôler :

```bash
grep -c '=' .env.vps          # nombre de lignes utiles
grep -nE '^\s*#|\s=|=\s' .env.vps   # doit ne RIEN afficher
```

---

## 2. Les moteurs de langage

Le panel détient les clés et les essaie **dans l'ordre que vous choisissez à
l'écran** (onglet « Moteurs »). Par défaut : les gratuits d'abord, le payant en
dernier — on ne consomme des crédits que si le gratuit n'a pas pu répondre.

**Un moteur sans clé n'est jamais appelé.** Vous pouvez donc n'en remplir
qu'une et ajouter les autres plus tard, sans rien reconstruire.

| Variable | Moteur | Payant | Où prendre la clé |
|---|---|---|---|
| `GROQ_API_KEY` | Groq | non | console.groq.com/keys |
| `CEREBRAS_API_KEY` | Cerebras | non | cloud.cerebras.ai |
| `MISTRAL_API_KEY` | Mistral | non | console.mistral.ai/api-keys |
| `OPENROUTER_API_KEY` | OpenRouter | non | openrouter.ai/keys |
| `TCHAVI_API_KEY` | Tchavi (Claude Sonnet) | **oui** | votre compte Tchavi |

Trois profils existent — `code`, `rapide`, `doc` — et un agent demande un
**profil**, jamais un modèle. Un fournisseur qui renomme ses modèles ne casse
donc rien. Si vous voulez tout de même forcer un modèle :

```
GROQ_MODEL_CODE=llama-3.3-70b-versatile
GROQ_MODEL_RAPIDE=llama-3.1-8b-instant
GROQ_MODEL_DOC=llama-3.3-70b-versatile
```

Le même schéma existe pour chaque moteur : `<MOTEUR>_MODEL_CODE`,
`_MODEL_RAPIDE`, `_MODEL_DOC`, et `<MOTEUR>_URL` pour l'adresse.

### Brancher un moteur non listé

N'importe quel service compatible OpenAI, sans toucher au code :

```
FALLBACK_LLM_URL=https://exemple/v1/chat/completions
FALLBACK_LLM_KEY=...
FALLBACK_LLM_MODEL=nom-du-modele
```

---

## 3. Où vivent les clés, exactement

C'est la question qui compte pour une soutenance, et la réponse est
**nuancée** — relevée dans le compose le 7 décembre 2026, pas affirmée de
mémoire.

| Conteneur | Ce qu'il détient | Pourquoi |
|---|---|---|
| `forge-panel` | les **cinq** clés de fournisseurs + `FALLBACK_LLM_*` | il est la passerelle : seul lui appelle les fournisseurs de chat |
| `forge-n8n` | `MISTRAL_API_KEY`, `TCHAVI_API_KEY` | **deux usages ne passent pas par la passerelle** (voir ci-dessous) |
| `forge-n8n` | `LLM_GATEWAY_TOKEN` | pour s'authentifier **auprès** de la passerelle, ce n'est pas une clé de fournisseur |
| `forge-memory` | `MEMORY_TOKEN` | barrière interne du service de mémoire |

**Les deux exceptions, nommées plutôt que tues :**

1. **`MISTRAL_API_KEY` dans n8n** — les **vecteurs** de la mémoire
   (embeddings). La passerelle sert `/llm/chat`, pas les embeddings. Sans
   cette clé, l'agent Knowledge Memory se replie sur un vecteur lexical local
   de 512 dimensions et **le déclare** : la mémoire fonctionne, en moins fin.
2. **`TCHAVI_API_KEY` dans n8n** — la **lecture d'image** du nœud
   `Extract Image Text` de l'Orchestrateur (vision). Sans elle, soumettre une
   image dégrade proprement au lieu de planter ; un PDF ou un DOCX n'est pas
   concerné.

Dire « aucune clé de fournisseur ne traverse plus un workflow » était donc
**trop fort** : c'est vrai des neuf nœuds de chat, faux pour les vecteurs et
pour l'image. Trois variables qu'**aucun** workflow ne lisait —
`GROQ_API_KEY`, `FALLBACK_LLM_KEY`, `FALLBACK_LLM_URL` — ont été retirées de
n8n le 7 décembre 2026.

---

## 4. Appliquer

```bash
cd /root/infra/forge-ia
docker compose -f docker-compose.vps.yml --env-file .env.vps up -d
```

Un changement de clé ne demande **pas** de reconstruction d'image : les
variables sont lues au démarrage du conteneur. **Un changement de CODE, si** —
voir l'étape 0 ci-dessous, et le banc `images.js` qui vérifie que chaque
service embarque ce qu'il exige.

### Vérifier, sans jamais afficher une clé

```bash
# 1. Le panel voit-il ses moteurs ? (il répond quels sont CONFIGURABLES,
#    jamais la valeur d'une clé)
docker exec forge-panel wget -qO- http://127.0.0.1:3001/llm/etat

# 2. n8n atteint-il la passerelle ?
docker exec forge-n8n wget -qO- http://forge-panel:3001/llm/etat

# 3. Combien de clés sont en place, sans les lire :
grep -cE '^[A-Z_]+=.+' .env.vps

# 4. Journal des appels : quel moteur a réellement répondu, par agent.
#    Il n'est PAS sur le port interne 3001 (qui n'expose que /llm/chat et
#    /llm/etat) : il vit sur le panel, derrière l'authentification.
docker exec forge-panel wget -qO- \
  --user="$FORGE_USER" --password="$FORGE_PASS" \
  http://127.0.0.1:3000/api/llm/journal
```

Le point 4 est celui qui vaut le plus : un agent servi par le secours gratuit
et un agent servi par le moteur payant rendent la même sortie, et seul ce
journal les distingue. Le plus simple reste l'écran : **panel, onglet
« Moteurs »** — même information, et c'est là qu'on change l'ordre d'essai.

---

## 5. Valider, dans cet ordre

Quatre étapes, de la moins coûteuse à la plus concluante. **Chacune répond à une
question différente** : ne sautez pas la 2, c'est la seule qui distingue « la clé
est là » de « la clé marche ».

### Étape 0 — L'image contient-elle la passerelle ?

**Cette étape manquait, et elle a coûté une validation blanche le 7 décembre
2026.** `docker compose up -d` ne reconstruit RIEN : il démarre l'image déjà
présente. La passerelle de modèles vit dans le code du panel, donc dans son
image — une image antérieure au 5 décembre ne la contient pas, et répond
**404** sur `/llm/etat`.

Pire : le `Dockerfile` du panel ne copiait pas `llm.js`, et celui de
l'extracteur PDF ne copiait ni `extraction.js` ni `lisibilite.js`. Ces trois
fichiers n'avaient donc **jamais** été dans une image. C'est corrigé, et
`deploy/vps/bench/images.js` le contrôle désormais pour chaque service.

```bash
cd /root/infra/forge-ia
git pull origin claude/forge-ia-system-twbfql

# Contrôle AVANT de construire : chaque service embarque-t-il ce qu'il exige ?
# Ce banc IMPRIME AUSSI la commande de reconstruction, avec les noms de
# services tirés du compose — ne les recopiez pas d'ici, prenez les siens.
node deploy/vps/bench/images.js          # doit afficher « 0 en échec »
```

Puis **copiez la commande qu'il affiche**. Au 7 décembre 2026 elle vaut :

```bash
git pull origin claude/forge-ia-system-twbfql
export FORGE_COMMIT=$(git rev-parse --short HEAD)
docker compose -f docker-compose.vps.yml --env-file .env.vps \
  build forge-memory forge-extractor forge-semgrep forge-deploy forge-panel
docker compose -f docker-compose.vps.yml --env-file .env.vps up -d
```

**Puis constatez que les images en sont nées. Présence n'est pas version :**

```bash
git rev-parse --short HEAD
for s in forge-memory forge-extractor forge-semgrep forge-deploy forge-panel; do
  printf '%-18s %s\n' "$s" "$(docker exec $s printenv FORGE_COMMIT)"
done
```

Les six valeurs doivent être identiques. `inconnu`, ou un commit antérieur,
désigne une image non reconstruite.

> **Pourquoi ce contrôle a remplacé l'autre.** Le 7 décembre, cette procédure
> faisait vérifier que `llm.js` **existe** dans l'image du panel. Il existait
> déjà avant le changement : le contrôle passait sur une image périmée et
> n'apprenait rien. Pire, `git pull` manquait de la séquence — et une
> construction depuis une source non mise à jour **réussit parfaitement** en
> produisant une image sans le changement. Chaque image déclare donc
> désormais le commit dont elle est née, et cette valeur se lit sans passer
> par le code applicatif : le même contrôle vaut pour les cinq services, y
> compris celui écrit en Python. `deploy/vps/bench/images.js` vérifie que
> chaque Dockerfile le déclare et que le compose le transmet.

> **Pourquoi ne pas nommer soi-même les services.** Le 7 décembre, j'ai écrit
> `build forge-panel pdf-extractor` dans cette procédure : le service
> s'appelle **`forge-extractor`**. Compose échoue sur un nom inconnu et
> **ne construit RIEN** — pas même le service correctement nommé — puis
> `up -d` redémarre les anciennes images sans rien dire. Deux validations
> blanches de suite. Le banc tire désormais ces noms du compose ; c'est lui
> qui fait foi, pas ce document.

Vérifier que la construction a bien eu lieu, et pas servi un cache :

```bash
docker compose -f docker-compose.vps.yml --env-file .env.vps \
  build forge-panel 2>&1 | tail -3        # doit se terminer sans erreur
docker exec forge-panel ls -1 /app        # doit lister llm.js
docker exec forge-extractor ls -1 /app    # doit lister extraction.js et lisibilite.js
```

Vérifier que le panel a bien redémarré avec le nouveau code :

```bash
docker logs forge-panel 2>&1 | grep -i "lémétrie\|Telemetrie\|3001"
```

Vous devez voir « Télémétrie LLM (interne) sur le port 3001 ». Si rien ne
sort, le conteneur tourne encore sur l'ancienne image : la construction n'a
pas eu lieu. Le test le plus direct reste `docker exec forge-panel ls -1 /app`
— si `llm.js` n'y est pas, l'image est l'ancienne.

> **Comment lire une erreur à l'étape 1 ou 2 :**
> `404` = l'image ne contient pas la passerelle → revenez ici.
> `401` = la passerelle est là, le jeton est faux → vérifiez `LLM_GATEWAY_TOKEN`.
> *connection refused* = le conteneur ne tourne pas → `docker ps`.

### Étape 1 — Les clés sont-elles vues ?

```bash
docker exec forge-panel wget -qO- http://127.0.0.1:3001/llm/etat
```

Lisez `moteurs[].configure` : `true` pour chacune de vos quatre clés. Un
`false` inattendu veut dire que la variable n'est pas arrivée dans le
conteneur — vérifiez son orthographe exacte dans le tableau du §2, puis
`grep -nE '^\s*#|\s=|=\s' .env.vps` (doit ne rien afficher).

Aucune valeur de clé n'est jamais renvoyée par cette commande.

### Étape 2 — Les clés RÉPONDENT-elles ? (la seule qui tranche)

« Configuré » n'est pas « répond ». Une clé périmée, un quota déjà épuisé, un
modèle renommé par le fournisseur : rien de cela ne se voit à l'étape 1.

```bash
docker exec forge-panel wget -qO- \
  --header="X-Forge-Token: $LLM_GATEWAY_TOKEN" \
  http://127.0.0.1:3001/llm/epreuve
```

Une question minuscule — huit jetons au plus — est envoyée à **chaque moteur
gratuit configuré**. Les moteurs **payants sont écartés** : éprouver des clés
ne doit pas coûter d'argent sans qu'on l'ait demandé. Pour les inclure :
`.../llm/epreuve?payants=1`.

Lisez d'abord `repondent` : c'est le nombre de moteurs qui ont **réellement**
répondu, à ne pas confondre avec `configures`. Puis, moteur par moteur :

| Ce que vous lisez | Ce que cela veut dire | Quoi faire |
|---|---|---|
| `ok: true` avec un `extrait` | la clé marche | rien |
| `quota atteint` | la clé est bonne, le quota du jour est épuisé | attendre, ou s'appuyer sur un autre moteur |
| `clé refusée` | clé fausse, révoquée, ou copiée avec une espace | la régénérer chez le fournisseur |
| `crédits épuisés` | compte à recharger | — |
| `requête refusée (400)` | **notre faute** : le modèle n'existe plus chez ce fournisseur | forcer un modèle (`<MOTEUR>_MODEL_RAPIDE=…`) |
| `injoignable` | réseau, DNS, ou pare-feu du VPS | vérifier la sortie HTTPS du VPS |
| `non configuré` | la variable n'est pas arrivée | revoir l'étape 1 |

Cette épreuve **n'est pas consignée** au journal des appels : elle ne doit pas
fausser la mesure « quel moteur a servi quel agent ».

### Étape 2-bis — quand un moteur répond « requête refusée (404) »

Un 404 sur une route `chat/completions` ne veut presque jamais dire « route
absente ». Il veut dire **« ce modèle, je ne le connais pas »** : les offres
gratuites renomment et retirent leurs modèles bien plus souvent qu'elles ne
changent leur URL, et les noms du registre ont été écrits à la main.

Ne devinez pas le nouveau nom, et ne me le demandez pas de mémoire :
demandez-le au fournisseur.

```bash
docker exec forge-panel wget -qO- \
  --header="Authorization: Bearer $LLM_GATEWAY_TOKEN" \
  http://127.0.0.1:3001/llm/modeles
```

Lecture seule, gratuite, aucun jeton consommé — aucun modèle n'est appelé,
donc les moteurs payants sont interrogés comme les autres. Lisez
`a_corriger` : c'est le nombre de moteurs portant au moins un nom que leur
fournisseur ne connaît plus. Pour chacun, la réponse donne :

| Champ | Ce qu'il dit |
|---|---|
| `build` (dans `/llm/etat`) | le commit de l'image qui a répondu — à comparer à `git rev-parse --short HEAD` |
| `profils.<profil>.connu` | `false` = le fournisseur ne sert pas ce nom |
| `profils.<profil>.variable` | la variable d'environnement exacte à corriger |
| `profils.<profil>.candidats` | des noms **pris dans la liste du fournisseur**, classés par proximité — jamais inventés |
| `profils.<profil>.candidats_ecartes` | combien ont été retirés comme non conversationnels (audio, vecteurs, garde, OCR, remplissage de trou) |
| `servis` | un extrait de ce qu'il sert vraiment (`?tout=1` pour la liste entière) |

Puis corrigez dans `.env.vps` et **recréez le conteneur** — les noms de
modèles sont lus à chaque appel, mais une variable de `.env.vps` n'atteint le
processus que si le compose la transmet :

> **Ce fil manquait, et il a coûté une quatrième validation blanche le
> 7 décembre.** `--env-file` sert à la substitution `${VAR}` **dans le
> compose**, pas à peupler l'environnement du conteneur. Le compose ne
> transmettait que les clés : quatre noms de modèles corrigés dans
> `.env.vps` n'ont jamais quitté l'hôte, et l'épreuve a réannoncé les
> anciens. Les 25 surcharges sont désormais câblées sur `forge-panel`, et
> `bench/images.js` confronte ce que la passerelle lit à ce que le compose
> transmet — dans les deux sens, pour qu'un vestige ne fasse pas croire à une
> possibilité disparue.

Contrôlez d'abord que la surcharge est bien arrivée, avant d'éprouver :

```bash
docker exec forge-panel wget -qO- \
  --header="Authorization: Bearer $LLM_GATEWAY_TOKEN" \
  http://127.0.0.1:3001/llm/etat | tr ',' '\n' | grep -A3 '"rapide"'
```

Si `/llm/etat` annonce encore l'ancien nom, la variable n'est pas arrivée :
inutile d'éprouver, l'épreuve dira la même chose.

```bash
# exemple, avec le nom que /llm/modeles a désigné
echo 'GROQ_MODEL_RAPIDE=<le nom que le fournisseur annonce>' >> .env.vps
docker compose -f docker-compose.vps.yml --env-file .env.vps up -d forge-panel
```

Enfin reprenez l'étape 2 : `repondent` doit avoir augmenté.

**Lisez `servis`, pas le JSON entier.** Pour voir la liste complète d'un
moteur, prenez `?tout=1` et lisez le champ `servis` **de ce moteur**. Ne
filtrez pas la réponse entière avec `grep` : elle contient aussi les noms que
vous avez configurés, dans `profils.<profil>.nom`. Le 7 décembre, un
`grep ':free'` sur toute la réponse a fait réapparaître un nom périmé — celui
du registre, pas celui du fournisseur. **Un nom qu'on a écrit soi-même ne
confirme rien.** Le seul champ qui tranche est `connu`, calculé contre la
liste servie.

**Le dernier choix reste le vôtre.** Les candidats viennent de la liste du
fournisseur et les familles non conversationnelles sont écartées par leur
nom — mais une proximité de nom ne sait rien d'une capacité. Au premier essai
réel, `llama-prompt-guard-2-86m` (un classifieur de garde) était proposé pour
remplacer un modèle de conversation. Lisez `servis` avant de trancher.

Trois remarques qui vous éviteront du temps perdu :

- **Un moteur dont la clé arrive après un choix d'ordre explicite n'entre pas
  tout seul dans cet ordre.** Si `/llm/etat` montre `ordre_par_defaut: false`
  et qu'un moteur nouvellement configuré n'y figure pas, remettez l'ordre par
  défaut depuis le panel.
- **Tous les moteurs gratuits en panne font tomber chaque appel sur le moteur
  payant**, qui est dernier par construction. Un nom de modèle périmé devient
  donc une dépense, silencieusement. C'est la raison d'être de cette étape.
- `/llm/epreuve` rapporte désormais la phrase du fournisseur (« The model X
  does not exist »), et `notre_faute: true` signifie que la correction est de
  notre côté — pas la peine d'attendre que le fournisseur revienne.

### Étape 3 — Le pipeline va-t-il plus loin qu'avant ? (le pas IV-b)

C'est la validation qui compte : les clés sont là pour que les agents à modèle
tournent enfin.

```bash
cd /root/infra/forge-ia
FORGE_LLM_GATEWAY=http://127.0.0.1:3001/llm/chat \
FORGE_LLM_TOKEN="$LLM_GATEWAY_TOKEN" \
  node deploy/vps/bench/orchestrateur-reel.js
```

> Si le panel tourne dans Docker et le banc sur l'hôte, remplacez l'adresse par
> celle du conteneur : `http://$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' forge-panel):3001/llm/chat`.

Ce que vous devez voir changer, par rapport au même banc sans la variable :

| | LLM coupé (IV-a) | LLM branché (IV-b) |
|---|---|---|
| Agents réellement exécutés | **12** | **21** |
| Revue qualité (QA) | `ERROR`, déclaré | `PASS` |
| Barrière de sûreté | `REWORK` | `CONTINUE` |
| Déploiement d'épreuve, DAST, supervision | jamais atteints | atteints |
| Décision finale | aucune | rendue, avec son niveau de preuve |

**Le passage de 12 à 21 agents est la preuve que vos clés servent.** S'il
reste à 12, lisez le statut de la QA dans la ligne « agents réellement
exécutés » : s'il est `ERROR`, la passerelle n'a pas été atteinte — revenez à
l'étape 2.

Ce chemin a été éprouvé ici contre une **fausse passerelle**, avant toute clé :
il ne s'exécute donc pas pour la première fois chez vous. Il y a trouvé un
défaut réel — un nœud de l'Orchestrateur qui plantait, et le webhook ne
répondait jamais — corrigé en 6.34.

### Étape 4 — Qui a réellement répondu ?

```bash
docker exec forge-panel wget -qO- \
  --user="$FORGE_USER" --password="$FORGE_PASS" \
  http://127.0.0.1:3000/api/llm/journal
```

Un agent servi par le secours gratuit et un agent servi par le moteur payant
rendent la même sortie : seul ce journal les distingue. Le panel, onglet
**Moteurs**, montre la même chose, et c'est là qu'on change l'ordre d'essai.

### Et pour une génération complète

Soumettez un cahier des charges par le panel. Le livrable doit contenir
`PREUVES.md`, et sa ligne de verdict doit dire **« Prouvé par exécution »** —
c'est le signe que le déploiement d'épreuve, les tests et le DAST ont tourné,
ce qui est impossible sans les clés.

---

## 6. Ce qu'il ne faut pas faire

- **Ne jamais committer `.env.vps`**, ni le coller dans une conversation. Pour
  partager la *structure*, partagez ce document.
- **Ne pas publier le port 3001.** La passerelle n'écoute que sur le réseau
  interne `forge_net`, et c'est volontaire : publiée, elle relaierait vos clés
  payantes à quiconque l'atteint. `LLM_GATEWAY_TOKEN` est la seconde barrière.
- **Ne pas changer `N8N_ENCRYPTION_KEY`** après le premier démarrage.
- **Ne pas mettre une clé dans un workflow n8n.** Les nœuds lisent `$env` ;
  une valeur écrite en dur partirait dans git au prochain export.

---

## 7. Et sans aucune clé ?

Forge **tourne**, et c'est ainsi que les neuf bancs la mesurent : chaque appel
de modèle y est délibérément remplacé par une erreur. Les agents se dégradent
alors honnêtement — `WARN`, `ERROR`, jamais un faux succès (règle R5) — et les
générateurs déterministes, eux, produisent l'application complète : c'est ce
qui donne les 875 vérifications sans une seule clé.

Ce que les clés ajoutent : la **compréhension** des cahiers des charges en
prose libre, la revue de qualité (QA), la documentation rédigée, et
l'interprétation d'une demande d'amélioration. Tout le reste est déjà prouvé
sans elles.
