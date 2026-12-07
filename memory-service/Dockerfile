# Couche mémoire Forge IA — image de production (non-root)
FROM node:20-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

FROM node:20-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
ENV PORT=4002
ENV MEMORY_DB_PATH=/data/memory.db
# Moindre privilège : données possédées par l'utilisateur non-root, puis USER node
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 4002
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
