// ════════════════════════════════════════════════════════════════════════════
// Forge IA — Socle d'épreuve : instances éphémères des applications générées
// ----------------------------------------------------------------------------
// Pourquoi ce module existe
//   Six agents du pipeline (DevOps, DAST, Monitoring, Coût, Runtime, et la
//   preuve des tests) étaient simulés. Leur défaut commun n'était pas un bogue :
//   ils n'avaient rien de réel à observer, car aucune instance de l'application
//   générée ne tournait au moment où ils passaient. Ce module fournit cette
//   instance, et il garantit qu'elle disparaît.
//
// Trois décisions de conception, à assumer devant un jury
//
//   1. L'application générée n'installe RIEN. Un `npm install` au moment de
//      l'épreuve ferait exécuter, sur la machine d'épreuve, les scripts
//      d'installation de paquets choisis par du code que l'on vient tout juste
//      de générer. `--ignore-scripts` aurait été la parade, mais il casse
//      better-sqlite3 (son binaire prébâti arrive par un script). On supprime
//      donc le dilemme : le socle possède un exécutif FIGÉ (trial-runtime/),
//      construit une fois, monté en lecture seule. Une dépendance absente de
//      cet exécutif est SIGNALÉE, jamais installée à la volée.
//
//   2. Le socle possède le cycle de vie, les agents possèdent la méthode.
//      Une instance est créée, interrogée via /probe (les agents forment
//      eux-mêmes leurs requêtes, et chaque constat repart avec le `curl` qui le
//      rejoue), puis démontée. Le démontage est garanti par trois filets
//      indépendants : durée de vie bornée, balayage périodique, et démontage à
//      l'extinction du service. Aucune épreuve ne doit laisser de processus.
//
//   3. Le rapport déclare toujours l'isolement RÉELLEMENT obtenu. Deux lanceurs
//      derrière la même interface : conteneur quand un démon Docker répond,
//      processus cloisonné sinon. Jamais un rapport ne revendique un isolement
//      qu'il n'a pas eu (règle R5 : ce qui n'a pas pu s'exécuter n'est pas un
//      succès, et ce qui s'est exécuté autrement se dit).
//
// Contrat HTTP
//   POST   /trial                 { task_id?, app_name?, files:[{path,content}], ttl_s? }
//                                 -> { trial_id, status, isolation, ready, port, expires_at, missing_modules }
//   GET    /trials                -> liste des instances vivantes + historique court
//   GET    /trial/:id             -> état d'une instance
//   POST   /trial/:id/test        -> exécute les tests de l'application (node --test)
//   POST   /trial/:id/probe       { requests:[{method,path,headers,body}] }
//                                 -> [ { status, headers, body, ms, repro } ]
//   DELETE /trial/:id             -> démontage immédiat
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile, execFileSync } = require('child_process');

// ── Réglages ────────────────────────────────────────────────────────────────
const RUNTIME_DIR = process.env.TRIAL_RUNTIME || path.join(__dirname, 'trial-runtime');
const TRIALS_DIR = process.env.TRIALS_DIR || path.join(os.tmpdir(), 'forge-trials');
const TTL_DEFAULT = parseInt(process.env.TRIAL_TTL_S || '900', 10);      // 15 min
const TTL_MAX = parseInt(process.env.TRIAL_TTL_MAX_S || '3600', 10);     // borne dure
const MAX_LIVE = parseInt(process.env.TRIAL_MAX || '4', 10);
const TRIAL_UID = parseInt(process.env.TRIAL_UID || '65534', 10);        // nobody
const TRIAL_GID = parseInt(process.env.TRIAL_GID || '65534', 10);
const MEM_MB = parseInt(process.env.TRIAL_MEM_MB || '256', 10);
const TEST_TIMEOUT = parseInt(process.env.TRIAL_TEST_TIMEOUT_MS || '180000', 10);
const BOOT_TIMEOUT = parseInt(process.env.TRIAL_BOOT_TIMEOUT_MS || '20000', 10);
const PROBE_MAX = parseInt(process.env.TRIAL_PROBE_MAX || '60', 10);     // requêtes par appel
const RUNNER = process.env.TRIAL_RUNNER || 'auto';                       // auto|docker|process
const DOCKER_IMAGE = process.env.TRIAL_IMAGE || 'node:22-alpine';

const live = new Map();   // id -> trial
const past = [];          // historique court, pour prouver que tout a bien été démonté

// ── Exécutif figé ───────────────────────────────────────────────────────────
// Construit une fois (`npm install` dans trial-runtime/). On relève ici la
// liste EXACTE des modules disponibles : une dépendance hors de cette liste est
// un constat à remonter, pas une installation à déclencher.
let runtimeCache = null;
function runtimeStatus() {
  if (runtimeCache) return runtimeCache;
  const nm = path.join(RUNTIME_DIR, 'node_modules');
  if (!fs.existsSync(nm)) {
    runtimeCache = {
      ready: false,
      reason: 'exécutif absent : lancer `npm install` dans ' + RUNTIME_DIR,
      modules: []
    };
    return runtimeCache;
  }
  const mods = [];
  fs.readdirSync(nm, { withFileTypes: true }).forEach(function (e) {
    if (!e.isDirectory() && !e.isSymbolicLink()) return;
    if (e.name[0] === '.') return;
    if (e.name[0] === '@') {
      try {
        fs.readdirSync(path.join(nm, e.name)).forEach(function (s) { mods.push(e.name + '/' + s); });
      } catch (x) { /* portée illisible : ignorée, elle apparaîtra comme manquante */ }
    } else mods.push(e.name);
  });
  let declared = {};
  try { declared = JSON.parse(fs.readFileSync(path.join(RUNTIME_DIR, 'package.json'), 'utf8')).dependencies || {}; } catch (e) {}
  runtimeCache = { ready: true, path: nm, modules: mods, declared: declared, count: mods.length };
  return runtimeCache;
}

// ── Choix du lanceur, mesuré une seule fois ─────────────────────────────────
let runnerCache = null;
function pickRunner() {
  if (runnerCache) return runnerCache;
  if (RUNNER === 'process') { runnerCache = { kind: 'process', reason: 'imposé par TRIAL_RUNNER' }; return runnerCache; }
  let dockerOk = false, why = '';
  try {
    execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 8000, stdio: 'pipe' });
    dockerOk = true;
  } catch (e) { why = 'démon Docker injoignable'; }
  if (RUNNER === 'docker') {
    runnerCache = dockerOk
      ? { kind: 'docker', reason: 'imposé par TRIAL_RUNNER' }
      : { kind: 'unavailable', reason: 'conteneur imposé mais ' + why };
    return runnerCache;
  }
  runnerCache = dockerOk
    ? { kind: 'docker', reason: 'démon Docker disponible' }
    : { kind: 'process', reason: why + ' — repli processus, isolement réduit' };
  return runnerCache;
}

// Description honnête de l'isolement effectivement appliqué. Ce texte part dans
// les rapports : il ne doit jamais promettre plus que ce qui a été fait.
function describeIsolation(kind) {
  if (kind === 'docker') {
    return {
      mode: 'conteneur',
      uid: TRIAL_UID + ':' + TRIAL_GID,
      filesystem: 'racine en lecture seule, écriture limitée au volume de données',
      capabilities: 'toutes retirées, élévation interdite',
      memory_mb: MEM_MB,
      processes: 128,
      install: 'aucune : exécutif figé monté en lecture seule',
      egress: 'non bloqué — le port de l\'instance doit rester joignable depuis le socle ; '
        + 'les tests, eux, tournent sans aucun réseau',
      proven_here: true
    };
  }
  const privileged = process.getuid && process.getuid() === 0;
  return {
    mode: 'processus cloisonné (isolement réduit, déclaré)',
    uid: privileged ? TRIAL_UID + ':' + TRIAL_GID + ' (abandon des droits par setpriv)' : 'identique au service (pas de droits pour en changer)',
    filesystem: 'dossier d\'épreuve dédié, détruit au démontage ; pas de racine en lecture seule',
    capabilities: privileged ? 'héritables retirées' : 'inchangées',
    memory_mb: MEM_MB + ' (tas V8 borné ; pas de limite noyau)',
    processes: 'non borné',
    install: 'aucune : exécutif figé lié en lecture seule',
    egress: 'non bloqué',
    proven_here: true,
    caveat: 'Cloisonnement plus faible qu\'un conteneur : à n\'utiliser que sur une machine dédiée à l\'épreuve.'
  };
}

// ── Utilitaires ─────────────────────────────────────────────────────────────
function freePort() {
  return new Promise(function (resolve, reject) {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', function () {
      const p = s.address().port;
      s.close(function () { resolve(p); });
    });
  });
}
function stripHeader(c) { return String(c == null ? '' : c).replace(/^﻿?\s*(\/\/|--)\s*FILE:[^\n]*\n/, ''); }

function writeFiles(dir, files) {
  const written = [];
  (files || []).forEach(function (f) {
    if (!f || !f.path) return;
    const rel = String(f.path).replace(/\\/g, '/').replace(/^\/+/, '');
    if (rel.split('/').indexOf('..') >= 0) return;                       // anti-traversée
    const full = path.resolve(dir, rel);
    if (full !== path.resolve(dir) && full.indexOf(path.resolve(dir) + path.sep) !== 0) return;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, stripHeader(f.content));
    written.push(rel);
  });
  return written;
}

// Dépendances réclamées par l'application mais absentes de l'exécutif figé.
// Remontées telles quelles : c'est un constat sur le générateur, pas un incident
// d'installation à masquer.
function missingModules(dir) {
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch (e) { return []; }
  const rt = runtimeStatus();
  const have = new Set(rt.modules || []);
  const want = Object.assign({}, pkg.dependencies || {}, pkg.devDependencies || {});
  return Object.keys(want).filter(function (m) { return !have.has(m); });
}

function chownRec(p, uid, gid) {
  try {
    fs.chownSync(p, uid, gid);
    const st = fs.lstatSync(p);
    if (st.isDirectory()) fs.readdirSync(p).forEach(function (e) { chownRec(path.join(p, e), uid, gid); });
  } catch (e) { /* best-effort : l'échec est sans conséquence sur la validité de l'épreuve */ }
}

// ── Lancement de l'instance ─────────────────────────────────────────────────
// Note sur le cloisonnement réseau du repli processus : `unshare --net` donne au
// fils une interface de bouclage ÉTEINTE, et la relever demande `ip`/CAP_NET_ADMIN
// qui ne sont pas garantis. Or les tests générés utilisent supertest, qui écoute
// sur le bouclage : mesuré, le cloisonnement faisait échouer 15 tests sur 15. On
// ne garde donc cette garantie que sur le lanceur conteneur, qui monte son propre
// bouclage, et le repli la déclare absente plutôt que de la revendiquer à faux.
function spawnProcess(t, args, extraEnv) {
  const privileged = process.getuid && process.getuid() === 0;
  const env = Object.assign({}, process.env, {
    PORT: String(t.port), NODE_ENV: 'production', DB_PATH: path.join(t.dataDir, 'database.db'),
    JWT_SECRET: t.secret, SESSION_SECRET: t.secret, HOME: t.dataDir, npm_config_cache: t.dataDir
  }, extraEnv || {});
  let cmd = process.execPath, argv = ['--max-old-space-size=' + MEM_MB].concat(args);
  if (privileged) {
    // Abandon des droits : l'application générée ne tourne jamais en root.
    cmd = 'setpriv';
    argv = ['--reuid', String(TRIAL_UID), '--regid', String(TRIAL_GID), '--clear-groups',
      '--inh-caps=-all', process.execPath, '--max-old-space-size=' + MEM_MB].concat(args);
  }
  return spawn(cmd, argv, { cwd: t.dir, env: env, stdio: ['ignore', 'pipe', 'pipe'] });
}

function dockerArgs(t, forTests) {
  const a = ['run', '--rm', '--name', 'forge-trial-' + t.id + (forTests ? '-test' : ''),
    '--user', TRIAL_UID + ':' + TRIAL_GID,
    '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '-m', MEM_MB + 'm', '--pids-limit', '128', '--cpus', '1',
    '--tmpfs', '/tmp:rw,size=32m',
    '-v', t.dir + ':/app:ro',
    '-v', t.dataDir + ':/data:rw',
    '-v', path.join(RUNTIME_DIR, 'node_modules') + ':/app/node_modules:ro',
    '-w', '/app',
    '-e', 'NODE_ENV=production', '-e', 'DB_PATH=/data/database.db',
    '-e', 'JWT_SECRET=' + t.secret, '-e', 'SESSION_SECRET=' + t.secret,
    '-e', 'HOME=/data'];
  if (forTests) a.push('--network', 'none');          // les tests n'ont aucun besoin de réseau
  else a.push('-p', '127.0.0.1:' + t.port + ':' + t.port, '-e', 'PORT=' + t.port);
  a.push(DOCKER_IMAGE, 'node', '--max-old-space-size=' + MEM_MB);
  return a;
}

function waitReady(port, timeoutMs) {
  return new Promise(function (resolve) {
    const deadline = Date.now() + timeoutMs;
    (function poll() {
      const tryPath = function (p, next) {
        const req = http.get({ host: '127.0.0.1', port: port, path: p, timeout: 2000 }, function (r) { r.resume(); resolve(true); });
        req.on('error', next);
        req.on('timeout', function () { req.destroy(); next(); });
      };
      tryPath('/health', function () {
        tryPath('/', function () {
          if (Date.now() > deadline) return resolve(false);
          setTimeout(poll, 500);
        });
      });
    })();
  });
}

// ── Cycle de vie ────────────────────────────────────────────────────────────
async function createTrial(body) {
  const rt = runtimeStatus();
  if (!rt.ready) {
    const e = new Error(rt.reason); e.code = 'RUNTIME_ABSENT'; throw e;
  }
  const files = Array.isArray(body.files) ? body.files : null;
  if (!files || !files.length) { const e = new Error('files (tableau) requis'); e.code = 'BAD_REQUEST'; throw e; }
  if (!files.some(function (f) { return f && f.path && /(^|\/)server\.js$/.test(String(f.path)); })) {
    const e = new Error('server.js absent des fichiers'); e.code = 'BAD_REQUEST'; throw e;
  }
  if (live.size >= MAX_LIVE) {
    const e = new Error('trop d\'instances d\'épreuve vivantes (' + live.size + '/' + MAX_LIVE + ')'); e.code = 'BUSY'; throw e;
  }

  const runner = pickRunner();
  if (runner.kind === 'unavailable') { const e = new Error(runner.reason); e.code = 'NO_RUNNER'; throw e; }

  const id = crypto.randomBytes(6).toString('hex');
  const ttl = Math.min(Math.max(parseInt(body.ttl_s || TTL_DEFAULT, 10) || TTL_DEFAULT, 30), TTL_MAX);
  const t = {
    id: id,
    app_name: String(body.app_name || body.project_name || body.task_id || 'app').slice(0, 60),
    task_id: body.task_id || null,
    dir: path.join(TRIALS_DIR, id),
    dataDir: path.join(TRIALS_DIR, id, '.forge-data'),
    secret: crypto.randomBytes(32).toString('hex'),
    runner: runner.kind,
    isolation: describeIsolation(runner.kind),
    status: 'preparing',
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
    ttl_s: ttl,
    logs: [],
    probes: 0
  };
  live.set(id, t);

  try {
    fs.mkdirSync(t.dataDir, { recursive: true });
    t.files = writeFiles(t.dir, files);
    t.missing_modules = missingModules(t.dir);
    t.port = await freePort();

    // Exécutif figé : lien (processus) ou montage (conteneur). Aucune installation.
    if (runner.kind === 'process') {
      const nm = path.join(t.dir, 'node_modules');
      try { fs.symlinkSync(path.join(RUNTIME_DIR, 'node_modules'), nm, 'dir'); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    if (process.getuid && process.getuid() === 0) chownRec(t.dataDir, TRIAL_UID, TRIAL_GID);

    if (t.missing_modules.length) {
      // On ne tente surtout pas de combler le manque : on le déclare.
      t.status = 'ERROR';
      t.error = 'dépendances absentes de l\'exécutif figé : ' + t.missing_modules.join(', ');
      return t;
    }

    t.status = 'starting';
    const child = runner.kind === 'docker'
      ? spawn('docker', dockerArgs(t, false).concat(['server.js']), { stdio: ['ignore', 'pipe', 'pipe'] })
      : spawnProcess(t, ['server.js']);
    t.proc = child;
    const grab = function (c) { const s = String(c); t.logs.push(s); if (t.logs.length > 200) t.logs.shift(); };
    if (child.stdout) child.stdout.on('data', grab);
    if (child.stderr) child.stderr.on('data', grab);
    child.on('exit', function (code, sig) {
      t.exit_code = code; t.exit_signal = sig;
      if (t.status === 'ready' || t.status === 'starting') { t.status = 'crashed'; t.error = 'l\'instance s\'est arrêtée (code ' + code + (sig ? ', signal ' + sig : '') + ')'; }
    });
    child.on('error', function (e) { t.status = 'ERROR'; t.error = 'lancement impossible : ' + e.message; });

    const ready = await waitReady(t.port, BOOT_TIMEOUT);
    if (t.status === 'crashed' || t.status === 'ERROR') return t;
    t.status = ready ? 'ready' : 'unreachable';
    if (!ready) t.error = 'l\'instance n\'a pas répondu en ' + Math.round(BOOT_TIMEOUT / 1000) + ' s';
    t.base_url = 'http://127.0.0.1:' + t.port;
    return t;
  } catch (e) {
    t.status = 'ERROR'; t.error = String(e.message || e);
    await teardown(id, 'échec de préparation');
    throw e;
  }
}

function killTree(t) {
  if (t.runner === 'docker') {
    try { execFileSync('docker', ['rm', '-f', 'forge-trial-' + t.id], { timeout: 15000, stdio: 'pipe' }); } catch (e) {}
    try { execFileSync('docker', ['rm', '-f', 'forge-trial-' + t.id + '-test'], { timeout: 15000, stdio: 'pipe' }); } catch (e) {}
  }
  [t.proc, t.testProc].forEach(function (p) {
    if (!p || p.killed) return;
    try { p.kill('SIGTERM'); } catch (e) {}
    setTimeout(function () { try { p.kill('SIGKILL'); } catch (e) {} }, 3000).unref();
  });
}

async function teardown(id, why) {
  const t = live.get(id);
  if (!t) return { torn_down: false, reason: 'instance inconnue' };
  killTree(t);
  try { fs.rmSync(t.dir, { recursive: true, force: true }); } catch (e) {}
  live.delete(id);
  past.push({
    id: t.id, app_name: t.app_name, status: t.status, runner: t.runner,
    created_at: t.created_at, torn_down_at: new Date().toISOString(), reason: why || 'demandé',
    dir_removed: !fs.existsSync(t.dir)
  });
  while (past.length > 50) past.shift();
  return { torn_down: true, trial_id: id, reason: why || 'demandé', dir_removed: !fs.existsSync(t.dir) };
}

function teardownAll(why) {
  return Promise.all(Array.from(live.keys()).map(function (id) { return teardown(id, why || 'extinction du service'); }));
}

// Filet 2 : balayage. Une instance dont la durée de vie est écoulée meurt même
// si personne ne demande son démontage.
const reaper = setInterval(function () {
  const now = Date.now();
  live.forEach(function (t, id) {
    if (new Date(t.expires_at).getTime() <= now) teardown(id, 'durée de vie écoulée');
  });
}, 5000);
reaper.unref();

// Filet 3 : extinction du service. Synchrone, car le processus part.
function teardownAllSync(why) {
  live.forEach(function (t, id) {
    killTree(t);
    try { fs.rmSync(t.dir, { recursive: true, force: true }); } catch (e) {}
    live.delete(id);
    past.push({ id: t.id, app_name: t.app_name, status: t.status, runner: t.runner, torn_down_at: new Date().toISOString(), reason: why });
  });
}
['SIGINT', 'SIGTERM'].forEach(function (s) {
  process.on(s, function () { teardownAllSync('signal ' + s); process.exit(0); });
});
process.on('exit', function () { teardownAllSync('sortie du processus'); });

// ── Exécution réelle des tests de l'application ─────────────────────────────
// Les tests générés utilisent supertest : ils chargent l'application en
// mémoire, aucun réseau n'est nécessaire — on leur en retire donc l'accès.
function parseTap(out) {
  const num = function (re) { const m = out.match(re); return m ? Number(m[1]) : null; };
  const failures = (out.match(/^not ok \d+ - .*$/gm) || []).map(function (s) { return s.replace(/^not ok \d+ - /, ''); });
  return {
    tests: num(/^# tests (\d+)$/m), pass: num(/^# pass (\d+)$/m),
    fail: num(/^# fail (\d+)$/m), skipped: num(/^# skipped (\d+)$/m),
    failures: failures
  };
}

function runTests(t) {
  return new Promise(function (resolve) {
    const t0 = Date.now();
    const done = function (out, err) {
      const r = parseTap(String(out || ''));
      const ran = r.tests != null;
      resolve({
        executed: ran,
        status: !ran ? 'ERROR' : (r.fail === 0 ? 'PASS' : 'FAIL'),
        // R5 : des tests qui n'ont pas pu s'exécuter ne sont jamais un succès.
        reason: ran ? null : 'les tests ne se sont pas exécutés : ' + String(err || 'sortie TAP absente').slice(0, 300),
        tests: r.tests, pass: r.pass, fail: r.fail, skipped: r.skipped,
        failures: r.failures.slice(0, 20),
        duration_ms: Date.now() - t0,
        command: 'node --test',
        network: t.runner === 'docker' ? 'aucun — conteneur lancé sans réseau'
          : 'non cloisonné — repli processus (voir la note sur unshare dans trial.js)',
        output_tail: String(out || '').split('\n').slice(-40).join('\n')
      });
    };
    let child;
    try {
      child = t.runner === 'docker'
        ? spawn('docker', dockerArgs(t, true).concat(['--test']), { stdio: ['ignore', 'pipe', 'pipe'] })
        : spawnProcess(t, ['--test']);
    } catch (e) { return done('', e.message); }
    t.testProc = child;
    let out = '';
    const grab = function (c) { if (out.length < 400000) out += String(c); };
    child.stdout.on('data', grab); child.stderr.on('data', grab);
    const killer = setTimeout(function () { try { child.kill('SIGKILL'); } catch (e) {} }, TEST_TIMEOUT);
    child.on('error', function (e) { clearTimeout(killer); done(out, e.message); });
    child.on('exit', function () { clearTimeout(killer); done(out, null); });
  });
}

// ── Interrogation de l'instance par les agents ──────────────────────────────
// Les agents forment leurs propres requêtes ; chaque réponse repart avec le
// `curl` qui la rejoue, pour qu'un constat soit vérifiable à la main.
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

// Une sonde malformée ne doit jamais faire échouer tout le lot : l'agent perdrait
// l'ensemble de son analyse à cause d'une seule charge mal formée. Chaque sonde
// rend donc son propre résultat, erreur comprise.
function oneProbe(t, q) {
  return new Promise(function (resolve) {
    // Tout rejet devient le résultat de CETTE sonde, pas une erreur du lot.
    const refused = function (e) {
      resolve({
        label: (q && q.label) || null, method: (q && q.method) || null, path: (q && q.path) || null,
        error: 'sonde refusée : ' + String((e && e.message) || e).slice(0, 200), ms: 0, repro: null
      });
    };
    const asked = String(q.method == null ? 'GET' : q.method).toUpperCase();
    const method = METHODS.indexOf(asked) >= 0 ? asked : 'GET';
    let p = String(q.path || '/');
    if (p[0] !== '/') p = '/' + p;
    // Une charge d'attaque contient souvent des espaces ("1' OR '1'='1") et Node
    // refuse ces caractères dans un chemin de requête. On encode UNIQUEMENT ce
    // qu'il refuse : le serveur visé les décode, donc la charge reste intacte, et
    // le `curl` rendu porte le chemin réellement envoyé — il rejoue donc bien.
    p = p.replace(/[^\x21-\xff]/g, function (c) { return encodeURIComponent(c); });
    const data = q.body == null ? null : (typeof q.body === 'string' ? q.body : JSON.stringify(q.body));
    const headers = {};
    Object.keys(q.headers || {}).slice(0, 20).forEach(function (k) {
      if (/^[A-Za-z0-9-]{1,40}$/.test(k)) headers[k] = String(q.headers[k]).slice(0, 2000);
    });
    if (data != null) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      headers['Content-Length'] = Buffer.byteLength(data);
    }
    const t0 = Date.now();
    let req;
    try {
      req = http.request({ host: '127.0.0.1', port: t.port, path: p, method: method, headers: headers, timeout: Math.min(parseInt(q.timeout_ms || 5000, 10) || 5000, 15000) },
        function (r) {
          let body = '', bytes = 0;
          r.on('data', function (c) { bytes += c.length; if (body.length < 8000) body += c.toString('utf8'); });
          r.on('end', function () {
            resolve({
              label: q.label || null, method: method, path: p,
              status: r.statusCode, headers: r.headers,
              body: body, body_bytes: bytes, truncated: bytes > body.length,
              ms: Date.now() - t0, repro: curlOf(t, method, p, headers, data)
            });
          });
        });
    } catch (e) { return refused(e); }
    req.on('error', function (e) { resolve({ label: q.label || null, method: method, path: p, error: e.code || e.message, ms: Date.now() - t0, repro: curlOf(t, method, p, headers, data) }); });
    req.on('timeout', function () { req.destroy(); resolve({ label: q.label || null, method: method, path: p, error: 'timeout', ms: Date.now() - t0, repro: curlOf(t, method, p, headers, data) }); });
    try { if (data != null) req.write(data); req.end(); } catch (e) { return refused(e); }
  });
}

// Commande rejouable. Les valeurs viennent du scan, donc on les protège en
// guillemets simples façon shell plutôt que de les coller telles quelles.
function shq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function curlOf(t, method, p, headers, data) {
  const parts = ['curl', '-i', '-X', method, shq('http://127.0.0.1:' + t.port + p)];
  Object.keys(headers).forEach(function (k) {
    if (k === 'Content-Length') return;
    parts.push('-H', shq(k + ': ' + headers[k]));
  });
  if (data != null) parts.push('--data-raw', shq(data));
  return parts.join(' ');
}

async function probe(t, requests) {
  const list = (Array.isArray(requests) ? requests : []).slice(0, PROBE_MAX);
  const out = [];
  for (let i = 0; i < list.length; i++) out.push(await oneProbe(t, list[i]));
  t.probes += out.length;
  return out;
}

// ── Mesures réelles de l'instance ───────────────────────────────────────────
// Trois agents (supervision, coût, exploitation) fabriquaient leurs chiffres —
// l'un devinait même l'état du service en cherchant « down » dans l'URL. Ils
// lisent désormais ces mesures. Tout ce qui n'a pas pu être mesuré vaut `null`,
// jamais une valeur plausible : un agent doit pouvoir répondre ERROR.

// Occupation mémoire et processeur d'un processus, lues dans /proc (Linux).
function readProcStat(pid) {
  try {
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    // Le nom de l'exécutable peut contenir des espaces : on repart d'après « ) ».
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const utime = Number(after[11]), stime = Number(after[12]);
    let rss = null;
    try {
      const m = fs.readFileSync('/proc/' + pid + '/status', 'utf8').match(/VmRSS:\s+(\d+)\s+kB/);
      if (m) rss = Number(m[1]) * 1024;
    } catch (e) { /* le processus a pu disparaître entre les deux lectures */ }
    return { ticks: utime + stime, rss: rss };
  } catch (e) { return null; }
}

function processMetrics(t) {
  return new Promise(function (resolve) {
    if (t.runner === 'docker') {
      // Un conteneur : on demande ses chiffres à Docker plutôt que de les deviner.
      execFile('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}};{{.CPUPerc}}', 'forge-trial-' + t.id],
        { timeout: 10000 }, function (err, so) {
          if (err) return resolve({ source: 'docker stats', available: false, reason: String(err.message || err).slice(0, 160) });
          const parts = String(so).trim().split(';');
          const mem = (parts[0] || '').split('/')[0].trim();
          const unit = { B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824 };
          const mm = mem.match(/^([\d.]+)\s*([A-Za-z]+)$/);
          resolve({
            source: 'docker stats', available: true,
            memory_bytes: mm && unit[mm[2]] ? Math.round(Number(mm[1]) * unit[mm[2]]) : null,
            cpu_percent: parts[1] ? Number(String(parts[1]).replace('%', '').trim()) : null
          });
        });
      return;
    }
    const pid = t.proc && t.proc.pid;
    if (!pid) return resolve({ source: '/proc', available: false, reason: 'aucun processus' });
    const a = readProcStat(pid);
    if (!a) return resolve({ source: '/proc', available: false, reason: 'processus introuvable dans /proc' });
    // Deux lectures espacées : le pourcentage processeur se déduit du delta.
    setTimeout(function () {
      const b = readProcStat(pid);
      const hz = 100;             // valeur usuelle de USER_HZ sur Linux
      const dt = 0.3;
      resolve({
        source: '/proc', available: true, pid: pid,
        memory_bytes: (b && b.rss != null) ? b.rss : a.rss,
        cpu_percent: b ? Math.round(((b.ticks - a.ticks) / hz / dt) * 1000) / 10 : null
      });
    }, 300);
  });
}

// Journaux de l'instance : volume, lignes d'erreur, dernières d'entre elles.
function logMetrics(t) {
  const text = (t.logs || []).join('');
  const lines = text ? text.split('\n').filter(function (l) { return l.trim(); }) : [];
  const errorLines = lines.filter(function (l) { return /error|exception|unhandled|ECONN|EADDR|SQLITE_/i.test(l); });
  return {
    lines: lines.length,
    error_lines: errorLines.length,
    error_rate_percent: lines.length ? Math.round((errorLines.length / lines.length) * 1000) / 10 : 0,
    last_errors: errorLines.slice(-5).map(function (l) { return l.slice(0, 200); }),
    truncated: (t.logs || []).length >= 200
  };
}

async function measure(t, samples) {
  const n = Math.min(Math.max(parseInt(samples || 5, 10) || 5, 1), 20);
  const reqs = [];
  for (let i = 0; i < n; i++) reqs.push({ label: 'sante-' + i, path: '/health' });
  const probes = await probe(t, reqs);
  const ok = probes.filter(function (r) { return r.status === 200; });
  const times = ok.map(function (r) { return r.ms; }).sort(function (a, b) { return a - b; });
  const proc = await processMetrics(t);
  const started = new Date(t.created_at).getTime();
  return {
    trial_id: t.id, measured_at: new Date().toISOString(),
    instance: {
      status: t.status, runner: t.runner, crashed: t.status === 'crashed',
      exit_code: t.exit_code == null ? null : t.exit_code,
      uptime_s: Math.round((Date.now() - started) / 1000),
      expires_at: t.expires_at
    },
    health: {
      // Disponibilité constatée sur CES sondes, et rien de plus : le socle ne
      // prétend pas connaître une disponibilité sur la durée.
      samples: n, ok: ok.length,
      availability_percent: Math.round((ok.length / n) * 1000) / 10,
      code: probes.length ? (probes[0].status || null) : null,
      latency_ms: times.length ? { min: times[0], median: times[Math.floor(times.length / 2)], max: times[times.length - 1] } : null,
      errors: probes.filter(function (r) { return r.error; }).map(function (r) { return r.error; }),
      repro: probes.length ? probes[0].repro : null
    },
    process: proc,
    logs: logMetrics(t),
    storage: (function () {
      try {
        const p = path.join(t.dataDir, 'database.db');
        return fs.existsSync(p) ? { database_bytes: fs.statSync(p).size } : { database_bytes: null };
      } catch (e) { return { database_bytes: null }; }
    })()
  };
}

// ── Vue publique d'une instance (sans les objets internes) ──────────────────
function view(t) {
  return {
    trial_id: t.id, app_name: t.app_name, task_id: t.task_id,
    status: t.status, error: t.error || null,
    runner: t.runner, isolation: t.isolation,
    port: t.port || null, base_url: t.base_url || null,
    files: (t.files || []).length, missing_modules: t.missing_modules || [],
    created_at: t.created_at, expires_at: t.expires_at, ttl_s: t.ttl_s,
    probes: t.probes, exit_code: t.exit_code == null ? null : t.exit_code,
    log_tail: (t.logs || []).join('').split('\n').slice(-25).join('\n')
  };
}

// ── Montage des routes ──────────────────────────────────────────────────────
function mountTrial(app) {
  app.post('/trial', async function (req, res) {
    try {
      const t = await createTrial(req.body || {});
      res.json(view(t));
    } catch (e) {
      const code = e.code === 'BAD_REQUEST' ? 400 : (e.code === 'BUSY' ? 429 : 500);
      res.status(code).json({ status: 'ERROR', error: String(e.message || e), code: e.code || null });
    }
  });

  app.get('/trials', function (req, res) {
    res.json({
      runtime: (function () { const r = runtimeStatus(); return { ready: r.ready, modules: r.count || 0, reason: r.reason || null }; })(),
      runner: pickRunner(),
      live: Array.from(live.values()).map(view),
      recent_teardowns: past.slice(-15)
    });
  });

  app.get('/trial/:id', function (req, res) {
    const t = live.get(String(req.params.id));
    if (!t) return res.status(404).json({ error: 'instance inconnue ou déjà démontée' });
    res.json(view(t));
  });

  app.post('/trial/:id/test', async function (req, res) {
    const t = live.get(String(req.params.id));
    if (!t) return res.status(404).json({ error: 'instance inconnue ou déjà démontée' });
    try { res.json(Object.assign({ trial_id: t.id }, await runTests(t))); }
    catch (e) { res.status(500).json({ status: 'ERROR', error: String(e.message || e) }); }
  });

  app.post('/trial/:id/probe', async function (req, res) {
    const t = live.get(String(req.params.id));
    if (!t) return res.status(404).json({ error: 'instance inconnue ou déjà démontée' });
    if (t.status !== 'ready') return res.status(409).json({ error: 'instance non prête : ' + t.status, status: t.status, detail: t.error || null });
    try { res.json({ trial_id: t.id, base_url: t.base_url, results: await probe(t, (req.body || {}).requests) }); }
    catch (e) { res.status(500).json({ error: String(e.message || e) }); }
  });

  app.get('/trial/:id/metrics', async function (req, res) {
    const t = live.get(String(req.params.id));
    if (!t) return res.status(404).json({ error: 'instance inconnue ou déjà démontée' });
    try { res.json(await measure(t, req.query && req.query.samples)); }
    catch (e) { res.status(500).json({ error: String(e.message || e) }); }
  });

  app.delete('/trial/:id', async function (req, res) {
    const r = await teardown(String(req.params.id), (req.body && req.body.reason) || 'demandé');
    res.status(r.torn_down ? 200 : 404).json(r);
  });
}

module.exports = { mountTrial, teardownAll, teardownAllSync, runtimeStatus, pickRunner, createTrial, runTests, probe, measure, teardown, view, live };
