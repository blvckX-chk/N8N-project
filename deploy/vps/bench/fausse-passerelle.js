// ════════════════════════════════════════════════════════════════════════════
// Fausse passerelle de modèles — éprouver le HARNAIS de IV-b sans clé ni coût
// ----------------------------------------------------------------------------
// IV-b branche `orchestrateur-reel.js` sur la vraie passerelle du panel. Deux
// chemins de ce harnais ne peuvent pas être éprouvés sur le VPS sans
// conséquence :
//
//   · le contrôle préalable, qui doit REFUSER de lancer 21 agents quand aucun
//     moteur ne répond — sans cela, chaque appel cascade sur les gratuits en
//     panne et consomme les crédits du moteur payant, placé en dernier ;
//   · le relevé final, qui dit quel moteur a réellement servi quel agent, et
//     pour combien de jetons.
//
// Ce serveur rend les deux rejouables. Il ne remplace pas IV-b : un modèle
// factice rend `{}`, donc aucune conclusion sur la qualité des agents ne peut
// en sortir. Il prouve le harnais, pas le système.
//
//   node deploy/vps/bench/fausse-passerelle.js muet &
//   FORGE_LLM_GATEWAY=http://127.0.0.1:3999/llm/chat FORGE_LLM_TOKEN=x \
//     node deploy/vps/bench/orchestrateur-reel.js
//   → doit s'arrêter AVANT de démarrer quoi que ce soit, code de sortie 2
//
//   node deploy/vps/bench/fausse-passerelle.js repond &
//   FORGE_LLM_GATEWAY=http://127.0.0.1:3999/llm/chat FORGE_LLM_TOKEN=x \
//     node deploy/vps/bench/orchestrateur-reel.js chaine-complete
//   → doit passer le contrôle, puis relever qui a servi
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const http = require('http');
const mode = process.argv[2] || 'repond';
const PORT = parseInt(process.env.FAUSSE_PASSERELLE_PORT || '3999', 10);

let appels = 0;
const parAgent = {};

http.createServer(function (req, res) {
  let b = '';
  req.on('data', function (c) { b += c; });
  req.on('end', function () {
    const j = function (o) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (req.url.indexOf('/llm/epreuve') === 0) {
      if (mode === 'muet') {
        return j({ repondent: 0, eprouves: 2, configures: 2, moteurs: [
          { id: 'groq', payant: false, configure: true, modele: 'x-perime', ok: false, eprouve: true,
            ms: 40, raison: 'requête refusée (404) — The model `x-perime` does not exist', notre_faute: true },
          { id: 'tchavi', payant: true, configure: true, modele: 'c', ok: false, eprouve: false,
            raison: 'moteur payant : non éprouvé par défaut' }] });
      }
      return j({ repondent: 1, eprouves: 1, configures: 1, moteurs: [
        { id: 'groq', payant: false, configure: true, modele: 'openai/gpt-oss-20b',
          ok: true, eprouve: true, ms: 210, jetons: 8 }] });
    }
    // Même forme que `etat()` : { appels, ok, echecs, moteurs: { id: n },
    // ms_total, jetons }. Un relevé qui lit un champ inexistant affiche une
    // colonne vide d'apparence crédible — c'est arrivé à mon premier jet.
    if (req.url.indexOf('/llm/etat') === 0) {
      return j({ build: 'fausse-passerelle', par_agent: parAgent, appels_consignes: appels });
    }
    if (req.url.indexOf('/llm/chat') === 0) {
      let corps = {};
      try { corps = JSON.parse(b || '{}'); } catch (e) {}
      const ag = corps.agent || 'inconnu';
      appels++;
      if (!parAgent[ag]) parAgent[ag] = { appels: 0, ok: 0, echecs: 0, moteurs: {}, ms_total: 0, jetons: 0 };
      const s = parAgent[ag];
      s.appels++; s.ok++; s.moteurs.groq = (s.moteurs.groq || 0) + 1;
      s.ms_total += 120; s.jetons += 64;
      return j({ ok: true, moteur: 'groq', modele: 'openai/gpt-oss-20b', ms: 120, jetons: 64,
        reponse: { choices: [{ message: { content: '{}' } }], usage: { total_tokens: 64 } } });
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"erreur":"route inconnue de la fausse passerelle"}');
  });
}).listen(PORT, '127.0.0.1', function () {
  console.log('fausse passerelle sur 127.0.0.1:' + PORT + ', mode « ' + mode + ' »');
});
