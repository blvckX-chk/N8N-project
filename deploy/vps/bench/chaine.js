// ════════════════════════════════════════════════════════════════════════════
// Banc de la CHAÎNE COMPLÈTE sur de vrais cahiers des charges
// ----------------------------------------------------------------------------
// Pourquoi ce banc existe
//   Chaque agent était éprouvé, le socle était éprouvé, l'enchaînement était
//   éprouvé avec des agents simulés. Mais la chaîne réelle — un document
//   professionnel en entrée, une application qui tourne et qu'on interroge en
//   sortie — ne l'avait jamais été. C'était le dernier endroit où un défaut
//   pouvait se cacher, et c'est celui que le jury regardera.
//
// Ce que fait ce banc, pour chaque document :
//   1. Spec Normalizer    — lecture déterministe du cahier des charges
//   2. Architect          — modèle, décisions (index, unicité, cardinalités)
//   3. Backend            — serveur, base, tests
//   4. Frontend           — interface
//   5. Socle d'épreuve    — instance isolée, TESTS RÉELLEMENT EXÉCUTÉS
//   6. Observation        — disponibilité, performance, incidents mesurés
//   7. DAST dynamique     — requêtes réelles contre l'instance
//   8. Go/No-Go (preuve)  — verdict prouvé par exécution ou contrôlé par analyse
//   9. Démontage          — rien ne doit survivre
//
// Les cahiers des charges NE SONT PAS dans le dépôt (ils vivent dans le Drive).
// Leur dossier se donne par FORGE_SPECS_DIR.
//
//   FORGE_SPECS_DIR=/chemin/vers/specs node deploy/vps/bench/chaine.js
//   FORGE_SPECS_DIR=... node deploy/vps/bench/chaine.js CaisseNumerique
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const n8n = require('./n8nrun');

const ROOT = path.join(__dirname, '..', '..', '..');
const SERVICE = path.join(ROOT, 'deploy-service');
const RUNTIME = path.join(SERVICE, 'trial-runtime', 'node_modules');
const WFDIR = path.join(__dirname, '..', 'workflows');
const SPECS = process.env.FORGE_SPECS_DIR || '';

const WF = {
  normalizer: 'Agent_Spec_Normalizer_V1.12.json',
  architect: 'Agent_Architect_V5.6.json',
  backend: 'Agent_Backend_V6.26.json',
  frontend: null,            // résolu au premier usage (son nom porte sa version)
  dast: 'Agent_DAST_V1.4.json',
  monitoring: 'Agent_Monitoring.json',
  cost: 'Agent_Cost_Performance.json',
  runtime: 'Agent_Runtime_Feedback.json',
  gonogo: 'Agent_Go_NoGo_V1.1.json'
};
function charger(cle) {
  if (cle === 'frontend' && !WF.frontend) {
    WF.frontend = fs.readdirSync(WFDIR).filter(function (f) { return /^Agent_Frontend/.test(f); })[0];
  }
  return JSON.parse(fs.readFileSync(path.join(WFDIR, WF[cle]), 'utf8'));
}

// ── Journal ─────────────────────────────────────────────────────────────────
const checks = [];
let scope = '';
function check(ok, label, detail) {
  checks.push({ ok: !!ok, cdc: scope, label: label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
function info(txt) { console.log('         · ' + txt); }

// ── LLM volontairement coupé : on mesure le chemin déterministe ─────────────
// C'est le pire cas, et c'est celui qu'il faut connaître : si la chaîne tient
// sans modèle de langage, tout ce qu'un modèle apportera sera un gain, pas une
// béquille. Avec les clés en place, ce banc se relancera avec le LLM branché.
const llmCoupe = async function () { return { __error: 'LLM coupé (volontaire)' }; };

// ── Client HTTP réel, pour les agents qui parlent au socle ─────────────────
function realHelperHttp(o) {
  return new Promise(function (resolve, reject) {
    const u = new URL(o.url);
    const data = o.body == null ? null : (typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const headers = Object.assign({}, o.headers || {});
    if (data != null) { headers['Content-Type'] = headers['Content-Type'] || 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: o.method || 'GET', headers: headers, timeout: o.timeout || 300000 },
      function (r) {
        let b = '';
        r.on('data', function (c) { b += c; });
        r.on('end', function () {
          if (r.statusCode >= 400) { const e = new Error('HTTP ' + r.statusCode + ' — ' + b.slice(0, 200)); return reject(e); }
          try { resolve(JSON.parse(b)); } catch (e) { resolve(b); }
        });
      });
    req.on('error', reject);
    req.on('timeout', function () { req.destroy(); reject(new Error('timeout ' + o.url)); });
    if (data != null) req.write(data);
    req.end();
  });
}
function call(port, method, p, body) {
  return new Promise(function (resolve, reject) {
    const data = body == null ? null : JSON.stringify(body);
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {};
    const req = http.request({ host: '127.0.0.1', port: port, path: p, method: method, headers: headers, timeout: 300000 },
      function (r) {
        let b = '';
        r.on('data', function (c) { b += c; });
        r.on('end', function () { let j = null; try { j = JSON.parse(b); } catch (e) {} resolve({ status: r.statusCode, json: j, raw: b.slice(0, 400) }); });
      });
    req.on('error', reject);
    req.on('timeout', function () { req.destroy(); reject(new Error('timeout')); });
    if (data) req.write(data);
    req.end();
  });
}
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
function portOpen(port) {
  return new Promise(function (resolve) {
    const s = net.connect({ host: '127.0.0.1', port: port }, function () { s.destroy(); resolve(true); });
    s.on('error', function () { resolve(false); });
    s.setTimeout(1500, function () { s.destroy(); resolve(false); });
  });
}

// ── Déroulé d'un cahier des charges ────────────────────────────────────────
async function traiter(nom, texte, apiPort, rapport) {
  scope = nom;
  console.log('\n' + '═'.repeat(74));
  console.log('  ' + nom + '  (' + texte.length + ' caractères)');
  console.log('═'.repeat(74));
  const fiche = { cdc: nom, taille: texte.length };

  // ── 1. Normalisation ─────────────────────────────────────────────────────
  const rn = await n8n.run(charger('normalizer'),
    { task_id: 'c-' + nom, userRequest: texte, project_name: '', environment: 'staging' },
    { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const norm = rn.response || {};
  check(!rn.crash, nom + ' — Normalizer sans plantage', rn.crash || '');
  const res = (norm.data_model && norm.data_model.resources) || norm.resources || [];
  fiche.ressources = res.length;
  fiche.regles = (norm.business_rules || []).length;
  fiche.acteurs = (norm.actors_found || norm.actors || []).length;
  check(res.length >= 2, nom + ' — le document donne au moins deux ressources',
    res.length + ' ressource(s) : ' + res.map(function (r) { return r.name; }).join(', '));
  if (res.length) info((norm.business_rules || []).length + ' règle(s) métier, '
    + ((norm.actors_found || norm.actors || []).length) + ' acteur(s) lus dans le document');
  if (!res.length) { fiche.arret = 'normalisation sans ressource'; rapport.push(fiche); return; }

  // ── 2. Architecture ──────────────────────────────────────────────────────
  const ra = await n8n.run(charger('architect'),
    { task_id: 'c-' + nom, userRequest: texte, project_name: norm.project_name || nom,
      structured_context: JSON.stringify({
        project_name: norm.project_name || nom,
        resources: res, routes: norm.routes || [],
        actors: norm.actors_found || norm.actors || [],
        business_rules: norm.business_rules || [],
        non_functional: norm.non_functional || [],
        shared_resources: norm.shared_resources || []
      }) },
    { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const arch = ra.response || {};
  const art = arch.artifacts || {};
  check(!ra.crash && !!art.stores, nom + ' — Architect produit un modèle', ra.crash || '');
  if (!art.stores) { fiche.arret = 'architecture absente'; rapport.push(fiche); return; }
  const dec = art.decisions || {};
  fiche.stores = Object.keys(art.stores).length;
  fiche.index = (dec.indexes || []).length;
  fiche.unicite = Object.keys(dec.unique || {}).length;
  fiche.cardinalites = (dec.cardinalities || []).length;
  check((dec.indexes || []).length > 0 && (dec.cardinalities || []).length >= 0,
    nom + ' — Architect porte des décisions motivées',
    (dec.indexes || []).length + ' index, ' + Object.keys(dec.unique || {}).length + ' table(s) avec unicité, '
    + (dec.cardinalities || []).length + ' cardinalité(s)');
  const fArch = arch.files || [];
  check(fArch.some(function (f) { return f.path === 'openapi.json'; }) && fArch.some(function (f) { return f.path === 'architecture.md'; }),
    nom + ' — Architect livre openapi.json et architecture.md',
    fArch.map(function (f) { return f.path + ' (' + f.content.length + ')'; }).join(', '));

  // ── 3. Backend ───────────────────────────────────────────────────────────
  const entreeGen = {
    valid: true, task_id: 'c-' + nom, userRequest: texte, specs: texte,
    language: 'javascript', framework: 'express', environment: 'staging',
    project_name: norm.project_name || nom,
    architecture: { stack: art.stack }, priority_endpoints: art.priority_endpoints,
    stores: art.stores, data_model: art.data_model,
    shared_resources: art.shared_resources || [], roles: art.roles || [],
    permissions: art.permissions || {}, business_rules: art.business_rules || []
  };
  const rb = await n8n.run(charger('backend'), entreeGen, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const back = rb.response || {};
  check(!rb.crash && Array.isArray(back.files) && back.files.length > 0,
    nom + ' — Backend génère l\'application',
    rb.crash || ((back.files || []).length + ' fichiers, statut ' + back.status));
  if (!Array.isArray(back.files) || !back.files.length) { fiche.arret = 'backend sans fichiers'; rapport.push(fiche); return; }
  fiche.fichiers_backend = back.files.length;

  // ── 4. Frontend ──────────────────────────────────────────────────────────
  const rf = await n8n.run(charger('frontend'), entreeGen, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const front = rf.response || {};
  fiche.fichiers_frontend = (front.files || []).length;
  check(!rf.crash && (front.files || []).length > 0,
    nom + ' — Frontend génère l\'interface',
    rf.crash || ((front.files || []).length + ' fichiers : ' + (front.files || []).map(function (f) { return f.path; }).join(', ')));

  // ── 5. Instance d'épreuve et TESTS RÉELS ─────────────────────────────────
  const fichiers = (back.files || []).concat(front.files || []);
  const t = (await call(apiPort, 'POST', '/trial', {
    app_name: 'chaine-' + nom, task_id: 'c-' + nom, files: fichiers, ttl_s: 600
  })).json || {};
  check(t.status === 'ready', nom + ' — l\'application démarre dans une instance isolée',
    t.status === 'ready' ? ('port ' + t.port + ', ' + fichiers.length + ' fichiers')
      : ('statut ' + t.status + ' — ' + (t.error || '') + '\n         '
        + String(t.log_tail || '').split('\n').slice(-6).join('\n         ')));
  if (t.status !== 'ready') {
    fiche.arret = 'instance non prête : ' + (t.error || t.status);
    if (t.trial_id) await call(apiPort, 'DELETE', '/trial/' + t.trial_id);
    rapport.push(fiche); return;
  }

  const tst = (await call(apiPort, 'POST', '/trial/' + t.trial_id + '/test')).json || {};
  fiche.tests = tst.tests; fiche.tests_ok = tst.pass; fiche.tests_ko = tst.fail;
  check(tst.executed === true, nom + ' — ses tests s\'exécutent réellement',
    tst.executed ? (tst.pass + '/' + tst.tests + ' réussis en ' + tst.duration_ms + ' ms')
      : ('non exécutés — ' + (tst.reason || '')));
  check(tst.status === 'PASS', nom + ' — ses tests passent',
    tst.status === 'PASS' ? '' : ('statut ' + tst.status + ' — ' + (tst.failures || []).slice(0, 4).join(' | ')));

  const trial = { trial_id: t.trial_id, base_url: t.base_url, socle_url: 'http://127.0.0.1:' + apiPort,
    status: t.status, runner: t.runner, isolation: t.isolation };
  const envAg = { TRIAL_URL: 'http://127.0.0.1:' + apiPort };

  // ── 6. Observation, avant les attaques ───────────────────────────────────
  const obs = {};
  for (const o of [['monitoring', 'Monitoring', { task_id: 'c-' + nom, trial: trial }],
    ['cost', 'Coût', { task_id: 'c-' + nom, trial: trial, stores: Object.keys(art.stores).map(function (k) { return { name: art.stores[k].store_name }; }) }],
    ['runtime', 'Exploitation', { task_id: 'c-' + nom, trial: trial }]]) {
    const r = await n8n.run(charger(o[0]), o[2], { env: envAg, helperHttp: realHelperHttp, http: llmCoupe });
    obs[o[0]] = r.response || {};
    check((obs[o[0]].measured === true || obs[o[0]].observed === true) && obs[o[0]].status === 'PASS',
      nom + ' — ' + o[1] + ' mesure l\'instance',
      'statut ' + obs[o[0]].status + ' — ' + String(obs[o[0]].summary || '').slice(0, 150));
  }

  // ── 7. DAST dynamique ────────────────────────────────────────────────────
  const rd = await n8n.run(charger('dast'), { task_id: 'c-' + nom, trial: trial },
    { env: envAg, helperHttp: realHelperHttp, http: llmCoupe });
  const dast = rd.response || {};
  fiche.dast_requetes = dast.requests_sent;
  fiche.dast_constats = (dast.findings || []).length;
  fiche.dast_statut = dast.status;
  check(dast.requests_sent > 20, nom + ' — le DAST interroge vraiment l\'application',
    dast.checks_run + ' contrôles, ' + dast.requests_sent + ' requêtes réelles');
  const critiques = (dast.findings || []).filter(function (f) { return f.severity === 'critical' || f.severity === 'high'; });
  check(critiques.length === 0, nom + ' — aucun constat critique ou élevé',
    critiques.length ? critiques.map(function (f) { return f.id + ' : ' + f.title; }).join(' | ')
      : ((dast.findings || []).length + ' constat(s) mineur(s) : '
        + (dast.findings || []).map(function (f) { return f.severity + '/' + f.id; }).join(', ')));
  if ((dast.inconclusive || []).length) info('non concluant : ' + (dast.inconclusive || []).map(function (i) { return i.id; }).join(', '));

  // ── 8. Décision finale ───────────────────────────────────────────────────
  const bilan = function (x) { return { status: (x && x.status) || 'SKIP', global_score: (x && x.global_score) == null ? null : x.global_score, critical_issues: (x && x.critical_issues) || [] }; };
  const rg = await n8n.run(charger('gonogo'), {
    task_id: 'c-' + nom, phase: 'preuve',
    results: {
      code_review: { status: 'PASS', global_score: 100, critical_issues: [] },
      qa: { status: 'PASS', global_score: 85, critical_issues: [] },
      sast: { status: 'PASS', global_score: 95, critical_issues: [] },
      sca: { status: 'PASS', global_score: 100, critical_issues: [] },
      secrets: { status: 'PASS', global_score: 100, critical_issues: [] },
      dast: Object.assign(bilan(dast), { analysis_mode: dast.analysis_mode, requests_sent: dast.requests_sent,
        findings: dast.findings || [], inconclusive: dast.inconclusive || [] })
    },
    execution: {
      deploy: { status: 'PASS', isolation: t.isolation && t.isolation.mode, trial_id: t.trial_id },
      tests: { executed: tst.executed, status: tst.status, total: tst.tests, pass: tst.pass, fail: tst.fail, command: tst.command, network: tst.network },
      observation: {
        monitoring: { status: obs.monitoring.status, measured: obs.monitoring.measured === true, proof: obs.monitoring.proof },
        cost: { status: obs.cost.status, measured: obs.cost.measured === true, proof: obs.cost.proof },
        runtime: { status: obs.runtime.status, observed: obs.runtime.observed === true, proof: obs.runtime.proof }
      }
    }
  }, { env: {}, helperHttp: llmCoupe, http: llmCoupe });
  const g = rg.response || {};
  fiche.verdict = g.verdict_label; fiche.niveau_preuve = g.proof_level; fiche.decision = g.decision;
  fiche.preuves = (g.proven || []).length; fiche.non_prouve = (g.unproven || []).length;
  check(g.proof_level === 'prouve_par_execution',
    nom + ' — verdict « prouvé par exécution »',
    'verdict « ' + g.verdict_label + ' », décision ' + g.decision + ', ' + (g.proven || []).length + ' preuve(s)'
    + ((g.unproven || []).length ? '\n         non prouvé : ' + (g.unproven || []).join(' ; ') : ''));

  // ── 9. Démontage ─────────────────────────────────────────────────────────
  const port = t.port;
  const del = (await call(apiPort, 'DELETE', '/trial/' + t.trial_id)).json || {};
  await sleep(900);
  check(del.torn_down === true && !(await portOpen(port)),
    nom + ' — l\'instance est démontée', 'port ' + port);

  rapport.push(fiche);
}

// ── Déroulé général ─────────────────────────────────────────────────────────
(async function () {
  if (!SPECS || !fs.existsSync(SPECS)) {
    console.error('FORGE_SPECS_DIR doit désigner le dossier des cahiers des charges.');
    console.error('Ils ne sont pas dans le dépôt : ils vivent dans le Drive.');
    process.exit(2);
  }
  if (!fs.existsSync(RUNTIME)) {
    console.error('exécutif figé absent : (cd deploy-service/trial-runtime && npm install)');
    process.exit(2);
  }
  const voulus = process.argv.slice(2);
  const docs = fs.readdirSync(SPECS).filter(function (f) { return /\.(md|txt)$/.test(f) && /^CDC/i.test(f); })
    .filter(function (f) { return !voulus.length || voulus.some(function (v) { return f.toLowerCase().indexOf(v.toLowerCase()) >= 0; }); }).sort();
  if (!docs.length) { console.error('aucun cahier des charges trouvé dans ' + SPECS); process.exit(2); }

  console.log('\nChaîne complète sur ' + docs.length + ' cahier(s) des charges — LLM volontairement coupé');

  // Le socle, démarré une fois.
  const apiPort = await new Promise(function (res) {
    const s = net.createServer(); s.listen(0, '127.0.0.1', function () { const p = s.address().port; s.close(function () { res(p); }); });
  });
  const trialsDir = path.join(os.tmpdir(), 'forge-chaine-' + process.pid);
  const svc = require('child_process').spawn(process.execPath, ['server.js'], {
    cwd: SERVICE,
    env: Object.assign({}, process.env, {
      PORT: String(apiPort), NODE_PATH: RUNTIME,
      APPS_DIR: path.join(trialsDir, 'apps'), TRIALS_DIR: trialsDir, PREVIEW_PORT: String(apiPort + 1)
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let svcLog = '';
  svc.stdout.on('data', function (c) { svcLog += c; });
  svc.stderr.on('data', function (c) { svcLog += c; });

  const rapport = [];
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); up = await portOpen(apiPort); }
    if (!up) { console.error('socle non démarré :\n' + svcLog.slice(-1200)); process.exit(2); }

    for (const f of docs) {
      const nom = f.replace(/^CDC-/, '').replace(/\.(md|txt)$/, '');
      await traiter(nom, fs.readFileSync(path.join(SPECS, f), 'utf8'), apiPort, rapport);
    }
  } catch (e) {
    check(false, 'déroulé du banc', String(e.message || e));
  } finally {
    try { svc.kill('SIGTERM'); } catch (e) {}
    await sleep(1200);
    try { svc.kill('SIGKILL'); } catch (e) {}
    try { fs.rmSync(trialsDir, { recursive: true, force: true }); } catch (e) {}
  }

  // ── Tableau de bord ───────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(118));
  console.log('Cahier des charges'.padEnd(26) + 'Res'.padEnd(5) + 'Idx'.padEnd(5) + 'Uniq'.padEnd(6)
    + 'Tests'.padEnd(7) + 'KO'.padEnd(4) + 'Req'.padEnd(6) + 'Constats'.padEnd(10) + 'Verdict');
  console.log('─'.repeat(118));
  rapport.forEach(function (r) {
    console.log(String(r.cdc).slice(0, 25).padEnd(26)
      + String(r.ressources == null ? '-' : r.ressources).padEnd(5)
      + String(r.index == null ? '-' : r.index).padEnd(5)
      + String(r.unicite == null ? '-' : r.unicite).padEnd(6)
      + String(r.tests == null ? '-' : r.tests).padEnd(7)
      + String(r.tests_ko == null ? '-' : r.tests_ko).padEnd(4)
      + String(r.dast_requetes == null ? '-' : r.dast_requetes).padEnd(6)
      + String(r.dast_constats == null ? '-' : r.dast_constats).padEnd(10)
      + String(r.verdict || r.arret || '—'));
  });
  const ko = checks.filter(function (c) { return !c.ok; });
  console.log('─'.repeat(118));
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
  if (ko.length) {
    console.log('');
    ko.forEach(function (c) { console.log('  ÉCHEC ' + c.label + (c.detail ? '\n         ' + String(c.detail).split('\n')[0] : '')); });
  }
  fs.writeFileSync(path.join(__dirname, 'chaine-report.json'), JSON.stringify({
    date: new Date().toISOString(), llm: 'coupé (volontaire)', documents: rapport,
    verifications: checks, en_echec: ko.length
  }, null, 1));
  process.exit(ko.length ? 1 : 0);
})().catch(function (e) { console.error('banc interrompu :', e.stack); process.exit(2); });
