// ════════════════════════════════════════════════════════════════════════════
// Banc des images — un service embarque-t-il ce qu'il exige ?
// ----------------------------------------------------------------------------
// Pourquoi ce banc existe
//
//   Le 7 décembre 2026, après avoir posé ses clés, l'utilisateur a lancé la
//   validation de la passerelle. Réponse : **404**. Pas 401, pas un refus de
//   connexion : le conteneur répondait, sans contenir la passerelle.
//
//   Cause : le `Dockerfile` du panel copie `server.js telemetry.js` — et
//   `llm.js`, ajouté le 5 décembre avec le sélecteur de moteur, n'y a JAMAIS
//   été ajouté. Pire : `server.js` fait `require('./llm')`, donc une
//   reconstruction aurait produit un conteneur qui plante au démarrage.
//
//   Le même contrôle a trouvé le même défaut sur l'extracteur PDF :
//   `extraction.js` et `lisibilite.js`, écrits les 6 et 7 décembre, n'étaient
//   pas copiés. Le correctif d'extraction — celui qui a rendu deux cahiers
//   des charges lisibles, et qui porte la règle R12 — n'avait donc jamais
//   tourné en production.
//
//   Ces deux lots étaient prouvés par leurs bancs, et **inlivrables**. Aucun
//   banc ne regardait l'ARTEFACT DE DÉPLOIEMENT : tous exécutaient le code
//   depuis le dépôt, où tous les fichiers sont là. C'est la règle R10
//   appliquée au bon objet — un artefact est prouvé dans les conditions de
//   son usage, et en production la condition d'usage est l'image, pas le
//   dépôt.
//
// Ce qu'il vérifie
//   Pour chaque service portant un Dockerfile : à partir de son point
//   d'entrée, il suit les `require('./x')` DE PROCHE EN PROCHE et exige que
//   chaque fichier atteint soit copié dans l'image. Il ne construit aucune
//   image : il lit le Dockerfile, ce qui le rend instantané et utilisable
//   partout, y compris sans démon Docker.
//
// Usage :
//   node deploy/vps/bench/images.js
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');

const RACINE = path.join(__dirname, '..', '..', '..');
const RAPPORT = path.join(__dirname, 'images-report.json');

const checks = [];
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label, detail: detail || '' });
  console.log('  ' + (ok ? 'ok   ' : 'ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
function info(t) { console.log('         · ' + t); }

// ── Lire un Dockerfile : ce qu'il copie, et par où il démarre ──────────────
function lireDockerfile(texte) {
  const lignes = String(texte).split('\n');
  const copies = [];
  let entree = null;
  let workdir = '/app';
  // Une instruction peut se poursuivre sur la ligne suivante avec « \ ».
  let acc = '';
  lignes.forEach(function (l) {
    const t = l.replace(/\r$/, '');
    if (/\\\s*$/.test(t)) { acc += t.replace(/\\\s*$/, ' '); return; }
    const ligne = (acc + t).trim(); acc = '';
    if (!ligne || ligne.charAt(0) === '#') return;
    const m = ligne.match(/^(\w+)\s+([\s\S]*)$/);
    if (!m) return;
    const inst = m[1].toUpperCase(), reste = m[2].trim();
    if (inst === 'WORKDIR') { workdir = reste; return; }
    if (inst === 'COPY' || inst === 'ADD') {
      // On ignore les copies venant d'une autre étape (--from=…) : elles
      // n'apportent pas de source du dépôt.
      if (/--from=/.test(reste)) return;
      const parties = reste.replace(/--chown=\S+\s*/g, '').split(/\s+/).filter(Boolean);
      if (parties.length < 2) return;
      const dest = parties[parties.length - 1];
      parties.slice(0, -1).forEach(function (src) { copies.push({ src: src, dest: dest }); });
      return;
    }
    if (inst === 'CMD' || inst === 'ENTRYPOINT') {
      // Forme JSON (["node","server.js"]) ou forme shell (node server.js).
      let jetons;
      try { jetons = JSON.parse(reste); } catch (e) { jetons = reste.split(/\s+/); }
      if (!Array.isArray(jetons)) jetons = String(jetons).split(/\s+/);
      const f = jetons.filter(function (x) { return /\.(js|mjs|cjs)$/.test(String(x)); })[0];
      if (f) entree = String(f).replace(/^\.?\//, '');
    }
  });
  return { copies: copies, entree: entree, workdir: workdir };
}

// Un chemin du dépôt est-il couvert par une instruction COPY ?
function estCopie(rel, copies) {
  return copies.some(function (c) {
    const src = c.src.replace(/^\.\//, '');
    if (src === '.' || src === './') return true;                 // COPY . .
    if (src === rel) return true;                                  // COPY x.js ./
    if (src.indexOf('*') >= 0) {                                   // COPY *.js ./
      const re = new RegExp('^' + src.split('*').map(function (p) {
        return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('[^/]*') + '$');
      return re.test(rel);
    }
    // COPY dossier ./dossier  (ou ./autre)
    if (rel.indexOf(src.replace(/\/$/, '') + '/') === 0) return true;
    return false;
  });
}

// Les `require('./x')` d'un fichier, suivis de proche en proche.
function requisLocaux(dir, entree) {
  const vus = {};
  const atteints = [];
  const file = [entree];
  while (file.length) {
    const rel = file.shift();
    if (vus[rel]) continue;
    vus[rel] = 1;
    const abs = path.join(dir, rel);
    let candidat = abs;
    if (!fs.existsSync(candidat)) {
      if (fs.existsSync(abs + '.js')) candidat = abs + '.js';
      else if (fs.existsSync(path.join(abs, 'index.js'))) candidat = path.join(abs, 'index.js');
      else { atteints.push({ rel: rel, existe: false }); continue; }
    }
    const relReel = path.relative(dir, candidat).split(path.sep).join('/');
    if (!vus[relReel]) vus[relReel] = 1;
    atteints.push({ rel: relReel, existe: true });
    let src = '';
    try { src = fs.readFileSync(candidat, 'utf8'); } catch (e) { continue; }
    const re = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const suivant = path.relative(dir, path.resolve(path.dirname(candidat), m[1])).split(path.sep).join('/');
      if (!vus[suivant]) file.push(suivant);
    }
  }
  return atteints;
}

// ── Déroulé ────────────────────────────────────────────────────────────────
console.log('\nBanc des images — un service embarque-t-il ce qu\'il exige ?');
console.log('Aucune image n\'est construite : on lit les Dockerfile. Les autres bancs');
console.log('exécutent le code depuis le dépôt, où tous les fichiers sont là ; en');
console.log('production la condition d\'usage est l\'IMAGE (R10).');
console.log('═'.repeat(78));

const services = fs.readdirSync(RACINE).filter(function (d) {
  try { return fs.statSync(path.join(RACINE, d)).isDirectory() && fs.existsSync(path.join(RACINE, d, 'Dockerfile')); }
  catch (e) { return false; }
}).sort();

check(services.length >= 3, 'les services porteurs d\'un Dockerfile sont trouvés',
  services.join(', ') || 'aucun');

const fiches = [];
services.forEach(function (svc) {
  const dir = path.join(RACINE, svc);
  console.log('\n── ' + svc);
  const df = lireDockerfile(fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8'));

  check(!!df.entree, svc + ' — le Dockerfile déclare son point d\'entrée',
    df.entree || 'ni CMD ni ENTRYPOINT ne nomme un fichier .js');
  if (!df.entree) { fiches.push({ service: svc, arret: 'point d\'entrée introuvable' }); return; }

  const atteints = requisLocaux(dir, df.entree);
  const absents = atteints.filter(function (a) { return !a.existe; });
  check(!absents.length, svc + ' — chaque fichier exigé existe dans le dépôt',
    absents.length ? absents.map(function (a) { return a.rel; }).join(', ')
      : atteints.length + ' fichier(s) atteint(s) depuis ' + df.entree);

  const manquants = atteints.filter(function (a) { return a.existe && !estCopie(a.rel, df.copies); });
  check(!manquants.length, svc + ' — chaque fichier exigé est copié dans l\'image',
    manquants.length
      ? manquants.map(function (a) { return a.rel; }).join(', ')
        + ' — le conteneur planterait au démarrage sur « Cannot find module »'
      : atteints.map(function (a) { return a.rel; }).join(', '));

  info('copies déclarées : ' + df.copies.map(function (c) { return c.src; }).join(', '));
  fiches.push({ service: svc, entree: df.entree,
    fichiers: atteints.map(function (a) { return a.rel; }), manquants: manquants.map(function (a) { return a.rel; }) });
});

const ko = checks.filter(function (c) { return !c.ok; });
console.log('\n' + '═'.repeat(78));
console.log('Service'.padEnd(24) + 'Entrée'.padEnd(16) + 'Fichiers'.padEnd(10) + 'Non copiés');
console.log('─'.repeat(78));
fiches.forEach(function (f) {
  console.log(String(f.service).padEnd(24) + String(f.entree || '—').padEnd(16)
    + String((f.fichiers || []).length).padEnd(10) + ((f.manquants || []).join(', ') || '—'));
});
console.log('─'.repeat(78));
console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
if (ko.length) {
  console.log('');
  ko.forEach(function (c) { console.log('  ÉCHEC ' + c.label + (c.detail ? '\n         ' + String(c.detail).split('\n')[0] : '')); });
}
fs.writeFileSync(RAPPORT, JSON.stringify({
  date: new Date().toISOString(), services: fiches, verifications: checks, en_echec: ko.length
}, null, 1));
process.exit(ko.length ? 1 : 0);
