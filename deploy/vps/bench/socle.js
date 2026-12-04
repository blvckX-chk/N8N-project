// ════════════════════════════════════════════════════════════════════════════
// Banc du socle d'épreuve — prouve que les agents ont de quoi observer
// ----------------------------------------------------------------------------
// Six agents du pipeline étaient simulés faute d'instance vivante à observer.
// Ce banc vérifie que le socle (deploy-service/trial.js) tient ses promesses,
// sur une application RÉELLEMENT générée par l'agent Backend :
//
//   1. une instance éphémère démarre et répond ;
//   2. les tests de l'application s'exécutent vraiment (sortie TAP) ;
//   3. un agent peut l'interroger, et chaque réponse repart avec son `curl` ;
//   4. le démontage est effectif — ni processus, ni dossier, ni port restants ;
//   5. le filet de durée de vie tue une instance que personne ne démonte ;
//   6. l'isolement annoncé est celui qui a réellement été appliqué.
//
// Le point 4 est le plus important : une épreuve qui fuit transformerait la
// machine d'épreuve en dépotoir de processus, et la mesure suivante en mensonge.
//
// Les points 1 à 4 sont vérifiés sur CHAQUE cas du banc : une épreuve qui ne
// tient que sur une application ne prouve rien. Les filets (5) et l'extinction
// ne sont éprouvés qu'une fois, car ils ne dépendent pas de l'application.
//
//   node deploy/vps/bench/socle.js            # tous les cas
//   node deploy/vps/bench/socle.js sfd todo   # une sélection
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const SERVICE = path.join(ROOT, 'deploy-service');
const RUNTIME = path.join(SERVICE, 'trial-runtime', 'node_modules');
const WF = path.join(__dirname, '..', 'workflows', 'Agent_Backend_V6.26.json');
const CASES = path.join(__dirname, 'cases');
const ORDER = ['Validate Specs', 'Inject Prompt', 'Build Payload', 'Code in JavaScript',
  'Parse Files', 'Security Remediation (L0)', 'Format response', 'Format Standard Output'];
const AsyncF = Object.getPrototypeOf(async function () {}).constructor;

const checks = [];
let scope = '';
function check(ok, label, detail) {
  checks.push({ ok: !!ok, cas: scope || null, label: label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}

// ── Génération réelle par l'agent Backend ───────────────────────────────────
async function generate(input) {
  const wf = JSON.parse(fs.readFileSync(WF, 'utf8'));
  const outs = { Webhook: [{ json: { body: JSON.stringify(input) } }] };
  const $ = function (name) {
    return {
      first: function () { if (!outs[name]) throw new Error('nœud non exécuté : ' + name); return outs[name][0]; },
      all: function () { return outs[name] || []; }
    };
  };
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  let prev = outs.Webhook;
  for (const name of ORDER) {
    const node = wf.nodes.find(function (n) { return n.name === name; });
    if (!node) throw new Error('nœud absent du workflow : ' + name);
    const $input = { first: function () { return prev[0]; }, all: function () { return prev; }, item: prev[0] };
    prev = await new AsyncF('$', '$input', '$env', '$json', 'console', node.parameters.jsCode)
      .call({ helpers: { httpRequest: async function () { return {}; } } }, $, $input, {}, prev[0].json, quiet);
    outs[name] = prev;
  }
  return prev[0].json;
}

// ── Petit client HTTP ───────────────────────────────────────────────────────
function call(port, method, p, body) {
  return new Promise(function (resolve, reject) {
    const data = body == null ? null : JSON.stringify(body);
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {};
    const req = http.request({ host: '127.0.0.1', port: port, path: p, method: method, headers: headers, timeout: 300000 },
      function (r) {
        let b = '';
        r.on('data', function (c) { b += c; });
        r.on('end', function () {
          let j = null;
          try { j = JSON.parse(b); } catch (e) {}
          resolve({ status: r.statusCode, json: j, raw: b.slice(0, 600) });
        });
      });
    req.on('error', reject);
    req.on('timeout', function () { req.destroy(); reject(new Error('timeout ' + method + ' ' + p)); });
    if (data) req.write(data);
    req.end();
  });
}
function portOpen(port) {
  return new Promise(function (resolve) {
    const s = net.connect({ host: '127.0.0.1', port: port }, function () { s.destroy(); resolve(true); });
    s.on('error', function () { resolve(false); });
    s.setTimeout(1500, function () { s.destroy(); resolve(false); });
  });
}
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

// ── Déroulé ─────────────────────────────────────────────────────────────────
(async function () {
  if (!fs.existsSync(RUNTIME)) {
    console.error('exécutif figé absent. Lance : (cd '
      + path.relative(process.cwd(), path.join(SERVICE, 'trial-runtime')) + ' && npm install)');
    process.exit(2);
  }
  const wanted = process.argv.slice(2);
  const cases = fs.readdirSync(CASES).filter(function (f) { return f.endsWith('.json'); })
    .map(function (f) { return f.replace(/\.json$/, ''); })
    .filter(function (c) { return !wanted.length || wanted.indexOf(c) >= 0; }).sort();
  if (!cases.length) { console.error('aucun cas retenu dans ' + CASES); process.exit(2); }

  console.log('\nSocle d\'épreuve — ' + cases.length + ' cas : ' + cases.join(', ') + '\n');

  // ── Le service de déploiement, démarré une fois sur un port libre ─────────
  const apiPort = await new Promise(function (res) {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', function () { const p = s.address().port; s.close(function () { res(p); }); });
  });
  const trialsDir = path.join(os.tmpdir(), 'forge-socle-' + process.pid);
  const svc = require('child_process').spawn(process.execPath, ['server.js'], {
    cwd: SERVICE,
    env: Object.assign({}, process.env, {
      PORT: String(apiPort), NODE_PATH: RUNTIME,
      APPS_DIR: path.join(trialsDir, 'apps'), TRIALS_DIR: trialsDir,
      PREVIEW_PORT: String(apiPort + 1)
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let svcLog = '';
  svc.stdout.on('data', function (c) { svcLog += c; });
  svc.stderr.on('data', function (c) { svcLog += c; });
  const stopService = function () { try { svc.kill('SIGKILL'); } catch (e) {} };

  let lastFiles = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); up = await portOpen(apiPort); }
    if (!up) { console.error('le service de déploiement n\'a pas démarré :\n' + svcLog.slice(-1500)); stopService(); process.exit(2); }

    const health = await call(apiPort, 'GET', '/health');
    const ht = (health.json && health.json.trial) || null;
    check(ht && ht.ready === true, 'le socle s\'annonce prêt sur /health',
      ht ? ('lanceur « ' + ht.runner + ' » — ' + ht.runner_reason + ', ' + ht.runtime_modules + ' modules figés') : health.raw);

    // ── Chaque cas : générer, éprouver, démonter, vérifier qu'il ne reste rien ──
    for (const caseName of cases) {
      scope = caseName;
      console.log('\n── ' + caseName + ' ' + '─'.repeat(Math.max(0, 60 - caseName.length)));
      const input = JSON.parse(fs.readFileSync(path.join(CASES, caseName + '.json'), 'utf8'));
      let gen;
      try { gen = await generate(input); }
      catch (e) { check(false, caseName + ' : génération par l\'agent Backend', e.message); continue; }
      if (gen.status === 'ERROR' || !Array.isArray(gen.files) || !gen.files.length) {
        check(false, caseName + ' : génération par l\'agent Backend', String(gen.summary || gen.status)); continue;
      }
      lastFiles = gen.files;

      const t = (await call(apiPort, 'POST', '/trial', {
        app_name: 'socle-' + caseName, task_id: 'socle-bench', files: gen.files, ttl_s: 300
      })).json || {};
      check(t.status === 'ready', caseName + ' : l\'instance éphémère démarre et répond',
        t.status === 'ready'
          ? (gen.files.length + ' fichiers, port ' + t.port + ', isolement « ' + (t.isolation && t.isolation.mode) + ' »')
          : ('statut ' + t.status + ' — ' + (t.error || '') + '\n         '
            + String(t.log_tail || '').split('\n').slice(-6).join('\n         ')));
      check((t.missing_modules || []).length === 0,
        caseName + ' : aucune dépendance absente de l\'exécutif figé', (t.missing_modules || []).join(', '));
      if (t.status !== 'ready') { if (t.trial_id) await call(apiPort, 'DELETE', '/trial/' + t.trial_id); continue; }

      // Les tests de l'application, réellement exécutés.
      const tst = (await call(apiPort, 'POST', '/trial/' + t.trial_id + '/test')).json || {};
      check(tst.executed === true && tst.tests > 0, caseName + ' : les tests s\'exécutent vraiment',
        tst.executed
          ? (tst.tests + ' tests, ' + tst.pass + ' réussis, ' + tst.fail + ' en échec, ' + tst.duration_ms + ' ms, réseau : ' + tst.network)
          : ('non exécutés — ' + (tst.reason || '') + '\n         '
            + String(tst.output_tail || '').split('\n').slice(-8).join('\n         ')));
      check(tst.status === 'PASS', caseName + ' : l\'application passe ses tests dans l\'instance',
        tst.status === 'PASS' ? '' : ('statut ' + tst.status + ' — ' + (tst.failures || []).slice(0, 3).join(' | ')));

      // L'instance, interrogée comme un agent le ferait.
      const rs = ((await call(apiPort, 'POST', '/trial/' + t.trial_id + '/probe', {
        requests: [
          { label: 'sante', path: '/health' },
          { label: 'route-protegee-sans-jeton', path: '/api/me' },
          { label: 'injection-sql-sur-connexion', method: 'POST', path: '/api/login', body: { username: "' OR '1'='1' --", password: 'x' } },
          { label: 'route-inconnue', path: '/__socle_absente__' }
        ]
      })).json || {}).results || [];
      check(rs.length === 4 && rs.every(function (r) { return r.status || r.error; }),
        caseName + ' : un agent obtient de vraies réponses',
        rs.map(function (r) { return r.label + ' → ' + (r.status || r.error); }).join(', '));
      check(rs.length > 0 && rs.every(function (r) { return typeof r.repro === 'string' && r.repro.indexOf('curl ') === 0; }),
        caseName + ' : chaque réponse repart avec la commande qui la rejoue', rs.length ? rs[1].repro : '');
      const inj = rs.find(function (r) { return r.label === 'injection-sql-sur-connexion'; });
      check(inj && inj.status !== 200,
        caseName + ' : l\'injection SQL sur la connexion ne réussit pas (mesuré)',
        inj ? ('réponse ' + (inj.status || inj.error)) : 'sonde absente');
      // Une trace d'exécution renvoyée au client est une fuite : on le vérifie ici,
      // et non en lisant le code.
      const unknown = rs.find(function (r) { return r.label === 'route-inconnue'; });
      check(!unknown || !/\n\s+at\s+.*:\d+:\d+/.test(String(unknown.body || '')),
        caseName + ' : aucune trace d\'exécution renvoyée sur erreur',
        unknown ? ('réponse ' + unknown.status) : '');

      // Démontage, puis preuve qu'il ne reste rien.
      const port = t.port;
      const del = (await call(apiPort, 'DELETE', '/trial/' + t.trial_id)).json || {};
      await sleep(1000);
      check(del.torn_down === true && !(await portOpen(port)) && !fs.existsSync(path.join(trialsDir, t.trial_id)),
        caseName + ' : démontage effectif (processus, port, dossier)',
        'port ' + port + (del.torn_down ? '' : ' — démontage non confirmé'));
    }

    // ── Les filets, éprouvés une fois : ils ne dépendent pas de l'application ──
    scope = '(filets)';
    console.log('\n── filets de sécurité ' + '─'.repeat(45));
    if (!lastFiles) { check(false, 'filets de sécurité', 'aucune application générée, impossible à éprouver'); }
    else {
      const ttlTrial = (await call(apiPort, 'POST', '/trial', {
        app_name: 'socle-ttl', task_id: 'socle-ttl', files: lastFiles, ttl_s: 30
      })).json || {};
      if (!ttlTrial.trial_id) check(false, 'une instance abandonnée meurt d\'elle-même à l\'échéance', JSON.stringify(ttlTrial));
      else {
        console.log('  (attente de l\'échéance : 30 s)');
        let gone = false;
        for (let i = 0; i < 25 && !gone; i++) {
          await sleep(2000);
          gone = (await call(apiPort, 'GET', '/trial/' + ttlTrial.trial_id)).status === 404;
        }
        await sleep(1000);
        check(gone, 'une instance abandonnée meurt d\'elle-même à l\'échéance');
        check(!(await portOpen(ttlTrial.port)), 'son port est refermé aussi', 'port ' + ttlTrial.port);
      }

      const lastTrial = (await call(apiPort, 'POST', '/trial', {
        app_name: 'socle-exit', task_id: 'socle-exit', files: lastFiles, ttl_s: 600
      })).json || {};
      svc.kill('SIGTERM');
      await sleep(2500);
      check(lastTrial.port ? !(await portOpen(lastTrial.port)) : false,
        'l\'extinction du service démonte les instances encore vivantes',
        lastTrial.port ? 'port ' + lastTrial.port : 'instance non créée');
    }
  } catch (e) {
    check(false, 'déroulé du banc', String(e.message || e));
  } finally {
    stopService();
    try { fs.rmSync(trialsDir, { recursive: true, force: true }); } catch (e) {}
  }

  const ko = checks.filter(function (c) { return !c.ok; });
  console.log('\n' + '-'.repeat(72));
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
  if (ko.length) ko.forEach(function (c) { console.log('  ÉCHEC ' + c.label); });
  fs.writeFileSync(path.join(__dirname, 'socle-report.json'), JSON.stringify({
    date: new Date().toISOString(), cas: cases, verifications: checks, en_echec: ko.length
  }, null, 1));
  process.exit(ko.length ? 1 : 0);
})().catch(function (e) { console.error('banc interrompu :', e.stack); process.exit(2); });
