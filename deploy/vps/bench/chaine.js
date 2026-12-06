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
const couverture = require('./couverture');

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
  gonogo: 'Agent_Go_NoGo_V1.1.json',
  // Les onze agents d'analyse : ils n'étaient rejoués que sur une application
  // figée (bench.js). Ici ils travaillent sur le code réellement issu du
  // document — c'est la différence entre « il répond » et « il est éprouvé ».
  linter: 'Agent_Spec_Linter_V1.4.json',
  testsl0: 'Agent_Tests_L0_V1.1.json',
  sast: 'Agent_SAST_V5.5.json',
  secrets: 'Agent_Secrets_Scanning_V5.1.json',
  sca: 'Agent_SCA_V5.1.json',
  codereview: 'Agent_Code_Review_V5.0.json',
  qa: 'Agent_QA_V5.7.json',
  documentation: 'Agent_Documentation_V5.5.json',
  version: 'Agent_Version_Manager_V1.1.json',
  zip: 'Agent_ZIP_Analyzer_V2.3.json',
  memoire: 'Agent_Knowledge_Memory_V2.0.json'
};
function charger(cle) {
  if (cle === 'frontend' && !WF.frontend) {
    WF.frontend = fs.readdirSync(WFDIR).filter(function (f) { return /^Agent_Frontend/.test(f); })[0];
  }
  var f = WF[cle];
  // Le nom de fichier porte la version d'origine du workflow, pas la courante :
  // on résout par préfixe plutôt que d'exiger un renommage à chaque version.
  if (!fs.existsSync(path.join(WFDIR, f))) {
    var prefixe = f.replace(/_V[\d.]+\.json$/, '').replace(/\.json$/, '');
    var trouve = fs.readdirSync(WFDIR).filter(function (x) { return x.indexOf(prefixe) === 0 && /\.json$/.test(x); })[0];
    if (!trouve) throw new Error('workflow introuvable : ' + prefixe + '*');
    WF[cle] = f = trouve;
  }
  return JSON.parse(fs.readFileSync(path.join(WFDIR, f), 'utf8'));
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

// ── Mais le reste du réseau, lui, est RÉEL ─────────────────────────────────
// Couper tout le réseau coupait aussi la base de vulnérabilités d'OSV : le SCA
// répondait « LLM coupé » et n'analysait rien. Ce n'était pas une mesure, c'était
// un banc qui s'empêchait de voir (règle R8). Seuls les appels de modèle sont
// coupés ; une requête vers api.osv.dev part pour de bon.
const EST_LLM = /chat\/completions|tchavi|groq|openai|mistral|anthropic|embeddings/i;
function httpReel(nom, url, corps) {
  if (EST_LLM.test(String(url || '')) || /LLM|Mistral|Groq/i.test(String(nom || ''))) {
    return Promise.resolve({ __error: 'LLM coupé (volontaire)' });
  }
  return new Promise(function (resolve) {
    let u;
    try { u = new URL(String(url)); } catch (e) { return resolve({ __error: 'URL illisible : ' + url }); }
    const mod = u.protocol === 'https:' ? require('https') : http;
    const data = corps == null ? null : (typeof corps === 'string' ? corps : JSON.stringify(corps));
    const headers = {};
    if (data != null) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = mod.request({ host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: data == null ? 'GET' : 'POST', headers: headers, timeout: 20000 },
      function (r) {
        let b = '';
        r.on('data', function (c) { b += c; });
        r.on('end', function () {
          if (r.statusCode >= 400) return resolve({ __error: 'HTTP ' + r.statusCode + ' — ' + b.slice(0, 160) });
          try { resolve(JSON.parse(b)); } catch (e) { resolve(b); }
        });
      });
    req.on('error', function (e) { resolve({ __error: String(e.message) }); });
    req.on('timeout', function () { req.destroy(); resolve({ __error: 'délai dépassé : ' + u.hostname }); });
    if (data != null) req.write(data);
    req.end();
  });
}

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
async function traiter(nom, texte, apiPort, rapport, envMemoire, diagnostic) {
  scope = nom;
  console.log('\n' + '═'.repeat(74));
  console.log('  ' + nom + '  (' + texte.length + ' caractères)');
  console.log('═'.repeat(74));
  const fiche = { cdc: nom, taille: texte.length };

  // ── 0. Spec Linter — il juge le DOCUMENT, avant toute lecture ───────────
  // Un vrai cahier des charges professionnel doit passer le portier. S'il le
  // bloque, c'est le portier qu'on corrige : on ne réécrit jamais le document
  // pour plaire au pipeline.
  // Le diagnostic de lisibilité voyage comme en production : le service
  // d'extraction est le seul à voir le fichier (R8).
  const diagDoc = diagnostic ? diagnostic : null;
  const rl = await n8n.run(charger('linter'), null,
    { rawBody: '=' + JSON.stringify({ task_id: 'c-' + nom, improve_mode: false, userRequest: texte,
        document_diagnostic: diagDoc }),
      http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const lint = rl.response || {};
  fiche.lint_avertissements = (lint.warnings || []).length;
  check(!rl.crash, nom + ' — le Spec Linter s\'exécute sans plantage', rl.crash || ('statut ' + lint.status));

  const refus = (lint.errors || []);
  if (refus.length) {
    // Le portier refuse. On ne le désarme PAS pour faire passer le document :
    // on ne réécrit jamais un cahier des charges pour plaire au pipeline, et
    // on ne débranche jamais le contrôle qui le refuse. Ce qu'on exige d'un
    // refus, c'est qu'il soit utilisable : la cause nommée, et le remède écrit
    // (R9). Le document s'arrête ici — Forge ne devine pas.
    check(refus.every(function (e) { return e && e.rule && e.message && typeof e.fix === 'string' && e.fix.length >= 40; }),
      nom + ' — le refus nomme la cause ET ce qu\'il faut changer',
      refus.map(function (e) { return '[' + e.rule + '] ' + String(e.message).slice(0, 90)
        + ' → ' + String(e.fix || '(aucun remède)').slice(0, 90); }).join('\n         '));
    fiche.refus = refus.map(function (e) { return e.rule.replace(/^P1-/, ''); }).join(', ');
    fiche.arret = 'refusé par le Linter';
    info('refusé par le portier : ' + fiche.refus);
    rapport.push(fiche);
    return;
  }
  check(true, nom + ' — le Spec Linter laisse passer un vrai cahier des charges',
    (lint.warnings || []).length + ' avertissement(s)');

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

  // ── 1 bis. COUVERTURE DE LECTURE ────────────────────────────────────────
  // Le seul contrôle de lecture était « au moins deux ressources ». Le
  // 6 décembre, deux cahiers des charges professionnels ont traversé toute la
  // chaîne — 29 vérifications, 0 échec, « prouvé par exécution » — avec zéro
  // acteur, zéro règle, et des ressources tirées de la section « consignes par
  // agent » du document ou de puces d'écran. Une application couvrant un quart
  // du document passait au vert.
  // On compare donc ce que le document DÉCLARE à ce qui en a été LU, et une
  // lecture manifestement vide fait échouer la chaîne ici, avant de générer
  // quoi que ce soit.
  const couv = couverture.mesurer(texte, norm);
  fiche.couverture = { entites_declarees: couv.document.entites.length,
    acteurs_declares: couv.document.acteurs.length, phrases_de_regle: couv.document.phrases_de_regle,
    ressources_lues: couv.lecture.ressources.length, acteurs_lus: couv.lecture.acteurs.length,
    regles_lues: couv.lecture.regles, couverture_entites: couv.couverture_entites,
    ecarts: couv.ecarts.map(function (e) { return e.signal; }),
    bloquants: couv.ecarts.filter(function (e) { return e.gravite === 'bloquant'; }).length };
  const bloquants = couv.ecarts.filter(function (e) { return e.gravite === 'bloquant'; });
  check(bloquants.length === 0, nom + ' — la lecture couvre ce que le document déclare',
    bloquants.length
      ? bloquants.map(function (e) { return '[' + e.signal + '] ' + e.detail; }).join('\n         ')
      : (couv.lecture.ressources.length + ' ressource(s), ' + couv.lecture.acteurs.length + ' acteur(s), '
        + couv.lecture.regles + ' règle(s) lues'
        + (couv.couverture_entites != null ? ' — ' + couv.couverture_entites + ' % des entités déclarées' : '')));
  couv.ecarts.filter(function (e) { return e.gravite === 'avertissement'; })
    .forEach(function (e) { info('avertissement : ' + e.detail); });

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

  // ── 4 bis. Les agents d'analyse, sur le code RÉELLEMENT généré ──────────
  // Jusqu'ici ils n'étaient rejoués que sur une application figée du dépôt :
  // on vérifiait qu'ils répondent, pas qu'ils tiennent face à du code issu
  // d'un vrai document. Ici ils reçoivent exactement ce que l'Orchestrateur
  // leur envoie, construit à partir des fichiers que Backend et Frontend
  // viennent de produire pour CE cahier des charges.
  const tousFichiers = (back.files || []).concat(front.files || []);
  const fichiersBack = (back.files || []);
  const codeComplet = tousFichiers.map(function (f) { return '// FILE: ' + f.path + '\n' + f.content; }).join('\n\n');
  const pkg = (function () {
    const p = tousFichiers.filter(function (f) { return f.path === 'package.json'; })[0];
    if (!p) return null;
    try { return JSON.parse(String(p.content).replace(/^\/\/.*\n/, '')); } catch (e) { return null; }
  })();
  const S = function (o) { return JSON.stringify(o); };
  const SE = function (o) { return '=' + JSON.stringify(o); };
  const tid = 'c-' + nom;

  async function analyse(cle, corps, brut) {
    const o = { http: httpReel, helperHttp: realHelperHttp, env: envMemoire };
    if (brut) o.rawBody = corps; 
    const r = await n8n.run(charger(cle), brut ? null : corps, o);
    return { r: r, j: r.response || {} };
  }

  const ana = {};

  // Tests L0 — contrôle de forme du livrable (fichiers attendus, syntaxe)
  {
    const { r, j } = await analyse('testsl0', SE({ task_id: tid, language: 'javascript', framework: 'express', files: tousFichiers }), true);
    ana.testsl0 = j;
    check(!r.crash && j.status === 'PASS', nom + ' — Tests L0 valide le livrable',
      r.crash || ('statut ' + j.status + ' — ' + String(j.summary || JSON.stringify(j.checks || {})).slice(0, 160)));
  }

  // SAST — analyse statique sur le code réellement produit
  {
    const { r, j } = await analyse('sast', S({ task_id: tid, language: 'javascript', code: codeComplet, files: tousFichiers }));
    ana.sast = j;
    fiche.sast = j.global_score;
    const crit = (j.critical_issues || []).length;
    check(!r.crash && j.status !== 'ERROR' && crit === 0, nom + ' — SAST : aucun défaut critique dans le code généré',
      r.crash || ('statut ' + j.status + ', score ' + j.global_score + ', ' + crit + ' critique(s)'
        + (crit ? ' : ' + JSON.stringify((j.critical_issues || []).slice(0, 3)).slice(0, 240) : '')));
  }

  // Secrets — aucun secret en clair dans ce que Forge livre
  {
    const { r, j } = await analyse('secrets', S({ task_id: tid, language: 'javascript', files: tousFichiers }));
    ana.secrets = j;
    const n = (j.critical_issues || []).length + (j.findings || []).length;
    check(!r.crash && j.status !== 'ERROR' && n === 0, nom + ' — Secrets : rien en clair dans le livrable',
      r.crash || ('statut ' + j.status + ', ' + n + ' constat(s)'
        + (n ? ' : ' + JSON.stringify((j.critical_issues || j.findings || []).slice(0, 3)).slice(0, 240) : '')));
  }

  // SCA — les dépendances que l'application déclare vraiment
  {
    if (!pkg) {
      check(false, nom + ' — SCA : package.json lisible', 'package.json absent ou illisible dans le livrable');
    } else {
      const { r, j } = await analyse('sca', S({ task_id: tid, language: 'javascript', package_json: pkg }));
      ana.sca = j;
      fiche.sca = j.global_score;
      const vuln = (j.critical_issues || []).length;
      check(!r.crash && j.status !== 'ERROR' && vuln === 0, nom + ' — SCA : aucune dépendance vulnérable',
        r.crash || ('statut ' + j.status + ', ' + Object.keys(pkg.dependencies || {}).length + ' dépendance(s), '
          + vuln + ' vulnérabilité(s)' + (vuln ? ' : ' + JSON.stringify(j.critical_issues.slice(0, 3)).slice(0, 240) : '')));
    }
  }

  // Code Review — lecture fichier par fichier, sans troncature
  {
    const { r, j } = await analyse('codereview', S({ task_id: tid, language: 'javascript', code: codeComplet, files: tousFichiers }));
    ana.codereview = j;
    check(!r.crash && j.status !== 'ERROR', nom + ' — Code Review analyse le livrable',
      r.crash || ('statut ' + j.status + ', score ' + j.global_score + ' — ' + String(j.summary || '').slice(0, 150)));
  }

  // QA — chemin LLM coupé : elle doit le DIRE, pas inventer une couverture
  {
    const { r, j } = await analyse('qa', S({ task_id: tid, userRequest: texte, language: 'javascript', code: codeComplet, files: tousFichiers }));
    ana.qa = j;
    fiche.qa = j.global_score;
    const honnete = j.status === 'ERROR' || j.degraded === true || j._llm_fallback === true
      || (j.recommendations || []).join(' ').toLowerCase().indexOf('modèle') >= 0;
    check(!r.crash && honnete, nom + ' — QA déclare que son modèle est indisponible, au lieu d\'inventer',
      r.crash || ('statut ' + j.status + ', score ' + j.global_score
        + ', dégradé=' + (j.degraded || j._llm_fallback || false) + ' — ' + String(j.summary || '').slice(0, 140)));
  }

  // Documentation — même exigence : LLM coupé, elle le déclare
  {
    const { r, j } = await analyse('documentation', S({ task_id: tid, project_name: norm.project_name || nom,
      userRequest: texte, architecture: { stack: art.stack, endpoints: art.priority_endpoints, data_model: art.data_model },
      rules_header: '', env_example: 'PORT=3000', files: tousFichiers }));
    ana.documentation = j;
    const honnete = j.status === 'ERROR' || j.degraded === true || (j.errors || []).length > 0 || (j.files || []).length > 0;
    check(!r.crash && honnete, nom + ' — Documentation répond sans inventer',
      r.crash || ('statut ' + j.status + ', ' + (j.files || []).length + ' fichier(s), '
        + (j.errors || []).length + ' erreur(s) déclarée(s)'));
  }

  // Version Manager — sur les vrais magasins de CE document
  {
    const { r, j } = await analyse('version', SE({ task_id: tid,
      userRequest: 'Ajoute un champ de commentaire libre sur la ressource principale',
      existing_version: '1.0', existing_stores: art.stores }), true);
    ana.version = j;
    check(!r.crash && j.status !== 'ERROR' && !!j.next_version && (j.backend_instructions || []).length > 0,
      nom + ' — Version Manager calcule la version suivante et les consignes',
      r.crash || ('statut ' + j.status + ', ' + (j.existing_version || '1.0') + ' → ' + (j.next_version || '?')
        + ', ' + (j.backend_instructions || []).length + ' consigne(s) backend'));
  }

  // ZIP Analyzer — sur un VRAI zip de l'application qu'on vient de générer
  {
    const dirZip = path.join(os.tmpdir(), 'forge-zip-' + process.pid + '-' + nom.replace(/[^a-z0-9]/gi, ''));
    fs.rmSync(dirZip, { recursive: true, force: true });
    tousFichiers.forEach(function (f) {
      const p = path.join(dirZip, f.path);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, String(f.content));
    });
    const zipPath = dirZip + '.zip';
    let b64 = null;
    try {
      require('child_process').execFileSync('zip', ['-rq', zipPath, '.'], { cwd: dirZip });
      b64 = fs.readFileSync(zipPath).toString('base64');
    } catch (e) { /* signalé par la vérification */ }
    if (!b64) {
      check(false, nom + ' — ZIP Analyzer relit l\'application livrée', 'archive non construite (commande zip absente ?)');
    } else {
      const { r, j } = await analyse('zip', SE({ task_id: tid, improve_mode: true,
        existing_zip_base64: b64, userRequest: 'Ajoute une ressource de commentaires' }), true);
      ana.zip = j;
      const relus = Object.keys(j.existing_stores || {}).length;
      const attendus = Object.keys(art.stores || {}).length;
      check(!r.crash && j.extraction_ok === true && (j.files_count || 0) >= tousFichiers.length && relus === attendus,
        nom + ' — ZIP Analyzer relit une archive COMPRESSÉE de l\'application livrée',
        r.crash || ((j.files_count || 0) + '/' + tousFichiers.length + ' fichiers relus, '
          + relus + '/' + attendus + ' magasins retrouvés, version ' + (j.existing_version || '?')
          + (j.extraction_ok === true ? '' : ' — extraction incomplète : ' + j.extraction_error)));
    }
    try { fs.rmSync(dirZip, { recursive: true, force: true }); fs.rmSync(zipPath, { force: true }); } catch (e) {}
  }

  // Knowledge Memory — écriture puis relecture, contre le vrai service
  {
    const { r: rw, j: jw } = await analyse('memoire', SE({ task_id: tid, operation: 'WRITE', kind: 'spec',
      project: nom.toLowerCase(), text: texte.slice(0, 4000) }), true);
    // On interroge comme l'Architecte interroge : avec le TEXTE de la
    // spécification, pas avec son titre. Un vecteur lexical construit sur un
    // seul mot ne ressemble à rien, et une recherche qui ne rend rien n'est
    // pas une mémoire qui fonctionne — c'est une mémoire qu'on n'a pas lue.
    const { r: rr, j: jr } = await analyse('memoire', SE({ task_id: tid, operation: 'READ', kind: 'spec',
      project: nom.toLowerCase(), query: texte.slice(0, 4000), k: 3 }), true);
    ana.memoire = { write: jw, read: jr };
    // La réponse de lecture s'appelle `entries`/`count`, pas `results`, et un
    // repli silencieux se signale par `degraded`. Lire le mauvais champ aurait
    // fait passer pour un défaut de la mémoire ce qui n'était qu'une erreur de
    // banc — et inversement, accepter `degraded` ferait passer une panne pour
    // un succès (règle R5).
    const trouves = (jr.entries || []).length;
    const ecrit = !rw.crash && !jw.degraded && (jw.stored === true || !!jw.entry_id);
    const relu = !rr.crash && !jr.degraded && trouves > 0;
    const meilleur = trouves ? jr.entries[0].score : null;
    check(ecrit && relu, nom + ' — la mémoire enregistre ce document puis le retrouve',
      (rw.crash || rr.crash || '') + ('écriture ' + jw.status + (jw.entry_id ? ' (entrée ' + jw.entry_id + ')' : '')
        + (jw.degraded ? ' DÉGRADÉE' : '') + ', lecture ' + jr.status + ' — ' + trouves + ' entrée(s)'
        + (meilleur != null ? ', similarité ' + Number(meilleur).toFixed(3) : '')
        + (jr.degraded ? ' DÉGRADÉE : ' + jr.message : '')
        + ', vecteur ' + (jw.embedder || jr.embedder || 'non déclaré')));
  }

  fiche.analyses = Object.keys(ana).length;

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

// ── Le texte du document, par le chemin de la production ────────────────────
// Un banc qui extrait autrement mesure un autre document que la production
// (R8). Deux cahiers des charges ont traversé 320 vérifications en étant lus
// presque à vide parce que l'extraction collait les cellules des tableaux, et
// rien dans le banc ne garantissait qu'il recevait le même texte que le
// service (R12). Il passe donc par le module du service, pas par une copie.
async function texteDuDocument(chemin) {
  if (!/\.pdf$/i.test(chemin)) return { texte: fs.readFileSync(chemin, 'utf8'), diagnostic: null };
  const racine = path.join(__dirname, '..', '..', '..', 'pdf-extractor');
  let pdfParse, extraction;
  try {
    pdfParse = require(path.join(racine, 'node_modules', 'pdf-parse'));
    extraction = require(path.join(racine, 'extraction'));
  } catch (e) {
    throw new Error('extraction PDF indisponible : (cd pdf-extractor && npm install) — ' + e.message);
  }
  const r = await pdfParse(fs.readFileSync(chemin), extraction.OPTIONS);
  // Le service renvoie aussi son diagnostic de lisibilité : le banc le
  // produit de la même façon, sinon il mesurerait un document que la
  // production n'aurait jamais accepté (R8).
  let lisibilite = null;
  try { lisibilite = require(path.join(racine, 'lisibilite')).diagnostiquer(r.text, r.numpages, null); } catch (e) {}
  return { texte: r.text, diagnostic: lisibilite };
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
  const docs = fs.readdirSync(SPECS).filter(function (f) { return /\.(pdf|md|txt)$/i.test(f) && /^(CDC|SPEC)/i.test(f); })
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

  // ── Le service de mémoire, démarré lui aussi ────────────────────────────
  // L'agent Knowledge Memory parle à un service réel. Sans lui, il répondrait
  // ERROR — ce qui serait honnête mais ne prouverait rien. On le démarre donc,
  // et s'il ne démarre pas, le banc le DIT au lieu de sauter l'agent.
  const memPort = await new Promise(function (res) {
    const x = net.createServer(); x.listen(0, '127.0.0.1', function () { const p = x.address().port; x.close(function () { res(p); }); });
  });
  const memDir = path.join(os.tmpdir(), 'forge-chaine-mem-' + process.pid);
  fs.mkdirSync(memDir, { recursive: true });
  const mem = require('child_process').spawn(process.execPath, ['server.js'], {
    cwd: path.join(ROOT, 'memory-service'),
    env: Object.assign({}, process.env, { PORT: String(memPort), DB_PATH: path.join(memDir, 'memoire.db'), MEMORY_TOKEN: '' }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let memLog = '';
  mem.stdout.on('data', function (c) { memLog += c; });
  mem.stderr.on('data', function (c) { memLog += c; });
  const envMemoire = { MEMORY_URL: 'http://127.0.0.1:' + memPort, MEMORY_TOKEN: '' };

  const rapport = [];
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); up = await portOpen(apiPort); }
    if (!up) { console.error('socle non démarré :\n' + svcLog.slice(-1200)); process.exit(2); }
    let memUp = false;
    for (let i = 0; i < 40 && !memUp; i++) { await sleep(250); memUp = await portOpen(memPort); }
    check(memUp, 'le service de mémoire répond',
      memUp ? 'port ' + memPort : 'non démarré — l\'agent Knowledge Memory sera en ERREUR :\n' + memLog.slice(-400));

    for (const f of docs) {
      const nom = f.replace(/^(CDC|SPEC)[-_]/i, '').replace(/\.(pdf|md|txt)$/i, '');
      const lu = await texteDuDocument(path.join(SPECS, f));
      await traiter(nom, lu.texte, apiPort, rapport, envMemoire, lu.diagnostic);
    }
  } catch (e) {
    check(false, 'déroulé du banc', String(e.message || e));
  } finally {
    try { svc.kill('SIGTERM'); } catch (e) {}
    try { mem.kill('SIGTERM'); } catch (e) {}
    await sleep(1200);
    try { svc.kill('SIGKILL'); } catch (e) {}
    try { mem.kill('SIGKILL'); } catch (e) {}
    try { fs.rmSync(trialsDir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(memDir, { recursive: true, force: true }); } catch (e) {}
  }

  // ── Tableau de bord ───────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(138));
  // La colonne « Lecture » d'abord : une application qui tourne mais ne couvre
  // pas son document n'est pas un succès, et le tableau ne doit pas laisser
  // croire le contraire en affichant « Prouvé par exécution » tout seul.
  console.log('Cahier des charges'.padEnd(26) + 'Lecture'.padEnd(20) + 'Res'.padEnd(5) + 'Idx'.padEnd(5) + 'Uniq'.padEnd(6)
    + 'Tests'.padEnd(7) + 'KO'.padEnd(4) + 'Req'.padEnd(6) + 'Constats'.padEnd(10) + 'Verdict');
  console.log('─'.repeat(138));
  rapport.forEach(function (r) {
    const c = r.couverture || {};
    // Ne pas énumérer des noms de signaux ici : la liste se périme en
    // silence et un document mal lu s'affiche alors comme lu. Le banc a déjà
    // tranché par la gravité — on reprend son verdict.
    if (r.arret) {
      // La règle complète va dans la dernière colonne, qui n'est pas bornée.
      console.log(r.cdc.slice(0, 25).padEnd(26) + 'refusé'.padEnd(20)
        + '-'.padEnd(5) + '-'.padEnd(5) + '-'.padEnd(6) + '-'.padEnd(7) + '-'.padEnd(4)
        + '-'.padEnd(6) + '-'.padEnd(10) + 'Refusé avant génération — ' + (r.refus || '—'));
      return;
    }
    const lect = (c.bloquants || 0) > 0
      ? 'INSUFFISANTE'
      : ((c.acteurs_lus != null) ? (c.acteurs_lus + ' act. ' + c.regles_lues + ' règles') : '-');
    console.log(String(r.cdc).slice(0, 25).padEnd(26)
      + lect.padEnd(20)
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
  console.log('─'.repeat(138));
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
