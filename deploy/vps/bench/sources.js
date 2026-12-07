// ════════════════════════════════════════════════════════════════════════════
// Banc des sources officielles — un constat doit être vérifiable ailleurs
// ----------------------------------------------------------------------------
// Pourquoi ce banc existe
//   Jusqu'au 6 décembre 2026, le rapport de sécurité ne portait qu'un code de
//   catégorie (« A01 », « A03 »). Un lecteur — un jury, un auditeur — ne
//   pouvait contrôler aucun constat à la source. Seul le SCA donnait un lien,
//   parce qu'il interroge réellement OSV.
//
//   Le risque, en ajoutant des liens, est d'en inventer : une URL plausible et
//   morte, ou un CWE plausible et faux, est PIRE que pas de référence du tout,
//   parce qu'elle a l'air vérifiée. Ce banc existe pour que cela ne passe pas.
//
// Ce qu'il vérifie, hors réseau (donc reproductible, et sans dépendre de la
// disponibilité d'un site) :
//   1. chaque constat du DAST et du SAST porte au moins une source officielle
//   2. chaque URL citée suit un motif canonique connu — aucune URL libre
//   3. aucun CWE cité n'est dans la liste des mappages INTERDITS par MITRE
//   4. une absence de CWE est DÉCLARÉE, jamais silencieuse (R11)
//   5. le rapport livré contient sa section « vérifier ces constats »
//
// Avec FORGE_SOURCES_RESEAU=1, il va plus loin et demande à chaque URL de
// répondre vraiment (HTTP 200). C'est le contrôle qui prouve qu'un lien est
// vivant, mais il dépend d'Internet : il n'est donc pas dans le passage par
// défaut, et son résultat est annoncé comme tel.
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { run } = require('./n8nrun');

const WFDIR = path.join(__dirname, '..', 'workflows');
const RESEAU = process.env.FORGE_SOURCES_RESEAU === '1';

const checks = [];
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label, detail: detail || '' });
  console.log('  ' + (ok ? 'ok   ' : 'ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
function info(t) { console.log('         · ' + t); }

// ── Motifs canoniques : une URL qui n'en suit aucun est refusée ─────────────
// On n'accepte pas « une URL qui ressemble à de l'OWASP » : on accepte les
// quatre familles que l'on a vérifiées, et rien d'autre.
const MOTIFS = [
  { nom: 'OWASP Top 10 2021', re: /^https:\/\/owasp\.org\/Top10\/A\d\d_2021-[A-Za-z0-9_%\-()]+\/$/ },
  { nom: 'OWASP Cheat Sheet', re: /^https:\/\/cheatsheetseries\.owasp\.org\/cheatsheets\/[A-Za-z0-9_]+_Cheat_Sheet\.html$/ },
  { nom: 'OWASP ASVS', re: /^https:\/\/owasp\.org\/www-project-application-security-verification-standard\/$/ },
  { nom: 'CWE (MITRE)', re: /^https:\/\/cwe\.mitre\.org\/data\/definitions\/\d{1,4}\.html$/ },
  { nom: 'OSV', re: /^https:\/\/osv\.dev\/vulnerability\/[A-Za-z0-9.\-]+$/ },
  { nom: 'CVE Record', re: /^https:\/\/www\.cve\.org\/CVERecord\?id=CVE-\d{4}-\d{4,}$/ },
  { nom: 'NVD', re: /^https:\/\/nvd\.nist\.gov\/vuln\/detail\/CVE-\d{4}-\d{4,}$/ }
];

// ── Statut de mappage des CWE : un relevé daté, pas un souvenir ────────────
// Première version de ce banc, j'avais écrit la liste des CWE interdits DE
// MÉMOIRE — environ deux cent cinquante numéros. C'est précisément la donnée
// inventée que ce banc est censé empêcher de livrer. Elle est remplacée par
// `cwe-mappage.json`, relevé le 6 décembre 2026 dans l'API officielle de
// MITRE, avec sa date et sa source écrites dedans.
//
// MITRE classe chaque CWE : « Allowed », « Allowed-with-Review »,
// « Discouraged » (il existe un mappage plus précis) ou « Prohibited » (ne
// doit pas désigner une vulnérabilité réelle). On ne cite que les deux
// premiers. Le piège relevé : CWE-613, qu'on prendrait spontanément pour
// « jeton sans expiration », est INTERDIT depuis sa dépréciation — MITRE
// renvoie vers la famille CWE-1462.
const MAPPAGE = JSON.parse(fs.readFileSync(path.join(__dirname, 'cwe-mappage.json'), 'utf8'));
function usageDuCwe(n) {
  const e = MAPPAGE.cwe[String(n)];
  return e ? String(e.usage || 'inconnu') : 'non relevé';
}
function cweRefusable(n) {
  const u = usageDuCwe(n).toLowerCase();
  return u.startsWith('prohibit') || u.startsWith('discourag') || u === 'non relevé' || u === 'inconnu';
}

function chargerWorkflow(prefixe) {
  const f = fs.readdirSync(WFDIR).filter(x => x.indexOf(prefixe) === 0 && /\.json$/.test(x))[0];
  if (!f) throw new Error('workflow absent : ' + prefixe);
  return JSON.parse(fs.readFileSync(path.join(WFDIR, f), 'utf8'));
}

// Les tables de références sont dans les nœuds : on les exerce en appelant la
// fonction telle qu'elle est écrite, au lieu d'en relire une copie (R8).
function tableDuNoeud(wf, marqueur) {
  const n = wf.nodes.filter(x => (x.parameters.jsCode || '').indexOf(marqueur) >= 0)[0];
  if (!n) throw new Error('nœud introuvable pour ' + marqueur);
  const code = n.parameters.jsCode;
  const deb = code.indexOf('const _OWASP');
  const fin = code.indexOf('function _enrichir') >= 0
    ? code.indexOf('function _enrichir')
    : code.indexOf('\nfunction note(');
  if (deb < 0 || fin <= deb) throw new Error('bloc de références introuvable');
  const extrait = code.slice(deb, fin);
  const f = new Function(extrait + '\n return { REF: _REF, OWASP: _OWASP, references: _references };');
  return f();
}

// Vérifier la table ne suffit pas : il reste à prouver que le constat la
// TRAVERSE. On extrait donc la fonction qui fabrique le constat et on
// l'appelle, au lieu de se contenter de lire son code.
function noteCableeDast(wf) {
  const n = wf.nodes.filter(x => (x.parameters.jsCode || '').indexOf('findings.push') >= 0)[0];
  const code = n.parameters.jsCode;
  const deb = code.indexOf('const _OWASP');
  const fin = code.indexOf('function skip(');
  const extrait = code.slice(deb, fin);
  // `findings` est déclaré ailleurs dans le nœud : on le fournit au même nom.
  const g = new Function('const findings = [];\n' + extrait
    + '\n note("high","A01-IDOR","A01 Broken Access Control","t","e","r");\n return findings;');
  return g();
}
function enrichirCableSast(wf) {
  const n = wf.nodes.filter(x => (x.parameters.jsCode || '').indexOf('_enrichir') >= 0)[0];
  const code = n.parameters.jsCode;
  const deb = code.indexOf('const _OWASP');
  const fin = code.indexOf('const input = $input.first().json');
  const extrait = code.slice(deb, fin);
  const g = new Function(extrait
    + '\n const l = [{ rule: "SQLI-001", severity: "critical" }, { rule: "HDR-001", severity: "medium" }];'
    + '\n return _enrichir(l);');
  return g();
}

function verifierReferences(nom, ids, references) {
  let sansSource = [], urlInvalides = [], cweInterdits = [], absencesNonDeclarees = [];
  let nbUrl = 0;
  const urls = new Set();
  ids.forEach(function (id) {
    const refs = references(id, null) || [];
    if (!refs.length) { sansSource.push(id); return; }
    let aUneUrl = false, aParleDuCwe = false;
    refs.forEach(function (r) {
      if (r.url) {
        nbUrl++; aUneUrl = true; urls.add(r.url);
        if (!MOTIFS.some(m => m.re.test(r.url))) urlInvalides.push(id + ' → ' + r.url);
        const m = r.url.match(/definitions\/(\d+)\.html$/);
        if (m && cweRefusable(Number(m[1]))) {
          cweInterdits.push(id + ' → CWE-' + m[1] + ' (' + usageDuCwe(Number(m[1])) + ')');
        }
      }
      if (String(r.source).indexOf('CWE') === 0) {
        aParleDuCwe = true;
        if (!r.url && !r.declared) absencesNonDeclarees.push(id);
      }
    });
    if (!aUneUrl) sansSource.push(id);
    if (!aParleDuCwe) absencesNonDeclarees.push(id + ' (CWE jamais évoqué)');
  });
  check(!sansSource.length, nom + ' — chaque constat porte au moins une source officielle',
    sansSource.length ? 'sans source : ' + sansSource.join(', ') : ids.length + ' constats, ' + nbUrl + ' références');
  check(!urlInvalides.length, nom + ' — chaque URL citée suit un motif canonique connu',
    urlInvalides.length ? urlInvalides.join(' ; ') : urls.size + ' URL distinctes, toutes reconnues');
  check(!cweInterdits.length, nom + ' — chaque CWE cité est au mappage autorisé par MITRE',
    cweInterdits.length ? cweInterdits.join(' ; ')
      : 'aucun CWE déprécié, interdit, découragé ou non relevé (relevé du ' + MAPPAGE._releve_le + ')');
  check(!absencesNonDeclarees.length, nom + ' — une absence de CWE est déclarée, jamais tue (R11)',
    absencesNonDeclarees.length ? absencesNonDeclarees.join(', ') : 'toutes les absences sont déclarées');
  return urls;
}

function corpsJson(url) {
  return new Promise(function (res) {
    let fini = false;
    const fin = function (v) { if (!fini) { fini = true; res(v); } };
    const req = https.get(url, { timeout: 25000, headers: { 'Accept': 'application/json' } }, function (r) {
      let buf = '';
      r.on('data', function (d) { buf += d; });
      r.on('end', function () { try { fin(JSON.parse(buf)); } catch (e) { fin({}); } });
    });
    req.on('timeout', function () { req.destroy(); fin({}); });
    req.on('error', function () { fin({}); });
  });
}

function demander(url) {
  return new Promise(function (res) {
    let fini = false;
    const fin = function (v) { if (!fini) { fini = true; res(v); } };
    const req = https.get(url, {
      timeout: 25000,
      // Certains sites officiels refusent un client sans navigateur annoncé
      // (NVD répond 403). On s'annonce de façon générique, sans rien dire de
      // l'utilisateur ni du projet.
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }
    }, function (r) {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
        r.resume();
        const suite = r.headers.location.startsWith('http') ? r.headers.location : new URL(r.headers.location, url).href;
        return demander(suite).then(fin);
      }
      r.resume(); fin(r.statusCode);
    });
    req.on('timeout', function () { req.destroy(); fin('délai dépassé'); });
    req.on('error', function (e) { fin(e.code || e.message); });
  });
}

(async function () {
  console.log('\nBanc des sources officielles — réseau : ' + (RESEAU ? 'ACTIVÉ' : 'coupé (motifs seulement)'));
  console.log('═'.repeat(78));

  // ── DAST ──────────────────────────────────────────────────────────────────
  console.log('\n── Agent DAST');
  const dast = chargerWorkflow('Agent_DAST');
  const tD = tableDuNoeud(dast, 'findings.push');
  const idsD = Object.keys(tD.REF);
  const urlsD = verifierReferences('DAST', idsD, tD.references);

  // ── SAST ──────────────────────────────────────────────────────────────────
  console.log('\n── Agent SAST');
  const sast = chargerWorkflow('Agent_SAST');
  const tS = tableDuNoeud(sast, '_enrichir');
  const idsS = Object.keys(tS.REF);
  const urlsS = verifierReferences('SAST', idsS, tS.references);

  // Toute règle du SAST doit annoncer une catégorie OWASP : cinq n'en avaient
  // aucune, et un constat sans catégorie n'est rattachable à aucun standard.
  const sansCategorie = idsS.filter(function (r) {
    return !(tS.references(r, null) || []).some(function (x) { return x.source === 'OWASP Top 10 2021'; });
  });
  check(!sansCategorie.length, 'SAST — chaque règle annonce sa catégorie OWASP',
    sansCategorie.length ? 'sans catégorie : ' + sansCategorie.join(', ') : idsS.length + ' règles');

  // ── Le câblage : un constat fabriqué par le nœud porte-t-il ses sources ? ─
  console.log('\n── Le constat traverse-t-il la table ?');
  const fD = noteCableeDast(dast);
  check(fD.length === 1 && Array.isArray(fD[0].references) && fD[0].references.length >= 3,
    'DAST — un constat fabriqué par note() repart avec ses références',
    fD.length ? (fD[0].references || []).map(r => r.source).join(', ') : 'aucun constat produit');
  check(fD.length === 1 && (fD[0].references || []).some(r => /cwe\.mitre\.org\/data\/definitions\/639/.test(r.url || '')),
    'DAST — le constat A01-IDOR cite bien CWE-639 (contournement par clé contrôlée)',
    fD.length ? ((fD[0].references || []).filter(r => /cwe/.test(r.source)).map(r => r.ref).join(' ; ')) : '');

  const fS = enrichirCableSast(sast);
  check(fS.length === 2 && fS.every(i => Array.isArray(i.references) && i.references.length >= 3),
    'SAST — un constat passé par _enrichir() repart avec ses références',
    fS.map(i => i.rule + ' : ' + (i.references || []).length + ' réf.').join(', '));
  check(fS.length === 2 && fS[1].owasp === 'A05:2021',
    'SAST — une règle qui n\'annonçait aucune catégorie en reçoit une (HDR-001)',
    'HDR-001 → ' + String(fS.length === 2 ? fS[1].owasp : '?'));

  // ── Le SCA : son lien vient d'une interrogation réelle, pas d'une table ───
  console.log('\n── Agent SCA');
  const sca = JSON.stringify(chargerWorkflow('Agent_SCA'));
  check(sca.indexOf('https://osv.dev/vulnerability/') >= 0 && sca.indexOf('api.osv.dev') >= 0,
    'SCA — le lien de l\'avis vient d\'une interrogation réelle d\'OSV',
    'api.osv.dev interrogé, avis publié sous https://osv.dev/vulnerability/<id>');

  // ── Le rapport livré ──────────────────────────────────────────────────────
  console.log('\n── Rapport livré');
  const orch = JSON.stringify(chargerWorkflow('Orchestrateur'));
  check(orch.indexOf('Vérifier ces constats') >= 0 || orch.indexOf('Verifier ces constats') >= 0,
    'SECURITY.md — le rapport explique au lecteur comment vérifier un constat',
    'section de vérification présente dans l\'assemblage du rapport');
  check(orch.indexOf('references') >= 0,
    'SECURITY.md — les références des constats sont imprimées dans le rapport');

  // ── Contrôle vivant, si on le demande ────────────────────────────────────
  const toutes = Array.from(new Set(Array.from(urlsD).concat(Array.from(urlsS))));
  if (!RESEAU) {
    info(toutes.length + ' URL distinctes citées — leur disponibilité n\'est PAS vérifiée ici.');
    info('Pour la vérifier : FORGE_SOURCES_RESEAU=1 node deploy/vps/bench/sources.js');
  } else {
    console.log('\n── Chaque URL citée répond-elle vraiment ?');
    const morts = [];
    for (const u of toutes) {
      const st = await demander(u);
      if (st !== 200) morts.push(u + ' → ' + st);
    }
    check(!morts.length, 'toutes les URL citées répondent (HTTP 200)',
      morts.length ? morts.join('\n         ') : toutes.length + ' URL vérifiées en direct');

    // Le relevé de mappage est daté : avec le réseau, on vérifie qu'il n'a pas
    // dérivé depuis. MITRE publie, et un CWE autorisé hier peut être découragé
    // demain — un relevé qu'on ne revérifie jamais redevient un souvenir (R13).
    console.log('\n── Le relevé des statuts CWE a-t-il dérivé ?');
    const cites = Array.from(new Set(toutes
      .map(u => (u.match(/definitions\/(\d+)\.html$/) || [])[1]).filter(Boolean)));
    const derives = [];
    for (const n of cites) {
      const vu = await corpsJson('https://cwe-api.mitre.org/api/v1/cwe/weakness/' + n);
      let usage = null;
      try {
        const e = (vu.Weaknesses || [])[0];
        usage = (e && typeof e === 'object' && e.MappingNotes) ? e.MappingNotes.Usage : null;
      } catch (e) {}
      if (!usage) { derives.push('CWE-' + n + ' : statut illisible depuis l\'API'); continue; }
      if (String(usage) !== usageDuCwe(Number(n))) {
        derives.push('CWE-' + n + ' : relevé « ' + usageDuCwe(Number(n)) + ' », API « ' + usage + ' »');
      }
    }
    check(!derives.length, 'le relevé cwe-mappage.json correspond encore à l\'API de MITRE',
      derives.length ? derives.join('\n         ') : cites.length + ' CWE revérifiés, relevé du ' + MAPPAGE._releve_le + ' intact');
  }

  const ko = checks.filter(c => !c.ok);
  console.log('\n' + '─'.repeat(78));
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
  fs.writeFileSync(path.join(__dirname, 'sources-report.json'), JSON.stringify({
    date: new Date().toISOString(), reseau: RESEAU, urls: toutes,
    verifications: checks, en_echec: ko.length
  }, null, 1));
  process.exit(ko.length ? 1 : 0);
})().catch(function (e) { console.error('banc interrompu :', e.stack); process.exit(2); });
