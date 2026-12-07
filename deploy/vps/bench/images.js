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
      const f = jetons.filter(function (x) { return /\.(js|mjs|cjs|py)$/.test(String(x)); })[0];
      // Le chemin peut être absolu dans l'image (« /app/server.py ») : on le
      // ramène au dossier de travail pour le retrouver dans le dépôt.
      if (f) {
        let rel = String(f);
        const wd = String(workdir || '').replace(/\/$/, '');
        if (wd && rel.indexOf(wd + '/') === 0) rel = rel.slice(wd.length + 1);
        entree = rel.replace(/^\.?\//, '');
      }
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
      else if (fs.existsSync(abs + '.py')) candidat = abs + '.py';
      else if (fs.existsSync(path.join(abs, 'index.js'))) candidat = path.join(abs, 'index.js');
      else { atteints.push({ rel: rel, existe: false }); continue; }
    }
    const relReel = path.relative(dir, candidat).split(path.sep).join('/');
    if (!vus[relReel]) vus[relReel] = 1;
    atteints.push({ rel: relReel, existe: true });
    let src = '';
    try { src = fs.readFileSync(candidat, 'utf8'); } catch (e) { continue; }
    if (/\.py$/.test(candidat)) {
      // Python : seuls les modules LOCAUX comptent — un fichier .py voisin.
      // La bibliothèque standard et les paquets installés ne se copient pas.
      const rp = /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([A-Za-z_][\w.]*))/gm;
      let mp;
      while ((mp = rp.exec(src)) !== null) {
        const mod = (mp[1] || mp[2] || '').split('.')[0];
        if (!mod) continue;
        const voisin = mod + '.py';
        if (fs.existsSync(path.join(path.dirname(candidat), voisin))) {
          const suivant = path.relative(dir, path.join(path.dirname(candidat), voisin)).split(path.sep).join('/');
          if (!vus[suivant]) file.push(suivant);
        }
      }
      continue;
    }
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
console.log('Aucune image n\'est construite : on lit les Dockerfile — en JavaScript comme');
console.log('en Python. Les autres bancs');
console.log('exécutent le code depuis le dépôt, où tous les fichiers sont là ; en');
console.log('production la condition d\'usage est l\'IMAGE (R10).');
console.log('═'.repeat(78));

// ── La liste des services vient du COMPOSE, pas d'un listage de dossiers ──
// Deux raisons. La première : le compose est la seule autorité sur ce qui est
// déployé — un dossier porteur d'un Dockerfile mais absent du compose ne part
// jamais en production, et un service peut vivre dans un sous-dossier
// (services/semgrep-scanner) qu'un listage de premier niveau manque.
// La seconde : le NOM DU SERVICE est ce qu'il faut taper pour reconstruire, et
// il ne se devine pas du dossier. Le 7 décembre 2026, j'ai écrit
// « docker compose build forge-panel pdf-extractor » dans la procédure ; le
// service s'appelle `forge-extractor`. Compose échoue sur un nom inconnu et ne
// construit RIEN — pas même le service correctement nommé. L'utilisateur a
// donc redémarré les anciennes images en croyant les avoir reconstruites, et
// la validation est restée blanche une seconde fois. Un nom recopié est un nom
// qui finit par mentir : ce banc l'imprime désormais depuis le compose.
const COMPOSE = path.join(RACINE, 'docker-compose.vps.yml');
function servicesDuCompose(texte) {
  const lignes = String(texte).split('\n');
  const out = [];
  let dansServices = false, courant = null;
  lignes.forEach(function (l) {
    if (/^services:\s*$/.test(l)) { dansServices = true; return; }
    if (!dansServices) return;
    if (/^[a-zA-Z]/.test(l)) { dansServices = false; return; }     // bloc de tête suivant
    const s2 = l.match(/^  ([a-z0-9_.-]+):\s*$/);
    if (s2) { courant = { nom: s2[1], contexte: null, commit_passe: null }; out.push(courant); return; }
    // Deux formes de `build:` coexistent dans un compose : la forme courte
    // (`build: ./x`) et la forme développée (`build:` puis `context:`), qui
    // seule permet de passer des arguments de construction. Accepter les
    // deux, plutôt que de supposer celle d'aujourd'hui.
    const court = l.match(/^\s+build:\s*(\S+)\s*$/);
    if (court && courant) { courant.contexte = court[1].replace(/^\.\//, ''); return; }
    const ctx = l.match(/^\s+context:\s*(\S+)\s*$/);
    if (ctx && courant) { courant.contexte = ctx[1].replace(/^\.\//, ''); return; }
    const arg = l.match(/^\s+FORGE_COMMIT:\s*(\S+)\s*$/);
    if (arg && courant) courant.commit_passe = arg[1];
  });
  return out.filter(function (x) { return x.contexte; });
}
const duCompose = servicesDuCompose(fs.readFileSync(COMPOSE, 'utf8'));
check(duCompose.length >= 3, 'les services construits par le compose sont trouvés',
  duCompose.map(function (x) { return x.nom + ' ← ' + x.contexte; }).join(', ') || 'aucun');

// Un dossier porteur d'un Dockerfile mais absent du compose ne part jamais :
// le dire plutôt que de le laisser croire déployé.
const orphelins = [];
(function parcourir(rel, profondeur) {
  if (profondeur > 2) return;
  fs.readdirSync(path.join(RACINE, rel) || RACINE, { withFileTypes: true }).forEach(function (e) {
    if (!e.isDirectory() || e.name === 'node_modules' || e.name.charAt(0) === '.') return;
    const sous = rel ? rel + '/' + e.name : e.name;
    if (fs.existsSync(path.join(RACINE, sous, 'Dockerfile'))) {
      if (!duCompose.some(function (x) { return x.contexte === sous; })) orphelins.push(sous);
    }
    parcourir(sous, profondeur + 1);
  });
})('', 0);
check(!orphelins.length, 'aucun Dockerfile n\'est hors du compose de production',
  orphelins.length ? orphelins.join(', ') + ' — jamais déployé(s)' : duCompose.length + ' service(s) construits, tous référencés');

// ── « L'image est-elle à jour ? » doit avoir une réponse ──────────────────
// Le 7 décembre, j'ai fait contrôler que `llm.js` EXISTE dans l'image du
// panel. Il existait déjà avant le changement : ce contrôle passait sur une
// image périmée et n'apprenait rien. Présence n'est pas version — et une
// construction depuis une source non mise à jour (`git pull` oublié)
// réussit parfaitement en produisant une image sans le changement.
//   Chaque image déclare donc le commit dont elle est née. La valeur vient
// du compose, qui la lit de git, et se relit sans passer par le code
// applicatif — donc identiquement sur les cinq services, Python compris.
duCompose.forEach(function (sv) {
  const df = fs.readFileSync(path.join(RACINE, sv.contexte, 'Dockerfile'), 'utf8');
  check(/^ARG\s+FORGE_COMMIT/m.test(df) && /^ENV\s+FORGE_COMMIT=\$FORGE_COMMIT\s*$/m.test(df),
    sv.nom + ' : son image déclare le commit dont elle est née',
    'ARG et ENV FORGE_COMMIT attendus dans ' + sv.contexte + '/Dockerfile');
  check(!!sv.commit_passe,
    sv.nom + ' : le compose lui transmet ce commit à la construction',
    sv.commit_passe ? ('FORGE_COMMIT: ' + sv.commit_passe)
                    : 'aucun argument FORGE_COMMIT — l\'image naîtrait « inconnu »');
});

// ── Une surcharge qui n'a pas de fil n'est pas une surcharge ─────────────
// Le registre de la passerelle annonce que chaque nom de modèle est
// surchargeable par variable d'environnement, et CLES.md promet une
// correction « sans reconstruire ». C'était faux : le compose ne transmettait
// au conteneur que les clés. Le 7 décembre, quatre noms de modèles corrigés
// dans `.env.vps` n'ont jamais quitté l'hôte, et l'épreuve a réannoncé les
// anciens.
//   Le banc de la passerelle ne pouvait pas le voir : il pose `process.env`
// lui-même, donc il prouve que la passerelle LIT la variable sans jamais
// emprunter le chemin de production. C'est R12 — un défaut qui passe tous les
// bancs est en amont de tous les bancs. La seule mesure qui l'attrape
// confronte ce que le code lit à ce que le déploiement transmet.
function envDuService(texte, service) {
  const lignes = String(texte).split('\n');
  const out = [];
  let dans = false, dansEnv = false;
  lignes.forEach(function (l) {
    if (new RegExp('^  ' + service + ':\\s*$').test(l)) { dans = true; return; }
    if (!dans) return;
    if (/^  [a-z0-9_.-]+:\s*$/.test(l)) { dans = false; return; }   // service suivant
    if (/^    environment:\s*$/.test(l)) { dansEnv = true; return; }
    if (/^    [a-z_]+:/.test(l)) { dansEnv = false; return; }        // autre clé du service
    if (!dansEnv) return;
    const m = l.match(/^\s+-\s+([A-Z][A-Z0-9_]*)=/);
    if (m) out.push(m[1]);
  });
  return out;
}
const PASSERELLE = require(path.join(RACINE, 'frontend-forge-ia', 'llm.js'));
const envPanel = envDuService(fs.readFileSync(COMPOSE, 'utf8'), 'forge-panel');
const lues = PASSERELLE.variablesLues();
const sansFil = lues.filter(function (v) { return envPanel.indexOf(v) < 0; });
check(!sansFil.length,
  'chaque variable que la passerelle lit est transmise par le compose',
  sansFil.length ? (sansFil.length + ' sans fil : ' + sansFil.join(', '))
    : lues.length + ' variable(s) lue(s), toutes transmises à forge-panel');
// Et l'inverse : une variable transmise que plus personne ne lit est un
// vestige, qui fait croire à une possibilité disparue.
const SERVICE_PROPRE = ['PORT', 'NODE_ENV', 'N8N_URL', 'DEPLOY_URL', 'DATA_DIR', 'FORGE_COMMIT'];
const vestiges = envPanel.filter(function (v) {
  return /^(TCHAVI|GROQ|CEREBRAS|MISTRAL|OPENROUTER|FALLBACK|LLM)_/.test(v)
    && lues.indexOf(v) < 0 && SERVICE_PROPRE.indexOf(v) < 0;
});
check(!vestiges.length, 'aucune variable de passerelle transmise sans être lue',
  vestiges.length ? vestiges.join(', ') + ' — vestige(s)' : 'aucun vestige');

const services = duCompose.map(function (x) { return x.contexte; });
const nomDuService = {};
duCompose.forEach(function (x) { nomDuService[x.contexte] = x.nom; });

const fiches = [];
services.forEach(function (svc) {
  const dir = path.join(RACINE, svc);
  const nomSvc = nomDuService[svc] || svc;
  console.log('\n── ' + nomSvc + '  (' + svc + ')');
  const df = lireDockerfile(fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8'));

  check(!!df.entree, nomSvc + ' — le Dockerfile déclare son point d\'entrée',
    df.entree || 'ni CMD ni ENTRYPOINT ne nomme un fichier .js');
  if (!df.entree) { fiches.push({ service: nomSvc, contexte: svc, arret: 'point d\'entrée introuvable' }); return; }

  const atteints = requisLocaux(dir, df.entree);
  const absents = atteints.filter(function (a) { return !a.existe; });
  check(!absents.length, nomSvc + ' — chaque fichier exigé existe dans le dépôt',
    absents.length ? absents.map(function (a) { return a.rel; }).join(', ')
      : atteints.length + ' fichier(s) atteint(s) depuis ' + df.entree);

  const manquants = atteints.filter(function (a) { return a.existe && !estCopie(a.rel, df.copies); });
  check(!manquants.length, nomSvc + ' — chaque fichier exigé est copié dans l\'image',
    manquants.length
      ? manquants.map(function (a) { return a.rel; }).join(', ')
        + ' — le conteneur planterait au démarrage sur « Cannot find module »'
      : atteints.map(function (a) { return a.rel; }).join(', '));

  info('copies déclarées : ' + df.copies.map(function (c) { return c.src; }).join(', '));
  fiches.push({ service: nomSvc, contexte: svc, entree: df.entree,
    fichiers: atteints.map(function (a) { return a.rel; }), manquants: manquants.map(function (a) { return a.rel; }) });
});

const ko = checks.filter(function (c) { return !c.ok; });
console.log('\n' + '═'.repeat(78));
console.log('Pour reconstruire, les noms de services VIENNENT DU COMPOSE :');
console.log('');
console.log('  git pull origin claude/forge-ia-system-twbfql');
console.log('  export FORGE_COMMIT=$(git rev-parse --short HEAD)');
console.log('  docker compose -f docker-compose.vps.yml --env-file .env.vps \\');
console.log('    build ' + duCompose.map(function (x) { return x.nom; }).join(' '));
console.log('  docker compose -f docker-compose.vps.yml --env-file .env.vps up -d');
console.log('');
console.log('Puis CONSTATER que les images en sont nées — présence n\'est pas version :');
console.log('');
console.log('  git rev-parse --short HEAD');
duCompose.forEach(function (x) {
  console.log('  docker exec ' + x.nom + ' printenv FORGE_COMMIT');
});
console.log('');
console.log('(Les six valeurs doivent être identiques. « inconnu », ou un commit');
console.log(' antérieur, désigne une image qui n\'a pas été reconstruite — et un');
console.log(' `git pull` oublié produit une construction réussie sans le changement.)');
console.log('');
console.log('(Compose échoue sur un nom inconnu et ne construit RIEN, pas même les');
console.log(' services correctement nommés : d\'où l\'intérêt de copier cette ligne.)');
console.log('');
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
  date: new Date().toISOString(),
  commande_reconstruction: 'docker compose -f docker-compose.vps.yml --env-file .env.vps build '
    + duCompose.map(function (x) { return x.nom; }).join(' '),
  services: fiches, verifications: checks, en_echec: ko.length
}, null, 1));
process.exit(ko.length ? 1 : 0);
