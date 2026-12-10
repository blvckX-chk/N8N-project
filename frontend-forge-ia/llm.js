// ════════════════════════════════════════════════════════════════════════════
// Passerelle de modèles de langage — un seul point d'appel, plusieurs moteurs
// ----------------------------------------------------------------------------
// Pourquoi ce module existe
//   Chaque agent portait l'URL de Tchavi EN DUR, plus un unique secours vers
//   Groq. Changer de moteur voulait dire réécrire les workflows avec
//   `switch-llm.sh` puis les réimporter dans n8n — donc pas un choix, une
//   manœuvre. Et surtout : personne ne savait quel moteur avait RÉELLEMENT
//   répondu. Un agent dégradé et un agent servi par le secours gratuit
//   rendaient la même sortie.
//
//   Les agents appellent désormais une seule adresse interne. Cette passerelle
//   essaie les moteurs dans l'ordre choisi dans le panel, s'arrête au premier
//   qui répond, et consigne pour chaque appel QUI a répondu, en combien de
//   temps, pour combien de jetons.
//
// Trois règles tenues ici
//   · Un moteur sans clé n'est JAMAIS essayé — il est annoncé « clé absente ».
//   · L'appelant ne choisit ni URL ni clé : il nomme un PROFIL (code, rapide,
//     doc). Sans cela la passerelle serait un relais ouvert vers des clés
//     payantes, joignable par quiconque atteint le réseau interne.
//   · Un échec se dit (règle R5). La passerelle ne fabrique jamais de réponse :
//     quand tous les moteurs ont échoué, elle rend l'erreur et la liste de ce
//     qui a été tenté, et l'agent bascule sur son chemin déterministe.
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const F_CONFIG = path.join(DATA_DIR, 'llm-config.json');
const F_JOURNAL = path.join(DATA_DIR, 'llm-journal.json');
const JOURNAL_MAX = 300;

// ── Le registre des moteurs ────────────────────────────────────────────────
// Tous parlent le dialecte OpenAI (`/chat/completions`), ce qui permet d'en
// ajouter un sans toucher à un seul agent. Le modèle de chaque profil est
// surchargeable par variable d'environnement : un fournisseur renomme ses
// modèles sans prévenir, et on ne veut pas reconstruire une image pour ça.
const MOTEURS = [
  {
    id: 'tchavi', libelle: 'Tchavi — Claude Sonnet', payant: true,
    url: () => process.env.TCHAVI_URL || 'https://tchavi.com/api/v1/chat/completions',
    cleEnv: 'TCHAVI_API_KEY',
    modeles: () => ({
      code: process.env.TCHAVI_MODEL_CODE || 'claude-sonnet-5',
      rapide: process.env.TCHAVI_MODEL_RAPIDE || 'claude-haiku-5-5',
      doc: process.env.TCHAVI_MODEL_DOC || 'claude-sonnet-5'
    }),
    note: 'Qualité de référence pour le code. Consomme des crédits.'
  },
  {
    id: 'groq', libelle: 'Groq', payant: false,
    url: () => process.env.GROQ_URL || 'https://api.groq.com/openai/v1/chat/completions',
    cleEnv: 'GROQ_API_KEY',
    modeles: () => ({
      code: process.env.GROQ_MODEL_CODE || 'llama-3.3-70b-versatile',
      rapide: process.env.GROQ_MODEL_RAPIDE || 'llama-3.1-8b-instant',
      doc: process.env.GROQ_MODEL_DOC || 'llama-3.3-70b-versatile'
    }),
    note: 'Gratuit, très rapide. Quota journalier.'
  },
  {
    id: 'cerebras', libelle: 'Cerebras', payant: false,
    url: () => process.env.CEREBRAS_URL || 'https://api.cerebras.ai/v1/chat/completions',
    cleEnv: 'CEREBRAS_API_KEY',
    modeles: () => ({
      code: process.env.CEREBRAS_MODEL_CODE || 'llama-3.3-70b',
      rapide: process.env.CEREBRAS_MODEL_RAPIDE || 'llama3.1-8b',
      doc: process.env.CEREBRAS_MODEL_DOC || 'llama-3.3-70b'
    }),
    note: 'Gratuit. En soutien de Groq quand son quota est atteint.'
  },
  {
    id: 'mistral', libelle: 'Mistral', payant: false,
    url: () => process.env.MISTRAL_URL || 'https://api.mistral.ai/v1/chat/completions',
    cleEnv: 'MISTRAL_API_KEY',
    modeles: () => ({
      code: process.env.MISTRAL_MODEL_CODE || 'mistral-large-latest',
      rapide: process.env.MISTRAL_MODEL_RAPIDE || 'mistral-small-latest',
      doc: process.env.MISTRAL_MODEL_DOC || 'mistral-small-latest'
    }),
    note: 'La clé sert aussi aux vecteurs de la mémoire — un quota épuisé ici s\'y voit aussi.'
  },
  {
    id: 'openrouter', libelle: 'OpenRouter', payant: false,
    url: () => process.env.OPENROUTER_URL || 'https://openrouter.ai/api/v1/chat/completions',
    cleEnv: 'OPENROUTER_API_KEY',
    modeles: () => ({
      code: process.env.OPENROUTER_MODEL_CODE || 'meta-llama/llama-3.3-70b-instruct:free',
      rapide: process.env.OPENROUTER_MODEL_RAPIDE || 'meta-llama/llama-3.3-70b-instruct:free',
      doc: process.env.OPENROUTER_MODEL_DOC || 'meta-llama/llama-3.3-70b-instruct:free'
    }),
    note: 'Passerelle multi-fournisseurs, offre gratuite limitée.'
  },
  {
    // Emplacement libre : brancher n'importe quel moteur compatible OpenAI
    // sans toucher à ce fichier. Les quatre variables existent déjà.
    id: 'perso', libelle: 'Moteur personnalisé', payant: false,
    url: () => process.env.FALLBACK_LLM_URL || '',
    cleEnv: 'FALLBACK_LLM_KEY',
    modeles: () => {
      const m = process.env.FALLBACK_LLM_MODEL || '';
      return { code: m, rapide: m, doc: m };
    },
    note: 'Défini par FALLBACK_LLM_URL, FALLBACK_LLM_KEY et FALLBACK_LLM_MODEL.'
  }
];

const PROFILS = ['code', 'rapide', 'doc'];

function cleDe(m) { return String(process.env[m.cleEnv] || '').trim(); }
function configurable(m) { return !!cleDe(m) && !!m.url(); }

// ── Configuration : ce que le panel a choisi ───────────────────────────────
// Par défaut, les moteurs GRATUITS d'abord et le payant en dernier : on ne
// consomme des crédits que lorsque le gratuit n'a pas pu répondre. C'est un
// défaut, pas une contrainte — le panel le change.
function ordreParDefaut() {
  const dispo = MOTEURS.filter(configurable);
  return dispo.filter(function (m) { return !m.payant; }).map(function (m) { return m.id; })
    .concat(dispo.filter(function (m) { return m.payant; }).map(function (m) { return m.id; }));
}

let _config = null;
function lireConfig() {
  if (_config) return _config;
  try {
    const brut = JSON.parse(fs.readFileSync(F_CONFIG, 'utf8'));
    if (Array.isArray(brut.ordre)) {
      _config = { ordre: brut.ordre.filter(function (id) { return MOTEURS.some(function (m) { return m.id === id; }); }),
        maj: brut.maj || null, par_defaut: false };
      if (_config.ordre.length) return _config;
    }
  } catch (e) { /* aucune configuration enregistrée : on prend le défaut */ }
  _config = { ordre: ordreParDefaut(), maj: null, par_defaut: true };
  return _config;
}
function ecrireConfig(ordre) {
  const connus = MOTEURS.map(function (m) { return m.id; });
  const propre = [];
  (Array.isArray(ordre) ? ordre : []).forEach(function (id) {
    id = String(id);
    if (connus.indexOf(id) >= 0 && propre.indexOf(id) < 0) propre.push(id);
  });
  if (!propre.length) throw new Error('ordre vide : il faut au moins un moteur connu');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const c = { ordre: propre, maj: new Date().toISOString() };
  fs.writeFileSync(F_CONFIG, JSON.stringify(c, null, 2));
  _config = Object.assign({}, c, { par_defaut: false });
  return _config;
}

// ── Journal : qui a répondu, vraiment ──────────────────────────────────────
let _journal = null;
function lireJournal() {
  if (_journal) return _journal;
  try { _journal = JSON.parse(fs.readFileSync(F_JOURNAL, 'utf8')); if (!Array.isArray(_journal)) _journal = []; }
  catch (e) { _journal = []; }
  return _journal;
}
let _ecritureEnCours = false;
function consigner(entree) {
  const j = lireJournal();
  j.unshift(entree);
  if (j.length > JOURNAL_MAX) j.length = JOURNAL_MAX;
  // Écriture différée et atomique : un appel de modèle ne doit jamais attendre
  // le disque, et un panel redémarré en plein vol ne doit pas trouver un
  // journal tronqué.
  if (_ecritureEnCours) return;
  _ecritureEnCours = true;
  const t = setTimeout(function () {
    _ecritureEnCours = false;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = F_JOURNAL + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(j));
      fs.renameSync(tmp, F_JOURNAL);
    } catch (e) { /* le journal est un confort, jamais un blocage */ }
  }, 500);
  if (t.unref) t.unref();   // ne retient pas le processus à l'arrêt
}
// Vide la file d'écriture — utilisé par les bancs, qui ne vivent pas 500 ms.
function viderJournalSurDisque() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = F_JOURNAL + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(lireJournal()));
    fs.renameSync(tmp, F_JOURNAL);
    return true;
  } catch (e) { return false; }
}

// ── Classer un échec ───────────────────────────────────────────────────────
// « Épuisé » et « il a refusé notre requête » ne veulent pas dire la même
// chose. Un quota atteint justifie de passer au moteur suivant ; un 400 répété
// sur TOUS les moteurs désigne notre propre requête, et le dire évite de
// chercher une panne de fournisseur qui n'existe pas.
// Le fournisseur, lui, SAIT pourquoi il refuse, et il l'écrit dans son corps
// de réponse. Le classeur le jetait : on annonçait « requête refusée (404) »
// en tenant dans la main la phrase « model X does not exist ». Un échec qui
// se dit sans dire ce qu'il sait n'est pas dit (R5).
function motsDuFournisseur(message) {
  let t = String(message || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // Un corps d'erreur renvoie parfois la requête en écho. Rien qui ait la
  // forme d'une clé ne doit ressortir d'ici : ce texte va dans une réponse
  // HTTP et dans le journal.
  t = t.replace(/\b(?:sk|gsk|csk|or)[-_][A-Za-z0-9_-]{12,}/gi, '«clé»')
       .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '«clé»');
  // Les API compatibles OpenAI mettent la phrase utile dans error.message.
  try {
    const j = JSON.parse(t);
    const m = (j && j.error && (j.error.message || j.error.code)) || (j && j.message);
    if (typeof m === 'string' && m.trim()) t = m.trim();
  } catch (e) { /* corps non-JSON : on garde le texte brut, il vaut mieux que rien */ }
  return t.slice(0, 180);
}

function classer(http, message) {
  if (http === 429) return { raison: 'quota atteint', bascule: true };
  if (http === 402) return { raison: 'crédits épuisés', bascule: true };
  if (http === 401 || http === 403) return { raison: 'clé refusée', bascule: true };
  if (http === 408 || /timeout|délai|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(String(message || ''))) {
    return { raison: 'injoignable', bascule: true };
  }
  if (http >= 500) return { raison: 'panne du fournisseur (' + http + ')', bascule: true };
  if (http === 400 || http === 404 || http === 422) {
    // Sur une route `/chat/completions` compatible OpenAI, un 404 désigne
    // presque toujours un MODÈLE inconnu, pas une route absente.
    const mots = motsDuFournisseur(message);
    return { raison: 'requête refusée (' + http + ')' + (mots ? ' — ' + mots : ''),
      bascule: true, notre_faute: true };
  }
  if (http) return { raison: 'HTTP ' + http, bascule: true };
  return { raison: String(message || 'erreur inconnue').slice(0, 160), bascule: true };
}

// ── L'appel ────────────────────────────────────────────────────────────────
function unAppel(moteur, profil, corps, timeoutMs) {
  const url = moteur.url();
  const cle = cleDe(moteur);
  const modele = (moteur.modeles() || {})[profil] || '';
  const charge = Object.assign({}, corps, { model: modele });
  const debut = Date.now();
  return new Promise(function (resolve) {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ ok: false, http: 0, message: 'URL invalide', ms: 0, modele: modele }); }
    const mod = u.protocol === 'https:' ? require('https') : require('http');
    // L'hôte RÉELLEMENT appelé. Le journal ne notait que l'identifiant de
    // registre : un rapport disait donc « groq » alors que la requête était
    // partie vers un substitut local, et rien ne permettait de les
    // distinguer. Un artefact de mesure doit être auditable.
    const hote = u.hostname;
    const data = JSON.stringify(charge);
    const req = mod.request({
      host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data),
        'Authorization': 'Bearer ' + cle },
      timeout: timeoutMs
    }, function (r) {
      let b = '';
      r.on('data', function (c) { b += c; });
      r.on('end', function () {
        const ms = Date.now() - debut;
        if (r.statusCode >= 400) {
          return resolve({ ok: false, http: r.statusCode, message: b.slice(0, 300), ms: ms, modele: modele, hote: hote });
        }
        let j = null;
        try { j = JSON.parse(b); } catch (e) {
          return resolve({ ok: false, http: r.statusCode, message: 'réponse illisible', ms: ms, modele: modele, hote: hote });
        }
        const contenu = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
        if (typeof contenu !== 'string' || !contenu.trim()) {
          return resolve({ ok: false, http: r.statusCode, message: 'réponse vide', ms: ms, modele: modele, hote: hote });
        }
        resolve({ ok: true, http: r.statusCode, reponse: j, ms: ms, modele: modele, hote: hote,
          jetons: (j.usage && (j.usage.total_tokens || j.usage.completion_tokens)) || null });
      });
    });
    req.on('error', function (e) { resolve({ ok: false, http: 0, message: String(e.message), ms: Date.now() - debut, modele: modele }); });
    req.on('timeout', function () { req.destroy(); resolve({ ok: false, http: 408, message: 'délai dépassé', ms: Date.now() - debut, modele: modele }); });
    req.write(data);
    req.end();
  });
}

/**
 * Appelle le premier moteur qui répond, dans l'ordre choisi.
 * `demande` : { profil, messages, temperature, max_tokens, agent, task_id, response_format }
 * Rend : { ok, moteur, modele, reponse, tentatives[] } — et jamais de réponse inventée.
 */
async function chat(demande) {
  const d = demande || {};
  const profil = PROFILS.indexOf(String(d.profil)) >= 0 ? String(d.profil) : 'code';
  const agent = String(d.agent || 'inconnu').slice(0, 60);
  const task_id = String(d.task_id || '').slice(0, 80);
  const timeoutMs = Math.min(Math.max(parseInt(d.timeout_ms, 10) || 180000, 5000), 300000);

  if (!Array.isArray(d.messages) || !d.messages.length) {
    return { ok: false, erreur: 'messages (tableau) requis', tentatives: [] };
  }
  // On ne relaie que ce qui est attendu d'une complétion : ni URL, ni clé, ni
  // en-tête venant de l'appelant.
  const corps = { messages: d.messages };
  if (typeof d.temperature === 'number') corps.temperature = Math.min(Math.max(d.temperature, 0), 2);
  const plafond = parseInt(process.env.LLM_MAX_TOKENS || '8000', 10);
  corps.max_tokens = Math.min(parseInt(d.max_tokens, 10) || plafond, plafond);
  if (d.response_format) corps.response_format = d.response_format;

  const ordre = lireConfig().ordre;
  const tentatives = [];
  let notreFaute = 0;

  for (const id of ordre) {
    const m = MOTEURS.filter(function (x) { return x.id === id; })[0];
    if (!m) continue;
    if (!configurable(m)) {
      tentatives.push({ moteur: id, statut: 'non configuré', raison: 'clé ' + m.cleEnv + ' absente' });
      continue;
    }
    const r = await unAppel(m, profil, corps, timeoutMs);
    if (r.ok) {
      const entree = { ts: new Date().toISOString(), task_id: task_id, agent: agent, profil: profil,
        moteur: id, libelle: m.libelle, modele: r.modele, payant: !!m.payant,
        hote: r.hote || null,
        statut: 'ok', ms: r.ms, jetons: r.jetons, tentatives_avant: tentatives.length };
      consigner(entree);
      return { ok: true, moteur: id, libelle: m.libelle, modele: r.modele, payant: !!m.payant,
        ms: r.ms, jetons: r.jetons, reponse: r.reponse,
        tentatives: tentatives.concat([{ moteur: id, statut: 'ok', ms: r.ms }]) };
    }
    const c = classer(r.http, r.message);
    if (c.notre_faute) notreFaute++;
    // `notre_faute` était compté pour le verdict global mais absent de chaque
    // tentative : l'agent lisait « refusé » sans savoir de qui est la faute,
    // alors que c'est la seule information qui change ce qu'il doit faire —
    // corriger notre requête, ou attendre que le fournisseur revienne.
    tentatives.push({ moteur: id, statut: 'échec', http: r.http, raison: c.raison,
      notre_faute: !!c.notre_faute, ms: r.ms, modele: r.modele });
  }

  // Tous ont échoué. On ne rend pas de contenu : l'agent bascule sur son
  // chemin déterministe, et le journal garde la trace de ce qui a été tenté.
  const essayes = tentatives.filter(function (t) { return t.statut === 'échec'; });
  const diagnostic = essayes.length === 0
    ? 'aucun moteur configuré : ' + tentatives.map(function (t) { return t.raison; }).join(', ')
    : (notreFaute === essayes.length && essayes.length > 0
      ? 'tous les moteurs ont refusé la requête — elle est probablement en cause, pas eux'
      : 'aucun moteur n\'a pu répondre');
  consigner({ ts: new Date().toISOString(), task_id: task_id, agent: agent, profil: profil,
    moteur: null, statut: 'échec', raison: diagnostic, tentatives: tentatives });
  return { ok: false, erreur: diagnostic, tentatives: tentatives };
}

// ── Ce que le panel affiche ────────────────────────────────────────────────
function etat() {
  const cfg = lireConfig();
  const moteurs = MOTEURS.map(function (m) {
    return { id: m.id, libelle: m.libelle, payant: !!m.payant, note: m.note,
      configure: configurable(m), cle_attendue: m.cleEnv,
      url: m.url() || null, modeles: m.modeles(),
      rang: cfg.ordre.indexOf(m.id) >= 0 ? cfg.ordre.indexOf(m.id) + 1 : null };
  });
  const j = lireJournal();
  const parAgent = {};
  j.forEach(function (e) {
    const a = e.agent || 'inconnu';
    if (!parAgent[a]) parAgent[a] = { appels: 0, ok: 0, echecs: 0, moteurs: {}, hotes: {}, ms_total: 0, jetons: 0 };
    const s = parAgent[a];
    s.appels++;
    if (e.statut === 'ok') { s.ok++; s.moteurs[e.moteur] = (s.moteurs[e.moteur] || 0) + 1; if (e.hote) s.hotes[e.hote] = (s.hotes[e.hote] || 0) + 1; s.ms_total += (e.ms || 0); s.jetons += (e.jetons || 0); }
    else s.echecs++;
  });
  return {
    // De quel commit l'image qui sert cette réponse est née. Sans ce champ,
    // une réponse de la passerelle ne dit pas de quelle version elle vient,
    // et un diagnostic porte alors sur un code qu'on croit déployé.
    build: process.env.FORGE_COMMIT || null,
    ordre: cfg.ordre, ordre_par_defaut: cfg.par_defaut, maj: cfg.maj,
    profils: PROFILS, moteurs: moteurs,
    // « Le moteur réellement utilisé » : mesuré, jamais déduit de la configuration.
    par_agent: parAgent, appels_consignes: j.length
  };
}
// ── L'épreuve : chaque moteur configuré répond-il VRAIMENT ? ───────────────
// `etat()` dit quels moteurs sont CONFIGURABLES — une clé est présente, une
// URL existe. Ce n'est pas la même chose que « répond ». Une clé périmée, un
// quota déjà épuisé, un modèle renommé par le fournisseur : tout cela se voit
// seulement en appelant. Cette fonction appelle, une fois par moteur, avec la
// plus petite question possible.
//
// Deux précautions qui comptent :
//   · les moteurs PAYANTS sont écartés par défaut. Éprouver une clé ne doit
//     pas coûter d'argent à l'insu de celui qui éprouve.
//   · le plafond de jetons est écrasé à une valeur minuscule, quoi que dise
//     LLM_MAX_TOKENS : on veut une preuve de vie, pas une complétion.
//
// L'épreuve n'est PAS consignée dans le journal des appels : elle n'est pas
// un appel d'agent, et la mêler aux mesures de « quel moteur a servi quel
// agent » rendrait ces mesures fausses.
async function epreuve(options) {
  const o = options || {};
  const avecPayants = o.payants === true || String(o.payants) === '1';
  const profil = PROFILS.indexOf(String(o.profil)) >= 0 ? String(o.profil) : 'rapide';
  const timeoutMs = Math.min(Math.max(parseInt(o.timeout_ms, 10) || 30000, 3000), 120000);
  const corps = {
    messages: [{ role: 'user', content: 'Reponds exactement: OK' }],
    max_tokens: 8, temperature: 0
  };
  const resultats = [];
  // Un diagnostic doit parler de TOUS les moteurs du registre, pas seulement
  // de ceux retenus dans l'ordre d'essai : on veut savoir qu'un moteur n'est
  // pas configuré, et pourquoi. On suit l'ordre choisi quand il existe, puis
  // on ajoute les autres — l'épreuve ne dépend ainsi d'aucune configuration.
  const ordreCfg = lireConfig().ordre;
  const ids = ordreCfg.slice();
  MOTEURS.forEach(function (m) { if (ids.indexOf(m.id) < 0) ids.push(m.id); });
  for (const id of ids) {
    const m = MOTEURS.filter(function (x) { return x.id === id; })[0];
    if (!m) continue;
    const base = { id: m.id, libelle: m.libelle, payant: !!m.payant,
      configure: configurable(m), modele: (m.modeles() || {})[profil] || null };
    if (!base.configure) {
      resultats.push(Object.assign(base, { ok: false, eprouve: false,
        raison: 'non configuré : ' + m.cleEnv + ' absente' + (m.url() ? '' : ' et URL absente') }));
      continue;
    }
    if (m.payant && !avecPayants) {
      resultats.push(Object.assign(base, { ok: false, eprouve: false,
        raison: 'moteur payant : non éprouvé par défaut (ajouter payants=1 pour le faire)' }));
      continue;
    }
    const t0 = Date.now();
    let r;
    try { r = await unAppel(m, profil, corps, timeoutMs); }
    catch (e) { r = { ok: false, http: 0, message: String(e && e.message) }; }
    const ms = Date.now() - t0;
    if (r && r.ok) {
      const contenu = (((r.reponse || {}).choices || [])[0] || {}).message || {};
      resultats.push(Object.assign(base, { ok: true, eprouve: true, ms: ms,
        jetons: ((r.reponse || {}).usage || {}).total_tokens || null,
        extrait: String(contenu.content == null ? '' : contenu.content).slice(0, 40) }));
    } else {
      const c = classer(r && r.http, r && r.message);
      resultats.push(Object.assign(base, { ok: false, eprouve: true, ms: ms,
        raison: c.raison, notre_faute: !!c.notre_faute }));
    }
  }
  const eprouves = resultats.filter(function (x) { return x.eprouve; });
  return {
    date: new Date().toISOString(), profil: profil, payants_inclus: avecPayants,
    // Le chiffre qui compte : combien de moteurs ont RÉPONDU, pas combien
    // sont configurés.
    repondent: eprouves.filter(function (x) { return x.ok; }).length,
    eprouves: eprouves.length,
    configures: resultats.filter(function (x) { return x.configure; }).length,
    moteurs: resultats
  };
}

// ── Ce que le fournisseur dit SERVIR ──────────────────────────────────────
// Le registre plus haut porte des noms de modèles écrits à la main. Les
// offres gratuites renomment et retirent leurs modèles bien plus souvent
// qu'elles ne changent leur URL : ces noms vieillissent donc, et rien ne le
// signale — jusqu'au jour où trois fournisseurs répondent 404 le même matin.
// C'est la faute des numéros CWE recopiés de mémoire, et du nom de service
// recopié dans une procédure : un nom recopié est un nom qui finit par
// mentir.
//
// Ces fonctions demandent au fournisseur la liste de ce qu'il sert, puis y
// confrontent nos trois noms de profil. Le nom à corriger ne vient plus
// d'une mémoire : il vient de l'API qui le refuse. Et comme chaque nom est
// surchargeable par variable d'environnement, la correction ne demande
// aucune reconstruction d'image.
function urlModeles(m) {
  const sur = String(process.env[m.id.toUpperCase() + '_MODELS_URL'] || '').trim();
  if (sur) return sur;
  const u = String(m.url() || '');
  if (!u) return '';
  if (/\/chat\/completions\/?$/.test(u)) return u.replace(/\/chat\/completions\/?$/, '/models');
  try { const p = new URL(u); return p.origin + '/v1/models'; } catch (e) { return ''; }
}

function variableModele(m, profil) {
  if (m.id === 'perso') return 'FALLBACK_LLM_MODEL';
  return m.id.toUpperCase() + '_MODEL_' + profil.toUpperCase();
}

function unGet(url, cle, timeoutMs) {
  return new Promise(function (resolve) {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ ok: false, http: 0, message: 'URL invalide' }); }
    const mod = u.protocol === 'https:' ? require('https') : require('http');
    const req = mod.request({
      host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: 'GET',
      headers: { 'Authorization': 'Bearer ' + cle, 'Accept': 'application/json' },
      timeout: timeoutMs
    }, function (r) {
      let b = '';
      r.on('data', function (c) { b += c; });
      r.on('end', function () {
        if (r.statusCode >= 400) return resolve({ ok: false, http: r.statusCode, message: b.slice(0, 300) });
        let j = null;
        try { j = JSON.parse(b); } catch (e) { return resolve({ ok: false, http: r.statusCode, message: 'liste illisible' }); }
        // Compatible OpenAI : { data: [ { id } ] }. Deux autres formes
        // circulent, on les accepte plutôt que d'échouer sur un détail.
        const brut = Array.isArray(j) ? j : (j.data || j.models || []);
        const ids = (Array.isArray(brut) ? brut : [])
          .map(function (x) { return typeof x === 'string' ? x : String((x && (x.id || x.name)) || ''); })
          .filter(Boolean);
        if (!ids.length) return resolve({ ok: false, http: r.statusCode, message: 'liste vide ou forme inattendue' });
        resolve({ ok: true, http: r.statusCode, ids: ids });
      });
    });
    req.on('error', function (e) { resolve({ ok: false, http: 0, message: String(e.message) }); });
    req.on('timeout', function () { req.destroy(); resolve({ ok: false, http: 408, message: 'délai dépassé' }); });
    req.end();
  });
}

// Les candidats ne sont PAS devinés : ils sont choisis dans la liste du
// fournisseur, classés par nombre de fragments communs avec le nom périmé.
// Un candidat est donc toujours un nom que le fournisseur vient d'annoncer.
//
// Mais une proximité de nom ne sait RIEN d'une capacité. Au premier essai
// réel, elle a proposé `llama-prompt-guard-2-86m` pour remplacer un modèle de
// conversation — c'est un classifieur de garde — et `mistral-ocr-latest` puis
// `mistral-code-fim-latest` pour le profil « code » : de l'OCR et du
// remplissage de trou. Les catalogues mêlent conversation, audio, vecteurs,
// modération et OCR sous une même route `/models`.
//   On écarte donc les familles qui ne répondent pas à une complétion de
// conversation. C'est une exclusion PAR LE NOM, pas un contrôle de capacité :
// elle peut laisser passer un modèle inadapté, et le nombre d'écartés est
// rendu pour qu'aucun candidat ne disparaisse en silence.
const NON_CONVERSATIONNELS = /(^|[^a-z])(tts|stt|transcribe|transcription|speech|whisper|scribe|audio|voice|embed|embedding|rerank|moderation|guard|safeguard|ocr|fim|image|video|diffusion)([^a-z]|$)/i;

function proches(nom, vus) {
  const frag = function (x) { return String(x).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); };
  const a = frag(nom);
  if (!a.length) return { retenus: [], ecartes: [] };
  const notes = vus.map(function (v) {
    const b = frag(v);
    let n = 0;
    a.forEach(function (x) { if (b.indexOf(x) >= 0) n++; });
    return { nom: v, fragments_communs: n };
  }).filter(function (x) { return x.fragments_communs > 0; })
    .sort(function (x, y) { return y.fragments_communs - x.fragments_communs || x.nom.length - y.nom.length; });
  const retenus = [], ecartes = [];
  notes.forEach(function (x) {
    (NON_CONVERSATIONNELS.test(x.nom) ? ecartes : retenus).push(x.nom);
  });
  return { retenus: notes.filter(function (x) { return retenus.indexOf(x.nom) >= 0; }).slice(0, 5),
    ecartes: ecartes };
}

/**
 * Confronte les noms de modèles du registre à ce que chaque fournisseur
 * annonce servir. Lecture seule, gratuite, et sans consommation de jetons :
 * contrairement à `/llm/epreuve`, elle n'appelle aucun modèle.
 * Rend : { interrogeables, repondent, a_corriger, moteurs[] }
 */
async function modeles(options) {
  const o = options || {};
  const timeoutMs = Math.min(Math.max(parseInt(o.timeout_ms, 10) || 15000, 2000), 60000);
  const tout = !!o.tout;
  const resultats = [];

  for (const m of MOTEURS) {
    const attendus = m.modeles() || {};
    const base = { id: m.id, libelle: m.libelle, payant: !!m.payant, configure: configurable(m) };
    if (!base.configure) {
      resultats.push(Object.assign(base, { ok: false, interroge: false,
        raison: 'non configuré : ' + m.cleEnv + ' absente' + (m.url() ? '' : ' et URL absente') }));
      continue;
    }
    const url = urlModeles(m);
    if (!url) {
      resultats.push(Object.assign(base, { ok: false, interroge: false,
        raison: 'URL de liste introuvable : définir ' + m.id.toUpperCase() + '_MODELS_URL' }));
      continue;
    }
    const r = await unGet(url, cleDe(m), timeoutMs);
    if (!r.ok) {
      resultats.push(Object.assign(base, { ok: false, interroge: true, url: url, http: r.http,
        raison: classer(r.http, r.message).raison }));
      continue;
    }
    const profils = {};
    const manquants = [];
    PROFILS.forEach(function (p) {
      const nom = attendus[p] || '';
      const connu = !!nom && r.ids.indexOf(nom) >= 0;
      profils[p] = { nom: nom || null, connu: connu, variable: variableModele(m, p) };
      if (nom && !connu) {
        const pr = proches(nom, r.ids);
        profils[p].candidats = pr.retenus;
        // Ce qui a été écarté est compté, jamais effacé : une exclusion
        // silencieuse est une exclusion qu'on ne peut pas contester.
        if (pr.ecartes.length) {
          profils[p].candidats_ecartes = pr.ecartes.length;
          profils[p].ecartes_exemples = pr.ecartes.slice(0, 3);
        }
        manquants.push(p);
      }
    });
    resultats.push(Object.assign(base, { ok: true, interroge: true, url: url,
      nombre: r.ids.length, profils: profils, manquants: manquants,
      // La liste entière peut compter des centaines d'entrées chez une
      // passerelle multi-fournisseurs : on en montre un extrait, `tout=1`
      // donne le reste.
      servis: tout ? r.ids : r.ids.slice(0, 40),
      servis_tronque: !tout && r.ids.length > 40 }));
  }

  const interroges = resultats.filter(function (x) { return x.interroge; });
  return {
    date: new Date().toISOString(),
    interrogeables: interroges.length,
    repondent: interroges.filter(function (x) { return x.ok; }).length,
    // Le chiffre qui compte : combien de moteurs portent au moins un nom de
    // modèle que leur fournisseur ne connaît pas.
    a_corriger: resultats.filter(function (x) { return x.ok && x.manquants.length; }).length,
    moteurs: resultats
  };
}

// ── Les variables que cette passerelle LIT ────────────────────────────────
// Le registre annonce que chaque nom de modèle est surchargeable par variable
// d'environnement. C'était faux en production : le compose ne transmettait au
// conteneur que les clés, et aucune des variables de modèle ni d'URL. Une
// surcharge qui ne peut pas atteindre le processus n'est pas une surcharge.
//   Le banc, lui, posait `process.env` lui-même : il prouvait que la
// passerelle LIT la variable, sans jamais emprunter le chemin de production
// (compose → conteneur). C'est R12 — un défaut qui passe tous les bancs est
// en amont de tous les bancs.
//   Cette fonction rend la liste exhaustive, dérivée du registre. Le banc des
// images s'en sert pour exiger que le compose transmette chacune : la liste ne
// peut donc plus dériver du code qui la consomme.
function variablesLues() {
  // `DATA_DIR` et `FORGE_COMMIT` sont exclus volontairement : ils viennent de
  // l'image et du déploiement, pas de `.env.vps`. Exiger leur transmission
  // par le compose serait réclamer un fil qui n'a pas de raison d'exister.
  const out = ['LLM_MAX_TOKENS', 'LLM_GATEWAY_TOKEN'];
  MOTEURS.forEach(function (m) {
    out.push(m.cleEnv);
    if (m.id === 'perso') { out.push('FALLBACK_LLM_URL', 'FALLBACK_LLM_MODEL'); return; }
    const P = m.id.toUpperCase();
    out.push(P + '_URL', P + '_MODELS_URL',
      P + '_MODEL_CODE', P + '_MODEL_RAPIDE', P + '_MODEL_DOC');
  });
  return out.filter(function (v, i) { return out.indexOf(v) === i; }).sort();
}

function journal(n) {
  const k = Math.min(Math.max(parseInt(n, 10) || 50, 1), JOURNAL_MAX);
  return lireJournal().slice(0, k);
}

module.exports = {
  epreuve, chat, etat, journal, modeles, variablesLues, ecrireConfig, lireConfig, viderJournalSurDisque,
  MOTEURS, PROFILS, _classer: classer, _ordreParDefaut: ordreParDefaut,
  _urlModeles: urlModeles, _variableModele: variableModele, _proches: proches,
  _motsDuFournisseur: motsDuFournisseur };
