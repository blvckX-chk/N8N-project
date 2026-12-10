// ════════════════════════════════════════════════════════════════════════════
// Banc de la PASSERELLE de modèles de langage
// ----------------------------------------------------------------------------
// Pourquoi ce banc existe
//   La passerelle décide quel moteur sert quel agent, et bascule quand un
//   gratuit est épuisé. Deux choses s'y jouent qu'on ne peut pas éprouver avec
//   de vrais fournisseurs : l'ÉPUISEMENT (on ne va pas brûler un quota réel
//   pour voir), et la SÉCURITÉ (la passerelle ne doit jamais relayer une URL
//   ou une clé venue de l'appelant, sans quoi elle devient un relais ouvert
//   vers des clés payantes).
//
//   On monte donc de faux moteurs, sur des ports locaux, dont on pilote le
//   comportement : celui-ci répond, celui-là rend 429, cet autre ne répond
//   jamais. Ce ne sont pas des moteurs simulés au sens où l'on simulerait une
//   réponse de modèle — ce sont de vrais serveurs HTTP qui rendent les codes
//   que les vrais fournisseurs rendent. La passerelle, elle, est la vraie.
//
// Ce qu'il mesure
//   1. un moteur sans clé n'est jamais appelé, et il est annoncé comme tel
//   2. l'ordre choisi est respecté
//   3. un quota atteint (429) fait basculer sur le suivant
//   4. une panne (500) et un silence (délai) font basculer aussi
//   5. quand tous échouent, la passerelle REND L'ÉCHEC — elle n'invente rien
//   6. quand tous refusent la requête (400), elle le dit autrement : c'est
//      notre requête qui est en cause, pas les fournisseurs
//   7. le journal consigne le moteur qui a RÉELLEMENT répondu, par agent
//   8. l'appelant ne peut imposer ni URL, ni clé, ni en-tête
//   9. le plafond de jetons est appliqué
//
//   node deploy/vps/bench/llm.js
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const checks = [];
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label: label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}

// ── Faux fournisseurs : de vrais serveurs HTTP, aux codes réels ────────────
function faussaire(comportement) {
  const recu = [];
  const srv = http.createServer(function (req, res) {
    let b = '';
    req.on('data', function (c) { b += c; });
    req.on('end', function () {
      let corps = null;
      try { corps = JSON.parse(b); } catch (e) {}
      recu.push({ headers: req.headers, corps: corps, url: req.url });
      const c = comportement(corps, recu.length, req.url);
      if (c.silence) return;                       // ne répond jamais : éprouve le délai
      res.writeHead(c.http || 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(c.corps !== undefined ? c.corps : {
        choices: [{ message: { content: c.texte || 'réponse' } }],
        usage: { total_tokens: 42 }, model: (corps && corps.model) || '?'
      }));
    });
  });
  return { srv: srv, recu: recu, port: null };
}
function ecouter(f) {
  return new Promise(function (res) { f.srv.listen(0, '127.0.0.1', function () { f.port = f.srv.address().port; res(f); }); });
}

(async function () {
  console.log('Banc de la passerelle de modèles — faux fournisseurs, vraie passerelle\n');

  // Un dossier de données isolé : le banc ne touche pas au journal du panel.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-llm-banc-'));
  process.env.DATA_DIR = dir;

  const bon = await ecouter(faussaire(function () { return { http: 200, texte: 'contenu utile' }; }));
  const quota = await ecouter(faussaire(function () { return { http: 429, corps: { error: 'rate limit' } }; }));
  const panne = await ecouter(faussaire(function () { return { http: 500, corps: { error: 'oops' } }; }));
  const muet = await ecouter(faussaire(function () { return { silence: true }; }));
  const refus = await ecouter(faussaire(function () { return { http: 400, corps: { error: 'modèle inconnu' } }; }));
  // Celui-ci sert la liste de ses modèles, comme un fournisseur compatible
  // OpenAI, et refuse en 404 tout modèle absent de cette liste — c'est
  // exactement ce qu'ont fait Groq, Cerebras et OpenRouter le 7 décembre.
  // Un catalogue réel mêle conversation, audio, vecteurs et garde sous la
  // même route : les deux derniers ne doivent JAMAIS être proposés en
  // remplacement d'un modèle de conversation.
  const CATALOGUE = ['llama-3.3-70b', 'llama3.1-8b', 'qwen-3-32b',
    'llama-3.1-8b-embed', 'llama-prompt-guard-2-86m'];
  const catalogue = await ecouter(faussaire(function (corps, n, url) {
    if (/\/models$/.test(String(url || ''))) {
      return { http: 200, corps: { object: 'list', data: CATALOGUE.map(function (id) { return { id: id, object: 'model' }; }) } };
    }
    const m = String((corps || {}).model || '');
    if (CATALOGUE.indexOf(m) < 0) {
      return { http: 404, corps: { error: { message: 'The model `' + m + '` does not exist', code: 'model_not_found' } } };
    }
    return { http: 200, texte: 'contenu utile' };
  }));

  // On branche les faux fournisseurs sur les emplacements du registre, par
  // les mêmes variables d'environnement que la production utilise.
  process.env.GROQ_URL = 'http://127.0.0.1:' + quota.port + '/v1/chat/completions';
  process.env.GROQ_API_KEY = 'cle-de-banc-groq';
  process.env.GROQ_MODEL_CODE = 'modele-groq';
  process.env.CEREBRAS_URL = 'http://127.0.0.1:' + bon.port + '/v1/chat/completions';
  process.env.CEREBRAS_API_KEY = 'cle-de-banc-cerebras';
  process.env.CEREBRAS_MODEL_CODE = 'modele-cerebras';
  process.env.TCHAVI_URL = 'http://127.0.0.1:' + panne.port + '/v1/chat/completions';
  process.env.TCHAVI_API_KEY = 'cle-de-banc-tchavi';
  // Mistral, OpenRouter et le moteur personnalisé restent SANS clé : on vérifie
  // qu'ils ne sont jamais appelés.
  delete process.env.MISTRAL_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.FALLBACK_LLM_KEY;
  delete process.env.FALLBACK_LLM_URL;

  const llm = require(path.join(__dirname, '..', '..', '..', 'frontend-forge-ia', 'llm.js'));

  try {
    // ── 1. Les moteurs sans clé sont annoncés, pas essayés ────────────────
    const e0 = llm.etat();
    const sansCle = e0.moteurs.filter(function (m) { return !m.configure; }).map(function (m) { return m.id; });
    check(sansCle.indexOf('mistral') >= 0 && sansCle.indexOf('openrouter') >= 0 && sansCle.indexOf('perso') >= 0,
      'un moteur sans clé est annoncé « non configuré »', 'sans clé : ' + sansCle.join(', '));
    check(e0.ordre.indexOf('mistral') < 0 && e0.ordre.indexOf('openrouter') < 0,
      'l\'ordre par défaut ne retient que les moteurs configurés', 'ordre : ' + e0.ordre.join(' > '));
    check(e0.ordre[e0.ordre.length - 1] === 'tchavi',
      'le moteur payant est placé en dernier par défaut', 'ordre : ' + e0.ordre.join(' > '));

    // ── 2. L'ordre choisi est respecté, et un 429 fait basculer ───────────
    llm.ecrireConfig(['groq', 'cerebras', 'tchavi']);
    const r1 = await llm.chat({ profil: 'code', agent: 'Normalizer', task_id: 't1',
      messages: [{ role: 'user', content: 'bonjour' }] });
    check(r1.ok && r1.moteur === 'cerebras',
      'un quota atteint (429) fait basculer sur le moteur suivant',
      'servi par ' + r1.moteur + ' ; tenté : ' + r1.tentatives.map(function (t) { return t.moteur + '=' + (t.raison || t.statut); }).join(', '));
    check(quota.recu.length === 1 && bon.recu.length === 1 && panne.recu.length === 0,
      'la passerelle s\'arrête au premier moteur qui répond',
      'groq ' + quota.recu.length + ' appel, cerebras ' + bon.recu.length + ' appel, tchavi ' + panne.recu.length + ' appel');
    check(r1.modele === 'modele-cerebras' && (bon.recu[0].corps || {}).model === 'modele-cerebras',
      'le modèle envoyé est celui du moteur qui sert, pas celui du précédent',
      'reçu par le fournisseur : ' + (bon.recu[0].corps || {}).model);

    // ── 3. Une panne et un silence font basculer aussi ────────────────────
    process.env.MISTRAL_URL = 'http://127.0.0.1:' + muet.port + '/v1/chat/completions';
    process.env.MISTRAL_API_KEY = 'cle-de-banc-mistral';
    process.env.MISTRAL_MODEL_CODE = 'modele-mistral';
    llm.ecrireConfig(['tchavi', 'mistral', 'cerebras']);
    const avant = bon.recu.length;
    const r2 = await llm.chat({ profil: 'code', agent: 'Architect', task_id: 't2', timeout_ms: 5000,
      messages: [{ role: 'user', content: 'bonjour' }] });
    check(r2.ok && r2.moteur === 'cerebras' && bon.recu.length === avant + 1,
      'une panne (500) puis un silence (délai dépassé) font basculer jusqu\'au moteur qui répond',
      'servi par ' + r2.moteur + ' ; tenté : ' + r2.tentatives.map(function (t) { return t.moteur + '=' + (t.raison || t.statut); }).join(', '));
    const raisons = r2.tentatives.map(function (t) { return t.raison; }).filter(Boolean);
    check(raisons.some(function (x) { return /panne/.test(x); }) && raisons.some(function (x) { return /injoignable|délai/.test(x); }),
      'chaque échec est qualifié, pas seulement compté', raisons.join(' | '));

    // ── 4. Tous en échec : la passerelle rend l'échec, elle n'invente rien ─
    llm.ecrireConfig(['tchavi', 'mistral']);
    const r3 = await llm.chat({ profil: 'code', agent: 'QA', task_id: 't3', timeout_ms: 5000,
      messages: [{ role: 'user', content: 'bonjour' }] });
    check(r3.ok === false && !r3.reponse && r3.tentatives.length === 2,
      'tous les moteurs en échec : la passerelle rend l\'échec et aucune réponse',
      'ok=' + r3.ok + ', réponse=' + (r3.reponse ? 'PRÉSENTE' : 'aucune') + ' — ' + r3.erreur);

    // ── 5. Tous refusent la requête : le diagnostic change ────────────────
    process.env.OPENROUTER_URL = 'http://127.0.0.1:' + refus.port + '/v1/chat/completions';
    process.env.OPENROUTER_API_KEY = 'cle-de-banc-or';
    llm.ecrireConfig(['openrouter']);
    const r4 = await llm.chat({ profil: 'code', agent: 'Documentation', task_id: 't4',
      messages: [{ role: 'user', content: 'bonjour' }] });
    check(r4.ok === false && /requête/.test(String(r4.erreur)),
      'un refus de tous les moteurs (400) désigne notre requête, pas les fournisseurs',
      r4.erreur);

    // ── 6. Le journal dit qui a RÉELLEMENT répondu, par agent ─────────────
    const e1 = llm.etat();
    const normalizer = e1.par_agent['Normalizer'] || {};
    const architect = e1.par_agent['Architect'] || {};
    check(normalizer.ok === 1 && Object.keys(normalizer.moteurs || {})[0] === 'cerebras'
      && architect.ok === 1 && Object.keys(architect.moteurs || {})[0] === 'cerebras',
      'le journal attribue à chaque agent le moteur qui l\'a réellement servi',
      Object.keys(e1.par_agent).map(function (a) {
        const s = e1.par_agent[a];
        return a + ' : ' + s.ok + '/' + s.appels + ' ' + JSON.stringify(s.moteurs);
      }).join(' | '));
    const qa = e1.par_agent['QA'] || {};
    check(qa.echecs === 1 && qa.ok === 0,
      'un agent qu\'aucun moteur n\'a servi apparaît en échec, pas en silence',
      'QA : ' + qa.ok + ' réussi(s), ' + qa.echecs + ' échec(s)');

    // ── 7. L'appelant ne peut imposer ni URL, ni clé, ni en-tête ──────────
    llm.ecrireConfig(['cerebras']);
    const avant2 = bon.recu.length;
    await llm.chat({ profil: 'code', agent: 'Intrus', task_id: 't5',
      messages: [{ role: 'user', content: 'x' }],
      url: 'http://127.0.0.1:' + refus.port + '/v1/chat/completions',
      api_key: 'cle-volee', headers: { 'X-Injecte': 'oui' }, model: 'modele-impose' });
    const envoye = bon.recu[bon.recu.length - 1];
    check(bon.recu.length === avant2 + 1 && refus.recu.length === 1,
      'une URL fournie par l\'appelant est ignorée : la passerelle n\'est pas un relais ouvert',
      'le moteur configuré a reçu l\'appel, le moteur imposé n\'a rien reçu de plus');
    check((envoye.corps || {}).model === 'modele-cerebras' && !envoye.headers['x-injecte']
      && !('api_key' in (envoye.corps || {})) && !('url' in (envoye.corps || {})),
      'ni modèle imposé, ni clé, ni en-tête de l\'appelant ne traversent',
      'modèle envoyé : ' + (envoye.corps || {}).model + ', champs relayés : ' + Object.keys(envoye.corps || {}).join(', '));

    // ── 8. Le plafond de jetons est appliqué ──────────────────────────────
    process.env.LLM_MAX_TOKENS = '1500';
    await llm.chat({ profil: 'code', agent: 'Backend', task_id: 't6', max_tokens: 999999,
      messages: [{ role: 'user', content: 'x' }] });
    const dernier = bon.recu[bon.recu.length - 1];
    check((dernier.corps || {}).max_tokens === 1500,
      'le plafond de jetons borne ce que l\'appelant demande',
      'demandé 999999, envoyé ' + (dernier.corps || {}).max_tokens);

    // ── 9. Un profil inconnu retombe sur « code », il n'échoue pas ────────
    const r5 = await llm.chat({ profil: 'n-importe-quoi', agent: 'Frontend', task_id: 't7',
      messages: [{ role: 'user', content: 'x' }] });
    check(r5.ok && r5.modele === 'modele-cerebras',
      'un profil inconnu retombe sur le profil « code »', 'modèle servi : ' + r5.modele);

    // ── 10. L'autorisation porte la clé du moteur, jamais celle d'un autre ─
    check(String(bon.recu[bon.recu.length - 1].headers.authorization || '') === 'Bearer cle-de-banc-cerebras',
      'chaque moteur reçoit SA clé',
      String(bon.recu[bon.recu.length - 1].headers.authorization || '(absente)').replace(/cle-de-banc-/, 'cle-de-banc-'));

    // ── 11. L'épreuve des moteurs : « configuré » n'est pas « répond » ────
    // Le registre dit qu'une clé est présente ; seul un appel dit qu'elle
    // marche. On éprouve donc l'épreuve elle-même, contre les mêmes faux
    // fournisseurs : un bon, un à quota atteint, un en panne, un payant.
    // Les contrôles qui suivent ne doivent dépendre d'AUCUN état laissé par
    // les scénarios précédents : ils ont remanié l'ordre des moteurs et
    // rempli les listes de requêtes reçues. L'épreuve parle de TOUS les
    // moteurs du registre, quel que soit l'ordre, et on compte les requêtes
    // À PARTIR DE MAINTENANT.
    const avantJournal = llm.journal(500).length;
    const avantPayant = panne.recu.length;
    const avantBon = bon.recu.length;
    const ep = await llm.epreuve({ timeout_ms: 5000 });
    const parId = {};
    (ep.moteurs || []).forEach(function (m) { parId[m.id] = m; });

    check(parId.cerebras && parId.cerebras.ok === true,
      'l\'épreuve voit répondre le moteur qui répond',
      parId.cerebras ? ('cerebras : ok en ' + parId.cerebras.ms + ' ms, extrait « ' + parId.cerebras.extrait + ' »') : 'cerebras absent du rapport');

    check(parId.groq && parId.groq.ok === false && /quota/i.test(String(parId.groq.raison)),
      'l\'épreuve nomme la cause d\'un refus au lieu d\'un échec muet',
      parId.groq ? ('groq : ' + parId.groq.raison) : 'groq absent');

    // Un moteur payant ne doit pas être appelé sans qu'on l'ait demandé :
    // éprouver des clés ne doit pas coûter d'argent à l'insu de l'opérateur.
    check(parId.tchavi && parId.tchavi.eprouve === false && /payant/i.test(String(parId.tchavi.raison)),
      'un moteur PAYANT n\'est pas appelé par défaut',
      parId.tchavi ? ('tchavi : ' + parId.tchavi.raison) : 'tchavi absent');
    check(panne.recu.length === avantPayant,
      'le faux fournisseur payant n\'a reçu aucune requête de l\'épreuve',
      (panne.recu.length - avantPayant) + ' requête(s) reçue(s) pendant l\'épreuve');

    // Un moteur sans clé est DÉCLARÉ non configuré, et jamais appelé.
    const nonConfig = (ep.moteurs || []).filter(function (m) { return m.configure === false; });
    check(nonConfig.length >= 1 && nonConfig.every(function (m) { return m.eprouve === false && /non configur/i.test(String(m.raison)); }),
      'un moteur sans clé est déclaré non configuré, et non appelé',
      nonConfig.map(function (m) { return m.id; }).join(', ') || 'aucun');

    check(typeof ep.repondent === 'number' && ep.repondent === (ep.moteurs || []).filter(function (m) { return m.ok; }).length,
      'l\'épreuve compte ceux qui RÉPONDENT, pas ceux qui sont configurés',
      ep.repondent + ' répond(ent) sur ' + ep.eprouves + ' éprouvé(s), ' + ep.configures + ' configuré(s)');

    // Le plafond de jetons de l'épreuve est minuscule, quoi que dise
    // LLM_MAX_TOKENS : on veut une preuve de vie, pas une complétion.
    const dernierEp = bon.recu.length > avantBon ? bon.recu[bon.recu.length - 1] : null;
    check(dernierEp && Number((dernierEp.corps || {}).max_tokens) <= 8,
      'l\'épreuve demande huit jetons au plus, quel que soit LLM_MAX_TOKENS',
      dernierEp ? ('max_tokens = ' + (dernierEp.corps || {}).max_tokens) : 'aucune requête reçue pendant l\'épreuve');

    // Elle ne doit pas polluer la mesure « quel moteur a servi quel agent ».
    check(llm.journal(500).length === avantJournal,
      'l\'épreuve n\'est pas consignée au journal des appels d\'agents',
      'journal : ' + avantJournal + ' avant, ' + llm.journal(500).length + ' après');

    // ── 10. Le nom du modèle vient du fournisseur, pas de ma mémoire ─────
    // Le registre porte des noms écrits à la main ; les offres gratuites les
    // renomment sans prévenir. `/llm/modeles` doit désigner le nom périmé,
    // la variable à corriger, et des candidats PRIS DANS la liste du
    // fournisseur — jamais inventés.
    process.env.MISTRAL_URL = 'http://127.0.0.1:' + catalogue.port + '/v1/chat/completions';
    process.env.MISTRAL_API_KEY = 'cle-de-banc-mistral';
    process.env.MISTRAL_MODEL_CODE = 'llama-3.3-70b';          // servi
    process.env.MISTRAL_MODEL_RAPIDE = 'llama-3.1-8b-instant'; // périmé
    process.env.MISTRAL_MODEL_DOC = 'llama-3.3-70b';
    const avantCat = catalogue.recu.length;
    const mo = await llm.modeles({});
    const mm = mo.moteurs.filter(function (x) { return x.id === 'mistral'; })[0];

    check(catalogue.recu.some(function (r) { return /\/v1\/models$/.test(String(r.url || '')); }),
      'la liste est demandée au fournisseur, sur sa route /v1/models',
      catalogue.recu.slice(avantCat).map(function (r) { return r.url; }).join(', ') || 'aucune requête');
    check(mm && mm.ok && mm.nombre === CATALOGUE.length,
      'les modèles annoncés par le fournisseur sont lus',
      mm ? (mm.nombre + ' modèle(s) : ' + (mm.servis || []).join(', ')) : 'moteur absent du rapport');
    check(mm && mm.profils.code.connu === true && mm.profils.rapide.connu === false,
      'un nom servi est reconnu, un nom périmé est désigné',
      mm ? ('code=' + mm.profils.code.nom + ' (' + mm.profils.code.connu + '), rapide='
            + mm.profils.rapide.nom + ' (' + mm.profils.rapide.connu + ')') : '—');
    check(mm && mm.profils.rapide.variable === 'MISTRAL_MODEL_RAPIDE',
      'la variable d\'environnement à corriger est nommée',
      mm ? String(mm.profils.rapide.variable) : '—');
    const cands = (mm && mm.profils.rapide.candidats || []).map(function (c) { return c.nom; });
    check(cands.length > 0 && cands.every(function (n) { return CATALOGUE.indexOf(n) >= 0; }),
      'les candidats proposés sortent TOUS de la liste du fournisseur',
      'candidats : ' + (cands.join(', ') || 'aucun'));
    check(cands[0] === 'llama3.1-8b',
      'le candidat le mieux classé est le plus proche du nom périmé', 'premier : ' + cands[0]);
    check(!cands.some(function (n2) { return /embed|guard/.test(n2); }),
      'aucun modèle de vecteurs ni de garde n\'est proposé pour de la conversation',
      'candidats : ' + cands.join(', '));
    check(mm.profils.rapide.candidats_ecartes === 2
      && (mm.profils.rapide.ecartes_exemples || []).length === 2,
      'les candidats écartés sont comptés, pas effacés en silence',
      'écartés : ' + mm.profils.rapide.candidats_ecartes + ' — '
        + (mm.profils.rapide.ecartes_exemples || []).join(', '));
    check(mo.a_corriger === 1,
      'le rapport compte les moteurs portant un nom de modèle périmé',
      'à corriger : ' + mo.a_corriger + ' sur ' + mo.repondent + ' qui répondent');
    check(llm.journal(500).length === avantJournal,
      'la lecture des modèles ne consomme aucun jeton et ne se consigne pas',
      'journal inchangé : ' + avantJournal);

    // ── 11. L'hôte réellement joint est consigné ─────────────────────────
    // « groq » est un identifiant de REGISTRE : il peut désigner un vrai
    // fournisseur comme un substitut local. Un rapport de mesure qui ne note
    // que l'identifiant ne permet pas de trancher — et le 10 décembre 2026,
    // un relevé annonçait « groq » pour des appels partis vers 127.0.0.1.
    const parAg = llm.etat().par_agent || {};
    const unAgent = Object.keys(parAg).find(function (k) { return (parAg[k].ok || 0) > 0; });
    check(unAgent && Object.keys(parAg[unAgent].hotes || {}).indexOf('127.0.0.1') >= 0,
      'le journal consigne l\'hôte réellement joint, pas seulement le moteur',
      unAgent ? (unAgent + ' → hôtes : ' + Object.keys(parAg[unAgent].hotes || {}).join(', ')) : 'aucun appel réussi');

    // ── 12. La passerelle dit de quelle image elle vient ─────────────────
    process.env.FORGE_COMMIT = 'abc1234';
    check(llm.etat().build === 'abc1234',
      'l\'état annonce le commit dont l\'image est née',
      'build = ' + String(llm.etat().build));
    delete process.env.FORGE_COMMIT;
    check(llm.etat().build === null,
      'une image non marquée l\'annonce, au lieu de laisser croire',
      'build = ' + JSON.stringify(llm.etat().build));

    // ── 13. Un 404 rend la phrase du fournisseur ─────────────────────────
    // Elle était jetée : on annonçait « requête refusée (404) » en tenant
    // « The model X does not exist ». C'est la seule famille d'échecs où le
    // fournisseur désigne NOTRE faute, donc celle où ses mots valent le plus.
    // L'ordre d'essai a été écrit sur disque par une vérification plus haut,
    // alors que ce moteur n'avait pas encore de clé : on le nomme donc ici.
    // (C'est aussi vrai en production — un moteur dont la clé arrive après le
    // choix d'un ordre explicite n'y entre pas tout seul.)
    llm.ecrireConfig(['mistral', 'cerebras']);
    const r404 = await llm.chat({ profil: 'rapide', agent: 'banc-404',
      messages: [{ role: 'user', content: 'bonjour' }] });
    const tentMistral = (r404.tentatives || []).filter(function (t) { return t.moteur === 'mistral'; })[0];
    check(tentMistral && /does not exist/.test(String(tentMistral.raison || '')),
      'un 404 rapporte la phrase du fournisseur, pas seulement le code',
      tentMistral ? String(tentMistral.raison) : 'aucune tentative sur mistral');
    check(tentMistral && tentMistral.notre_faute === true,
      'un 404 est imputé à notre requête, pas au fournisseur',
      tentMistral ? ('notre_faute = ' + tentMistral.notre_faute) : '—');

    llm.viderJournalSurDisque();
    const relu = JSON.parse(fs.readFileSync(path.join(dir, 'llm-journal.json'), 'utf8'));
    check(Array.isArray(relu) && relu.length >= 7,
      'le journal survit au redémarrage du panel', relu.length + ' appel(s) consigné(s) sur disque');
  } finally {
    [bon, quota, panne, muet, refus, catalogue].forEach(function (f) { try { f.srv.close(); } catch (e) {} });
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }

  const echecs = checks.filter(function (c) { return !c.ok; });
  console.log('\n' + '-'.repeat(72));
  console.log(checks.length + ' vérifications, ' + echecs.length + ' en échec');
  fs.writeFileSync(path.join(__dirname, 'llm-report.json'), JSON.stringify({
    date: new Date().toISOString(), verifications: checks, en_echec: echecs.length
  }, null, 2));
  process.exit(echecs.length ? 1 : 0);
})();
