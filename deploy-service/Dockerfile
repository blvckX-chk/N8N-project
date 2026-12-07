# Forge IA — service de déploiement et socle d'épreuve.
# node:20 complet + outils de build : better-sqlite3 est un module natif, et il
# doit se compiler (ou récupérer son binaire prébâti) à l'intérieur du conteneur.
FROM node:20-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

# ── Exécutif figé du socle d'épreuve ────────────────────────────────────────
# Les applications générées n'installent RIEN pendant leur épreuve : elles
# emprunteraient ce node_modules en lecture seule. Il est donc construit ICI,
# une fois, à partir du lockfile — et non au moment de l'épreuve, ce qui ferait
# exécuter les scripts d'installation de paquets choisis par du code tout juste
# généré. `npm ci` garantit l'exactitude des versions du lockfile.
COPY trial-runtime/package.json trial-runtime/package-lock.json ./trial-runtime/
RUN cd trial-runtime && npm ci --no-audit --no-fund && npm cache clean --force

COPY server.js trial.js ./

ENV PORT=4001 \
    APPS_DIR=/data/apps \
    PORT_MIN=4100 \
    PORT_MAX=4140 \
    TRIALS_DIR=/tmp/forge-trials \
    TRIAL_TTL_S=900 \
    TRIAL_MAX=4

EXPOSE 4001
# NB : ce service exécute du code généré. Le durcissement réel est l'isolation
# du conteneur (idéalement un VPS dédié). Le socle d'épreuve ajoute sa propre
# couche : droits abandonnés vers un utilisateur non privilégié, aucune
# installation, démontage garanti — et il DÉCLARE dans chaque rapport
# l'isolement réellement obtenu. On reste en root ici pour que la compilation
# native reste possible au déploiement d'hébergement (npm install des apps).
# ── De quel commit cette image est née ────────────────────────────────────
# « L'image est-elle à jour ? » n'avait pas de réponse : un fichier PRÉSENT
# dans une image n'est pas un fichier À JOUR, et `docker exec ls /app` passe
# donc sur une image périmée sans rien signaler. Le compose fournit cette
# valeur depuis git au moment de construire, et elle se lit ensuite sans
# passer par le code applicatif : `docker exec <service> printenv
# FORGE_COMMIT`. Un seul contrôle, identique pour les cinq services.
ARG FORGE_COMMIT=inconnu
ENV FORGE_COMMIT=$FORGE_COMMIT

CMD ["node", "server.js"]
