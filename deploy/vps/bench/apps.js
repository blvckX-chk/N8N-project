// ════════════════════════════════════════════════════════════════════════════
// Banc des applications générées — non-régression du générateur Backend
// ----------------------------------------------------------------------------
// Rejoue la chaîne de nœuds Code de l'agent Backend sur chaque cas de
// `bench/cases/*.json`, écrit l'application, contrôle la syntaxe du serveur,
// puis exécute ses propres tests (`node --test` + supertest).
//
// Un cas = une entrée Backend réelle (stores, data_model, rôles, règles).
// Objectif : toute modification du générateur est confrontée aux applications
// déjà stables AVANT d'être poussée.
//
//   node deploy/vps/bench/apps.js                 # tous les cas
//   node deploy/vps/bench/apps.js diaspo sfd      # une sélection
//
// Dépendances des applications générées (express, better-sqlite3, supertest…) :
//   - si FORGE_BENCH_MODULES pointe vers un node_modules, il est lié ;
//   - sinon `npm install` est lancé une fois dans un cache
//     (FORGE_BENCH_CACHE, par défaut <os.tmpdir()>/forge-bench-modules).
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, 'workflows', 'Agent_Backend_V6.26.json');
const CASES = path.join(__dirname, 'cases');
const OUT = process.env.FORGE_BENCH_OUT || path.join(os.tmpdir(), 'forge-bench-apps');
const ORDER = ['Validate Specs', 'Inject Prompt', 'Build Payload', 'Code in JavaScript',
  'Parse Files', 'Security Remediation (L0)', 'Format response', 'Format Standard Output'];
const AsyncF = Object.getPrototypeOf(async function () {}).constructor;

function quietConsole() { return { log() {}, warn() {}, error() {}, info() {} }; }

// Rejoue les nœuds Code du workflow Backend, dans l'ordre réel du graphe.
async function generate(input) {
  const wf = JSON.parse(fs.readFileSync(WF, 'utf8'));
  const outs = { Webhook: [{ json: { body: JSON.stringify(input) } }] };
  const $ = name => ({
    first: () => { if (!outs[name]) throw new Error('nœud non exécuté : ' + name); return outs[name][0]; },
    all: () => outs[name] || []
  });
  let prev = outs.Webhook;
  for (const name of ORDER) {
    const node = wf.nodes.find(n => n.name === name);
    if (!node) throw new Error('nœud absent du workflow : ' + name);
    const $input = { first: () => prev[0], all: () => prev, item: prev[0] };
    prev = await new AsyncF('$', '$input', '$env', '$json', 'console', node.parameters.jsCode)
      .call({ helpers: { httpRequest: async () => ({}) } }, $, $input, {}, prev[0].json, quietConsole());
    outs[name] = prev;   // les nœuds suivants y accèdent par $('Nom')
  }
  return prev[0].json;
}

function writeApp(dir, files) {
  fs.rmSync(dir, { recursive: true, force: true });
  (files || []).forEach(f => {
    const p = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(f.content).replace(/^\/\/ FILE:.*\n/, '').replace(/^-- FILE:.*\n/, ''));
  });
}

// node_modules partagé : lien vers un dossier fourni, sinon cache installé une fois.
let MODULES = null;
function modules(sampleApp) {
  if (MODULES) return MODULES;
  if (process.env.FORGE_BENCH_MODULES && fs.existsSync(process.env.FORGE_BENCH_MODULES)) {
    MODULES = process.env.FORGE_BENCH_MODULES;
    return MODULES;
  }
  const cache = process.env.FORGE_BENCH_CACHE || path.join(os.tmpdir(), 'forge-bench-modules');
  const nm = path.join(cache, 'node_modules');
  if (!fs.existsSync(nm)) {
    fs.mkdirSync(cache, { recursive: true });
    fs.copyFileSync(path.join(sampleApp, 'package.json'), path.join(cache, 'package.json'));
    process.stdout.write('installation des dépendances de test (une seule fois)…\n');
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: cache, stdio: 'inherit' });
  }
  MODULES = nm;
  return MODULES;
}

function runTests(dir) {
  try {
    const out = execFileSync(process.execPath, ['--test'], { cwd: dir, encoding: 'utf8', timeout: 300000, stdio: 'pipe' });
    return parse(out);
  } catch (e) {
    return parse(String((e.stdout || '') + (e.stderr || '')));
  }
}
function parse(out) {
  const g = re => { const m = out.match(re); return m ? Number(m[1]) : null; };
  const failures = (out.match(/^not ok \d+ - .*$/gm) || []).map(s => s.replace(/^not ok \d+ - /, ''));
  return { tests: g(/^# tests (\d+)$/m), pass: g(/^# pass (\d+)$/m), fail: g(/^# fail (\d+)$/m), failures };
}

(async () => {
  const wanted = process.argv.slice(2);
  const files = fs.readdirSync(CASES).filter(f => f.endsWith('.json'))
    .filter(f => !wanted.length || wanted.some(w => f.indexOf(w) >= 0)).sort();
  if (!files.length) { console.error('aucun cas trouvé dans ' + CASES); process.exit(2); }
  fs.mkdirSync(OUT, { recursive: true });

  const rows = [];
  let ko = 0;
  for (const f of files) {
    const name = f.replace(/\.json$/, '');
    const dir = path.join(OUT, name);
    const input = JSON.parse(fs.readFileSync(path.join(CASES, f), 'utf8'));
    let res;
    try {
      res = await generate(input);
    } catch (e) {
      rows.push({ name, etat: 'GÉNÉRATION ÉCHOUÉE', detail: e.message.slice(0, 120) }); ko++; continue;
    }
    if (res.status === 'ERROR') { rows.push({ name, etat: 'AGENT EN ERREUR', detail: String(res.summary || '').slice(0, 120) }); ko++; continue; }
    writeApp(dir, res.files);

    // Le serveur généré doit être syntaxiquement valide — défaut le plus coûteux.
    try { execFileSync(process.execPath, ['--check', path.join(dir, 'server.js')], { stdio: 'pipe' }); }
    catch (e) { rows.push({ name, etat: 'SERVEUR INVALIDE', detail: String(e.stderr || '').split('\n')[0].slice(0, 120) }); ko++; continue; }

    const nm = path.join(dir, 'node_modules');
    if (!fs.existsSync(nm)) fs.symlinkSync(modules(dir), nm, 'dir');
    const t = runTests(dir);
    const bad = !t.tests || t.fail !== 0;
    if (bad) ko++;
    rows.push({ name, etat: bad ? 'ÉCHEC' : 'ok', tests: t.tests, pass: t.pass, fail: t.fail, detail: t.failures.slice(0, 3).join(' | ').slice(0, 160) });
  }

  console.log('');
  console.log('Cas'.padEnd(22) + 'État'.padEnd(20) + 'Tests'.padEnd(8) + 'Passés'.padEnd(9) + 'Échecs');
  console.log('-'.repeat(72));
  rows.forEach(r => {
    console.log(String(r.name).padEnd(22) + String(r.etat).padEnd(20)
      + String(r.tests == null ? '-' : r.tests).padEnd(8)
      + String(r.pass == null ? '-' : r.pass).padEnd(9)
      + String(r.fail == null ? '-' : r.fail));
    if (r.detail) console.log('  → ' + r.detail);
  });
  const total = rows.reduce((s, r) => s + (r.tests || 0), 0);
  // Rapport lisible par `revue.js` : la revue des agents se mesure, elle ne se raconte pas.
  fs.writeFileSync(path.join(__dirname, 'apps-report.json'),
    JSON.stringify({ date: new Date().toISOString(), cas: rows, total_tests: total, cas_en_echec: ko }, null, 1));
  console.log('-'.repeat(72));
  console.log(rows.length + ' cas, ' + total + ' tests, ' + ko + ' cas en échec');
  console.log('applications écrites dans ' + OUT);
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error('banc interrompu :', e.stack); process.exit(2); });
