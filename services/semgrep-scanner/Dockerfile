# Microservice Semgrep pour Forge IA
# Image officielle Semgrep (contient le binaire semgrep + Python).
FROM semgrep/semgrep:latest

WORKDIR /app
COPY server.py ./

ENV PORT=8000
# Pré-télécharger les rulesets au build est optionnel ; ils sont récupérés au 1er scan.
EXPOSE 8000

# ── De quel commit cette image est née ────────────────────────────────────
# « L'image est-elle à jour ? » n'avait pas de réponse : un fichier PRÉSENT
# dans une image n'est pas un fichier À JOUR, et `docker exec ls /app` passe
# donc sur une image périmée sans rien signaler. Le compose fournit cette
# valeur depuis git au moment de construire, et elle se lit ensuite sans
# passer par le code applicatif : `docker exec <service> printenv
# FORGE_COMMIT`. Un seul contrôle, identique pour les cinq services.
ARG FORGE_COMMIT=inconnu
ENV FORGE_COMMIT=$FORGE_COMMIT

ENTRYPOINT []
CMD ["python3", "/app/server.py"]
