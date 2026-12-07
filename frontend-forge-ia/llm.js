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
function classer(http, message) {
  if (http === 429) return { raison: 'quota atteint', bascule: true };
  if (http === 402) return { raison: 'crédits épuisés', bascule: true };
  if (http === 401 || http === 403) return { raison: 'clé refusée', bascule: true };
  if (http === 408 || /timeout|délai|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(String(message || ''))) {
    return { raison: 'injoignable', bascule: true };
  }
  if (http >= 500) return { raison: 'panne du fournisseur (' + http + ')', bascule: true };
  if (http === 400 || http === 404 || http === 422) return { raison: 'requête refusée (' + http + ')', bascule: true, notre_faute: true };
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
          return resolve({ ok: false, http: r.statusCode, message: b.slice(0, 300), ms: ms, modele: modele });
        }
        let j = null;
        try { j = JSON.parse(b); } catch (e) {
          return resolve({ ok: false, http: r.statusCode, message: 'réponse illisible', ms: ms, modele: modele });
        }
        const contenu = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
        if (typeof contenu !== 'string' || !contenu.trim()) {
          return resolve({ ok: false, http: r.statusCode, message: 'réponse vide', ms: ms, modele: modele });
        }
        resolve({ ok: true, http: r.statusCode, reponse: j, ms: ms, modele: modele,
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
        statut: 'ok', ms: r.ms, jetons: r.jetons, tentatives_avant: tentatives.length };
      consigner(entree);
      return { ok: true, moteur: id, libelle: m.libelle, modele: r.modele, payant: !!m.payant,
        ms: r.ms, jetons: r.jetons, reponse: r.reponse,
        tentatives: tentatives.concat([{ moteur: id, statut: 'ok', ms: r.ms }]) };
    }
    const c = classer(r.http, r.message);
    if (c.notre_faute) notreFaute++;
    tentatives.push({ moteur: id, statut: 'échec', http: r.http, raison: c.raison, ms: r.ms, modele: r.modele });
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
    if (!parAgent[a]) parAgent[a] = { appels: 0, ok: 0, echecs: 0, moteurs: {}, ms_total: 0, jetons: 0 };
    const s = parAgent[a];
    s.appels++;
    if (e.statut === 'ok') { s.ok++; s.moteurs[e.moteur] = (s.moteurs[e.moteur] || 0) + 1; s.ms_total += (e.ms || 0); s.jetons += (e.jetons || 0); }
    else s.echecs++;
  });
  return {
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

function journal(n) {
  const k = Math.min(Math.max(parseInt(n, 10) || 50, 1), JOURNAL_MAX);
  return lireJournal().slice(0, k);
}

module.exports = {
  epreuve, chat, etat, journal, ecrireConfig, lireConfig, viderJournalSurDisque,
  MOTEURS, PROFILS, _classer: classer, _ordreParDefaut: ordreParDefaut };
