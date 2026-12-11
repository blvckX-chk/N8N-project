# IV-b — mesurer la chaîne réelle, modèle allumé

IV-a mesure l'Orchestrateur pilotant les **vrais** agents, modèle
volontairement coupé : 19 vérifications, reproductible, gratuit. IV-b est la
même mesure avec un modèle qui répond.

Ce document est la procédure. Elle existe parce qu'une procédure dictée de
mémoire a coûté quatre validations blanches en décembre 2026 : un nom de
service recopié, un `git pull` oublié, un contrôle qui ne contrôlait rien, une
surcharge d'environnement sans fil pour arriver.

---

## Ce que IV-b prouve, et ce qu'il ne prouve pas

Il prouve que les agents qui appellent un modèle **l'appellent réellement**,
par la passerelle, avec un moteur nommé, un hôte nommé et un coût mesuré — et
que la chaîne fait ensuite ce qu'elle doit faire de leurs réponses.

Il ne prouve pas la qualité du modèle, et **le nombre d'agents atteints n'est
pas le critère de réussite.** Le 10 décembre 2026, un fournisseur qui ne
renvoyait que `{}` a fait passer la chaîne de 12 à 21 agents, la QA de ERROR à
PASS et la porte de REWORK à CONTINUE : le résultat venait d'un défaut, pas
d'une réussite. Corrigé, le même fournisseur muet laisse la chaîne à 12 agents.

**Le critère est donc : chaque agent appelant rend une réponse substantielle,
et aucun ne se déclare dégradé.** Le compte d'agents en découle, il ne le
remplace pas.

---

## Les six moteurs et leurs noms de modèles

Relevés le 7 décembre 2026 par `/llm/modeles`, c'est-à-dire **demandés aux
fournisseurs**, pas écrits de mémoire. Ils vieillissent : si un moteur répond
« requête refusée (404) », reprendre CLES.md étape 2-bis plutôt que les
deviner.

| Moteur | Payant | Modèles servis retenus |
|---|---|---|
| Groq | non | `openai/gpt-oss-120b` (code, doc), `openai/gpt-oss-20b` (rapide) |
| Cerebras | non | `gpt-oss-120b` (code, doc), `qwen-3.8-27b` (rapide) |
| Mistral | non | `mistral-medium-latest` (code) — crédits épuisés au 7/12 |
| OpenRouter | non | `nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3.5-lightning:free` |
| Tchavi | **oui** | `claude-sonnet-5`, `claude-haiku-5-5` |

L'ordre par défaut place le payant en dernier. **Les quatre gratuits en panne
font donc tomber chaque appel sur le payant** : un nom de modèle périmé devient
une dépense silencieuse. C'est la raison du contrôle préalable ci-dessous.

---

## Voie A — sur le VPS

### A.1 Mettre le dépôt et les images à jour

```bash
cd ~/infra/forge-ia
git pull origin claude/forge-ia-system-twbfql
export FORGE_COMMIT=$(git rev-parse --short HEAD)

node deploy/vps/bench/images.js          # doit afficher « 0 en échec »
```

Puis **copier la commande que ce banc imprime** — il tire les noms de services
du compose. Ne pas les transcrire : le service s'appelle `forge-extractor` et
non `pdf-extractor`, et compose échoue sur un nom inconnu en ne construisant
**rien du tout**.

### A.2 Constater que les images en sont nées

Présence n'est pas version :

```bash
git rev-parse --short HEAD
for s in forge-memory forge-extractor forge-semgrep forge-deploy forge-panel; do
  printf '%-18s %s\n' "$s" "$(docker exec $s printenv FORGE_COMMIT)"
done
```

Les six valeurs doivent être identiques. `inconnu`, ou un commit antérieur,
désigne une image non reconstruite — inutile d'aller plus loin.

### A.3 Joindre la passerelle depuis l'hôte

**Aucun port n'est publié** : `127.0.0.1:3001` ne répond pas depuis l'hôte.
Les conteneurs sont sur le pont nominatif `forge_net`, qu'un hôte Linux
atteint par l'IP du conteneur :

```bash
PANEL=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' forge-panel)
echo "passerelle : http://$PANEL:3001"
source .env.vps 2>/dev/null || true
curl -s -H "X-Forge-Token: $LLM_GATEWAY_TOKEN" "http://$PANEL:3001/llm/etat" | head -c 200
```

Si rien ne répond, exécuter le banc depuis le réseau plutôt que depuis l'hôte
(voie A bis) :

```bash
docker run --rm --network forge_net -v "$PWD":/w -w /w node:20-bookworm \
  bash -lc 'FORGE_LLM_GATEWAY=http://forge-panel:3001/llm/chat \
            FORGE_LLM_TOKEN='"$LLM_GATEWAY_TOKEN"' \
            node deploy/vps/bench/orchestrateur-reel.js'
```

### A.4 Vérifier que les surcharges sont arrivées

Une variable de `.env.vps` n'atteint le processus que si le compose la
transmet. Les vingt-cinq surcharges sont câblées sur `forge-panel` depuis le
7 décembre, et `bench/images.js` l'exige — mais le constat reste gratuit :

```bash
curl -s -H "X-Forge-Token: $LLM_GATEWAY_TOKEN" "http://$PANEL:3001/llm/etat" \
  | tr ',' '\n' | grep -E 'gpt-oss|qwen-3.8|nemotron|mistral-medium'
```

Rien en sortie = les noms corrigés ne sont pas arrivés, et l'épreuve dira la
même chose.

### A.5 L'épreuve, qui seule tranche

```bash
curl -s -H "X-Forge-Token: $LLM_GATEWAY_TOKEN" "http://$PANEL:3001/llm/epreuve"
```

Lire `repondent`. S'il vaut 0, lire `raison` moteur par moteur :

| Raison | Sens | Action |
|---|---|---|
| `requête refusée (404) — …does not exist` | nom de modèle périmé | `/llm/modeles`, puis corriger `.env.vps` |
| `clé refusée` | clé invalide ou révoquée | régénérer chez le fournisseur |
| `quota atteint` / `crédits épuisés` | rien de cassé | attendre, ou autre moteur |
| `injoignable` | réseau ou DNS | vérifier la sortie du conteneur |

### A.6 Lancer IV-b

```bash
FORGE_LLM_GATEWAY=http://$PANEL:3001/llm/chat \
FORGE_LLM_TOKEN="$LLM_GATEWAY_TOKEN" \
  node deploy/vps/bench/orchestrateur-reel.js
```

Le banc **interroge d'abord** `/llm/epreuve`, imprime qui répond, et s'arrête
sans rien démarrer si personne ne peut répondre (code de sortie 2). Pour
inclure le moteur payant en acceptant la dépense : `FORGE_LLM_PAYANT=1`.

---

## Voie B — depuis une session Claude Code

Utile quand le VPS n'est pas disponible : la passerelle est dans le dépôt, elle
tourne n'importe où.

1. Ajouter la clé **dans les réglages de l'environnement** : menu de
   l'environnement cloud dans la barre de titre, puis *Edit*, section
   **Network secrets**, hôte `api.groq.com`. Une **nouvelle** session la
   reprend ; la session en cours, non.
2. Dans la nouvelle session :

```bash
cd frontend-forge-ia && npm install --omit=dev && cd ..

PORT=3110 TELEMETRY_PORT=3111 DATA_DIR=/tmp/panel-data \
LLM_GATEWAY_TOKEN=jeton-local \
GROQ_API_KEY=valeur-remplacee-par-le-mandataire \
GROQ_MODEL_CODE=openai/gpt-oss-120b \
GROQ_MODEL_RAPIDE=openai/gpt-oss-20b \
GROQ_MODEL_DOC=openai/gpt-oss-120b \
  node frontend-forge-ia/server.js &

FORGE_LLM_GATEWAY=http://127.0.0.1:3111/llm/chat FORGE_LLM_TOKEN=jeton-local \
  node deploy/vps/bench/orchestrateur-reel.js
```

La clé n'est jamais écrite : le mandataire réseau remplace la valeur factice
sur les requêtes vers `api.groq.com`.

---

## Lire le résultat

Le banc imprime un relevé que rien d'autre ne donne :

```
Agent                         Appels Servis par          Hôte joint            Jetons
QA                            1      groq×1              api.groq.com          1284
Architect                     1      groq×1              api.groq.com          2210
Spec Normalizer               1      groq×1              api.groq.com          1876
```

**L'hôte joint est la colonne qui rend le relevé auditable.** `groq` est un
identifiant de registre : il peut désigner un vrai fournisseur comme un
substitut local. Un IV-b dont la colonne affiche `127.0.0.1` n'est pas un
IV-b.

À confronter à IV-a, modèle coupé :

| | IV-a | IV-b attendu |
|---|---|---|
| Spec Normalizer | FAIL | PASS ou WARN, non dégradé |
| Architect | FAIL | PASS, non dégradé |
| QA | ERROR | un vrai verdict (PASS / WARN / FAIL) |
| Porte Go/No-Go | REWORK | CONTINUE si la QA a conclu |
| Niveau de preuve | — | `prouve_par_execution` seulement si rien n'est dégradé |
| Agents exécutés | 12 | jusqu'à 21 si la porte s'ouvre |

Un agent qui rend PASS **en se déclarant dégradé** n'est pas un succès : c'est
son chemin déterministe qui a répondu, et il le dit. C'est la différence entre
une mesure et une apparence.
