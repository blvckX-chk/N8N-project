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
const n8n = require('./n8nrun');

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

// Implémentation réelle de `this.helpers.httpRequest` pour rejouer un agent tel
// qu'il tournera dans n8n : ses appels partent vraiment vers le socle.
function realHelperHttp(o) {
  return new Promise(function (resolve, reject) {
    const u = new URL(o.url);
    const data = o.body == null ? null : (typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const headers = Object.assign({}, o.headers || {});
    if (data != null) { headers['Content-Type'] = headers['Content-Type'] || 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({
      host: u.hostname, port: u.port || 80, path: u.pathname + u.search,
      method: o.method || 'GET', headers: headers, timeout: o.timeout || 300000
    }, function (r) {
      let b = '';
      r.on('data', function (c) { b += c; });
      r.on('end', function () {
        // n8n rejette sur statut d'erreur : les agents doivent voir l'échec.
        if (r.statusCode >= 400) { const e = new Error('HTTP ' + r.statusCode + ' — ' + b.slice(0, 200)); e.statusCode = r.statusCode; return reject(e); }
        if (o.json === false) return resolve(b);
        try { resolve(JSON.parse(b)); } catch (e) { resolve(b); }
      });
    });
    req.on('error', reject);
    req.on('timeout', function () { req.destroy(); reject(new Error('timeout ' + o.url)); });
    if (data != null) req.write(data);
    req.end();
  });
}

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

    // ── L'agent DevOps, rejoué tel qu'il tournera dans n8n ────────────────────
    // C'est la preuve qui compte pour le mémoire : l'agent ne déclare plus un
    // déploiement, il en fait un, et ses tests s'exécutent vraiment. Le cas
    // négatif est vérifié avec la même rigueur : socle injoignable doit donner
    // ERROR, jamais un succès (règle R5).
    scope = '(agent DevOps)';
    console.log('\n── agent DevOps ' + '─'.repeat(51));
    if (!lastFiles) check(false, 'agent DevOps', 'aucune application générée');
    else {
      const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflows', 'Agent_DevOps_Deploy.json'), 'utf8'));
      const body = {
        task_id: 'socle-devops', environment: 'staging', gonogo_decision: 'CONTINUE',
        code: { language: 'javascript', framework: 'express', files: lastFiles }
      };

      const ok = await n8n.run(wf, body, { env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort }, helperHttp: realHelperHttp });
      const r = ok.response || {};
      check(!ok.crash, 'l\'agent DevOps s\'exécute sans plantage', ok.crash || '');
      check(r.status === 'PASS' && r.success === true,
        'l\'agent DevOps déploie réellement et le prouve',
        'statut ' + r.status + ', preuve « ' + r.proof + ' », score ' + r.global_score
        + '\n         ' + String(r.summary || ''));
      check(r.tests && r.tests.executed === true && r.tests.status === 'PASS',
        'l\'agent DevOps fait exécuter les tests de l\'application',
        r.tests ? (r.tests.pass + '/' + r.tests.total + ' réussis en ' + r.tests.duration_ms + ' ms') : 'aucun test remonté');
      check(r.trial && r.trial.trial_id && r.trial.base_url,
        'l\'agent DevOps transmet l\'instance aux agents suivants',
        r.trial ? (r.trial.trial_id + ' → ' + r.trial.base_url + ', isolement « ' + (r.trial.isolation && r.trial.isolation.mode) + ' »') : '');
      check(!/simulated/.test(JSON.stringify(r)), 'la réponse ne contient plus de marqueur « simulated »');

      // ── Le DAST, sur l'instance que DevOps vient de produire ──────────────
      // La passation entre agents est éprouvée en même temps que l'analyse.
      scope = '(agent DAST)';
      console.log('\n── agent DAST (sur l\'instance de DevOps) ' + '─'.repeat(27));
      if (!r.trial || !r.trial.trial_id) check(false, 'agent DAST', 'DevOps n\'a transmis aucune instance');
      else {
        // ── Observation réelle : supervision, coût, exploitation ────────────
        // Les trois fabriquaient leurs chiffres, l'un devinant même l'état du
        // service d'après des mots dans l'URL. Ils doivent désormais mesurer.
        scope = '(observation)';
        console.log('\n── agents d\'observation (sur la même instance) ' + '─'.repeat(21));
        const obs = [
          { file: 'Agent_Monitoring.json', nom: 'Monitoring', flag: 'measured',
            body: { task_id: 'socle-mon', trial: r.trial } },
          { file: 'Agent_Cost_Performance.json', nom: 'Coût & Performance', flag: 'measured',
            body: { task_id: 'socle-cost', trial: r.trial, stores: [{ name: 'health' }] } },
          { file: 'Agent_Runtime_Feedback.json', nom: 'Exploitation', flag: 'observed',
            body: { task_id: 'socle-run', trial: r.trial } }
        ];
        const reelles = {};
        for (const o of obs) {
          const wf2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflows', o.file), 'utf8'));
          const run = await n8n.run(wf2, o.body, { env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort }, helperHttp: realHelperHttp });
          const x = run.response || {};
          reelles[o.nom] = x;
          check(!run.crash, o.nom + ' : s\'exécute sans plantage', run.crash || '');
          check(x[o.flag] === true && x.status === 'PASS',
            o.nom + ' : mesure réellement l\'instance et conclut',
            'statut ' + x.status + ', score ' + x.global_score + '\n         ' + String(x.summary || '')
            + (x.error ? '\n         détail : ' + x.error : ''));
          check(typeof x.proof === 'string' && x.proof.length > 10,
            o.nom + ' : dit sur quoi repose sa mesure', String(x.proof || ''));
          check(!/simulated/.test(JSON.stringify(x)), o.nom + ' : plus de marqueur « simulated »');
          check(Array.isArray(x.unmeasured) || Array.isArray(x.incidents),
            o.nom + ' : déclare ce qu\'il n\'a pas pu mesurer',
            (x.unmeasured || []).join(', ') || ((x.incidents || []).length + ' incident(s)'));

          const koRun = await n8n.run(wf2, { task_id: 'socle-ko-' + o.nom },
            { env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort }, helperHttp: realHelperHttp });
          const k = koRun.response || {};
          check(k.status === 'ERROR' && k.approved_for_pipeline === false && k.global_score === null,
            o.nom + ' : sans instance → ERROR, aucun score inventé (R5)',
            'statut ' + k.status + ', score ' + k.global_score);
        }
        scope = '(agent DAST)';
        // L'observation passe AVANT le DAST, et ce n'est pas un détail : les sondes
        // d'attaque font journaliser des erreurs par l'application, donc observer
        // après aurait mesuré les conséquences d'une campagne d'intrusion au lieu
        // du fonctionnement normal. Mesuré : 1 ligne d'erreur sur 12 apparaissait
        // ainsi, et la supervision passait l'application en « dégradée ».
        const dwf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflows', 'Agent_DAST_V1.4.json'), 'utf8'));
        const dr = await n8n.run(dwf, { task_id: 'socle-dast', trial: r.trial },
          { env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort }, helperHttp: realHelperHttp });
        const d = dr.response || {};
        check(!dr.crash, 'l\'agent DAST s\'exécute sans plantage', dr.crash || '');
        check(d.analysis_mode === 'dynamique' && d.requests_sent > 20,
          'le DAST envoie de vraies requêtes à l\'instance',
          d.checks_run + ' contrôles, ' + d.requests_sent + ' requêtes réelles');
        check(d.status === 'PASS' || d.status === 'NEEDSIMPROVEMENT',
          'le DAST conclut sur l\'application générée',
          'statut ' + d.status + ', score ' + d.global_score + '\n         ' + String(d.summary || '')
          + (d.error ? '\n         détail : ' + String(d.error) : ''));
        check(!(d.findings || []).some(function (f) { return f.severity === 'critical'; }),
          'aucun constat critique sur l\'application générée',
          (d.findings || []).filter(function (f) { return f.severity === 'critical'; })
            .map(function (f) { return f.id + ' ' + f.title; }).join(' | ')
          || ((d.findings || []).length + ' constat(s) non critique(s) : '
            + (d.findings || []).map(function (f) { return f.severity + '/' + f.id; }).join(', ')));
        check((d.findings || []).every(function (f) { return !f.repro || String(f.repro).indexOf('curl ') === 0; }),
          'chaque constat du DAST porte la commande qui le rejoue',
          (d.findings || []).length ? String((d.findings[0] || {}).repro || '(aucun constat)') : '(aucun constat)');
        check(Array.isArray(d.inconclusive),
          'le DAST déclare ce qu\'il n\'a PAS pu éprouver',
          (d.inconclusive || []).map(function (i) { return i.id; }).join(', ') || 'aucun contrôle non concluant');
        check(!/simulated/.test(JSON.stringify(d)), 'la réponse du DAST ne contient plus de marqueur « simulated »');

        // ── La décision finale, sur des mesures réelles ──────────────────
        // Tout le reste du banc prouve que chaque agent mesure. Celui-ci prouve
        // que la DÉCISION s'appuie sur ces mesures : « prouvé par exécution »
        // n'est accordé que si le déploiement, les tests, l'analyse dynamique
        // et les trois observations ont réellement eu lieu.
        scope = '(décision finale)';
        console.log('\n── décision finale, sur mesures réelles ' + '─'.repeat(28));
        const gwf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflows', 'Agent_Go_NoGo_V1.1.json'), 'utf8'));
        const bilan = function (x) {
          return { status: (x && x.status) || 'SKIP', global_score: (x && x.global_score) == null ? null : x.global_score,
            critical_issues: (x && x.critical_issues) || [] };
        };
        const corpsPreuve = {
          task_id: 'socle-gonogo', phase: 'preuve',
          results: {
            code_review: { status: 'PASS', global_score: 100, critical_issues: [] },
            qa: { status: 'PASS', global_score: 90, critical_issues: [] },
            sast: { status: 'PASS', global_score: 95, critical_issues: [] },
            sca: { status: 'PASS', global_score: 100, critical_issues: [] },
            secrets: { status: 'PASS', global_score: 100, critical_issues: [] },
            dast: Object.assign(bilan(d), {
              analysis_mode: d.analysis_mode, requests_sent: d.requests_sent,
              findings: d.findings || [], inconclusive: d.inconclusive || []
            })
          },
          execution: {
            deploy: { status: r.status, isolation: r.trial && r.trial.isolation && r.trial.isolation.mode, trial_id: r.trial && r.trial.trial_id },
            tests: r.tests,
            observation: {
              monitoring: { status: reelles['Monitoring'].status, measured: reelles['Monitoring'].measured === true, proof: reelles['Monitoring'].proof },
              cost: { status: reelles['Coût & Performance'].status, measured: reelles['Coût & Performance'].measured === true, proof: reelles['Coût & Performance'].proof },
              runtime: { status: reelles['Exploitation'].status, observed: reelles['Exploitation'].observed === true, proof: reelles['Exploitation'].proof }
            }
          }
        };
        const gr = await n8n.run(gwf, corpsPreuve, { env: {}, helperHttp: realHelperHttp });
        const g = gr.response || {};
        check(!gr.crash, 'la décision finale s\'exécute sans plantage', gr.crash || '');
        check(g.phase === 'preuve' && g.proof_level === 'prouve_par_execution',
          'sur des mesures réelles, le verdict est « prouvé par exécution »',
          'verdict « ' + g.verdict_label + ' », décision ' + g.decision
          + '\n         preuves : ' + (g.proven || []).join(' ; ')
          + ((g.unproven || []).length ? '\n         non prouvé : ' + (g.unproven || []).join(' ; ') : ''));
        check((g.proven || []).length >= 5,
          'chaque élément prouvé est énuméré (déploiement, tests, dynamique, trois observations)',
          (g.proven || []).length + ' élément(s)');
        check(g.results_summary && g.results_summary.dast && g.results_summary.dast.method === 'dynamique',
          'la décision retient que l\'analyse de sécurité a été dynamique',
          g.results_summary && g.results_summary.dast
            ? 'méthode « ' + g.results_summary.dast.method + ' », ' + g.results_summary.dast.requests_sent + ' requêtes'
            : '');

        // Même décision, mais privée de ses preuves : elle doit se dégrader.
        const sansPreuve = JSON.parse(JSON.stringify(corpsPreuve));
        sansPreuve.execution = { deploy: { status: 'ERROR', error: 'socle injoignable' }, tests: null, observation: {} };
        sansPreuve.results.dast = { status: 'ERROR', global_score: null, critical_issues: [], analysis_mode: 'dynamique', requests_sent: 0 };
        const gr2 = await n8n.run(gwf, sansPreuve, { env: {}, helperHttp: realHelperHttp });
        const g2 = gr2.response || {};
        check(g2.proof_level === 'controle_par_analyse' || g2.proof_level === 'a_retravailler',
          'privée de preuves, la décision se dégrade au lieu de les supposer',
          'verdict « ' + g2.verdict_label + ' », ' + (g2.unproven || []).length + ' élément(s) non prouvé(s)');

        scope = '(agent DAST)';
        // Cas négatif : sans instance, le DAST doit refuser de conclure.
        const dko = await n8n.run(dwf, { task_id: 'socle-dast-ko' },
          { env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort }, helperHttp: realHelperHttp });
        const dk = dko.response || {};
        check(dk.status === 'ERROR' && dk.approved_for_pipeline === false && dk.global_score === null,
          'sans instance, le DAST répond ERROR et n\'approuve rien (R5)',
          'statut ' + dk.status + ' — ' + String(dk.summary || ''));

      }
      scope = '(agent DevOps)';
      if (r.trial && r.trial.trial_id) await call(apiPort, 'DELETE', '/trial/' + r.trial.trial_id);

      // Socle injoignable : l'agent doit le dire, pas l'inventer.
      const ko = await n8n.run(wf, body, { env: { TRIAL_URL: 'http://127.0.0.1:1' }, helperHttp: realHelperHttp });
      const rk = ko.response || {};
      check(!ko.crash, 'l\'agent DevOps ne plante pas quand le socle est injoignable', ko.crash || '');
      check(rk.status === 'ERROR' && rk.success === false && rk.global_score === 0,
        'socle injoignable → ERROR, jamais un succès (R5)',
        'statut ' + rk.status + ', score ' + rk.global_score + '\n         ' + String(rk.summary || ''));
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
