// ════════════════════════════════════════════════════════════════════════════
// Banc du FRONTEND — l'interface générée, ouverte dans un vrai navigateur
// ----------------------------------------------------------------------------
// Pourquoi ce banc existe
//   Tout le reste était éprouvé : les agents, le socle, l'enchaînement, la
//   chaîne complète sur de vrais cahiers des charges. L'interface, non. Elle
//   était générée, livrée, comptée en nombre de fichiers — et jamais ouverte.
//   Le 5 décembre 2026, la première ouverture dans Chromium a trouvé, en une
//   minute, deux défauts qu'aucun banc ne pouvait voir :
//
//     1. le serveur généré ne servait pas sa propre interface (le service
//        d'hébergement la rattrapait après coup, donc le ZIP livré à
//        l'utilisateur, lui, ne la servait pas) ;
//     2. la logique de la page de connexion était un <script> embarqué, que la
//        politique de sécurité du contenu du serveur généré refuse : la page
//        s'affichait et rien ne fonctionnait — aucune connexion possible.
//
//   Un compte rendu qui dit « 7 fichiers d'interface générés » est vrai et ne
//   prouve rien. Ce banc remplace ce décompte par un parcours : s'inscrire, se
//   connecter, voir les ressources du cahier des charges, en créer une par le
//   formulaire, la retrouver dans la liste, se déconnecter — sans une seule
//   erreur de console.
//
// Ce qu'il mesure, par cas de `bench/cases/*.json` :
//   1. l'application sert elle-même son interface (pas de rattrapage externe)
//   2. une visite non connectée est redirigée vers la connexion
//   3. aucune violation de la politique de sécurité du contenu
//   4. une visite non connectée ne déclenche qu'UN appel authentifié (la session)
//   5. l'inscription par le formulaire ouvre la session
//   6. la navigation porte exactement les ressources du cahier des charges
//   7. chaque formulaire porte les champs obligatoires de la spécification
//   8. une création par l'interface réussit et la ligne apparaît dans la liste
//   9. la déconnexion ferme la session et l'interface redevient inatteignable
//  10. aucune erreur de console sur tout le parcours
//
// Le navigateur n'est pas simulé : sans Chromium, ce banc ÉCHOUE et le dit.
//
//   node deploy/vps/bench/front.js                 # tous les cas
//   node deploy/vps/bench/front.js sfd biblio      # une sélection
//   FORGE_FRONT_SHOTS=/chemin node ...             # où déposer les captures
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const n8n = require('./n8nrun');
const F = require('./agents-fixtures');

const WFDIR = path.join(__dirname, '..', 'workflows');
const CASES = path.join(__dirname, 'cases');
const OUT = process.env.FORGE_FRONT_OUT || path.join(os.tmpdir(), 'forge-front-apps');
const SHOTS = process.env.FORGE_FRONT_SHOTS || path.join(OUT, 'captures');
const RAPPORT = path.join(__dirname, 'front-report.json');

// Le nom des fichiers de workflow porte leur version d'origine : on les résout.
function wf(prefixe) {
  const f = fs.readdirSync(WFDIR).filter(function (x) { return x.indexOf(prefixe) === 0 && /\.json$/.test(x); })[0];
  if (!f) throw new Error('workflow absent : ' + prefixe + '*');
  return JSON.parse(fs.readFileSync(path.join(WFDIR, f), 'utf8'));
}

// ── Journal ─────────────────────────────────────────────────────────────────
const checks = [];
let scope = '';
function check(ok, label, detail) {
  checks.push({ ok: !!ok, cas: scope, label: label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
function info(t) { console.log('         · ' + t); }

// ── LLM volontairement coupé : on mesure le chemin déterministe ─────────────
const llmCoupe = async function () { return { __error: 'LLM coupé (volontaire)' }; };

function portLibre() {
  return new Promise(function (res, rej) {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', function () { const p = s.address().port; s.close(function () { res(p); }); });
  });
}

// node_modules partagé avec le banc des applications : installé une seule fois.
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
    process.stdout.write('installation des dépendances des applications (une seule fois)…\n');
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: cache, stdio: 'inherit' });
  }
  MODULES = nm; return MODULES;
}

function ecrire(dir, fichiers) {
  fs.rmSync(dir, { recursive: true, force: true });
  (fichiers || []).forEach(function (f) {
    const p = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(f.content).replace(/^\/\/ FILE:.*\n/, '').replace(/^-- FILE:.*\n/, ''));
  });
}

function attendre(port, ms) {
  const fin = Date.now() + ms;
  return new Promise(function (resolve) {
    (function essai() {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', function () { s.destroy(); resolve(true); });
      s.once('error', function () {
        s.destroy();
        if (Date.now() > fin) return resolve(false);
        setTimeout(essai, 200);
      });
    })();
  });
}

// ── Chromium : présent ou le banc échoue, jamais de simulation ──────────────
let chromium = null;
try { chromium = require('playwright').chromium; } catch (e) { /* signalé plus bas */ }

// ════════════════════════════════════════════════════════════════════════════
// Un cas
// ════════════════════════════════════════════════════════════════════════════
// `amelioration` : la demande d'amélioration, la réponse du modèle et ce
// qu'elle doit produire. Le modèle ne rend que des DIRECTIVES : ce cas prouve,
// dans un vrai navigateur, que les gabarits les appliquent — une interface
// AMÉLIORÉE ouverte pour de vrai (tâche 1.13).
async function unCas(nomCas, amelioration) {
  const nomFichier = nomCas;
  if (amelioration) nomCas = nomCas + '+amelioration';
  scope = nomCas;
  console.log('\n── ' + nomCas + ' ' + '─'.repeat(Math.max(0, 66 - nomCas.length)));
  const fiche = { cas: nomCas };
  const entree = JSON.parse(fs.readFileSync(path.join(CASES, nomFichier + '.json'), 'utf8'));

  // ── Génération ────────────────────────────────────────────────────────────
  // Chaque agent reçoit sa PROPRE copie de l'entrée. Ce n'est pas une
  // précaution de style : en partageant l'objet, le Backend l'enrichissait au
  // passage (il y écrit les endpoints qu'il implémente) et le Frontend héritait
  // de cet enrichissement. Dans n8n les deux agents reçoivent deux requêtes
  // HTTP distinctes : aucun partage. Le banc était donc plus favorable que la
  // réalité, et c'est précisément ce qui cachait le défaut de couverture de
  // l'interface. Un banc qui avantage le produit ne mesure rien.
  const pour = function () { return JSON.parse(JSON.stringify(entree)); };
  const rb = await n8n.run(wf('Agent_Backend'), pour(), { http: llmCoupe, helperHttp: llmCoupe, env: {} });
  const back = rb.response || {};
  // L'entrée du Frontend est construite comme « Build Frontend Payload » de
  // l'Orchestrateur la construit : la sortie du Backend d'abord, le cas en
  // repli. C'est ainsi que le Frontend apprend les énumérations que le serveur
  // impose réellement — explicitement, et non par un objet muté au passage.
  const entreeFront = Object.assign(pour(), {
    stores: (back.stores && Object.keys(back.stores).length) ? back.stores : entree.stores,
    data_model: (back.data_model && Object.keys(back.data_model).length) ? back.data_model : entree.data_model,
    priority_endpoints: (back.priority_endpoints || []).length ? back.priority_endpoints : entree.priority_endpoints,
    roles: back.roles || entree.roles, permissions: back.permissions || entree.permissions
  });
  let httpFront = llmCoupe;
  if (amelioration) {
    // Les nœuds qui appellent un modèle sont DÉRIVÉS du workflow, pas nommés.
    const modele = new Set(F.noeudsModele(wf('Agent_Frontend')));
    entreeFront.improve_mode = true;
    entreeFront.userRequest = amelioration.demande;
    httpFront = async function (nom) { return modele.has(nom) ? F.LLM_OK(amelioration.reponse) : llmCoupe(); };
  }
  const rf = await n8n.run(wf('Agent_Frontend'), entreeFront, { http: httpFront, helperHttp: llmCoupe, env: {} });
  if (amelioration) {
    const dr = (rf.response || {}).directives || {};
    check(!rf.crash && (rf.response || {}).status === 'PASS' && (dr.retenues || []).length === amelioration.reponse.directives.length,
      nomCas + ' — les directives du modèle sont toutes retenues, et l\'agent rend PASS',
      'statut ' + (rf.response || {}).status + ', ' + (dr.retenues || []).length + ' directive(s) retenue(s) sur '
        + amelioration.reponse.directives.length + ', app.js : ' + (rf.response || {}).app_js_source);
  }
  const front = rf.response || {};

  // Les ressources attendues sont celles que le pipeline remet au Frontend, et
  // non celles du fichier de cas : le Backend peut renommer un magasin pour ne
  // pas heurter sa table de comptes (user -> profils, des deux côtés), et il
  // DÉCLARE les champs qu'il remplit lui-même (server_fields). Un champ requis
  // par la spécification que le serveur calcule — le montant d'une transaction,
  // l'auteur d'un avis — n'a rien à faire dans un formulaire : l'exiger était
  // un défaut du banc, pas du produit.
  const S = entreeFront.stores || {};
  const ressources = Object.keys(S).map(function (k) {
    const srv = S[k].server_fields || [];
    return { cle: k, nom: S[k].store_name, server: srv,
      requis: (S[k].required_fields || []).filter(function (f) { return srv.indexOf(f) < 0; }),
      requis_spec: S[k].required_fields || [] };
  }).filter(function (r) { return r.nom; });
  const remplisParServeur = ressources.reduce(function (n, r) { return n + r.server.length; }, 0);
  if (remplisParServeur) info(remplisParServeur + ' champ(s) renseigné(s) par le serveur, hors formulaire');
  if ((front.routes_by_convention || []).length) {
    info('chemins déduits par convention pour : ' + front.routes_by_convention.join(', '));
  }
  check(!rb.crash && (back.files || []).length > 0 && !rf.crash && (front.files || []).length > 0,
    nomCas + ' — Backend et Frontend produisent des fichiers',
    (rb.crash || rf.crash || '') + ((back.files || []).length + ' + ' + (front.files || []).length + ' fichiers'));
  if (!(back.files || []).length || !(front.files || []).length) { fiche.arret = 'génération vide'; return fiche; }

  const dir = path.join(OUT, nomCas);
  ecrire(dir, (back.files || []).concat(front.files || []));
  fiche.fichiers = (back.files || []).length + (front.files || []).length;

  // L'interface doit être servie PAR L'APPLICATION, sans rattrapage externe.
  const serveur = fs.readFileSync(path.join(dir, 'server.js'), 'utf8');
  check(/express\.static/.test(serveur) && /sendFile/.test(serveur),
    nomCas + ' — l\'application sert elle-même son interface',
    /express\.static/.test(serveur) ? '' : 'server.js ne contient ni express.static ni sendFile : le ZIP livré ne sert pas son interface');

  // Aucun <script> embarqué : la politique de sécurité du contenu les refuse.
  const pages = (front.files || []).filter(function (f) { return /\.html$/.test(f.path); });
  const embarques = pages.filter(function (f) { return /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/.test(String(f.content)); });
  check(embarques.length === 0,
    nomCas + ' — aucune page ne porte de script embarqué',
    embarques.length ? embarques.map(function (f) { return f.path; }).join(', ') + ' — refusé par script-src \'self\'' : pages.length + ' page(s) contrôlée(s)');

  // ── Démarrage ─────────────────────────────────────────────────────────────
  try { fs.symlinkSync(modules(dir), path.join(dir, 'node_modules'), 'dir'); } catch (e) { /* déjà lié */ }
  const port = await portLibre();
  const jrn = fs.openSync(path.join(dir, 'serveur.log'), 'w');
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: dir, stdio: ['ignore', jrn, jrn],
    env: Object.assign({}, process.env, {
      PORT: String(port), DB_PATH: path.join(dir, 'banc.db'),
      JWT_SECRET: 'banc-front-' + nomCas + '-non-secret', NODE_ENV: 'development'
    })
  });
  let navigateur = null;
  const demonter = function () {
    try { if (navigateur) navigateur.close(); } catch (e) {}
    try { proc.kill('SIGKILL'); } catch (e) {}
    try { fs.closeSync(jrn); } catch (e) {}
  };

  try {
    const pret = await attendre(port, 20000);
    check(pret, nomCas + ' — l\'application démarre',
      pret ? 'port ' + port : String(fs.readFileSync(path.join(dir, 'serveur.log'), 'utf8')).split('\n').slice(-6).join(' / '));
    if (!pret) { fiche.arret = 'serveur non démarré'; return fiche; }

    const B = 'http://127.0.0.1:' + port;
    navigateur = await chromium.launch({ args: ['--no-sandbox'] });
    const ctx = await navigateur.newContext({ viewport: { width: 1400, height: 950 } });
    const p = await ctx.newPage();
    // « Failed to load resource » ne dit pas QUELLE ressource : le message de
    // console ne porte pas l'URL. On tient donc le journal des réponses
    // refusées à côté, pour qu'un échec soit diagnosticable sans relancer.
    const erreurs = [], http4xx = [], refus = [];
    // Toutes les requêtes GET depuis l'ouverture : une liste est chargée dès la
    // connexion, et une écoute posée plus tard ne la voyait pas — c'est ce
    // qu'a fait la première version du contrôle des directives.
    const requetesGet = [];
    p.on('request', function (rq) { if (rq.method() === 'GET') requetesGet.push(rq.url()); });
    p.on('console', function (m) { if (m.type() === 'error') erreurs.push(m.text().slice(0, 200)); });
    p.on('pageerror', function (e) { erreurs.push('exception : ' + String(e.message).slice(0, 200)); });
    p.on('response', function (r) {
      if (r.status() < 400) return;
      const l = r.status() + ' ' + r.request().method() + ' ' + r.url().replace(B, '');
      http4xx.push(l);
      if (refus.indexOf(l) < 0) refus.push(l);
    });

    // ── 1. Visite non connectée ────────────────────────────────────────────
    await p.goto(B + '/', { waitUntil: 'networkidle', timeout: 25000 });
    await p.waitForTimeout(1200);
    check(/login\.html$/.test(p.url()), nomCas + ' — une visite non connectée est redirigée vers la connexion', p.url().replace(B, ''));
    const csp = erreurs.filter(function (e) { return /Content Security Policy/i.test(e); });
    check(csp.length === 0, nomCas + ' — aucune violation de la politique de sécurité du contenu',
      csp.length ? csp[0] : 'CSP respectée');
    check(http4xx.length <= 1, nomCas + ' — une visite non connectée ne sonde que la session',
      http4xx.length + ' appel(s) refusé(s) : ' + (http4xx.join(', ') || 'aucun'));
    fiche.appels_non_connecte = http4xx.length;
    check(await p.$('#auth-form') !== null && await p.$('#username') !== null && await p.$('#password') !== null,
      nomCas + ' — la page de connexion présente son formulaire',
      (await p.evaluate(function () { return document.body.innerText.replace(/\n+/g, ' / ').slice(0, 110); })));

    // ── 2. Inscription par le formulaire ───────────────────────────────────
    const compte = 'banc.' + nomCas.replace(/[^a-z0-9]/gi, '') + '.' + Date.now().toString(36);
    const motDePasse = 'MotDePasseDuBanc!2026';
    await p.click('#toggle-link');
    check((await p.textContent('#form-title')).toLowerCase().indexOf('compte') >= 0,
      nomCas + ' — la bascule inscription répond', await p.textContent('#form-title'));
    await p.fill('#username', compte);
    await p.fill('#password', motDePasse);
    http4xx.length = 0;
    await p.click('#submit-btn');
    const entre = await p.waitForURL(function (u) { return !/login\.html/.test(String(u)); }, { timeout: 20000 })
      .then(function () { return true; }).catch(function () { return false; });
    await p.waitForLoadState('networkidle').catch(function () {});
    await p.waitForTimeout(1500);
    check(entre, nomCas + ' — l\'inscription par le formulaire ouvre la session',
      entre ? p.url().replace(B, '') : 'resté sur ' + p.url().replace(B, '')
        + ' — message : ' + String(await p.textContent('#msg').catch(function () { return ''; })).slice(0, 120));
    if (!entre) { fiche.arret = 'inscription impossible par l\'interface'; return fiche; }

    const badge = String(await p.textContent('#user-badge').catch(function () { return ''; })).trim();
    check(badge.indexOf(compte) >= 0, nomCas + ' — l\'interface affiche le compte connecté', badge || '(badge vide)');

    // ── 3. La navigation porte les ressources du cahier des charges ────────
    const nav = await p.evaluate(function () {
      return Array.prototype.slice.call(document.querySelectorAll('[data-page], nav a, .nav-item'))
        .map(function (x) { return (x.getAttribute('data-page') || x.textContent || '').trim(); }).filter(Boolean);
    });
    const navTxt = nav.join(' ').toLowerCase();
    const manquantes = ressources.filter(function (r) { return navTxt.indexOf(r.nom.toLowerCase()) < 0; });
    check(manquantes.length === 0, nomCas + ' — la navigation porte les ' + ressources.length + ' ressources de la spécification',
      manquantes.length ? 'absentes : ' + manquantes.map(function (r) { return r.nom; }).join(', ') + ' | navigation : ' + nav.join(' | ')
        : ressources.map(function (r) { return r.nom; }).join(', '));
    fs.mkdirSync(SHOTS, { recursive: true });
    await p.screenshot({ path: path.join(SHOTS, nomCas + '-accueil.png'), fullPage: true });

    // ── 4. Chaque formulaire porte les champs obligatoires de la spéc ──────
    // Une ressource peut légitimement n'avoir qu'une liste : les comptes
    // utilisateurs se créent par l'inscription, pas par un second formulaire
    // qui la doublerait. On exige donc un formulaire là où il y en a un, une
    // liste partout, et on NOMME les ressources sans formulaire — c'est au
    // lecteur de juger, pas au banc de taire.
    const manqueChamp = [], sansFormulaire = [], sansListe = [];
    for (const r of ressources) {
      const ouvert = await p.evaluate(function (n) { if (typeof showPage === 'function') { showPage(n); return true; } return false; }, r.nom);
      if (!ouvert) { manqueChamp.push(r.nom + ' : page introuvable'); continue; }
      await p.waitForTimeout(600);
      const vu = await p.evaluate(function (n) {
        const f = document.getElementById('form-create-' + n) || document.querySelector('#section-create-' + n + ' form');
        return {
          liste: !!document.getElementById('section-list-' + n),
          champs: f ? Array.prototype.slice.call(f.querySelectorAll('input,select,textarea'))
            .map(function (e) { return String(e.id || e.name || '').replace('field-' + n + '-', ''); }) : null
        };
      }, r.nom);
      if (!vu.liste) sansListe.push(r.nom);
      if (vu.champs === null) { sansFormulaire.push(r.nom); continue; }
      const abs = r.requis.filter(function (c) { return vu.champs.indexOf(c) < 0; });
      if (abs.length) manqueChamp.push(r.nom + ' : ' + abs.join(', '));
    }
    check(manqueChamp.length === 0, nomCas + ' — chaque formulaire porte les champs obligatoires de la spécification',
      manqueChamp.length ? manqueChamp.join(' | ')
        : ressources.reduce(function (n, r) { return n + r.requis.length; }, 0) + ' champs contrôlés sur '
          + (ressources.length - sansFormulaire.length) + ' formulaire(s)');
    check(sansListe.length === 0, nomCas + ' — chaque ressource de la spécification a sa liste',
      sansListe.length ? 'sans liste : ' + sansListe.join(', ') : ressources.length + ' listes présentes');
    if (sansFormulaire.length) info('sans formulaire de création : ' + sansFormulaire.join(', '));
    fiche.sans_formulaire = sansFormulaire;

    // ── 5. Créer un enregistrement PAR L'INTERFACE ─────────────────────────
    // La première ressource qui a un formulaire : c'est celle dont aucune autre
    // n'est le préalable, donc la seule qu'on puisse créer sans en inventer une.
    const cible = ressources.filter(function (r) { return sansFormulaire.indexOf(r.nom) < 0; })[0] || ressources[0];
    await p.evaluate(function (n) { showPage(n); }, cible.nom);
    await p.waitForTimeout(900);
    // Les lignes de DONNÉES, pas les lignes du tableau : une liste vide occupe
    // une ligne (« aucun élément »), et la compter faisait passer 0 → 1
    // enregistrement pour un total inchangé. Une ligne de données porte un
    // identifiant (data-id) ou, à défaut, plusieurs cellules renseignées.
    const lignes = function () {
      return p.evaluate(function (n) {
        const s = document.getElementById('section-list-' + n);
        const tb = s && s.querySelector('table tbody');
        if (!tb) return -1;
        return Array.prototype.slice.call(tb.rows).filter(function (r) {
          if (r.querySelector('[data-id]') || r.getAttribute('data-id')) return true;
          return r.cells.length > 2 && Array.prototype.slice.call(r.cells)
            .filter(function (c) { return c.textContent.trim(); }).length >= 2;
        }).length;
      }, cible.nom);
    };
    // Un jeton unique dans le texte saisi : on le retrouve dans la ligne, donc
    // c'est bien CETTE création qui s'affiche, pas une liste rechargée.
    const jeton = 'BANC' + Date.now().toString(36).toUpperCase();
    const avant = await lignes();
    const remplis = await p.evaluate(async function (a) {
      const n = a.nom, requis = a.requis, jeton = a.jeton;
      const f = document.getElementById('form-create-' + n) || document.querySelector('#section-create-' + n + ' form');
      if (!f) return null;
      const faits = [];
      const champs = Array.prototype.slice.call(f.querySelectorAll('input,select,textarea'));
      for (const e of champs) {
        const cle = String(e.id || e.name || '').replace('field-' + n + '-', '');
        if (!e.required && requis.indexOf(cle) < 0) continue;
        if (e.type === 'hidden' || e.type === 'file' || e.type === 'checkbox') continue;
        if (e.tagName === 'SELECT') {
          const o = Array.prototype.slice.call(e.options).map(function (x) { return x.value; }).filter(Boolean);
          if (!o.length) { faits.push(cle + '=(aucune option)'); continue; }
          e.value = o[0];
        } else if (e.type === 'number') e.value = '12000';
        // Une date dans le futur : plusieurs spécifications interdisent une date
        // passée (date de vol, échéance), et une date fixe écrite en dur devient
        // passée avec le temps — le banc se serait mis à échouer tout seul.
        else if (e.type === 'date') e.value = a.demain;
        else if (e.type === 'email') e.value = 'banc@example.test';
        else if (e.type === 'tel') e.value = '0197000111';
        else e.value = jeton + '-' + cle;
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new Event('change', { bubbles: true }));
        faits.push(cle + '=' + e.value);
      }
      return faits;
    }, { nom: cible.nom, requis: cible.requis, jeton: jeton,
      demain: new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10) });
    check(remplis !== null && remplis.length > 0, nomCas + ' — le formulaire de ' + cible.nom + ' se remplit',
      remplis === null ? 'formulaire introuvable' : remplis.join(', '));
    if (remplis && remplis.length) {
      const envoye = await p.evaluate(function (n) {
        const f = document.getElementById('form-create-' + n) || document.querySelector('#section-create-' + n + ' form');
        const b = f && f.querySelector('button[type=submit]');
        if (!b) return false;
        b.click(); return true;
      }, cible.nom);
      await p.waitForTimeout(2500);
      const apres = await lignes();
      const retour = String(await p.evaluate(function () {
        const t = document.querySelector('.toast, #toast, .feedback.show, .feedback');
        return t ? t.textContent.trim() : '';
      })).slice(0, 140);
      // Trois conditions, et les trois sont nécessaires : le serveur a accepté
      // (la ressource existe à l'API), la liste s'est enrichie, et la ligne
      // affichée est bien celle qu'on vient de saisir (le jeton y est).
      const vuApi = await p.evaluate(async function (a) {
        try {
          const r = await fetch(a.ep + '?page=1&limit=100', { headers: { Accept: 'application/json' } });
          if (!r.ok) return { ok: false, http: r.status };
          const b = await r.json();
          const l = Array.isArray(b) ? b : (b.data || b.items || []);
          return { ok: true, total: l.length, jeton: JSON.stringify(l).indexOf(a.jeton) >= 0 };
        } catch (e) { return { ok: false, erreur: String(e.message || e) }; }
      }, { ep: '/' + cible.nom, jeton: jeton });
      const dansLaListe = await p.evaluate(function (a) {
        const s = document.getElementById('section-list-' + a.nom);
        return !!(s && s.textContent.indexOf(a.jeton) >= 0);
      }, { nom: cible.nom, jeton: jeton });
      check(envoye && vuApi.ok && vuApi.jeton && apres === avant + 1 && dansLaListe,
        nomCas + ' — une création par l\'interface apparaît dans la liste',
        'lignes ' + avant + ' → ' + apres
        + ' | à l\'API : ' + (vuApi.ok ? (vuApi.total + ' enregistrement(s), jeton ' + (vuApi.jeton ? 'présent' : 'ABSENT')) : ('inaccessible ' + (vuApi.http || vuApi.erreur)))
        + ' | jeton affiché : ' + (dansLaListe ? 'oui' : 'NON')
        + (retour ? ' | retour : ' + retour : '') + (envoye ? '' : ' | bouton de création introuvable'));
      fiche.creation = { avant: avant, apres: apres, retour: retour, api: vuApi, affichee: dansLaListe };
      await p.screenshot({ path: path.join(SHOTS, nomCas + '-' + cible.nom + '.png'), fullPage: true });
    }

    // ── 6. Documentation interactive ───────────────────────────────────────
    // La page doit décrire les routes RÉELLEMENT servies, et les exécuter pour
    // de vrai. Une documentation qu'on ne peut pas exécuter est une promesse.
    await p.evaluate(function () { showPage('_api'); });
    await p.evaluate(function () { const b = document.querySelector('[data-nav="_api"]'); if (b) b.click(); });
    await p.waitForTimeout(2200);
    const doc = await p.evaluate(function () {
      return { ops: document.querySelectorAll('.api-op').length,
        entete: String((document.querySelector('#api-doc .up-hint') || {}).textContent || '').trim() };
    });
    const spec = await p.evaluate(async function () {
      const r = await fetch('/openapi.json', { headers: { Accept: 'application/json' } });
      if (!r.ok) return { http: r.status };
      const s = await r.json();
      return { openapi: s.openapi, chemins: Object.keys(s.paths || {}).length,
        schemas: Object.keys((s.components || {}).schemas || {}) };
    });
    check(spec.openapi && spec.chemins > 0 && doc.ops > 0,
      nomCas + ' — l\'application décrit elle-même ce qu\'elle sert',
      spec.openapi ? ('OpenAPI ' + spec.openapi + ', ' + spec.chemins + ' chemins, ' + spec.schemas.length
        + ' schémas, ' + doc.ops + ' opérations affichées') : ('/openapi.json → HTTP ' + spec.http));
    const couvert = ressources.every(function (r) { return spec.schemas && spec.schemas.some(function (s) { return r.nom.indexOf(s) === 0 || s === r.cle; }); });
    check(couvert, nomCas + ' — la description couvre les ressources de la spécification',
      'schémas : ' + (spec.schemas || []).join(', '));
    // On exécute un appel depuis la page, et on lit la réponse réelle.
    const essai = await p.evaluate(async function (nom) {
      const blocs = Array.prototype.slice.call(document.querySelectorAll('.api-op'));
      const g = blocs.filter(function (x) {
        return x.querySelector('code').textContent === '/' + nom && x.querySelector('.api-m').textContent === 'GET';
      })[0];
      if (!g) return { trouve: false };
      g.querySelector('button').click();
      await new Promise(function (r) { setTimeout(r, 2000); });
      const o = g.querySelector('.api-out');
      return { trouve: true, sortie: o ? String(o.textContent).slice(0, 160) : null };
    }, cible.nom);
    check(essai.trouve && /\n200 /.test(String(essai.sortie || '')),
      nomCas + ' — un appel lancé depuis la documentation répond vraiment',
      essai.trouve ? String(essai.sortie || '').split('\n').slice(0, 2).join(' — ') : 'opération GET /' + cible.nom + ' absente de la page');
    await p.screenshot({ path: path.join(SHOTS, nomCas + '-api.png'), fullPage: false });

    // ── Amélioration : les directives, vues dans le navigateur ─────────────
    if (amelioration) {
      const att = amelioration.attendu;
      // Afficher l'écran, puis FORCER un rechargement par le bouton de la page :
      // la requête qui suit prouve que tri et pagination tiennent d'un
      // chargement à l'autre, et pas seulement au premier.
      await p.evaluate(function (n) { showPage(n); }, att.ecran);
      await p.waitForTimeout(800);
      const avantActualiser = requetesGet.length;
      await p.evaluate(function (n) { const b = document.querySelector('[data-refresh="' + n + '"]'); if (b) b.click(); }, att.ecran);
      await p.waitForTimeout(1500);
      const vues = requetesGet.slice(avantActualiser).filter(function (u) { return u.indexOf('/' + att.ecran + '?') >= 0; });
      const etat = await p.evaluate(function (n) {
        const t = document.getElementById('table-' + n);
        const sel = document.querySelector('[data-limit="' + n + '"]');
        return { entetes: t ? Array.prototype.slice.call(t.querySelectorAll('thead th.th-sort')).map(function (x) { return x.textContent.trim(); }) : null,
          parPage: sel ? sel.value : null };
      }, att.ecran);
      check(JSON.stringify(etat.entetes) === JSON.stringify(att.entetes),
        nomCas + ' — les colonnes et le libellé demandés s\'affichent, dans l\'ordre',
        'affiché : ' + JSON.stringify(etat.entetes) + ' — attendu : ' + JSON.stringify(att.entetes));
      check(etat.parPage === att.par_page, nomCas + ' — la taille de page demandée est présélectionnée',
        'sélecteur : ' + etat.parPage);
      const q = vues.length ? new URL(vues[vues.length - 1]).searchParams : null;
      check(!!q && Object.keys(att.requete).every(function (k) { return q.get(k) === att.requete[k]; }),
        nomCas + ' — la liste est demandée au serveur triée et paginée comme demandé',
        vues.length ? vues[vues.length - 1].replace(B, '') : 'aucune requête de liste observée');
      const refuse = refus.filter(function (l) { return l.indexOf('/' + att.ecran + '?') >= 0; });
      check(vues.length > 0 && !refuse.length, nomCas + ' — le serveur accepte ce tri et cette pagination',
        refuse.length ? refuse.join(', ') : vues.length + ' requête(s), aucune refusée');
      await p.screenshot({ path: path.join(SHOTS, nomCas + '-directives.png'), fullPage: false });
    }

    // ── 7. Déconnexion ─────────────────────────────────────────────────────
    await p.evaluate(function () { if (typeof logout === 'function') logout(); });
    await p.waitForTimeout(1800);
    check(/login\.html$/.test(p.url()), nomCas + ' — la déconnexion ramène à la connexion', p.url().replace(B, ''));
    const session = await p.evaluate(async function () { return (await fetch('/api/me')).status; });
    check(session === 401, nomCas + ' — la session est bien fermée', 'GET /api/me → ' + session);

    // ── 7. Aucune erreur de console sur tout le parcours ───────────────────
    // Les 401 attendus (sonde de session avant connexion, contrôle après
    // déconnexion) ne sont pas des défauts : on les écarte nommément.
    const vraies = erreurs.filter(function (e) {
      return !/status of 401/.test(e) && !/\/api\/me/.test(e);
    });
    const refusVrais = refus.filter(function (l) { return !/ 401 /.test(' ' + l + ' ') || !/\/api\/me/.test(l); })
      .filter(function (l) { return l.indexOf('401 GET /api/me') !== 0; });
    check(vraies.length === 0, nomCas + ' — aucune erreur de console sur le parcours',
      vraies.length ? vraies.slice(0, 4).join(' | ') + '\n           appels refusés : ' + (refusVrais.join(', ') || 'aucun')
        : erreurs.length + ' message(s), tous des 401 attendus');
    fiche.erreurs_console = vraies;
    fiche.appels_refuses = refusVrais;
    info('captures dans ' + SHOTS);
    return fiche;
  } finally {
    demonter();
  }
}

// ════════════════════════════════════════════════════════════════════════════
(async function () {
  if (!chromium) {
    console.error('\nChromium (playwright) est indisponible : ce banc ne peut pas ouvrir l\'interface.');
    console.error('Il ne la simule pas. Un compte rendu d\'interface sans navigateur ne vaut rien.\n');
    fs.writeFileSync(RAPPORT, JSON.stringify({ date: new Date().toISOString(), executed: false,
      reason: 'playwright/chromium indisponible', checks: [], total: 0, echecs: 1 }, null, 2));
    process.exit(2);
  }
  const voulus = process.argv.slice(2);
  const cas = fs.readdirSync(CASES).filter(function (f) { return /\.json$/.test(f); })
    .map(function (f) { return f.replace(/\.json$/, ''); })
    .filter(function (n) { return !voulus.length || voulus.some(function (v) { return n.indexOf(v) >= 0; }); }).sort();
  if (!cas.length) { console.error('aucun cas dans ' + CASES); process.exit(2); }
  fs.mkdirSync(OUT, { recursive: true });

  console.log('Banc du Frontend — ' + cas.length + ' cas, navigateur réel (Chromium), LLM coupé');
  const fiches = [];
  // Le cas biblio est rejoué une seconde fois en mode amélioration : une
  // interface améliorée, ouverte dans le navigateur, et non plus seulement
  // contrôlée dans ses fichiers.
  const AMELIORATIONS = { biblio: { demande: F.FRONT_DEMANDE, reponse: F.FRONT_LLM, attendu: F.FRONT_ATTENDU } };
  const passes = [];
  cas.forEach(function (n) { passes.push([n, null]); if (AMELIORATIONS[n]) passes.push([n, AMELIORATIONS[n]]); });
  for (const [n, am] of passes) {
    try { fiches.push(await unCas(n, am)); }
    catch (e) { scope = n; check(false, n + (am ? '+amelioration' : '') + ' — le banc lui-même a échoué', String(e && e.message).slice(0, 300)); fiches.push({ cas: n, arret: String(e && e.message).slice(0, 200) }); }
  }

  const echecs = checks.filter(function (c) { return !c.ok; });
  console.log('\n' + '═'.repeat(76));
  const nAm = passes.filter(function (x) { return x[1]; }).length;
  console.log(cas.length + ' cas' + (nAm ? ' + ' + nAm + ' parcours amélioré(s)' : '') + ', ' + checks.length + ' vérifications, ' + echecs.length + ' échec(s)');
  if (echecs.length) {
    console.log('\nÉchecs :');
    echecs.forEach(function (c) { console.log('  · ' + c.label + (c.detail ? '\n      ' + c.detail : '')); });
  }
  console.log('\nFiches :');
  fiches.forEach(function (f) {
    console.log('  ' + f.cas.padEnd(18)
      + (f.arret ? 'ARRÊT — ' + f.arret
        : (f.fichiers + ' fichiers, ' + (f.appels_non_connecte != null ? f.appels_non_connecte + ' appel(s) refusé(s) avant connexion, ' : '')
          + (f.creation ? 'création ' + f.creation.avant + '→' + f.creation.apres + ', ' : '')
          + ((f.erreurs_console || []).length ? (f.erreurs_console.length + ' erreur(s) de console') : 'console propre'))));
  });
  console.log('captures : ' + SHOTS);

  fs.writeFileSync(RAPPORT, JSON.stringify({
    date: new Date().toISOString(), executed: true, navigateur: 'chromium (playwright)',
    llm: 'coupé', cas: fiches, checks: checks, total: checks.length, echecs: echecs.length,
    captures: SHOTS
  }, null, 2));
  console.log('rapport : ' + RAPPORT);
  process.exit(echecs.length ? 1 : 0);
})();
