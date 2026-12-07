# Panneau de contrôle ForgeIA — image de production
FROM node:20-alpine
WORKDIR /app

# Dépendances d'abord (cache Docker)
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

# Code applicatif
# Tout ce que server.js exige : telemetry.js ET llm.js (la passerelle de
# modèles). `llm.js` manquait depuis son écriture le 5 décembre 2026 — le
# conteneur répondait donc 404 sur /llm/etat et /llm/epreuve, et une
# reconstruction aurait planté au démarrage sur « Cannot find module './llm' ».
# La passerelle n'avait jamais tourné en production. Contrôlé désormais par
# deploy/vps/bench/images.js, qui suit les require() de proche en proche.
COPY server.js telemetry.js llm.js ./
RUN mkdir -p /app/data && chown -R node:node /app/data
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
# 3001 : télémétrie interne (agents n8n -> panel), jamais publiée ni routée par Caddy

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
