// ════════════════════════════════════════════════════════════════════════════
// Banc de l'Orchestrateur — le dernier maillon qui n'était pas prouvé
// ----------------------------------------------------------------------------
// Chaque agent était éprouvé seul ; leur ENCHAÎNEMENT ne l'était pas. C'était
// le trou de couverture le plus coûteux du projet, puisqu'il porte sur le seul
// assemblage qu'un jury verra fonctionner.
//
// Ce banc exécute le workflow complet (99 nœuds) avec des agents simulés, et
// vérifie ce qu'un mensonge de câblage casserait :
//
//   · aucun plantage, et une réponse est TOUJOURS renvoyée au webhook ;
//   · chaque agent est appelé UNE fois (ni zéro, ni sept) ;
//   · aucun Merge ne reste affamé — dans n8n le workflow resterait bloqué là,
//     et l'appelant n'aurait jamais de réponse ;
//   · la barrière de sûreté tient : un secret en clair ou une décision STOP
//     empêche le déploiement d'épreuve ;
//   · l'instance d'épreuve est transmise aux agents dynamiques, et démontée.
//
//   node deploy/vps/bench/orchestrateur.js            # tous les scénarios
//   node deploy/vps/bench/orchestrateur.js nominal    # une sélection
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');
const n8n = require('./n8nrun');

const WF = path.join(__dirname, '..', 'workflows', 'Orchestrateur.json');

const checks = [];
const gaps = [];
let scope = '';
function check(ok, label, detail) {
  checks.push({ ok: !!ok, scenario: scope, label: label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
// Un défaut connu, pas encore corrigé, et dont on refuse qu'il s'oublie. Il est
// mesuré et affiché à chaque passage, mais il ne rend pas le banc rouge en
// permanence — sinon le filet de non-régression perdrait son sens.
function gap(ok, label, detail, lot) {
  gaps.push({ tenu: !!ok, scenario: scope, label: label, detail: detail || '', lot: lot || null });
  console.log((ok ? '  (résolu) ' : '  CONSTAT CONNU ') + label
    + (lot ? ' [' + lot + ']' : '') + (detail ? '\n         → ' + detail : ''));
}

// ── Réponses des agents simulés ─────────────────────────────────────────────
// Chaque agent rend la forme que l'Orchestrateur lit réellement. Un champ qui
// manque ici ferait dérailler le câblage — c'est précisément ce qu'on teste.
function agentReply(node, over) {
  const base = {
    success: true, status: 'PASS', global_score: 100, approved_for_pipeline: true,
    agent: node, _version: 'banc'
  };
  const byNode = {
    'Agent Spec Linter': { linter_status: 'PASS' },
    'Agent Spec Normalizer': {
      normalized: true,
      resources: [{ name: 'dossier', fields: { titre: 'string' } }],
      data_model: { resources: [{ name: 'dossier', fields: { titre: 'string' } }] },
      business_rules: [], actors: []
    },
    'Agent Architect': {
      _deterministic_architect: true,
      architecture: { stores: [{ name: 'dossiers', fields: { titre: 'string' } }] },
      stores: [{ name: 'dossiers', fields: { titre: 'string' } }],
      // Ses livrables étaient produits puis jetés : on vérifie qu'ils arrivent.
      files: [
        { path: 'architecture.md', content: '# Architecture\n\nDécisions motivées.' },
        { path: 'openapi.json', content: '{"openapi":"3.1.0"}' }
      ]
    },
    'Agent Backend': { files: [{ path: 'server.js', content: '// serveur simulé' }] },
    'Agent Frontend': { files: [{ path: 'frontend/index.html', content: '<!doctype html>' }] },
    'Agent Tests L0': { tests_l0_status: 'PASS' },
    'Agent Code Review': {}, 'Agent QA': {}, 'Agent SAST': {}, 'Agent SCA': {}, 'Agent Secrets': {},
    'Agent Go/No-Go': { decision: 'CONTINUE', gonogo_decision: 'CONTINUE', risk_score: 5, reliable: true, phase: 'statique', verdict_label: 'Barrière de sûreté franchie' },
    // Le second appel rend un verdict de PHASE DE PREUVE : c'est lui qui porte
    // le niveau de preuve, et la réponse finale doit s'en servir.
    'Agent Go/No-Go — Preuve': {
      decision: 'CONTINUE', phase: 'preuve', proof_level: 'prouve_par_execution',
      verdict_label: 'Prouvé par exécution', risk_score: 5, reliable: true,
      proven: ['14/14 tests de l\'application exécutés et réussis', '48 requêtes réelles contre l\'instance'],
      unproven: []
    },
    'Agent DevOps/Deploy': {
      proof: 'exécution réelle',
      trial: { trial_id: 'banc-001', base_url: 'http://127.0.0.1:4321', socle_url: 'http://127.0.0.1:4001', status: 'ready', isolation: { mode: 'conteneur' } },
      tests: { executed: true, status: 'PASS', total: 14, pass: 14, fail: 0 }
    },
    'Agent Monitoring': { monitoring_status: 'HEALTHY', measured: true },
    'Agent Cost & Performance': { action: 'OK', measured: true },
    'Agent Runtime Feedback': { runtime_status: 'PASS', observed: true },
    'Agent DAST': { analysis_mode: 'dynamique', requests_sent: 48, findings: [] },
    'Agent Documentation': { files: [{ path: 'README.md', content: '# Projet' }] },
    'Agent Knowledge/Memory': {},
    'Agent ZIP Analyzer': {}, 'Agent Version Manager': {}
  };
  return Object.assign({}, base, byNode[node] || {}, over || {});
}

// ── Scénarios ───────────────────────────────────────────────────────────────
const SCENARIOS = {
  nominal: {
    titre: 'tout se passe bien',
    over: {},
    attendus: ['Agent Spec Linter', 'Agent Spec Normalizer', 'Agent Architect', 'Agent Backend',
      'Agent Frontend', 'Agent Tests L0', 'Agent Code Review', 'Agent QA', 'Agent SAST',
      'Agent SCA', 'Agent Secrets', 'Agent Go/No-Go', 'Agent DevOps/Deploy',
      'Agent Monitoring', 'Agent Cost & Performance', 'Agent Runtime Feedback', 'Agent DAST',
      'Agent Go/No-Go — Preuve', 'Agent Documentation', 'Agent Knowledge/Memory'],
    reponse: function (r) {
      return r && r.success === true && r.decision === 'CONTINUE'
        && r.proof_level === 'prouve_par_execution' && (r.unproven || []).length === 0;
    },
    attenduTexte: 'succès, décision CONTINUE, verdict « prouvé par exécution »'
  },
  'linter-bloque': {
    titre: 'spécification inexploitable : rien ne doit être généré',
    over: { 'Agent Spec Linter': { linter_status: 'FAIL', status: 'FAIL' } },
    interdits: ['Agent Backend', 'Agent Frontend', 'Agent DevOps/Deploy', 'Agent DAST'],
    reponse: function (r) { return r && r.success === false; },
    attenduTexte: 'réponse d\'échec, aucune génération'
  },
  'tests-l0-bloque': {
    titre: 'code non déployable : les contrôles coûteux ne doivent pas tourner',
    over: { 'Agent Tests L0': { tests_l0_status: 'FAIL', status: 'FAIL' } },
    interdits: ['Agent DevOps/Deploy', 'Agent DAST', 'Agent Monitoring'],
    reponse: function (r) { return !!r; },
    attenduTexte: 'une réponse est renvoyée'
  },
  'gonogo-stop': {
    titre: 'barrière de sûreté : une décision STOP interdit le déploiement d\'épreuve',
    over: {
      'Agent Secrets': { status: 'FAIL', critical_issues: [{ severity: 'critical', description: 'clé en clair' }] },
      'Agent Go/No-Go': { decision: 'STOP', gonogo_decision: 'STOP', risk_score: 95, reliable: true }
    },
    interdits: ['Agent DevOps/Deploy', 'Agent DAST', 'Agent Monitoring', 'Agent Cost & Performance',
      'Agent Runtime Feedback', 'Agent Go/No-Go — Preuve'],
    reponse: function (r) { return !!r && r.success !== true; },
    attenduTexte: 'réponse d\'arrêt, aucun déploiement d\'épreuve'
  },
  'socle-indisponible': {
    titre: 'socle d\'épreuve injoignable : dégradation honnête, pas de faux succès',
    over: {
      'Agent DevOps/Deploy': { status: 'ERROR', success: false, global_score: 0, approved_for_pipeline: false, trial: null, tests: null, proof: 'aucune' },
      'Agent DAST': { status: 'ERROR', global_score: null, approved_for_pipeline: false, analysis_mode: 'dynamique', requests_sent: 0 },
      'Agent Monitoring': { status: 'ERROR', monitoring_status: 'ERROR', measured: false, global_score: null },
      'Agent Cost & Performance': { status: 'ERROR', action: 'ERROR', measured: false, global_score: null },
      'Agent Runtime Feedback': { status: 'ERROR', runtime_status: 'ERROR', observed: false, global_score: null },
      'Agent Go/No-Go — Preuve': {
        decision: 'CONTINUE', phase: 'preuve', proof_level: 'controle_par_analyse',
        verdict_label: 'Contrôlé par analyse', risk_score: 60, reliable: false,
        proven: [],
        unproven: ['déploiement d\'épreuve : aucune instance', 'tests de l\'application non exécutés',
          'analyse dynamique non conduite', 'supervision : non mesurée']
      }
    },
    reponse: function (r) {
      return !!r && r.proof_level === 'controle_par_analyse' && (r.unproven || []).length > 0;
    },
    attenduTexte: 'verdict « contrôlé par analyse », et ce qui n\'est pas prouvé est listé'
  }
};

// ── Exécution d'un scénario ─────────────────────────────────────────────────
async function jouer(nom) {
  const sc = SCENARIOS[nom];
  scope = nom;
  console.log('\n── ' + nom + ' : ' + sc.titre + ' ' + '─'.repeat(Math.max(0, 40 - nom.length)));

  const wf = JSON.parse(fs.readFileSync(WF, 'utf8'));
  const appels = [];
  const corps = {};
  const http = async function (node, url, body) {
    appels.push(node);
    corps[node] = body;
    return agentReply(node, sc.over[node]);
  };

  const r = await n8n.run(wf,
    // « Detect Input » lit `userRequest`, pas `user_request` : ce banc faisait
    // tourner les 102 nœuds avec une demande VIDE depuis le 4 décembre 2026,
    // et aucun contrôle ne pouvait le voir puisque tous les agents sont
    // simulés ici. Trouvé le 7 décembre en les remplaçant par les vrais
    // (bench/orchestrateur-reel.js). Le câblage qu'il mesure restait valide —
    // mais il le mesurait sur une entrée que l'Orchestrateur n'a jamais lue.
    { task_id: 'BANC-ORCH', userRequest: 'Application de gestion de dossiers.\n'
        + 'Entités : dossiers, membres, pieces.\n'
        + '- dossiers : reference, objet, statut\n- membres : nom, telephone\n- pieces : dossier, libelle\n'
        + 'Règles : un dossier sans objet est refusé.',
      project_name: 'BancOrchestrateur', environment: 'staging' },
    { http: http, helperHttp: async function () { return {}; }, env: { TRIAL_URL: 'http://127.0.0.1:4001', PUBLIC_APP_URL: 'http://127.0.0.1:4099' } });

  check(!r.crash, nom + ' : le pipeline s\'exécute sans plantage', r.crash || '');

  // Une réponse est TOUJOURS due : un webhook muet est le pire des défauts.
  check(r.response != null, nom + ' : une réponse est renvoyée au webhook',
    r.response == null ? 'aucune réponse — l\'appelant resterait sans retour' : '');

  // Un Merge affamé bloquerait le workflow dans n8n.
  check(!(r.mergeWarnings || []).length, nom + ' : aucun Merge laissé sans toutes ses entrées',
    (r.mergeWarnings || []).join(' ; '));

  // Chaque agent attendu, une fois et une seule.
  if (sc.attendus) {
    const manquants = sc.attendus.filter(function (a) { return appels.indexOf(a) < 0; });
    const doubles = sc.attendus.filter(function (a) { return appels.filter(function (x) { return x === a; }).length > 1; });
    check(!manquants.length, nom + ' : tous les agents attendus sont appelés',
      manquants.length ? 'jamais appelé(s) : ' + manquants.join(', ') : appels.length + ' appels');
    check(!doubles.length, nom + ' : aucun agent appelé plusieurs fois',
      doubles.map(function (a) { return a + ' ×' + appels.filter(function (x) { return x === a; }).length; }).join(', '));
  }

  // Les agents qui ne DOIVENT pas tourner.
  if (sc.interdits) {
    const fautifs = sc.interdits.filter(function (a) { return appels.indexOf(a) >= 0; });
    check(!fautifs.length, nom + ' : les agents qui ne doivent pas tourner ne tournent pas',
      fautifs.length ? 'appelé(s) à tort : ' + fautifs.join(', ') : 'barrière respectée');
  }

  check(sc.reponse(r.response), nom + ' : la réponse est celle attendue (' + sc.attenduTexte + ')',
    JSON.stringify(r.response || null).slice(0, 220));

  // Dégradation honnête : quand les agents dynamiques sont en ERROR, le pipeline
  // ne doit pas se déclarer « réussi » sans nuance. C'était un constat connu du
  // 4 décembre, résolu par le lot D : le verdict porte désormais son niveau de
  // preuve, et la vérification est de plein droit.
  if (nom === 'socle-indisponible') {
    const rep = r.response || {};
    check(rep.proof_level === 'controle_par_analyse' && rep.success !== undefined,
      nom + ' : un socle indisponible donne « contrôlé par analyse », pas un succès nu',
      'niveau de preuve : ' + rep.proof_level + ', verdict « ' + rep.verdict_label + ' », '
      + (rep.unproven || []).length + ' élément(s) non prouvé(s)');
    check((rep.unproven || []).length > 0,
      nom + ' : ce qui n\'a pas pu être prouvé est énuméré dans la réponse',
      (rep.unproven || []).join(' ; '));
  }
  if (nom === 'nominal') {
    const rep = r.response || {};
    check(rep.proof_level === 'prouve_par_execution' && (rep.proven || []).length > 0,
      nom + ' : un parcours complet donne « prouvé par exécution », avec ses preuves',
      'niveau de preuve : ' + rep.proof_level + ' — ' + (rep.proven || []).join(' ; '));
  }

  return { appels: appels, corps: corps, run: r };
}

// ── Déroulé ─────────────────────────────────────────────────────────────────
(async function () {
  const voulus = process.argv.slice(2);
  const noms = Object.keys(SCENARIOS).filter(function (n) { return !voulus.length || voulus.indexOf(n) >= 0; });
  if (!noms.length) { console.error('scénario inconnu. Disponibles : ' + Object.keys(SCENARIOS).join(', ')); process.exit(2); }

  console.log('\nBanc de l\'Orchestrateur — ' + noms.length + ' scénario(s)');

  let nominal = null;
  for (const n of noms) {
    const res = await jouer(n);
    if (n === 'nominal') nominal = res;
  }

  // ── L'instance d'épreuve doit circuler, et être démontée ─────────────────
  if (nominal) {
    scope = 'livrable';
    console.log('\n── livrable ' + '─'.repeat(55));
    const livres = (((nominal.run.response || {}).results || {}).files || []).map(function (f) { return f.path; });
    ['architecture.md', 'openapi.json', 'PREUVES.md', 'SECURITY.md', 'start.sh'].forEach(function (p) {
      check(livres.indexOf(p) >= 0, 'le livrable contient ' + p,
        livres.indexOf(p) >= 0 ? '' : 'absent — ' + livres.length + ' fichiers livrés : ' + livres.slice(0, 8).join(', '));
    });

    scope = 'instance';
    console.log('\n── circulation de l\'instance d\'épreuve ' + '─'.repeat(26));
    const dyn = ['Agent Monitoring', 'Agent Cost & Performance', 'Agent Runtime Feedback', 'Agent DAST'];
    // Les nœuds HTTP envoient `={{ JSON.stringify($json) }}` (format éprouvé) :
    // le corps reçu ici est donc une CHAÎNE, et il faut la relire avant de
    // chercher l'instance dedans.
    const lireCorps = function (b) {
      if (b == null) return null;
      if (typeof b === 'string') { try { return JSON.parse(b.replace(/^=+/, '')); } catch (e) { return null; } }
      return b;
    };
    const sansInstance = dyn.filter(function (a) {
      const b = lireCorps(nominal.corps[a]);
      const t = b && (b.trial || (b.deploy && b.deploy.trial));
      return !(t && t.trial_id);
    });
    check(!sansInstance.length,
      'les agents dynamiques reçoivent l\'instance d\'épreuve',
      sansInstance.length ? 'sans instance : ' + sansInstance.join(', ') : 'les quatre la reçoivent');

    const demontage = nominal.run.trace.filter(function (t) { return /[Dd]émontage|[Tt]eardown/.test(t); });
    check(demontage.length > 0, 'l\'instance d\'épreuve est démontée en fin de parcours',
      demontage.join(', ') || 'aucun nœud de démontage dans la trace');
  }

  // ── Les jalons envoyés au panel doivent exister dans le panel ───────────
  // Un jalon inconnu est rejeté en silence par le serveur du panel : l'étape
  // resterait « en attente » pour toujours, sans message d'erreur. C'est une
  // dérive facile à introduire en renommant une étape d'un seul côté.
  scope = '(jalons)';
  console.log('\n── jalons du panel ' + '─'.repeat(48));
  const wfJal = JSON.parse(fs.readFileSync(WF, 'utf8'));
  const emis = new Set();
  wfJal.nodes.forEach(function (n) {
    const c = (n.parameters && n.parameters.jsCode) || '';
    (c.match(/stage: '([a-z_]+)'/g) || []).forEach(function (m) { emis.add(m.slice(8, -1)); });
  });
  const tele = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'frontend-forge-ia', 'telemetry.js'), 'utf8');
  const mTele = tele.match(/const STAGES = \[([\s\S]*?)\];/);
  const connues = new Set((mTele ? mTele[1] : '').match(/'[a-z_]+'/g) ?
    (mTele[1].match(/'[a-z_]+'/g) || []).map(function (x) { return x.slice(1, -1); }) : []);
  const html = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'frontend-forge-ia', 'public', 'index.html'), 'utf8');
  const mInfo = html.match(/const STAGE_INFO=\{([\s\S]*?)\n\};/);
  const affichees = new Set(((mInfo ? mInfo[1] : '').match(/^\s*([a-z_]+):\s*\{/gm) || [])
    .map(function (x) { return x.trim().replace(/:\s*\{$/, ''); }));

  const inconnuesServeur = [...emis].filter(function (e) { return !connues.has(e); });
  check(!inconnuesServeur.length,
    'chaque jalon émis est accepté par le serveur du panel',
    inconnuesServeur.length ? 'rejetés en silence : ' + inconnuesServeur.join(', ') : [...emis].length + ' jalons');
  const inconnuesUI = [...emis].filter(function (e) { return e !== 'done' && !affichees.has(e); });
  check(!inconnuesUI.length,
    'chaque jalon émis a un libellé dans le panel',
    inconnuesUI.length ? 'sans libellé : ' + inconnuesUI.join(', ') : [...affichees].length + ' libellés');

  const ko = checks.filter(function (c) { return !c.ok; });
  const ouverts = gaps.filter(function (g) { return !g.tenu; });
  console.log('\n' + '-'.repeat(72));
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec'
    + (gaps.length ? ' · ' + ouverts.length + ' constat(s) connu(s) non résolu(s) sur ' + gaps.length : ''));
  if (ko.length) ko.forEach(function (c) { console.log('  ÉCHEC ' + c.label); });
  ouverts.forEach(function (g) { console.log('  CONSTAT CONNU ' + g.label + (g.lot ? ' [' + g.lot + ']' : '')); });
  fs.writeFileSync(path.join(__dirname, 'orchestrateur-report.json'), JSON.stringify({
    date: new Date().toISOString(), scenarios: noms, verifications: checks, en_echec: ko.length,
    constats_connus: gaps, constats_connus_ouverts: ouverts.length
  }, null, 1));
  process.exit(ko.length ? 1 : 0);
})().catch(function (e) { console.error('banc interrompu :', e.stack); process.exit(2); });
