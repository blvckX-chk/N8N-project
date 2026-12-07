// ════════════════════════════════════════════════════════════════════════════
// Banc du cycle d'amélioration — v1.0 → demande → v1.1, sans perdre les données
// ----------------------------------------------------------------------------
// Ce que ce banc prouve, et ce qu'il ne prouve pas — à lire avant les chiffres.
//
//   Le cycle d'amélioration a deux moitiés. La première est la COMPRÉHENSION de
//   la demande (« ajoute une ressource litiges avec un motif et un statut ») :
//   en mode amélioration, le Spec Normalizer est volontairement sauté et c'est
//   l'Architecte qui l'interprète — par son modèle de langage. Cette moitié est
//   irréductiblement LLM : aucun banc ne peut la mesurer avec le LLM coupé.
//
//   La seconde moitié est MÉCANIQUE : à partir d'un modèle cible, fabriquer la
//   migration, fusionner les fichiers, redéployer par-dessus une base qui
//   contient déjà des données, et ne rien perdre. C'est là que vivent les
//   pertes de données, et c'est entièrement mesurable sans LLM.
//
//   Ce banc mesure la seconde moitié, et il le DÉCLARE (R11). Le modèle cible
//   est fourni au nœud différentiel exactement sous la forme que l'Architecte
//   produit. On vérifie d'abord que l'Architecte, privé de modèle, REFUSE au
//   lieu de faire semblant d'avoir compris (R5) : sans quoi le pipeline
//   livrerait une v1.1 qui ignore silencieusement la demande.
//
//   Quand les clés seront en place, la compréhension se branchera sur un
//   mécanisme déjà prouvé. C'est l'ordre qui coûte le moins cher.
//
// Les deux chemins du cycle, tous deux éprouvés ici :
//   · DIFFÉRENTIEL — la demande ajoute une RESSOURCE. L'Orchestrateur fabrique
//     une `migrations/NNN_*.sql` et fusionne l'existant avec les incréments.
//     C'est le seul chemin qui peut créer une table sur une base déjà en place,
//     car `schema.sql` n'est appliqué qu'une fois (migration `001_init`).
//   · RÉGÉNÉRATION COMPLÈTE — la demande ajoute un CHAMP. Tout est réécrit, et
//     la colonne manquante est ajoutée au démarrage par la table `_EXPECTED` de
//     `db.js` (ALTER TABLE ADD COLUMN), sans toucher aux lignes existantes.
//
// Usage :
//   node deploy/vps/bench/cycle.js            # les deux scénarios
//   node deploy/vps/bench/cycle.js ressource  # un seul
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { spawn, execFileSync } = require('child_process');
const n8n = require('./n8nrun');

const WFDIR = path.join(__dirname, '..', 'workflows');
const CASES = path.join(__dirname, 'cases');
const OUT = process.env.FORGE_CYCLE_OUT || path.join(os.tmpdir(), 'forge-cycle-apps');
const RAPPORT = path.join(__dirname, 'cycle-report.json');
const AsyncF = Object.getPrototypeOf(async function () {}).constructor;

const checks = [];
let scope = '';
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label, detail: detail || '', scope });
  console.log('  ' + (ok ? 'ok   ' : 'ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
function info(t) { console.log('         · ' + t); }

function wf(prefixe) {
  const f = fs.readdirSync(WFDIR).filter(x => x.indexOf(prefixe) === 0 && /\.json$/.test(x))[0];
  if (!f) throw new Error('workflow absent : ' + prefixe);
  return JSON.parse(fs.readFileSync(path.join(WFDIR, f), 'utf8'));
}
// Le LLM est coupé volontairement : tout appel de modèle échoue.
const llmCoupe = async function () { return { __error: 'LLM coupé (volontaire)' }; };

// ── Un nœud de l'Orchestrateur, exécuté tel qu'il est écrit ─────────────────
// Le différentiel n'est pas un workflow : c'est un nœud Code de l'Orchestrateur
// qui lit ses entrées par $('Nom de nœud'). On le lui fournit, et on exécute SON
// code — pas une réécriture.
async function noeudOrchestrateur(nom, sorties, entree) {
  const orch = wf('Orchestrateur');
  const node = orch.nodes.find(n => n.name === nom);
  if (!node) throw new Error('nœud absent de l\'Orchestrateur : ' + nom);
  const $ = n => {
    if (!(n in sorties)) throw new Error('nœud non fourni au banc : ' + n);
    return { first: () => ({ json: sorties[n] }), all: () => [{ json: sorties[n] }] };
  };
  const $input = { first: () => ({ json: entree }), all: () => [{ json: entree }], item: { json: entree } };
  const r = await new AsyncF('$', '$input', '$env', '$json', 'console', node.parameters.jsCode)
    .call({ helpers: { httpRequest: llmCoupe } }, $, $input, {}, entree,
      { log() {}, warn() {}, error() {}, info() {} });
  return r[0].json;
}

// ── Écrire un ZIP, en pur JavaScript ────────────────────────────────────────
// Entrées « deflate » (méthode 8), comme un vrai livrable : c'est ce que
// l'analyseur de ZIP doit savoir décompresser en production. Lui donner des
// entrées non compressées serait un banc plus facile que la réalité (R8).
const CRC = (function () {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function ecrireZip(entrees) {
  const locaux = [];
  const central = [];
  let offset = 0;
  entrees.forEach(function (e) {
    const nom = Buffer.from(e.path, 'utf8');
    const brut = Buffer.isBuffer(e.content) ? e.content : Buffer.from(String(e.content), 'utf8');
    const comp = zlib.deflateRawSync(brut);
    const sommeCrc = crc32(brut);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);                 // méthode 8 : deflate
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(sommeCrc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(brut.length, 22);
    lh.writeUInt16LE(nom.length, 26); lh.writeUInt16LE(0, 28);
    locaux.push(lh, nom, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(sommeCrc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(brut.length, 24);
    ch.writeUInt16LE(nom.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nom);
    offset += lh.length + nom.length + comp.length;
  });
  const corps = Buffer.concat(locaux);
  const annuaire = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(0, 4); fin.writeUInt16LE(0, 6);
  fin.writeUInt16LE(entrees.length, 8); fin.writeUInt16LE(entrees.length, 10);
  fin.writeUInt32LE(annuaire.length, 12); fin.writeUInt32LE(corps.length, 16);
  fin.writeUInt16LE(0, 20);
  return Buffer.concat([corps, annuaire, fin]);
}

// ── Cycle de vie d'une application ──────────────────────────────────────────
function portLibre() {
  return new Promise(function (res) {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', function () { const p = s.address().port; s.close(function () { res(p); }); });
  });
}
let MODULES = null;
function modules(appDeReference) {
  if (MODULES) return MODULES;
  if (process.env.FORGE_BENCH_MODULES && fs.existsSync(process.env.FORGE_BENCH_MODULES)) {
    MODULES = process.env.FORGE_BENCH_MODULES; return MODULES;
  }
  const cache = process.env.FORGE_BENCH_CACHE || path.join(os.tmpdir(), 'forge-bench-modules');
  const nm = path.join(cache, 'node_modules');
  if (!fs.existsSync(nm)) {
    fs.mkdirSync(cache, { recursive: true });
    fs.copyFileSync(path.join(appDeReference, 'package.json'), path.join(cache, 'package.json'));
    process.stdout.write('installation des dépendances (une seule fois)…\n');
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: cache, stdio: 'inherit' });
  }
  MODULES = nm; return MODULES;
}
// Écrit des fichiers SANS effacer le dossier : c'est le geste réel du
// redéploiement d'une version par-dessus la précédente. Effacer le dossier
// emporterait la base de données, et le banc ne mesurerait plus rien.
function deposer(dir, fichiers) {
  (fichiers || []).forEach(function (f) {
    const p = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(f.content).replace(/^\/\/ FILE:.*\n/, '').replace(/^-- FILE:.*\n/, ''));
  });
}
function attendre(port, ms) {
  const fin = Date.now() + ms;
  return new Promise(function (res) {
    (function essai() {
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', function () { s.destroy(); res(true); });
      s.on('error', function () { s.destroy(); if (Date.now() > fin) return res(false); setTimeout(essai, 150); });
    })();
  });
}
async function demarrer(dir, port, etiquette) {
  const jrn = path.join(dir, 'serveur-' + etiquette + '.log');
  const fd = fs.openSync(jrn, 'w');
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: dir, stdio: ['ignore', fd, fd],
    env: Object.assign({}, process.env, {
      PORT: String(port),
      // LA MÊME base aux deux versions : c'est tout l'objet du banc.
      DB_PATH: path.join(dir, 'donnees.db'),
      JWT_SECRET: 'banc-cycle-non-secret', NODE_ENV: 'development'
    })
  });
  const pret = await attendre(port, 25000);
  return { proc, pret, journal: jrn };
}
function arreter(p) {
  try { p.proc.kill('SIGTERM'); } catch (e) {}
  return new Promise(function (res) { setTimeout(res, 700); });
}
// Les ressources de l'application générée sont à la RACINE (`/trajets`), et
// seules l'authentification et les métadonnées vivent sous `/api`. Le banc
// interrogeait `/api/trajets` et recevait 404 sur les six ressources : il
// mesurait une application qui n'existe pas (R8).
function urlRessource(nom) { return '/' + nom; }

// La session de l'application générée est un COOKIE httpOnly `SameSite=strict`
// — c'est un choix de sécurité du générateur, pas un détail. Le banc l'honore :
// postuler un en-tête « Authorization: Bearer » mesurerait une application qui
// n'existe pas (R8). `jeton` est donc l'en-tête Cookie renvoyé à la connexion.
function http(port, methode, chemin, corps, jeton) {
  return new Promise(function (res) {
    const data = corps === undefined ? null : JSON.stringify(corps);
    const entetes = {};
    if (data) { entetes['Content-Type'] = 'application/json'; entetes['Content-Length'] = Buffer.byteLength(data); }
    if (jeton) entetes['Cookie'] = jeton;
    const req = require('http').request({ host: '127.0.0.1', port, method: methode, path: chemin, headers: entetes, timeout: 20000 },
      function (r) {
        let b = '';
        r.on('data', function (d) { b += d; });
        r.on('end', function () {
          let j = null; try { j = JSON.parse(b); } catch (e) {}
          const biscuits = (r.headers['set-cookie'] || []).map(function (c) { return String(c).split(';')[0]; });
          res({ status: r.statusCode, body: j, texte: b, cookie: biscuits.join('; ') || null });
        });
      });
    req.on('timeout', function () { req.destroy(); res({ status: 0, body: null, texte: 'délai dépassé' }); });
    req.on('error', function (e) { res({ status: 0, body: null, texte: String(e.message) }); });
    if (data) req.write(data);
    req.end();
  });
}
function listeDe(r) {
  const b = r.body;
  if (Array.isArray(b)) return b;
  if (b && Array.isArray(b.data)) return b.data;
  if (b && Array.isArray(b.items)) return b.items;
  if (b && Array.isArray(b.results)) return b.results;
  return null;
}

// ── Les fichiers de l'application, tels qu'ils seraient mis en ZIP ──────────
function fichiersDeLApp(dir) {
  const out = [];
  (function marche(d, prefixe) {
    fs.readdirSync(d).forEach(function (f) {
      if (f === 'node_modules' || /\.(db|db-wal|db-shm|log)$/.test(f)) return;
      const p = path.join(d, f);
      const rel = prefixe ? prefixe + '/' + f : f;
      if (fs.statSync(p).isDirectory()) marche(p, rel);
      else out.push({ path: rel, content: fs.readFileSync(p) });
    });
  })(dir, '');
  return out;
}

function lancerTests(dir) {
  try {
    const out = execFileSync(process.execPath, ['--test'], { cwd: dir, encoding: 'utf8', timeout: 300000, stdio: 'pipe' });
    return analyser(out);
  } catch (e) { return analyser(String((e.stdout || '') + (e.stderr || ''))); }
}
function analyser(out) {
  const g = re => { const m = out.match(re); return m ? Number(m[1]) : null; };
  return { tests: g(/^# tests (\d+)$/m), pass: g(/^# pass (\d+)$/m), fail: g(/^# fail (\d+)$/m),
    echecs: (out.match(/^not ok \d+ - .*$/gm) || []).map(s => s.replace(/^not ok \d+ - /, '')) };
}

// ── La version 1.0 : générée, démarrée, et REMPLIE de données ───────────────
async function produireV1(nomCas, dir) {
  const entree = JSON.parse(fs.readFileSync(path.join(CASES, nomCas + '.json'), 'utf8'));
  const pour = function () { return JSON.parse(JSON.stringify(entree)); };
  const rb = await n8n.run(wf('Agent_Backend'), pour(), { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const back = rb.response || {};
  // L'entrée du Frontend est bâtie comme « Build Frontend Payload » la bâtit.
  const entreeFront = Object.assign(pour(), {
    stores: (back.stores && Object.keys(back.stores).length) ? back.stores : entree.stores,
    data_model: (back.data_model && Object.keys(back.data_model).length) ? back.data_model : entree.data_model,
    priority_endpoints: (back.priority_endpoints || []).length ? back.priority_endpoints : entree.priority_endpoints,
    roles: back.roles || entree.roles, permissions: back.permissions || entree.permissions
  });
  const rf = await n8n.run(wf('Agent_Frontend'), entreeFront, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const front = rf.response || {};
  check(!rb.crash && !rf.crash && (back.files || []).length > 0,
    'v1.0 — Backend et Frontend produisent l\'application',
    (rb.crash || rf.crash || '') + ((back.files || []).length + ' + ' + (front.files || []).length + ' fichiers'));
  fs.rmSync(dir, { recursive: true, force: true });
  deposer(dir, (back.files || []).concat(front.files || []));
  try { fs.symlinkSync(modules(dir), path.join(dir, 'node_modules'), 'dir'); } catch (e) {}
  return { back, front, entree: entreeFront };
}

// Remplit chaque ressource d'un enregistrement portant un jeton unique : c'est
// ce jeton que l'on ira rechercher après le redéploiement. Compter les lignes
// ne suffit pas — une table recréée vide puis remplie par les tests donnerait
// le même compte.
async function semerDesDonnees(port, stores, dataModel, etiquette) {
  const id = 'cycle-' + etiquette + '-' + Date.now();
  const u = { username: 'u' + Date.now(), password: 'MotDePasse!2026' };
  await http(port, 'POST', '/api/register', u);
  const rl = await http(port, 'POST', '/api/login', u);
  const jeton = rl.cookie || null;
  const moi = await http(port, 'GET', '/api/me', undefined, jeton);
  const monId = (moi.body && (moi.body.id || moi.body.sub)) || 1;
  // Un second compte : l'application refuse à juste titre qu'on se désigne
  // soi-même comme cible d'un avis. Un client réel désigne quelqu'un d'autre.
  const autre = { username: 'a' + Date.now(), password: 'MotDePasse!2026' };
  const ra = await http(port, 'POST', '/api/register', autre);
  const autreId = (ra.body && ra.body.id) || null;

  // On se fie à ce que l'APPLICATION déclare, comme un vrai client : ses
  // ressources, ses champs requis et ses contraintes. Deviner les valeurs
  // acceptables à la place du serveur, c'est écrire un banc qui mesure
  // l'application qu'on imagine (R8). Et si l'application ne déclare pas ce
  // qu'elle impose, le banc le dit plutôt que de tâtonner (R9).
  const meta = await http(port, 'GET', '/api/_meta', undefined, jeton);
  const decl = ((meta.body && meta.body.resources) || []);
  const parStore = {};
  decl.forEach(function (r) { if (r && r.store_name) parStore[r.store_name] = r; });

  // Une valeur conforme à la contrainte déclarée, et rien d'autre.
  function valeurPour(champ, contrainte, type) {
    const c = contrainte || {};
    if (c.kind === 'enum' && (c.values || []).length) return c.values[0];
    if (c.kind === 'number') {
      let v = (c.min != null) ? Number(c.min) : 1;
      if (c.max != null && v > Number(c.max)) v = Number(c.max);
      return v;
    }
    if (c.kind === 'boolean') return true;
    if (c.kind === 'date' || c.kind === 'datetime') {
      // Un champ de date peut être contraint au futur (une date de vol) ou au
      // passé (une date de naissance). Le futur proche satisfait le premier,
      // et le second est rare parmi les champs requis : s'il refuse, le banc
      // le dira au lieu de le taire.
      const d = new Date(Date.now() + 30 * 86400000).toISOString();
      return c.kind === 'date' ? d.slice(0, 10) : d;
    }
    // Une pièce jointe n'est pas un texte libre : le serveur exige une adresse
    // https ou un fichier téléversé. Le jeton voyage dans le chemin, pour
    // qu'on puisse encore le retrouver après le redéploiement.
    if (c.kind === 'url' || c.kind === 'attachment' || c.kind === 'file'
        || /_(url|uri|lien|fichier)$/.test(String(champ))) {
      return 'https://exemple.invalid/' + id + '.jpg';
    }
    if (/number|integer|real|int|float/.test(String(type || '').toLowerCase())) return 1;
    return id;   // le jeton : c'est lui qu'on ira rechercher après coup
  }

  // Les références se résolvent dans l'ordre : une réservation a besoin d'un
  // trajet. On passe plusieurs fois sur la liste, en semant ce qui est
  // satisfiable, jusqu'à ce que plus rien n'avance.
  const cles = Object.keys(stores || {}).filter(function (k) { return (stores[k] || {}).store_name; });
  const faits = {};        // store_name -> id créé
  const semes = [];
  const restants = cles.slice();
  let progresse = true;
  while (restants.length && progresse) {
    progresse = false;
    for (let i = 0; i < restants.length; i++) {
      const cle = restants[i];
      const st = stores[cle] || {};
      const nom = st.store_name;
      const d = parStore[nom] || {};
      const srv = st.server_fields || [];
      const requis = (d.required_fields || st.required_fields || []).filter(f => srv.indexOf(f) < 0);
      const champs = d.fields || (dataModel && dataModel[cle]) || {};
      const contraintes = d.constraints || {};

      // Toutes les références doivent être résolvables maintenant.
      let pret = true;
      const corps = {};
      for (const f of requis) {
        const m = String(f).match(/^(.+)_id$/);
        if (m) {
          const vise = m[1] + 's';
          if (/^(cible|destinataire|evalue)$/.test(m[1]) && autreId != null) { corps[f] = autreId; continue; }
          if (/^(user|utilisateur|cible|auteur|membre|compte)$/.test(m[1])) { corps[f] = monId; continue; }
          if (faits[vise] != null) { corps[f] = faits[vise]; continue; }
          if (parStore[vise] || parStore[m[1]]) { pret = false; break; }
          corps[f] = monId;   // référence vers une table hors modèle : le compte
          continue;
        }
        corps[f] = valeurPour(f, contraintes[f], champs[f]);
      }
      if (!pret) continue;

      const rc = await http(port, 'POST', urlRessource(nom), corps, jeton);
      const apres = await http(port, 'GET', urlRessource(nom), undefined, jeton);
      const liste = listeDe(apres) || [];
      if (rc.status === 200 || rc.status === 201) {
        const cree = (rc.body && rc.body.id) || (liste.length ? liste[liste.length - 1].id : null);
        if (cree != null) faits[nom] = cree;
      }
      semes.push({ cle, nom, statut: rc.status, lignes: liste.length, corps,
        idCree: (rc.status === 200 || rc.status === 201) ? faits[nom] : null,
        refus: (rc.status >= 400) ? String(rc.texte).slice(0, 170) : null });
      restants.splice(i, 1); i--;
      progresse = true;
    }
  }
  // Ce qui n'a jamais pu être tenté, faute de référence : on le déclare.
  restants.forEach(function (cle) {
    semes.push({ cle, nom: (stores[cle] || {}).store_name, statut: 0, lignes: 0,
      refus: 'référence non résolue : aucune ressource parente n\'a pu être semée' });
  });
  return { id, jeton, utilisateur: u, monId, semes };
}

// ── Le modèle cible, tel que l'Architecte le renvoie ───────────────────────
// C'est ici que s'arrête la mesure LLM coupé : la COMPRÉHENSION de la demande
// est au modèle de langage. On fournit donc son résultat, sous la forme exacte
// qu'il produit (`artifacts.stores` + `artifacts.data_model`), et on le dit.
function cibleAvecNouvelleRessource(back, nomRessource, champs) {
  const stores = JSON.parse(JSON.stringify(back.stores || {}));
  const dm = JSON.parse(JSON.stringify(back.data_model || {}));
  stores[nomRessource] = { store_name: nomRessource, required_fields: Object.keys(champs) };
  dm[nomRessource] = champs;
  return { artifacts: { stores, data_model: dm } };
}
function cibleAvecNouveauChamp(back, ressource, champ, type) {
  const stores = JSON.parse(JSON.stringify(back.stores || {}));
  const dm = JSON.parse(JSON.stringify(back.data_model || {}));
  if (!dm[ressource]) dm[ressource] = {};
  dm[ressource][champ] = { type: type };
  return { artifacts: { stores, data_model: dm } };
}

// ── Les données ont-elles survécu ? ────────────────────────────────────────
// Chercher un jeton dans le contenu ne suffit pas : certaines ressources n'ont
// que des nombres et des références en champs requis (un avis : une cible et
// une note), et le jeton n'a nulle part où se loger — le contrôle échouait
// alors sur une donnée parfaitement intacte. On retrouve LA ligne semée par
// son identifiant, puis on compare chacune des valeurs écrites. Une table
// détruite puis repeuplée par les tests ne passerait pas ce contrôle.
async function verifierDonnees(port, semes, jeton) {
  let conservees = 0;
  const perdues = [];
  for (const s of semes) {
    if (s.idCree == null) continue;   // jamais semée : rien à conserver
    const r = await http(port, 'GET', urlRessource(s.nom), undefined, jeton);
    const l = listeDe(r) || [];
    const ligne = l.find(function (x) { return x && String(x.id) === String(s.idCree); });
    if (!ligne) { perdues.push(s.nom + ' : la ligne ' + s.idCree + ' a disparu (' + l.length + ' ligne(s) en base)'); continue; }
    const divergents = Object.keys(s.corps).filter(function (k) {
      if (!(k in ligne)) return false;   // champ non relu par l'API : pas une perte
      return String(ligne[k]) !== String(s.corps[k]);
    });
    if (divergents.length) {
      perdues.push(s.nom + ' : la ligne ' + s.idCree + ' a changé de valeur ('
        + divergents.map(function (k) { return k + ' : « ' + s.corps[k] + ' » → « ' + ligne[k] + ' »'; }).join(', ') + ')');
      continue;
    }
    conservees++;
  }
  return { conservees, perdues, total: semes.filter(function (s) { return s.idCree != null; }).length };
}

// ── Scénario 1 : la demande ajoute une RESSOURCE (chemin différentiel) ─────
async function scenarioRessource(nomCas) {
  scope = 'ressource';
  console.log('\n── Scénario « nouvelle ressource » sur ' + nomCas + ' ' + '─'.repeat(28));
  const dir = path.join(OUT, nomCas + '-ressource');
  const fiche = { scenario: 'ressource', cas: nomCas, chemin: 'différentiel' };

  const { back } = await produireV1(nomCas, dir);
  const p1 = await portLibre();
  let app = await demarrer(dir, p1, 'v1');
  check(app.pret, 'v1.0 — l\'application démarre', app.pret ? 'port ' + p1 : fs.readFileSync(app.journal, 'utf8').slice(-300));
  if (!app.pret) { fiche.arret = 'v1.0 ne démarre pas'; return fiche; }

  const graine = await semerDesDonnees(p1, back.stores, back.data_model, 'r');
  const semes = graine.semes.filter(s => s.statut === 200 || s.statut === 201);
  check(semes.length >= 1, 'v1.0 — des données réelles sont écrites avant l\'amélioration',
    semes.length + ' ressource(s) remplie(s) sur ' + graine.semes.length
      + (semes.length ? ' : ' + semes.map(s => s.nom + ' (' + s.lignes + ')').join(', ') : '')
      + graine.semes.filter(s => s.refus).map(s => '\n         ' + s.nom + ' → ' + s.statut + ' ' + s.refus).join(''));
  fiche.semes = semes.length;
  await arreter(app);

  // Le ZIP, comme le livrable réel : deflate, sans node_modules ni base.
  const zip = ecrireZip(fichiersDeLApp(dir));
  const rz = await n8n.run(wf('Agent_ZIP'), {
    task_id: 'cycle-r', improve_mode: true, language: 'javascript',
    improve_prompt: 'Ajoute une ressource litiges avec un motif (texte) et un statut (texte).',
    existing_zip_base64: zip.toString('base64')
  }, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const etat = rz.response || {};
  check(!rz.crash && etat.extraction_ok === true,
    'l\'analyseur relit le livrable sans rien perdre',
    (rz.crash || '') + (etat.entries_seen || 0) + ' entrée(s) lue(s), ' + (etat.entries_unread || 0) + ' illisible(s)'
      + (etat.extraction_error ? ' — ' + etat.extraction_error : ''));
  check(etat.existing_version && etat.next_version && etat.next_version !== etat.existing_version,
    'la version existante est reconnue et la suivante proposée',
    String(etat.existing_version) + ' → ' + String(etat.next_version));
  fiche.version = String(etat.existing_version) + ' → ' + String(etat.next_version);

  // Le portier ne re-valide pas la spec en amélioration : il doit le DIRE.
  const rl = await n8n.run(wf('Agent_Spec_Linter'), { task_id: 'cycle-r', improve_mode: true, userRequest: '' },
    { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const lint = rl.response || {};
  check(lint.linter_status === 'PASS' && /am[ée]lioration/i.test(String(lint.summary || '')),
    'le Linter laisse passer l\'amélioration et déclare pourquoi',
    String(lint.summary || '').slice(0, 120));

  // L'Architecte, privé de modèle, ne doit PAS faire semblant d'avoir compris.
  const ra = await n8n.run(wf('Agent_Architect'), {
    task_id: 'cycle-r', userRequest: 'Ajoute une ressource litiges.', improve_mode: true,
    improve_prompt: 'Ajoute une ressource litiges avec un motif (texte) et un statut (texte).',
    existing_routes: etat.existing_routes || [], existing_stores: etat.existing_stores || {},
    existing_version: etat.existing_version, next_version: etat.next_version
  }, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const arch = ra.response || {};
  const storesArch = (arch.artifacts && arch.artifacts.stores) || {};
  const aInvente = Object.keys(storesArch).some(k => /litige/i.test(k));
  check(!ra.crash && !aInvente,
    'LLM coupé : l\'Architecte n\'invente pas la ressource demandée',
    (ra.crash || '') + 'statut ' + String(arch.status) + ', ' + Object.keys(storesArch).length
      + ' magasin(s) — aucun « litiges » fabriqué sans modèle');
  info('la compréhension de la demande est au LLM : le modèle cible est fourni ici, et c\'est déclaré.');

  // Le modèle cible, sous la forme que l'Architecte produit avec son modèle.
  const cible = cibleAvecNouvelleRessource(back, 'litiges',
    { motif: { type: 'string' }, statut: { type: 'string' } });

  const diff = await noeudOrchestrateur('Build Differential Output',
    { 'Agent ZIP Analyzer': etat, 'Agent Architect': cible },
    { task_id: 'cycle-r', improve_mode: true });
  check(diff.differential === true && diff.mode === 'differential',
    'une ressource nouvelle emprunte le chemin différentiel',
    'mode « ' + String(diff.mode) + ' »' + (diff.reason ? ' — ' + diff.reason : ''));
  fiche.mode = String(diff.mode);
  if (!diff.differential) { fiche.arret = 'pas de différentiel'; return fiche; }

  const nouvelles = (diff.new_resources || []).map(r => (r && (r.store_name || r.name)) || String(r));
  check(nouvelles.length === 1 && /litiges/.test(nouvelles.join(',')),
    'le différentiel ne retient que la ressource ajoutée',
    nouvelles.join(', ') || 'aucune');

  // LE POINT CRITIQUE : une table nouvelle ne peut naître que d'une migration.
  // `schema.sql` n'est appliqué qu'une fois (migration « 001_init ») : une
  // table seulement ajoutée au schéma ne verrait jamais le jour sur une base
  // déjà en place, et chaque requête sur la ressource répondrait 500.
  const fichiers = diff.files || [];
  const migs = fichiers.filter(f => /^migrations\/.*\.sql$/.test(f.path));
  const migNouvelle = migs.filter(f => /litiges/i.test(String(f.content)) && /CREATE TABLE/i.test(String(f.content)));
  check(migNouvelle.length >= 1,
    'la table nouvelle arrive par une MIGRATION, pas par schema.sql seul',
    migNouvelle.length ? migNouvelle.map(f => f.path).join(', ')
      : migs.length + ' migration(s) produite(s), aucune ne crée la table litiges — '
        + 'schema.sql n\'est rejoué sur aucune base existante');
  fiche.migration = migNouvelle.length ? migNouvelle[0].path : null;

  // Les fichiers de la v1.0 doivent être tous là : une fusion qui en perd un
  // livre une application amputée.
  const avant = fichiersDeLApp(dir).map(f => f.path);
  const apres = fichiers.map(f => f.path);
  const perdus = avant.filter(p => apres.indexOf(p) < 0);
  check(perdus.length === 0, 'la fusion ne perd aucun fichier de la version précédente',
    perdus.length ? perdus.join(', ') : apres.length + ' fichiers livrés (dont ' + avant.length + ' repris)');

  // L'interface doit connaître la ressource ajoutée : un serveur qui la sert
  // sans écran pour l'atteindre ne livre pas la demande. On contrôle ici ce
  // que la FUSION produit ; le parcours dans un vrai navigateur reste le
  // domaine de bench/front.js, qui ne couvre pas encore une app améliorée.
  const idx = fichiers.find(f => /(^|\/)index\.html$/.test(f.path));
  const ui = fichiers.filter(f => /litiges/.test(f.path) && /\.js$/.test(f.path) && /frontend\//.test(f.path));
  const dansIndex = idx ? /litiges/.test(String(idx.content)) : false;
  check(!!idx && dansIndex && ui.length >= 1,
    'la ressource ajoutée entre aussi dans l\'interface livrée',
    !idx ? 'aucun index.html dans la livraison'
      : (dansIndex ? ui.map(f => f.path).join(', ') + ' + section injectée dans ' + idx.path
        : 'index.html ne mentionne pas litiges : le serveur la servirait sans écran pour l\'atteindre'));

  // ── Redéploiement PAR-DESSUS la base existante ──────────────────────────
  deposer(dir, fichiers);
  const p2 = await portLibre();
  app = await demarrer(dir, p2, 'v11');
  check(app.pret, 'v1.1 — l\'application redémarre sur la base existante',
    app.pret ? 'port ' + p2 : fs.readFileSync(app.journal, 'utf8').slice(-400));
  if (!app.pret) { fiche.arret = 'v1.1 ne démarre pas'; return fiche; }

  const rl2 = await http(p2, 'POST', '/api/login', graine.utilisateur);
  const jeton2 = rl2.cookie || null;
  check(!!jeton2, 'v1.1 — le compte créé en v1.0 se connecte encore',
    jeton2 ? 'session rétablie' : 'statut ' + rl2.status + ' ' + String(rl2.texte).slice(0, 120));

  // LES DONNÉES : on recherche le jeton semé, pas un simple compte de lignes.
  const verdict = await verifierDonnees(p2, semes, jeton2);
  const conservees = verdict.conservees, perdues = verdict.perdues;
  check(perdues.length === 0 && conservees === verdict.total && verdict.total > 0,
    'v1.1 — les données écrites en v1.0 sont toujours là, valeur par valeur',
    perdues.length ? 'perdues : ' + perdues.join(' ; ')
      : conservees + '/' + verdict.total + ' ressource(s) intactes, valeurs comparées une à une');
  fiche.donnees_conservees = conservees + '/' + verdict.total;

  // La ressource nouvelle doit être utilisable, pas seulement déclarée.
  const rc = await http(p2, 'POST', urlRessource('litiges'), { motif: 'retard', statut: 'ouvert' }, jeton2);
  const rg = await http(p2, 'GET', urlRessource('litiges'), undefined, jeton2);
  check((rc.status === 200 || rc.status === 201) && (listeDe(rg) || []).length === 1,
    'v1.1 — la ressource ajoutée s\'écrit et se relit vraiment',
    'POST ' + rc.status + ', GET ' + rg.status + ', ' + (listeDe(rg) || []).length + ' ligne(s)'
      + (rc.status >= 400 ? ' — ' + String(rc.texte).slice(0, 160) : ''));

  await arreter(app);
  const t = lancerTests(dir);
  check(t.fail === 0 && t.tests > 0, 'v1.1 — les tests de l\'application passent encore',
    t.tests + ' tests, ' + t.fail + ' en échec' + (t.echecs.length ? ' : ' + t.echecs.slice(0, 3).join(' | ') : ''));
  fiche.tests = t.tests; fiche.tests_ko = t.fail;

  const jrn = fs.readFileSync(app.journal, 'utf8');
  check(!/\[schema add\]|\[schema sync\]|Error:/.test(jrn),
    'v1.1 — aucune erreur de schéma au démarrage',
    (jrn.match(/\[schema [^\]]*\][^\n]*|Error:[^\n]*/g) || []).slice(0, 3).join(' | ') || 'journal propre');
  const ajouts = (jrn.match(/\[schema\] colonne ajoutee : [^\n]+/g) || []);
  if (ajouts.length) info(ajouts.length + ' colonne(s) ajoutée(s) au démarrage : ' + ajouts.map(a => a.split(': ')[1]).join(', '));
  // De quoi enchaîner un second tour : c'est là qu'on saura si c'est un cycle.
  fiche._suite = { dir, graine, semes };
  return fiche;
}

// ── Scénario 3 : le SECOND tour — est-ce vraiment un cycle ? ───────────────
// Une amélioration qui marche une fois n'est pas un cycle. Au second tour,
// l'application doit DÉCLARER ce que le premier tour lui a ajouté : sinon
// l'analyseur ne le voit pas, l'Architecte le redemande, et le pipeline
// réécrit une table qui existe déjà.
async function scenarioSecondTour(suite) {
  scope = 'second tour';
  console.log('\n── Second tour d\'amélioration ' + '─'.repeat(40));
  const fiche = { scenario: 'second tour', chemin: 'différentiel (2e)' };
  if (!suite) { check(false, 'second tour — le premier tour n\'a pas abouti', 'rien à enchaîner'); return fiche; }
  const dir = suite.dir;

  const zip = ecrireZip(fichiersDeLApp(dir));
  const rz = await n8n.run(wf('Agent_ZIP'), {
    task_id: 'cycle-2', improve_mode: true, language: 'javascript',
    improve_prompt: 'Ajoute une ressource penalites avec un montant (nombre) et un motif (texte).',
    existing_zip_base64: zip.toString('base64')
  }, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const etat = rz.response || {};
  check(!rz.crash && etat.extraction_ok === true, 'second tour — le livrable v1.1 se relit entièrement',
    (etat.entries_seen || 0) + ' entrée(s), ' + (etat.entries_unread || 0) + ' illisible(s)');

  // L'analyseur indexe par nom SINGULIER : on cherche donc le magasin, pas la clé.
  const st = etat.existing_stores || {};
  const vus = Object.keys(st).map(function (k) { return (st[k] || {}).store_name || k; });
  check(vus.indexOf('litiges') >= 0,
    'second tour — la ressource ajoutée au premier tour est RECONNUE comme existante',
    vus.length ? vus.join(', ') : 'aucun magasin reconnu — l\'Architecte redemanderait litiges et le pipeline réécrirait sa table');
  check(String(etat.existing_version) === '1.1',
    'second tour — la version lue est bien celle que le premier tour a livrée',
    String(etat.existing_version) + ' → ' + String(etat.next_version));
  fiche.version = String(etat.existing_version) + ' → ' + String(etat.next_version);

  // (a) redemander CE QUI EXISTE DÉJÀ ne doit produire aucun incrément.
  const cibleIdem = { artifacts: { stores: Object.assign({}, etat.existing_stores),
    data_model: etat.existing_data_model || {} } };
  const diffIdem = await noeudOrchestrateur('Build Differential Output',
    { 'Agent ZIP Analyzer': etat, 'Agent Architect': cibleIdem },
    { task_id: 'cycle-2', improve_mode: true });
  check(diffIdem.differential === false,
    'second tour — redemander l\'existant ne fabrique aucun incrément',
    'mode « ' + String(diffIdem.mode) + ' » — ' + String(diffIdem.reason || ''));

  // (b) une ressource vraiment nouvelle s'ajoute par-dessus la précédente.
  const stores2 = Object.assign({}, etat.existing_stores);
  const dm2 = Object.assign({}, etat.existing_data_model || {});
  stores2.penalites = { store_name: 'penalites', required_fields: ['montant', 'motif'] };
  dm2.penalites = { montant: 'number', motif: 'string' };
  const diff = await noeudOrchestrateur('Build Differential Output',
    { 'Agent ZIP Analyzer': etat, 'Agent Architect': { artifacts: { stores: stores2, data_model: dm2 } } },
    { task_id: 'cycle-2', improve_mode: true });
  check(diff.differential === true,
    'second tour — une ressource neuve emprunte encore le différentiel',
    'mode « ' + String(diff.mode) + ' »' + (diff.reason ? ' — ' + diff.reason : ''));
  if (!diff.differential) { fiche.arret = 'pas de différentiel au second tour'; return fiche; }

  const migs = (diff.files || []).filter(f => /^migrations\/.*\.sql$/.test(f.path));
  const nouvelle = migs.filter(f => /penalites/i.test(String(f.content)));
  check(nouvelle.length === 1 && !/^migrations\/002/.test(nouvelle[0].path),
    'second tour — la migration porte un numéro NEUF, elle n\'écrase pas la première',
    migs.map(f => f.path).join(', ') || 'aucune migration');
  fiche.migration = nouvelle.length ? nouvelle[0].path : null;
  const perduLitiges = !(diff.files || []).some(f => /litiges/.test(f.path));
  check(!perduLitiges, 'second tour — le module du premier tour est conservé',
    perduLitiges ? 'modules/010_litiges.routes.js a disparu de la livraison' : 'conservé');

  deposer(dir, diff.files || []);
  const p3 = await portLibre();
  const app = await demarrer(dir, p3, 'v12');
  check(app.pret, 'v1.2 — l\'application redémarre sur la base des deux tours',
    app.pret ? 'port ' + p3 : fs.readFileSync(app.journal, 'utf8').slice(-400));
  if (!app.pret) { fiche.arret = 'v1.2 ne démarre pas'; return fiche; }

  const rl = await http(p3, 'POST', '/api/login', suite.graine.utilisateur);
  const jeton = rl.cookie || null;
  const verdict = await verifierDonnees(p3, suite.semes, jeton);
  check(verdict.perdues.length === 0 && verdict.conservees === verdict.total,
    'v1.2 — les données de la v1.0 ont traversé DEUX améliorations',
    verdict.perdues.length ? 'perdues : ' + verdict.perdues.join(' ; ')
      : verdict.conservees + '/' + verdict.total + ' ressource(s) intactes');
  fiche.donnees_conservees = verdict.conservees + '/' + verdict.total;

  const rl1 = await http(p3, 'GET', urlRessource('litiges'), undefined, jeton);
  const rc2 = await http(p3, 'POST', urlRessource('penalites'), { montant: 1, motif: 'retard' }, jeton);
  check(rl1.status === 200 && (rc2.status === 200 || rc2.status === 201),
    'v1.2 — les ressources des DEUX tours répondent',
    'litiges ' + rl1.status + ', penalites ' + rc2.status
      + (rc2.status >= 400 ? ' — ' + String(rc2.texte).slice(0, 140) : ''));

  await arreter(app);
  const t = lancerTests(dir);
  check(t.fail === 0 && t.tests > 0, 'v1.2 — les tests passent après deux améliorations',
    t.tests + ' tests, ' + t.fail + ' en échec' + (t.echecs.length ? ' : ' + t.echecs.slice(0, 3).join(' | ') : ''));
  fiche.tests = t.tests; fiche.tests_ko = t.fail;
  return fiche;
}

// ── Scénario 2 : la demande ajoute un CHAMP (régénération complète) ────────
async function scenarioChamp(nomCas) {
  scope = 'champ';
  console.log('\n── Scénario « nouveau champ » sur ' + nomCas + ' ' + '─'.repeat(32));
  const dir = path.join(OUT, nomCas + '-champ');
  const fiche = { scenario: 'champ', cas: nomCas, chemin: 'régénération complète' };

  const { back, entree } = await produireV1(nomCas, dir);
  const p1 = await portLibre();
  let app = await demarrer(dir, p1, 'v1');
  check(app.pret, 'v1.0 — l\'application démarre', app.pret ? 'port ' + p1 : fs.readFileSync(app.journal, 'utf8').slice(-300));
  if (!app.pret) { fiche.arret = 'v1.0 ne démarre pas'; return fiche; }
  const graine = await semerDesDonnees(p1, back.stores, back.data_model, 'c');
  const semes = graine.semes.filter(s => s.statut === 200 || s.statut === 201);
  check(semes.length >= 1, 'v1.0 — des données réelles sont écrites avant l\'amélioration',
    semes.length + ' ressource(s) remplie(s) : ' + semes.map(s => s.nom).join(', '));
  fiche.semes = semes.length;
  await arreter(app);

  const premiere = semes[0];
  const zip = ecrireZip(fichiersDeLApp(dir));
  const rz = await n8n.run(wf('Agent_ZIP'), {
    task_id: 'cycle-c', improve_mode: true, language: 'javascript',
    improve_prompt: 'Ajoute un champ commentaire (texte) à la ressource ' + premiere.nom + '.',
    existing_zip_base64: zip.toString('base64')
  }, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const etat = rz.response || {};
  check(!rz.crash && etat.extraction_ok === true, 'l\'analyseur relit le livrable sans rien perdre',
    (etat.entries_seen || 0) + ' entrée(s), ' + (etat.entries_unread || 0) + ' illisible(s)');

  // Un changement NON additif ne doit pas emprunter le différentiel : le
  // raccourci ne sait pas modifier une table, seulement en ajouter une.
  const cible = cibleAvecNouveauChamp(back, premiere.cle, 'commentaire', 'string');
  const diff = await noeudOrchestrateur('Build Differential Output',
    { 'Agent ZIP Analyzer': etat, 'Agent Architect': cible },
    { task_id: 'cycle-c', improve_mode: true });
  check(diff.differential === false && diff.mode === 'full_regen',
    'un champ nouveau force la régénération complète, sans raccourci',
    'mode « ' + String(diff.mode) + ' » — ' + String(diff.reason || ''));
  fiche.mode = String(diff.mode);

  // Régénération complète avec le champ en plus, puis dépôt PAR-DESSUS.
  const entree2 = JSON.parse(JSON.stringify(entree));
  entree2.data_model = cible.artifacts.data_model;
  entree2.stores = cible.artifacts.stores;
  const rb2 = await n8n.run(wf('Agent_Backend'), entree2, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const back2 = rb2.response || {};
  check(!rb2.crash && (back2.files || []).length > 0, 'v1.1 — la régénération produit l\'application',
    (rb2.crash || '') + (back2.files || []).length + ' fichiers');
  const dansSchema = (back2.files || []).filter(f => f.path === 'db.js')
    .some(f => new RegExp('"' + premiere.nom + '"[\\s\\S]{0,800}commentaire').test(String(f.content)));
  check(dansSchema, 'v1.1 — le champ ajouté entre dans la table d\'auto-évolution du schéma',
    dansSchema ? 'db.js attend ' + premiere.nom + '.commentaire' : 'db.js n\'attend pas le champ : aucune colonne ne sera ajoutée');

  deposer(dir, back2.files || []);
  const p2 = await portLibre();
  app = await demarrer(dir, p2, 'v11');
  check(app.pret, 'v1.1 — l\'application redémarre sur la base existante',
    app.pret ? 'port ' + p2 : fs.readFileSync(app.journal, 'utf8').slice(-400));
  if (!app.pret) { fiche.arret = 'v1.1 ne démarre pas'; return fiche; }

  const rl2 = await http(p2, 'POST', '/api/login', graine.utilisateur);
  const jeton2 = rl2.cookie || null;
  check(!!jeton2, 'v1.1 — le compte créé en v1.0 se connecte encore',
    jeton2 ? 'session rétablie' : 'statut ' + rl2.status);

  const verdict = await verifierDonnees(p2, semes, jeton2);
  const conservees = verdict.conservees, perdues = verdict.perdues;
  check(perdues.length === 0, 'v1.1 — les données écrites en v1.0 sont toujours là',
    perdues.length ? 'perdues : ' + perdues.join(' ; ')
      : conservees + '/' + verdict.total + ' ressource(s) intactes, valeurs comparées une à une');
  fiche.donnees_conservees = conservees + '/' + verdict.total;

  // La colonne doit exister ET accepter une valeur : une colonne ajoutée mais
  // refusée par la validation du serveur ne sert à rien.
  const r = await http(p2, 'GET', urlRessource(premiere.nom), undefined, jeton2);
  const l = listeDe(r) || [];
  const ligne = l.find(x => JSON.stringify(x).indexOf(graine.id) >= 0) || l[0];
  check(ligne && Object.prototype.hasOwnProperty.call(ligne, 'commentaire'),
    'v1.1 — la colonne ajoutée existe sur les lignes déjà présentes',
    ligne ? 'champs : ' + Object.keys(ligne).join(', ') : 'aucune ligne lue');
  const jrn = fs.readFileSync(app.journal, 'utf8');
  const ajouts = (jrn.match(/\[schema\] colonne ajoutee : [^\n]+/g) || []);
  check(ajouts.some(a => /commentaire/.test(a)),
    'v1.1 — l\'ajout de colonne est tracé au démarrage, sans recréer la table',
    ajouts.length ? ajouts.map(a => a.split(': ')[1]).join(', ') : 'aucune colonne ajoutée au démarrage');

  await arreter(app);
  const t = lancerTests(dir);
  check(t.fail === 0 && t.tests > 0, 'v1.1 — les tests de l\'application passent encore',
    t.tests + ' tests, ' + t.fail + ' en échec' + (t.echecs.length ? ' : ' + t.echecs.slice(0, 3).join(' | ') : ''));
  fiche.tests = t.tests; fiche.tests_ko = t.fail;
  return fiche;
}

// ── Le gestionnaire de versions ────────────────────────────────────────────
async function scenarioVersion() {
  scope = 'version';
  console.log('\n── La version livrée ' + '─'.repeat(47));
  const r = await n8n.run(wf('Agent_Version_Manager'), {
    task_id: 'cycle-v', improve_mode: true, existing_version: '1.0.0',
    improve_prompt: 'Ajoute une ressource litiges.',
    existing_stores: { trajets: {} }
  }, { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const v = r.response || {};
  const suivante = v.next_version || v.version || null;
  check(!r.crash && suivante && suivante !== '1.0.0',
    'une amélioration incrémente la version livrée',
    '1.0.0 → ' + String(suivante) + (v.changelog ? ' (journal des changements produit)' : ''));
  return { scenario: 'version', suivante: String(suivante) };
}

// ── Déroulé ────────────────────────────────────────────────────────────────
(async function () {
  const voulus = process.argv.slice(2);
  const cas = process.env.FORGE_CYCLE_CAS || 'diaspo';
  fs.mkdirSync(OUT, { recursive: true });
  console.log('\nCycle d\'amélioration — LLM volontairement coupé');
  console.log('La compréhension de la demande est au modèle de langage : elle n\'est PAS');
  console.log('mesurée ici. Ce banc mesure le mécanisme — migration, fusion, redéploiement');
  console.log('par-dessus une base existante, préservation des données.');
  console.log('═'.repeat(78));

  const fiches = [];
  let suite = null;
  if (!voulus.length || voulus.indexOf('ressource') >= 0) {
    const f = await scenarioRessource(cas);
    suite = f._suite || null; delete f._suite;
    fiches.push(f);
    if (!voulus.length || voulus.indexOf('second') >= 0) fiches.push(await scenarioSecondTour(suite));
  }
  if (!voulus.length || voulus.indexOf('champ') >= 0) fiches.push(await scenarioChamp(cas));
  if (!voulus.length || voulus.indexOf('version') >= 0) fiches.push(await scenarioVersion());

  console.log('\n' + '═'.repeat(78));
  console.log('Scénario'.padEnd(14) + 'Chemin'.padEnd(24) + 'Données'.padEnd(10) + 'Tests'.padEnd(8) + 'Migration');
  console.log('─'.repeat(78));
  fiches.forEach(function (f) {
    if (!f.chemin) return;
    console.log(String(f.scenario).padEnd(14) + String(f.chemin).padEnd(24)
      + String(f.donnees_conservees || '-').padEnd(10)
      + String(f.tests != null ? f.tests + '/' + (f.tests_ko || 0) : '-').padEnd(8)
      + String(f.migration || (f.mode === 'full_regen' ? 'ALTER TABLE au démarrage' : '—')));
  });
  const ko = checks.filter(c => !c.ok);
  console.log('─'.repeat(78));
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
  if (ko.length) {
    console.log('');
    ko.forEach(c => console.log('  ÉCHEC ' + c.label + (c.detail ? '\n         ' + String(c.detail).split('\n')[0] : '')));
  }
  fs.writeFileSync(RAPPORT, JSON.stringify({
    date: new Date().toISOString(), llm: 'coupé (volontaire)',
    perimetre: 'le mécanisme du cycle ; la compréhension de la demande est LLM et n\'est pas mesurée',
    scenarios: fiches, verifications: checks, en_echec: ko.length
  }, null, 1));
  process.exit(ko.length ? 1 : 0);
})().catch(function (e) { console.error('banc interrompu :', e.stack); process.exit(2); });
