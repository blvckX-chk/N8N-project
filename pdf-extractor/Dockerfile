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

CMD ["node", "server.js"]
