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
variables sont lues au démarrage du conteneur.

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

## 5. Ce qu'il ne faut pas faire

- **Ne jamais committer `.env.vps`**, ni le coller dans une conversation. Pour
  partager la *structure*, partagez ce document.
- **Ne pas publier le port 3001.** La passerelle n'écoute que sur le réseau
  interne `forge_net`, et c'est volontaire : publiée, elle relaierait vos clés
  payantes à quiconque l'atteint. `LLM_GATEWAY_TOKEN` est la seconde barrière.
- **Ne pas changer `N8N_ENCRYPTION_KEY`** après le premier démarrage.
- **Ne pas mettre une clé dans un workflow n8n.** Les nœuds lisent `$env` ;
  une valeur écrite en dur partirait dans git au prochain export.

---

## 6. Et sans aucune clé ?

Forge **tourne**, et c'est ainsi que les neuf bancs la mesurent : chaque appel
de modèle y est délibérément remplacé par une erreur. Les agents se dégradent
alors honnêtement — `WARN`, `ERROR`, jamais un faux succès (règle R5) — et les
générateurs déterministes, eux, produisent l'application complète : c'est ce
qui donne les 875 vérifications sans une seule clé.

Ce que les clés ajoutent : la **compréhension** des cahiers des charges en
prose libre, la revue de qualité (QA), la documentation rédigée, et
l'interprétation d'une demande d'amélioration. Tout le reste est déjà prouvé
sans elles.
