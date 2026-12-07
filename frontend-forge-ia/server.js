const express   = require('express');
const nodeFetch = require('node-fetch');
const path      = require('path');
const crypto    = require('crypto');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');
const telemetry = require('./telemetry');
const llm       = require('./llm');
const app  = express();
const PORT = process.env.PORT || 3000;
const APP_VERSION = '6.0.0';
const UI_BUILD    = '7.3';    // v7 + verdict honnête, crédits fractionnaires, ZIP valide (CRC)
// Authentification du panel : identifiants via env (FORGE_USER / FORGE_PASS).
const AUTH_USER = process.env.FORGE_USER || '';
const AUTH_PASS = process.env.FORGE_PASS || '';
const START_TIME  = new Date().toISOString();   // horodatage du démarrage du process (preuve de restart)
// URLs externalisées — surchargeables via variables d'environnement (fallback sur le VPS)
const N8N_URL    = process.env.N8N_URL    || 'http://167.86.93.31:5688/webhook/pipeline';
const DEPLOY_URL = process.env.DEPLOY_URL || 'http://167.86.93.31:4001';

// ── Sécurité HTTP ─────────────────────────────────────────────────────────
// CSP désactivée : l'UI utilise des styles/scripts inline (SPA mono-fichier).
// Les autres protections helmet (X-Frame-Options, HSTS, noSniff...) restent actives.
app.use(helmet({ contentSecurityPolicy: false }));

// Rate-limit : protège le proxy contre les abus, MAIS ne compte que les
// actions coûteuses (POST/PUT/DELETE : génération, amélioration, déploiement).
// Les GET sont exemptés : le polling interne du résultat (/api/result, 1 appel
// toutes les 5 s pendant jusqu'à 20 min = ~240 requêtes) et les lectures
// (/api/apps, ZIP, statiques) épuisaient sinon le quota — une seule génération
// suivie d'une amélioration dépassait 100 req/15 min → « Trop de requêtes ».
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'GET',
  message: { error: 'Trop de requetes — reessayez dans quelques minutes.' }
}));

app.use(express.json({ limit: '10mb' }));

// ── Authentification du panel (Basic Auth) ─────────────────────────────────
// Le panel pilote la génération ET le déploiement de code : il ne doit pas être
// ouvert au public. Si FORGE_USER/FORGE_PASS sont définis, tout accès exige ces
// identifiants (comparaison à temps constant). Non définis -> dev local seulement.
function _safeEq(a, b) {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch (e) { return false; }
}
if (AUTH_USER && AUTH_PASS) {
  app.use(function (req, res, next) {
    const h = req.headers.authorization || '';
    const m = h.match(/^Basic\s+(.+)$/i);
    if (m) {
      const dec = Buffer.from(m[1], 'base64').toString();
      const i = dec.indexOf(':');
      const u = dec.slice(0, i), p = dec.slice(i + 1);
      if (_safeEq(u, AUTH_USER) && _safeEq(p, AUTH_PASS)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Forge IA", charset="UTF-8"');
    return res.status(401).send('Authentification requise');
  });
} else {
  console.warn('[sécurité] FORGE_USER/FORGE_PASS non définis — panel SANS authentification (dev uniquement).');
}

// Vérifier la version du serveur EN COURS D'EXÉCUTION (pas seulement le fichier
// sur disque) : GET exempté du rate-limit. -> curl http://localhost:3100/api/version
app.get('/api/version', (req, res) => res.json({ app_version: APP_VERSION, ui_build: UI_BUILD, started_at: START_TIME }));

// ── Crédits Tchavi / consommation LLM (lecture + saisie manuelle du solde) ──
app.get('/api/credits', (req, res) => res.json(telemetry.summary()));
app.get('/api/progress/:taskId', (req, res) => res.json(telemetry.getProgress(String(req.params.taskId).slice(0, 80))));

// ── Sélecteur de moteur de langage ─────────────────────────────────────────
// L'état dit quels moteurs sont configurés, dans quel ordre ils sont essayés,
// et surtout QUEL MOTEUR A RÉELLEMENT RÉPONDU par agent — mesuré dans le
// journal des appels, jamais déduit de la configuration.
app.get('/api/llm/etat', (req, res) => { try { res.json(llm.etat()); } catch (e) { res.status(500).json({ error: String(e.message) }); } });
app.get('/api/llm/journal', (req, res) => { try { res.json({ appels: llm.journal(req.query.n) }); } catch (e) { res.status(500).json({ error: String(e.message) }); } });
app.get('/api/llm/epreuve', async (req, res) => {
  try { res.json(await llm.epreuve({ payants: req.query.payants, profil: req.query.profil })); }
  catch (e) { res.status(500).json({ error: String(e.message) }); }
});
app.get('/api/llm/modeles', async (req, res) => {
  try { res.json(await llm.modeles({ tout: req.query.tout })); }
  catch (e) { res.status(500).json({ error: String(e.message) }); }
});
app.post('/api/llm/ordre', (req, res) => {
  try { res.json({ ok: true, config: llm.ecrireConfig((req.body || {}).ordre) }); }
  catch (e) { res.status(400).json({ ok: false, error: String(e.message) }); }
});
app.post('/api/credits/manual', (req, res) => {
  if (!telemetry.setManual(req.body && req.body.credits)) return res.status(400).json({ error: 'Solde invalide (nombre >= 0 attendu)' });
  res.json(telemetry.summary());
});

app.use(express.static(path.join(__dirname, 'public')));

// Stockage en mémoire des résultats en attente
const pendingResults = {};

// ── Diagnostic : associe une signature d'erreur à une cause + solution ────
// Objectif : donner le maximum de contexte pour debugger sans ouvrir n8n a l aveugle.
function diagnose(sig) {
  const s = String(sig || '').toLowerCase();
  const R = [
    { m: /(reponse vide|réponse vide|empty|respond final|invalid json in response body|non-json|unexpected end)/,
      cause: "Un agent du pipeline s'est arrete en erreur (souvent un throw dans un noeud Code) : l'execution n'a jamais atteint le noeud Respond Final, donc n8n a renvoye un corps vide/non-JSON.",
      fix: "Ouvre n8n → Executions → la derniere execution en rouge → repere le noeud fautif (surligne) et lis son message. Coupables frequents : DAST (env production), QA, ou un noeud Validate Input qui throw. Corrige le noeud pour qu'il RENVOIE un JSON d'erreur au lieu de throw." },
    { m: /(econnrefused|connect|fetch failed|network|enotfound|socket hang up|getaddrinfo)/,
      cause: "Impossible de joindre un service : n8n (webhook), l'extracteur PDF (3002) ou le service de deploiement (4001) ne repond pas.",
      fix: "Verifie que les conteneurs tournent sur le VPS (docker ps) et que N8N_URL/DEPLOY_URL pointent vers les bons ports. Teste le webhook a la main (curl)." },
    { m: /(etimedout|timeout|delai depasse|délai)/,
      cause: "Le pipeline a depasse le delai : soit un agent LLM est lent, soit un noeud est bloque en boucle.",
      fix: "Regarde si l'execution est encore 'running' dans n8n. Si un agent LLM rame, c'est la latence Mistral ; relance. Si un noeud est bloque, ouvre l'execution pour voir lequel." },
    { m: /(credential|unauthorized|401|forbidden|403|api key|apikey)/,
      cause: "Un appel LLM a ete refuse : credential Mistral non selectionne sur le noeud HTTP, ou cle invalide/expiree.",
      fix: "Ouvre le noeud HTTP LLM concerne dans n8n et re-selectionne le credential (MISTRAL_API_KEY / MISTRAL_API_KEY_2). Verifie que la cle est valide." },
    { m: /(task_id requis|task_id|validation|invalide|required)/,
      cause: "Charge utile mal formee a l'entree du pipeline (champ requis manquant).",
      fix: "Verifie la source d'entree (specs presentes ? ZIP fourni en mode Ameliorer ?). Regarde le noeud Validate Input dans l'orchestrateur." },
    { m: /(rate|429|too many)/,
      cause: "Limite de debit atteinte (rate-limit) cote LLM ou service.",
      fix: "Attends quelques minutes puis relance. Le failover Mistral (2e cle) devrait absorber une partie des refus." }
  ];
  const hit = R.find(x => x.m.test(s));
  return hit ? { cause: hit.cause, fix: hit.fix } : {
    cause: "Erreur non categorisee.",
    fix: "Ouvre n8n → Executions → derniere execution en rouge pour lire le noeud et le message exacts." };
}

// ── Pipeline asynchrone : lance + stocke le résultat ──────────────────────
// ── Aperçu de compréhension (avant génération) ─────────────────────────────
// Extrait le texte (PDF/DOCX), le passe au Linter (gratuit) puis au Normalizer (un appel LLM),
// et renvoie ce que Forge a compris. Aucun code n'est généré, aucun autre agent n'est appelé.
const N8N_BASE      = N8N_URL.replace(/\/webhook\/[^/]+$/, '/webhook/');
const NORMALIZER_URL = process.env.NORMALIZER_URL || (N8N_BASE + 'spec-normalizer');
const LINTER_URL     = process.env.LINTER_URL     || (N8N_BASE + 'spec-linter');
const EXTRACTOR_URL  = process.env.EXTRACTOR_URL  || 'http://forge-extractor:3002';
async function postJson(url, body, ms) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 60000);
  try {
    const r = await nodeFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) {}
    if (!r.ok || !j) throw new Error((url.split('/').pop()) + ' a répondu HTTP ' + r.status);
    return j;
  } finally { clearTimeout(t); }
}
app.post('/api/preview', async (req, res) => {
  const b = req.body || {};
  const taskId = 'PREVIEW-' + Date.now();
  try {
    let text = String(b.userRequest || '').trim(); let source = 'texte';
    if (!text && (b.pdf_base64 || b.docx_base64)) {
      const isPdf = !!b.pdf_base64; source = isPdf ? 'PDF' : 'Word';
      const ex = await postJson(EXTRACTOR_URL + (isPdf ? '/extract' : '/extract-docx'), isPdf ? { pdf_base64: b.pdf_base64, filename: b.pdf_filename } : { docx_base64: b.docx_base64, filename: b.docx_filename }, 60000);
      text = String(ex.text || '').trim();
      if (!text) return res.status(422).json({ error: 'Le document ne contient pas de texte exploitable.', detail: ex.error || null });
    }
    if (!text) return res.status(400).json({ error: 'Spécification vide.' });
    const lint = await postJson(LINTER_URL, { task_id: taskId, userRequest: text }, 30000).catch(e => ({ linter_status: 'INCONNU', errors: [], warnings: [], summary: e.message }));
    if (lint.linter_status === 'FAIL') return res.json({ text, source, lint, understood: null });
    const before = telemetry.summary().credits_remaining;
    const norm = await postJson(NORMALIZER_URL, { task_id: taskId, userRequest: text, language: b.language || 'javascript', framework: b.framework || 'express' }, 180000);
    const after = telemetry.summary().credits_remaining;
    const strip = o => { const f = Object.assign({}, o || {}); delete f.id; delete f.created_at; return f; };
    res.json({
      text, source, lint,
      understood: {
        project_name: norm.display_name || norm.project_name || '',
        resources: (norm.resources || []).map(r => ({ name: r.name, name_plural: r.name_plural || (r.name + 's'), fields: strip(r.fields), required_fields: (r.required_fields || []).filter(x => x !== 'id' && x !== 'created_at') })),
        deferred: (norm.deferred_resources || []).map(r => r.name_plural || r.name),
        business_rules: norm.business_rules || [],
        actors: norm.actors || [],
        degraded: !!norm.degraded, status: norm.status || null
      },
      cost: (before != null && after != null && before >= after) ? Math.round((before - after) * 10) / 10 : null
    });
  } catch (e) {
    const d = diagnose(e.message);
    res.status(502).json({ error: 'Aperçu impossible : ' + e.message, cause: d.cause, fix: d.fix });
  }
});

app.post('/api/pipeline', async (req, res) => {
  const taskId = req.body.task_id || ('TASK-' + Date.now());
  // Répondre immédiatement avec le task_id
  res.json({ pending: true, task_id: taskId });
  telemetry.startGeneration(taskId);
  // Lancer la requête n8n en arrière-plan
  const _t0 = Date.now();
  const store = (error, detail, status) => {
    telemetry.endGeneration(taskId, false);
    const d = diagnose(error + ' ' + (detail || ''));
    pendingResults[taskId] = {
      error, detail: detail || null, status: status || null,
      cause: d.cause, fix: d.fix,
      elapsed_ms: Date.now() - _t0, ts: Date.now()
    };
  };
  try {
    const r = await nodeFetch(N8N_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      timeout: 1200000
    });
    const text = await r.text();
    if (!text || !text.trim()) {
      store('n8n a retourne une reponse vide (HTTP ' + r.status + ').',
            'Le webhook a repondu sans corps. Cela arrive quand un agent throw avant le noeud Respond Final.', r.status);
      return;
    }
    let data;
    try { data = JSON.parse(text); }
    catch(pe) {
      store('Reponse non-JSON de n8n (HTTP ' + r.status + ').',
            'Extrait brut : ' + text.substring(0, 500), r.status);
      return;
    }
    pendingResults[taskId] = { data, ts: Date.now() };
    telemetry.endGeneration(taskId, !(data && (data.decision === 'STOP' || data.error)));
    setTimeout(() => { delete pendingResults[taskId]; }, 1800000);
  } catch(e) {
    store('Echec de l appel au pipeline n8n : ' + e.message, (e && e.code) ? ('code=' + e.code) : null, null);
  }
});

// ── Poll : Forge IA interroge toutes les 5s ───────────────────────────────
app.get('/api/result/:taskId', (req, res) => {
  const result = pendingResults[req.params.taskId];
  if (!result) return res.json({ pending: true });
  if (result.error) return res.json({
    error: result.error, detail: result.detail || null, status: result.status || null,
    cause: result.cause || null, fix: result.fix || null, elapsed_ms: result.elapsed_ms || null
  });
  res.json({ pending: false, data: result.data });
});

// Proxy vers le service de deploiement (VPS:4001) tolerant au non-JSON : on remonte
// l extrait brut + une cause probable au lieu de casser sur "Unexpected token <".
async function proxyDeploy(pathName, req, res) {
  // Le deploiement prend 6-15s (npm install) -> timeout genereux via AbortController.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    // Le service de deploiement exige task_id (il renvoie 400 sinon).
    const payload = (req.body && req.body.task_id)
      ? req.body
      : { ...(req.body || {}), task_id: 'TASK-' + Date.now() };
    const r = await nodeFetch(DEPLOY_URL + pathName, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const t = await r.text();
    try { return res.json(JSON.parse(t)); }
    catch(pe) {
      return res.status(502).json({
        success: false,
        error: 'Le service de deploiement (' + DEPLOY_URL + ') a renvoye une reponse non-JSON (HTTP ' + r.status + ').',
        detail: (t || '').slice(0, 300),
        fix: 'Verifie que ' + DEPLOY_URL + ' est joignable depuis le panneau (pas seulement depuis le VPS) : reseau/pare-feu, bind sur 0.0.0.0 et non localhost. Si le panneau tourne sur Replit, son egress vers cette IP peut etre bloque.'
      });
    }
  } catch(e) {
    const _msg = (e.name === 'AbortError')
      ? 'Le service de deploiement a depasse le delai de 120s.'
      : e.message;
    const d = diagnose(_msg);
    res.status(500).json({ success: false, error: _msg, cause: d.cause, fix: d.fix });
  } finally {
    clearTimeout(timer);
  }
}
app.post('/api/deploy',  (req, res) => proxyDeploy('/deploy',  req, res));
app.post('/api/improve', (req, res) => proxyDeploy('/improve', req, res));
app.get('/api/apps', async (req, res) => {
  try { const r = await nodeFetch(DEPLOY_URL+'/apps'); res.json(await r.json()); } catch(e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/apps/:name', async (req, res) => {
  try { const r = await nodeFetch(DEPLOY_URL+'/apps/'+req.params.name, { method:'DELETE' }); res.json(await r.json()); } catch(e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/apps/:name/files', async (req, res) => {
  try { const r = await nodeFetch(DEPLOY_URL+'/apps/'+req.params.name+'/files'); res.json(await r.json()); } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Construction ZIP (STORED, méthode 0) — compatible ZIP Analyzer V2.3 ────
// Extrait en helper pour être réutilisé par /api/create-zip ET par le flux
// « Améliorer une app déployée » (récupère les fichiers du service de déploiement).
// CRC-32 (IEEE) : obligatoire dans les en-têtes ZIP. Un CRC à 0 fait refuser l'archive
// par l'Explorateur Windows, 7-Zip (« erreur CRC ») et `unzip -t`.
const _CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = _CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}
function buildZipBuffer(files) {
  const enc = (s) => Buffer.from(s, 'utf8');
  const _dt = dosDateTime(new Date());
  const _seen = new Set();
  let offset = 0;
  const chunks = [];
  const entries = [];
  files.forEach(f => {
    // Robustesse : ignorer les entrées sans chemin valide et coercer tout
    // contenu non-string en chaîne (une entrée malformée ne doit jamais faire
    // planter la génération du ZIP — cf. sortie différentielle d'amélioration).
    if (!f || typeof f.path !== 'string' || !f.path) return;
    let content = (typeof f.content === 'string') ? f.content : String(f.content == null ? '' : f.content);
    content = content.replace(/^\/\/ FILE:.*\n/, '').replace(/^<!-- FILE:.*-->\n/, '').replace(/^\/\* FILE:.*\*\/\n/, '');
    const _p = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!_p || _p.split('/').includes('..') || _seen.has(_p)) return;   // anti zip-slip + doublons
    _seen.add(_p);
    const fileData = enc(content);
    const fileName = enc(_p);
    const _crc = crc32(fileData);
    const header = Buffer.alloc(30 + fileName.length);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);                 // bit 11 : noms de fichiers en UTF-8
    header.writeUInt16LE(0, 8);                      // méthode 0 (STORED)
    header.writeUInt16LE(_dt.time, 10); header.writeUInt16LE(_dt.date, 12);
    header.writeUInt32LE(_crc, 14);
    header.writeUInt32LE(fileData.length, 18);
    header.writeUInt32LE(fileData.length, 22);
    header.writeUInt16LE(fileName.length, 26);
    header.writeUInt16LE(0, 28);
    fileName.copy(header, 30);
    entries.push({ header, data: fileData, name: fileName, offset, crc: _crc });
    offset += header.length + fileData.length;
    chunks.push(header, fileData);
  });
  const cdChunks = [];
  let cdSize = 0;
  entries.forEach(e => {
    const cd = Buffer.alloc(46 + e.name.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4); cd.writeUInt16LE(20, 6);   // « version made by » Unix -> droits lus
    cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(_dt.time, 12); cd.writeUInt16LE(_dt.date, 14);
    cd.writeUInt32LE(e.crc, 16);
    cd.writeUInt32LE(e.data.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(e.name.length, 28);
    cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32); cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(/^(start\.sh|.*\.sh)$/.test(e.name.toString()) ? ((0o100755 << 16) >>> 0) : ((0o100644 << 16) >>> 0), 38); // droits Unix (start.sh exécutable)
    cd.writeUInt32LE(e.offset, 42);
    e.name.copy(cd, 46);
    cdChunks.push(cd);
    cdSize += cd.length;
  });
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, ...cdChunks, eocd]);
}

// Normalise différentes formes de réponse de /apps/:name/files vers [{path, content}]
function normalizeFiles(raw) {
  let arr = raw;
  if (raw && !Array.isArray(raw)) arr = raw.files || raw.data || raw.tree || null;
  if (!Array.isArray(arr)) {
    // forme map { "server.js": "..." }
    if (raw && typeof raw === 'object') {
      return Object.keys(raw).map(k => ({ path: k, content: raw[k] }))
        .filter(f => typeof f.content === 'string');
    }
    return [];
  }
  return arr.map(f => ({
    path: f.path || f.name || f.filename || f.file,
    content: (typeof f.content === 'string') ? f.content
           : (typeof f.data === 'string') ? f.data
           : (typeof f.text === 'string') ? f.text : ''
  })).filter(f => f.path);
}

// POST /api/zip-base64 — construit un ZIP base64 depuis des fichiers fournis
// (sert le flux "ajouter une ressource" : on rezippe l'app courante du panneau).
app.post('/api/zip-base64', (req, res) => {
  try {
    const files = (req.body && req.body.files) || [];
    if (!files.length) return res.status(400).json({ error: 'Aucun fichier fourni' });
    const zip = buildZipBuffer(files);
    res.json({ zip_base64: zip.toString('base64'), files_count: files.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/apps/:name/zip-base64 — récupère les fichiers de l'app déployée et
// renvoie le ZIP en base64 (pour pré-remplir le mode Améliorer sans télécharger).
app.get('/api/apps/:name/zip-base64', async (req, res) => {
  try {
    const r = await nodeFetch(DEPLOY_URL + '/apps/' + req.params.name + '/files');
    const raw = await r.json();
    const files = normalizeFiles(raw);
    if (!files.length) {
      return res.status(502).json({
        error: 'Le service de déploiement n\'a renvoyé aucun fichier exploitable pour « ' + req.params.name + ' ».',
        fix: 'Vérifie que ' + DEPLOY_URL + '/apps/' + req.params.name + '/files renvoie bien une liste [{path, content}].',
        detail: JSON.stringify(raw).slice(0, 300)
      });
    }
    const zip = buildZipBuffer(files);
    const safe = String(req.params.name).replace(/[^a-zA-Z0-9-_.]/g, '-');
    res.json({ zip_base64: zip.toString('base64'), filename: safe + '.zip', files_count: files.length });
  } catch (e) {
    const d = diagnose(e.message);
    res.status(500).json({ error: e.message, cause: d.cause, fix: d.fix });
  }
});

// ── Création ZIP côté serveur (sans dépendance CDN) ───────────────────────
app.post('/api/create-zip', (req, res) => {
  try {
    const { files, filename } = req.body;
    if (!files || !files.length) return res.status(400).json({ error: 'Aucun fichier' });
    const zipBuffer = buildZipBuffer(files);
    const safe = (filename || 'projet').replace(/[^a-zA-Z0-9-_.]/g, '-');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="' + safe + '.zip"');
    res.send(zipBuffer);
  } catch(e) { res.status(500).json({ error: e.message }); }
});


// ── Launcher spécifique par génération ────────────────────────────────────
app.get('/api/specific-launcher', (req, res) => {
  // IMPORTANT : conserver le point de version (v1.0) — meme assainissement que
  // /api/create-zip, sinon le .bat cherche "...-v10.zip" au lieu de "...-v1.0.zip".
  const zipName = (req.query.zipname || 'ForgeIA-app-v1.0').replace(/[^a-zA-Z0-9\-_.]/g, '-');
  const dn = zipName.replace(/^(?:ForgeIA|MVP)-/, '').replace(/-v[0-9._]+$/i, '');
  const lines = [
    '@echo off',
    'SETLOCAL',
    'REM Forge IA - Launcher : ' + zipName,
    'SET FORGE_DIR=C:\\ForgeApp',
    'SET TARGET_ZIP=' + zipName + '.zip',
    '',
    'echo.',
    'echo  Forge IA - ' + dn,
    'echo.',
    'IF NOT EXIST "%USERPROFILE%\\Downloads\\%TARGET_ZIP%" (',
    '  echo  [ERREUR] %TARGET_ZIP% introuvable dans Downloads.',
    '  echo  Telechargez le ZIP depuis Forge IA puis relancez.',
    '  pause & exit /b 1',
    ')',
    'SET ZIP_PATH=%USERPROFILE%\\Downloads\\%TARGET_ZIP%',
    'echo  [OK] %ZIP_PATH%',
    'IF EXIST "%FORGE_DIR%" RMDIR /S /Q "%FORGE_DIR%"',
    'powershell -NoProfile -Command "Expand-Archive -Path \'%ZIP_PATH%\' -DestinationPath \'%FORGE_DIR%\' -Force"',
    'IF NOT EXIST "%FORGE_DIR%\\server.js" (',
    '  FOR /F "tokens=* delims=" %%D IN (\'dir /b /ad "%FORGE_DIR%" 2^>nul\') DO (',
    '    XCOPY "%FORGE_DIR%\\%%D\\*" "%FORGE_DIR%\\" /E /I /Y /Q >nul 2>nul',
    '    RMDIR /S /Q "%FORGE_DIR%\\%%D" >nul 2>nul',
    '  )',
    ')',
    'IF NOT EXIST "%FORGE_DIR%\\server.js" ( echo [ERREUR] server.js introuvable. & pause & exit /b 1 )',
    'WHERE node >nul 2>nul',
    'IF ERRORLEVEL 1 ( start https://nodejs.org & pause & exit /b 1 )',
    'FOR /F "tokens=*" %%V IN (\'node -v\') DO echo  [OK] Node.js %%V',
    'cd /d "%FORGE_DIR%"',
    'call npm install --loglevel error',
    'IF ERRORLEVEL 1 ( echo [ERREUR] npm install & pause & exit /b 1 )',
    'start "ForgeIA-Server" /min node server.js',
    ':WAIT_PORT',
    'powershell -NoProfile -Command "try{$t=New-Object Net.Sockets.TcpClient;$t.Connect(\'localhost\',3000);$t.Close();exit 0}catch{exit 1}" 2>nul',
    'IF ERRORLEVEL 1 (timeout /t 1 /nobreak >nul & goto WAIT_PORT)',
    'start http://localhost:3000',
    'echo.  ' + dn + '  http://localhost:3000  Appuyez sur une touche pour arreter.',
    'pause >nul',
    'taskkill /F /FI "WINDOWTITLE eq ForgeIA-Server" >nul 2>nul',
    'ENDLOCAL',
  ];
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${zipName}-launcher.bat"`);
  res.send(lines.join('\r\n'));
});

app.listen(PORT, () => console.log('✅ Forge IA v' + APP_VERSION + ' on port ' + PORT));

// ── Serveur INTERNE de télémétrie (agents n8n -> panel) ────────────────────
// Port distinct, NON routé par Caddy et non publié : joignable uniquement depuis
// le réseau Docker (forge_net). Aucune authentification nécessaire de ce fait.
const TELEMETRY_PORT = Number(process.env.TELEMETRY_PORT || 3001);
const tapp = express();
// Les complétions portent le code complet d'une application : 32 ko ne suffisent pas.
tapp.use(express.json({ limit: '12mb' }));
tapp.post('/telemetry', (req, res) => {
  try { telemetry.record(req.body || {}); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ ok: false }); }
});
tapp.post('/progress', (req, res) => {
  try { const ev = telemetry.recordProgress(req.body || {}); res.status(ev ? 200 : 400).json({ ok: !!ev }); }
  catch (e) { res.status(400).json({ ok: false }); }
});

// ── Passerelle de modèles de langage (agents n8n -> moteurs) ───────────────
// Sur le port interne, comme la télémétrie : jamais publié, jamais routé par
// Caddy. Un jeton facultatif (LLM_GATEWAY_TOKEN) ajoute une barrière si le
// réseau interne venait à être partagé — sans lui, la passerelle relaierait
// des clés payantes pour quiconque atteint forge_net.
const LLM_TOKEN = String(process.env.LLM_GATEWAY_TOKEN || '');
tapp.post('/llm/chat', async (req, res) => {
  if (LLM_TOKEN && String(req.get('X-Forge-Token') || '') !== LLM_TOKEN) {
    return res.status(401).json({ ok: false, erreur: 'jeton de passerelle invalide' });
  }
  try {
    const r = await llm.chat(req.body || {});
    // ── La forme de la réponse : celle d'un fournisseur, plus une signature ──
    // Les agents savent déjà lire `choices[0].message.content` : on leur rend
    // donc la réponse du fournisseur TELLE QUELLE, en y ajoutant `_forge` qui
    // dit quel moteur a servi. Aucun agent n'a à changer sa lecture, et le
    // moteur réellement utilisé remonte jusqu'au panel.
    if (r.ok) {
      return res.json(Object.assign({}, r.reponse, {
        _forge: { ok: true, moteur: r.moteur, libelle: r.libelle, modele: r.modele,
          payant: r.payant, ms: r.ms, jetons: r.jetons, tentatives: r.tentatives }
      }));
    }
    // Aucun moteur n'a répondu : pas de `choices`, donc les agents empruntent
    // le chemin de repli qu'ils ont déjà. Un échec de tous les moteurs n'est
    // pas une erreur de la passerelle — elle répond 200 avec le diagnostic,
    // et n'invente aucun contenu (règle R5).
    res.json({ _forge: { ok: false, erreur: r.erreur, tentatives: r.tentatives },
      error: { message: r.erreur, type: 'forge_llm_gateway' } });
  } catch (e) { res.status(500).json({ ok: false, erreur: String(e.message) }); }
});
tapp.get('/llm/etat', (req, res) => { try { res.json(llm.etat()); } catch (e) { res.status(500).json({ erreur: String(e.message) }); } });

// ── L'épreuve des moteurs : « configuré » n'est pas « répond » ─────────────
// `/llm/etat` dit qu'une clé est présente. Seul un appel dit qu'elle marche :
// une clé périmée, un quota déjà épuisé ou un modèle renommé par le
// fournisseur ne se voient pas autrement. Les moteurs PAYANTS sont écartés
// par défaut — éprouver des clés ne doit pas coûter d'argent sans qu'on l'ait
// demandé ; `?payants=1` les inclut.
// Même jeton que les complétions : sans cela, quiconque atteint le réseau
// interne pourrait faire consommer des quotas.
tapp.get('/llm/epreuve', async (req, res) => {
  if (LLM_TOKEN && String(req.get('X-Forge-Token') || '') !== LLM_TOKEN) {
    return res.status(401).json({ ok: false, erreur: 'jeton de passerelle invalide' });
  }
  try {
    res.json(await llm.epreuve({ payants: req.query.payants, profil: req.query.profil,
      timeout_ms: req.query.timeout_ms }));
  } catch (e) { res.status(500).json({ erreur: String(e.message) }); }
});

// ── Les modèles que le fournisseur dit servir ─────────────────────────────
// `/llm/epreuve` dit QU'un moteur refuse ; elle ne dit pas quel nom mettre à
// la place. Les noms de modèles du registre sont écrits à la main et les
// offres gratuites les renomment sans prévenir : trois fournisseurs ont
// répondu 404 le même matin pour cette seule raison. Cette route demande à
// chacun la liste de ce qu'il sert et désigne, nom par nom, ceux qu'il ne
// connaît plus — avec la variable d'environnement à corriger.
// Lecture seule et sans jeton consommé : aucun modèle n'est appelé, donc les
// moteurs payants sont interrogés comme les autres.
tapp.get('/llm/modeles', async (req, res) => {
  if (LLM_TOKEN && String(req.get('X-Forge-Token') || '') !== LLM_TOKEN) {
    return res.status(401).json({ ok: false, erreur: 'jeton de passerelle invalide' });
  }
  try {
    res.json(await llm.modeles({ tout: req.query.tout, timeout_ms: req.query.timeout_ms }));
  } catch (e) { res.status(500).json({ erreur: String(e.message) }); }
});
tapp.listen(TELEMETRY_PORT, () => console.log('📡 Télémétrie LLM (interne) sur le port ' + TELEMETRY_PORT));
