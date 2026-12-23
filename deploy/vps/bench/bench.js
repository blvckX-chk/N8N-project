// Banc d'essai des agents : chaque workflow est exécuté tel qu'importé dans n8n.
// Usage : node deploy/vps/bench/bench.js <dossier d'une app générée décompressée> [nom d'agent]
// Rejoue chaque workflow tel qu'importé dans n8n (LLM et services externes simulés) sur une
// entrée réelle, une entrée vide et un corps illisible ; rapport dans report.json.
'use strict';
const fs = require('fs'), path = require('path'); const { run } = require('./n8nrun');
const { fixtures, S, SE, LLM_OK, helperHttp, W } = require('./agents-fixtures');
const APP = process.argv[2];
// Un banc qui plante sur une trace de pile au lieu de dire ce qu'il attend
// fait perdre du temps à chaque fois. Il dit ce qu'il lui manque.
if (!APP || !fs.existsSync(APP) || !fs.statSync(APP).isDirectory()) {
  console.error('Banc des agents — il manque le dossier d\'une application générée décompressée.');
  console.error('  node deploy/vps/bench/bench.js <dossier app> [nom d\'agent]');
  console.error('  Pour en produire : node deploy/vps/bench/apps.js  (écrit dans /tmp/forge-bench-apps)');
  process.exit(2);
}

// Les entrées d'épreuve vivent dans agents-fixtures.js, partagées avec le banc
// de l'adversaire modèle : une seule source, pas deux vérités.
const { AGENTS, SPEC, T, files, code, backendFiles, NORM, QA_LLM, DOC_LLM, ARCH_LLM, FAKE_LEAK } = fixtures(APP);

function httpMock(mode, compteur) {
  return async (name, url, body) => {
    url = String(url || '');
    if (/osv\.dev/.test(url)) return { results: [] };
    if (/semgrep|\/scan/.test(url)) return { results: [], errors: [] };
    if (/chat\/completions|tchavi|groq|openai|mistral|anthropic/i.test(url) || /LLM|Mistral|HTTP Request/.test(name)) {
      // Compter les appels de modèle. Sans ce compte, on ne peut pas
      // distinguer « l'agent a appelé le modèle et a quand même dit PASS » de
      // « l'agent n'a pas appelé le modèle, donc son PASS est honnête ».
      // Accuser sans savoir si le chemin a été emprunté, c'est accuser à tort.
      if (compteur) compteur.n++;
      if (mode === 'llm_down') return { __error: 'HTTP 503 (simulé)' };
      if (mode === 'llm_garbage') return LLM_OK('ceci n’est pas du JSON');
      // Une réponse PARSABLE mais VIDE : le cas qui a ouvert la porte
      // Go/No-Go le 10 décembre 2026 sur une revue qualité jamais faite.
      // Un modèle silencieux ne doit pas valoir « rien à signaler ».
      if (mode === 'llm_vide') return LLM_OK('{}');
      // Une réponse peut dépendre de la requête, comme celle d'un vrai modèle.
      return LLM_OK(typeof mode === 'function' ? mode(body) : mode);
    }
    return { ok: true };
  };
}

(async () => {
  const only = process.argv[3]; const report = {};
  for (const [label, [file, cases, llm]] of Object.entries(AGENTS)) {
    if (only && label !== only) continue;
    const fp = fs.readdirSync(W).find(x => x.startsWith(file.replace(/_V[\d.]+\.json$/, '').replace(/\.json$/, '')) && x.endsWith('.json')) || file;
    const wf = JSON.parse(fs.readFileSync(W + fp, 'utf8'));
    const allCases = Object.assign({}, cases, { vide: cases.vide || S({}), illisible: 'pas du json' });
    const modes = llm ? [['llm_ok', llm], ['llm_down', 'llm_down'], ['llm_garbage', 'llm_garbage'], ['llm_vide', 'llm_vide']] : [['-', null]];
    report[label] = { workflow: wf.name, runs: [] };
    for (const [cname, body] of Object.entries(allCases)) for (const [mname, mode] of modes) {
      // Les modes de modèle s'appliquent à toutes les entrées DÉCLARÉES : une
      // entrée qui contourne le modèle (l'Architecte avec contexte structuré)
      // ne doit pas être la seule à éprouver son chemin LLM. Seules les deux
      // entrées ajoutées d'office (vide, illisible) en restent dispensées.
      if ((cname === 'vide' || cname === 'illisible') && mname !== '-' && mname !== 'llm_ok') continue;
      const compteur = { n: 0 };
      let r; try { r = await run(wf, null, { rawBody: body, http: httpMock(mode, compteur), helperHttp, env: {} }); } catch (e) { r = { crash: e.message, trace: [] }; }
      const resp = r.response || {}; const j = resp.json || resp;
      report[label].runs.push({ cas: cname, llm: mname, appels_llm: compteur.n, crash: r.crash || null, agent: j.agent || null, _version: j._version || null, status: j.status || j.verdict || j.decision || j.operation || null, score: j.global_score != null ? j.global_score : null, degraded: j.degraded || j._llm_fallback || null, cles: Object.keys(j).slice(0, 14).join(','), fin: r.trace.slice(-2).join(' > '), apercu: JSON.stringify(j).slice(0, 160) });
    }
  }
  // ── R5 : une réponse vide du modèle n'est jamais un succès ─────────────
  // Le 10 décembre 2026, la QA rendait PASS sur un « {} » et la porte
  // Go/No-Go s'ouvrait sur une revue qui n'avait pas eu lieu. Le garde-fou
  // existant n'attrapait que l'illisible. On contrôle donc tous les agents
  // qui appellent un modèle, sur le mode « vide ».
  const vides = [];
  Object.entries(report).forEach(function ([label, v]) {
    if (label.charAt(0) === '_') return;
    (v.runs || []).forEach(function (r) {
      if (r.llm !== 'llm_vide') return;
      // Un agent qui n'a pas appelé le modèle n'a rien à se reprocher : son
      // PASS vient de son chemin déterministe.
      if (!r.appels_llm) return;
      if (String(r.status || '').toUpperCase() === 'PASS' && !r.degraded) {
        vides.push(label + ' rend ' + r.status + ' sur une réponse vide du modèle');
      }
    });
  });
  report._pass_sur_reponse_vide = vides;

  // Un contrôle conditionné à « l'agent a appelé le modèle » passe à VIDE si
  // aucune entrée ne l'y conduit. C'est arrivé à l'Architecte : le contrôle
  // R5 le déclarait sain sans l'avoir jamais éprouvé. Un agent qui a un
  // chemin LLM doit l'avoir emprunté au moins une fois sur réponse vide.
  const jamaisEprouves = Object.entries(AGENTS).filter(function ([label, def]) {
    if (!def[2] || !report[label]) return false;
    return !(report[label].runs || []).some(function (r) { return r.llm === 'llm_vide' && r.appels_llm > 0; });
  }).map(function ([label]) { return label; });
  report._chemin_llm_jamais_eprouve = jamaisEprouves;

  // ── R6 : la version annoncée doit être celle du nom du workflow ─────────
  // La revue affirmait « 0 » sur cette mesure depuis le 24 novembre. Le
  // 7 décembre 2026, SIX agents annonçaient une version fausse — dont le
  // Backend, qui se présentait en 6.53 sous le nom « V6.58 ». Personne ne
  // l'avait vu parce que le banc IMPRIMAIT la version sans jamais échouer
  // dessus : une mesure qui ne peut pas échouer a cessé de mesurer. On la
  // contrôle donc sur TOUS les workflows du dossier, exercés ou non.
  const incoherentes = [];
  fs.readdirSync(W).filter(f => /\.json$/.test(f)).forEach(function (f) {
    let w; try { w = JSON.parse(fs.readFileSync(W + f, 'utf8')); } catch (e) { return; }
    const m = /V(\d+\.\d+)$/.exec(String(w.name || ''));
    if (!m) return;
    const brut = JSON.stringify(w);
    const vues = Array.from(new Set((brut.match(/_version['"]?\s*:\s*\\?['"](\d+\.\d+)\\?['"]/g) || [])
      .map(x => (x.match(/(\d+\.\d+)/) || [])[1]).filter(Boolean)));
    const faux = vues.filter(v => v !== m[1]);
    if (faux.length) incoherentes.push(w.name + ' annonce ' + faux.join(', ') + ' (attendu ' + m[1] + ')');
  });
  report._versions_incoherentes = incoherentes;
  fs.writeFileSync(path.join(process.env.BENCH_OUT || __dirname, 'report.json'), JSON.stringify(report, null, 1));
  for (const [k, v] of Object.entries(report)) { if (k.charAt(0) === '_') continue; console.log('### ' + k + ' — ' + v.workflow); v.runs.forEach(x => console.log('  ' + (x.cas + '/' + x.llm).padEnd(22) + (x.crash ? 'CRASH ' + x.crash.slice(0, 90) : ('statut=' + x.status + ' score=' + x.score + ' v=' + x._version + (x.degraded ? ' dégradé' : '') + ' | fin: ' + x.fin)).slice(0, 200))); }
  console.log('');
  if (jamaisEprouves.length) {
    console.log('ÉCHEC — chemin LLM jamais éprouvé sur réponse vide : ' + jamaisEprouves.join(', ')
      + ' (aucune entrée ne conduit au modèle : le contrôle R5 passerait à vide)');
    process.exit(1);
  }
  if (vides.length) {
    console.log('ÉCHEC — ' + vides.length + ' agent(s) rendent un succès sur une réponse VIDE du modèle (R5) :');
    vides.forEach(x => console.log('  · ' + x));
    process.exit(1);
  }
  console.log('R5 — aucun agent ne rend un succès sur une réponse vide du modèle');
  if (incoherentes.length) {
    console.log('ÉCHEC — ' + incoherentes.length + ' workflow(s) annoncent une version qui ne correspond pas à leur nom (R6) :');
    incoherentes.forEach(x => console.log('  · ' + x));
    process.exit(1);
  }
  console.log('R6 — chaque workflow annonce la version de son nom : ' + fs.readdirSync(W).filter(f => /\.json$/.test(f)).length + ' contrôlés, 0 écart');
})();
