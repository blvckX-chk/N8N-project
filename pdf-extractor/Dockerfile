# Forge IA — extracteur PDF/DOCX (hors n8n, isolé des bindings natifs)
FROM node:20-alpine

WORKDIR /app

# Dépendances (couche cache)
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

# Code
# Tout ce que server.js exige. `extraction.js` (6 décembre 2026) rétablit les
# séparateurs de colonnes d'un PDF — c'est le correctif qui a rendu deux
# cahiers des charges lisibles, règle R12 — et `lisibilite.js` (7 décembre)
# diagnostique un document illisible. Ni l'un ni l'autre n'était copié : le
# service tournait donc en production avec l'ANCIENNE extraction, celle qui
# colle les cellules. Contrôlé désormais par deploy/vps/bench/images.js.
COPY server.js extraction.js lisibilite.js ./

ENV PORT=3002
EXPOSE 3002

# Non-root (durcissement — cohérent avec le reste du système)
USER node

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
