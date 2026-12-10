// ════════════════════════════════════════════════════════════════════════════
// Banc IV-a — l'Orchestrateur pilote les VRAIS agents
// ----------------------------------------------------------------------------
// Pourquoi ce banc existe, et ce qu'il corrige
//
//   `bench/orchestrateur.js` éprouve le câblage des 102 nœuds avec des agents
//   SIMULÉS : une table de réponses écrites à la main, toutes en
//   `success: true`, `status: 'PASS'`, `score: 100`, et toutes bien formées.
//
//   C'est exactement ce que la règle R8 interdit — un banc qui avantage le
//   produit ne mesure rien. Deux choses lui échappaient par construction :
//
//     1. la FORME réelle des réponses. Si un agent ne rend pas le champ que
//        l'Orchestrateur lit, le câblage casse en production et aucun banc ne
//        le voit : ma table, elle, portait toujours le bon champ.
//     2. le comportement face à un agent DÉGRADÉ. LLM coupé, les agents
//        rendent WARN ou ERROR — c'est le cas normal, et il n'était éprouvé
//        que pour les cinq agents dynamiques, par des réponses que j'avais
//        moi-même rédigées.
//
//   Ici, aucune réponse n'est écrite à la main. Quand l'Orchestrateur appelle
//   `http://localhost:5678/webhook/spec-linter`, ce banc exécute le VRAI
//   workflow du Spec Linter et rend ce qu'il rend.
//
// Ce que ce banc NE mesure pas, et il le déclare (R11)
//   Le LLM reste volontairement coupé : c'est le pas IV-b, qui demande les
//   clés. Le harnais est le même — brancher le LLM consistera à remplacer
//   `llmCoupe` par la passerelle. Les chemins de modèle des agents ne sont
//   donc toujours pas exercés ; ce qui est exercé, c'est la JONCTION entre
//   l'orchestration et les agents réels, qui n'était mesurée nulle part.
//
// Usage :
//   node deploy/vps/bench/orchestrateur-reel.js            # les trois scénarios
//   node deploy/vps/bench/orchestrateur-reel.js chaine-complete   # un seul
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const n8n = require('./n8nrun');

const WFDIR = path.join(__dirname, '..', 'workflows');
const WF = path.join(WFDIR, 'Orchestrateur.json');
const SERVICE = path.join(__dirname, '..', '..', '..', 'deploy-service');
const RUNTIME = path.join(SERVICE, 'trial-runtime', 'node_modules');
const MEMOIRE = path.join(__dirname, '..', '..', '..', 'memory-service');
const RAPPORT = path.join(__dirname, 'orchestrateur-reel-report.json');

const checks = [];
let scope = '';
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label, detail: detail || '', scope });
  console.log('  ' + (ok ? 'ok   ' : 'ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}
function info(t) { console.log('         · ' + t); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function portLibre() {
  return new Promise(function (res) {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', function () { const p = s.address().port; s.close(function () { res(p); }); });
  });
}
function portOuvert(port) {
  return new Promise(function (res) {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', function () { s.destroy(); res(true); });
    s.on('error', function () { s.destroy(); res(false); });
  });
}
function charger(prefixe) {
  const f = fs.readdirSync(WFDIR).filter(x => x.indexOf(prefixe) === 0 && /\.json$/.test(x))[0];
  if (!f) throw new Error('workflow absent : ' + prefixe);
  return JSON.parse(fs.readFileSync(path.join(WFDIR, f), 'utf8'));
}

// ── Quel nœud appelle quel agent ───────────────────────────────────────────
// Le nom du nœud de l'Orchestrateur, et le workflow qu'il appelle réellement.
// Un nœud absent de cette table n'est pas un agent : on le dit plutôt que de
// rendre un objet vide qui passerait pour une réponse.
const AGENTS = {
  'Agent Spec Linter': 'Agent_Spec_Linter',
  'Agent Spec Normalizer': 'Agent_Spec_Normalizer',
  'Agent Architect': 'Agent_Architect',
  'Agent Backend': 'Agent_Backend',
  'Agent Frontend': 'Agent_Frontend',
  'Agent Tests L0': 'Agent_Tests_L0',
  'Agent Code Review': 'Agent_Code_Review',
  'Agent QA': 'Agent_QA',
  'Agent SAST': 'Agent_SAST',
  'Agent SCA': 'Agent_SCA',
  'Agent Secrets': 'Agent_Secrets_Scanning',
  'Agent Go/No-Go': 'Agent_Go_NoGo',
  'Agent Go/No-Go — Preuve': 'Agent_Go_NoGo',
  'Agent DevOps/Deploy': 'Agent_DevOps_Deploy',
  'Agent Monitoring': 'Agent_Monitoring',
  'Agent Cost & Performance': 'Agent_Cost_Performance',
  'Agent Runtime Feedback': 'Agent_Runtime_Feedback',
  'Agent DAST': 'Agent_DAST',
  'Agent Documentation': 'Agent_Documentation',
  'Agent Knowledge/Memory': 'Agent_Knowledge_Memory',
  'Agent ZIP Analyzer': 'Agent_ZIP_Analyzer',
  'Agent Version Manager': 'Agent_Version_Manager'
};

// Les nœuds httpRequest qui ne sont PAS des agents. Les énumérer plutôt que
// de laisser passer l'inconnu : un nœud d'appel nouveau doit faire échouer ce
// banc, pas se faire absorber en silence.
const NON_AGENTS = ['Fetch URL Content', 'Démontage de l\'instance'];

// Les champs que l'Orchestrateur LIT dans la réponse de chaque agent. C'est
// le contrat qui cassait en silence : la table simulée le respectait toujours.
const CONTRAT = {
  'Agent Spec Linter': ['linter_status'],
  'Agent Spec Normalizer': ['_version'],
  'Agent Architect': ['artifacts'],
  'Agent Backend': ['files'],
  'Agent Frontend': ['files'],
  'Agent Tests L0': ['status'],
  'Agent Go/No-Go': ['decision'],
  'Agent Go/No-Go — Preuve': ['decision', 'proof_level', 'verdict_label'],
  'Agent DevOps/Deploy': ['status'],
  'Agent DAST': ['status', 'analysis_mode'],
  'Agent Documentation': ['status']
};

// ── LLM coupé par défaut, branché sur demande (pas IV-b) ───────────────────
// Sans `FORGE_LLM_GATEWAY`, tout appel de modèle échoue volontairement : c'est
// IV-a, reproductible et sans coût. Avec, les appels partent vers la vraie
// passerelle du panel — c'est IV-b, et il suffit d'une variable :
//
//   FORGE_LLM_GATEWAY=http://127.0.0.1:3001/llm/chat \
//   FORGE_LLM_TOKEN=<LLM_GATEWAY_TOKEN> \
//     node deploy/vps/bench/orchestrateur-reel.js
//
// Le harnais est le même : c'est ce qu'on avait promis en scindant IV.
const PASSERELLE = String(process.env.FORGE_LLM_GATEWAY || '').trim();
const PASSERELLE_TOKEN = String(process.env.FORGE_LLM_TOKEN || '').trim();
const llmCoupe = async function () { return { __error: 'LLM coupé (volontaire)' }; };
// Un appel de modèle : coupé, ou relayé à la passerelle.
async function appelModele(corps) {
  if (!PASSERELLE) return { __error: 'LLM coupé (volontaire)' };
  const entetes = PASSERELLE_TOKEN ? { 'X-Forge-Token': PASSERELLE_TOKEN } : {};
  const r = await vraiHttp({ method: 'POST', url: PASSERELLE, body: corps, headers: entetes, timeout: 300000 });
  if (r && r.__error) return { __error: 'passerelle injoignable : ' + r.__error };
  return r;
}
// ── Avant d'appeler 21 agents, savoir QUI va répondre ─────────────────────
// Ce banc déclenche une vingtaine d'appels de modèle. L'ordre d'essai place le
// moteur payant en dernier : si tous les gratuits sont en panne — un nom de
// modèle périmé suffit — chaque appel cascade sur quatre échecs puis consomme
// des crédits, et rien ne le dit avant la facture. Un banc ne doit pas dépenser
// sans l'avoir annoncé.
//   Il interroge donc la passerelle d'abord, et s'arrête si personne ne peut
// répondre : mesurer 21 agents contre zéro moteur ne mesurerait rien.
function racinePasserelle(u) { return String(u || '').replace(/\/llm\/chat\/?$/, ''); }
async function lirePasserelle(chemin) {
  return vraiHttp({ method: 'GET', url: racinePasserelle(PASSERELLE) + chemin,
    headers: PASSERELLE_TOKEN ? { 'X-Forge-Token': PASSERELLE_TOKEN } : {}, timeout: 180000 });
}

async function preVol() {
  const avecPayants = String(process.env.FORGE_LLM_PAYANT || '') === '1';
  console.log('\nContrôle préalable de la passerelle' + (avecPayants ? ' (moteurs payants inclus)' : '') + '…');
  const ep = await lirePasserelle('/llm/epreuve' + (avecPayants ? '?payants=1' : ''));
  if (!ep || ep.__error || !Array.isArray(ep.moteurs)) {
    console.error('\nLa passerelle ne répond pas : ' + ((ep && (ep.__error || ep.erreur)) || 'réponse inattendue'));
    console.error('  · FORGE_LLM_GATEWAY doit viser /llm/chat de la passerelle interne');
    console.error('  · FORGE_LLM_TOKEN doit valoir LLM_GATEWAY_TOKEN');
    console.error('  · depuis l\'hôte : exécuter ce banc dans le conteneur, ou viser le port publié');
    return null;
  }
  console.log('─'.repeat(78));
  ep.moteurs.forEach(function (m) {
    console.log('  ' + (m.ok ? 'RÉPOND' : (m.eprouve ? 'échec ' : 'écarté'))
      + '  ' + String(m.id).padEnd(12) + String(m.modele || '—').padEnd(42)
      + (m.ok ? (m.ms + ' ms, ' + (m.jetons || '?') + ' jetons') : String(m.raison || '').slice(0, 70)));
  });
  console.log('─'.repeat(78));
  if (!ep.repondent) {
    console.error('\nAUCUN moteur ne répond : ce banc s\'arrête sans rien dépenser.');
    const notres = ep.moteurs.filter(function (m) { return m.notre_faute; });
    if (notres.length) {
      console.error('  ' + notres.length + ' moteur(s) refusent NOTRE requête — c\'est corrigible ici :');
      console.error('  interroger /llm/modeles, puis corriger le nom dans .env.vps.');
    }
    if (!avecPayants) {
      console.error('  Les moteurs payants n\'ont pas été éprouvés. Pour les inclure,');
      console.error('  et accepter la dépense : FORGE_LLM_PAYANT=1');
    }
    return null;
  }
  const quiRepond = ep.moteurs.filter(function (m) { return m.ok; });
  if (quiRepond.every(function (m) { return m.payant; })) {
    console.log('  ⚠ Seuls des moteurs PAYANTS répondent : les ' + 'appels de ce banc'
      + ' consommeront des crédits.');
  }
  console.log('  ' + ep.repondent + ' moteur(s) répondent : '
    + quiRepond.map(function (m) { return m.id + ' (' + m.modele + ')'; }).join(', '));
  return ep;
}

// Qui a réellement servi, et pour combien. Sans ce relevé, « 21 agents
// fonctionnels » ne dit pas par quel moteur, ni à quel coût.
// La forme est celle que `etat()` produit — vérifiée dans le code, pas
// supposée : { appels, ok, echecs, moteurs: { id: n }, ms_total, jetons }.
// Mon premier jet lisait un `dernier_moteur` qui n'existe pas : il aurait
// affiché « ? » pour chaque agent, une colonne vide d'apparence crédible.
function releve(avant, apres) {
  const a = (avant && avant.par_agent) || {}, b = (apres && apres.par_agent) || {};
  const lignes = [];
  Object.keys(b).forEach(function (agent) {
    const x = a[agent] || {}, y = b[agent] || {};
    const n = (y.appels || 0) - (x.appels || 0);
    if (n <= 0) return;
    const parMoteur = {};
    Object.keys(y.moteurs || {}).forEach(function (id) {
      const d = (y.moteurs[id] || 0) - ((x.moteurs || {})[id] || 0);
      if (d > 0) parMoteur[id] = d;
    });
    lignes.push({ agent: agent, appels: n,
      ok: (y.ok || 0) - (x.ok || 0), echecs: (y.echecs || 0) - (x.echecs || 0),
      // Quel moteur a servi, et combien de fois chacun. Jamais déduit de
      // l'ordre configuré : relevé du journal.
      moteurs: parMoteur,
      // L'hôte réellement joint. « groq » est un identifiant de registre : il
      // peut désigner un vrai fournisseur comme un substitut local, et un
      // rapport de mesure doit permettre de trancher.
      hotes: Object.keys(y.hotes || {}).filter(function (h) {
        return ((y.hotes[h] || 0) - ((x.hotes || {})[h] || 0)) > 0;
      }),
      jetons: (y.jetons || 0) - (x.jetons || 0),
      ms: (y.ms_total || 0) - (x.ms_total || 0) });
  });
  return { lignes: lignes,
    appels: ((apres && apres.appels_consignes) || 0) - ((avant && avant.appels_consignes) || 0) };
}

// Reconnaître un appel de modèle, quelle que soit sa destination.
function estUnModele(url) {
  return /api\.(mistral|groq|openai|cerebras)\.|tchavi\.com|openrouter\.ai|\/llm\/chat/.test(String(url || ''));
}

// ── Déroulé ────────────────────────────────────────────────────────────────
(async function () {
  const voulus = process.argv.slice(2);
  console.log('\n' + (PASSERELLE ? 'IV-b' : 'IV-a') + ' — l\'Orchestrateur pilote les VRAIS agents');
  console.log('LLM : ' + (PASSERELLE ? 'BRANCHÉ sur ' + PASSERELLE + (PASSERELLE_TOKEN ? ' (jeton fourni)' : ' (sans jeton)')
    : 'volontairement coupé — pour le brancher : FORGE_LLM_GATEWAY=…'));
  console.log('Aucune réponse d\'agent n\'est écrite à la main : chaque appel exécute');
  console.log('le workflow réel et rend ce qu\'il rend.');
  console.log('═'.repeat(78));

  if (!fs.existsSync(RUNTIME)) {
    console.error('exécutif figé absent : (cd deploy-service/trial-runtime && npm install)');
    process.exit(2);
  }

  // En IV-b uniquement : rien n'est démarré avant de savoir qui répondra.
  let etatAvant = null;
  if (PASSERELLE) {
    const pv = await preVol();
    if (!pv) process.exit(2);
    etatAvant = await lirePasserelle('/llm/etat');
  }

  // ── Le socle d'épreuve, démarré une fois ────────────────────────────────
  const apiPort = await portLibre();
  const trialsDir = path.join(os.tmpdir(), 'forge-iva-' + process.pid);
  const svc = spawn(process.execPath, ['server.js'], {
    cwd: SERVICE,
    env: Object.assign({}, process.env, {
      PORT: String(apiPort), NODE_PATH: RUNTIME,
      APPS_DIR: path.join(trialsDir, 'apps'), TRIALS_DIR: trialsDir,
      PREVIEW_PORT: String(apiPort + 1)
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let svcLog = '';
  svc.stdout.on('data', c => { svcLog += c; });
  svc.stderr.on('data', c => { svcLog += c; });

  // ── Le service de mémoire, pour que Knowledge Memory soit réel aussi ────
  const memPort = await portLibre();
  let mem = null;
  if (fs.existsSync(path.join(MEMOIRE, 'node_modules'))) {
    mem = spawn(process.execPath, ['server.js'], {
      cwd: MEMOIRE,
      env: Object.assign({}, process.env, { PORT: String(memPort), MEMORY_TOKEN: 'banc-iva' }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
  }
  const arreter = function () {
    try { svc.kill('SIGKILL'); } catch (e) {}
    try { if (mem) mem.kill('SIGKILL'); } catch (e) {}
  };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); up = await portOuvert(apiPort); }
    check(up, 'le socle d\'épreuve répond', up ? 'port ' + apiPort : svcLog.slice(-400));
    if (!up) { arreter(); process.exit(2); }
    let memUp = false;
    for (let i = 0; i < 24 && mem && !memUp; i++) { await sleep(250); memUp = await portOuvert(memPort); }
    info(memUp ? 'service de mémoire sur le port ' + memPort : 'service de mémoire absent : la mémoire se dégradera, et le dira');

    // Les scénarios : la dégradation est CAUSÉE, jamais écrite à la main.
    const SCENARIOS = {
      // « nominal » serait trompeur : LLM coupé, le chemin heureux n'est pas
      // atteignable, et l'appeler ainsi laisserait croire le contraire.
      'chaine-complete': {
        titre: 'un vrai cahier des charges, les vrais agents, LLM coupé',
        requete: 'Application de gestion de dossiers pour une mutuelle.\n'
          + 'Entités : dossiers, membres, pieces.\n'
          + '- dossiers : reference, objet, statut, montant\n'
          + '- membres : nom, telephone, statut\n'
          + '- pieces : dossier, libelle, obligatoire\n'
          + 'Règles : le montant ne peut pas dépasser 500000 FCFA. '
          + 'Une pièce obligatoire manquante empêche la validation du dossier.\n'
          + 'Acteurs et rôles\n'
          + 'Gestionnaire : crée et instruit les dossiers, avec identifiant et mot de passe.\n'
          + 'Administrateur : gère les comptes et valide les dossiers sensibles.',
        env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort },
        // LLM coupé, la revue qualité ne PEUT pas s'exécuter : elle répond
        // ERROR et le déclare (R5). La barrière de sûreté en tire REWORK et
        // n'autorise aucun déploiement d'épreuve — c'est le comportement
        // JUSTE, pas un échec. Conséquence mesurée le 7 décembre 2026 : la
        // moitié dynamique de l'Orchestrateur (DevOps, DAST, supervision,
        // décision de preuve) est INATTEIGNABLE sans clés. C'est précisément
        // ce que le pas IV-b ouvrira, et ce banc en est le harnais.
        attendus: ['Agent Spec Linter', 'Agent Spec Normalizer', 'Agent Architect', 'Agent Backend',
          'Agent Frontend', 'Agent Tests L0', 'Agent Code Review', 'Agent QA', 'Agent SAST',
          'Agent SCA', 'Agent Secrets', 'Agent Go/No-Go'],
        // Interdits seulement LLM coupé : branché, ils DOIVENT pouvoir tourner.
        interdits: PASSERELLE ? [] : ['Agent DevOps/Deploy', 'Agent DAST', 'Agent Go/No-Go — Preuve'],
        // LLM coupé, la QA répond ERROR et la barrière rend REWORK : rien
        // n'est déployé, et c'est juste. LLM branché, la QA peut s'exécuter
        // et la chaîne doit aller jusqu'à la décision de preuve. On n'exige
        // donc pas le même résultat des deux côtés — on exige dans les deux
        // cas que le verdict soit COHÉRENT avec ce qui a pu tourner.
        verdict: function (r) {
          if (!r) return false;
          if (!PASSERELLE) return r.success !== true && r.decision === 'REWORK';
          return typeof r.decision === 'string' && r.decision.length > 0;
        },
        verdictTexte: PASSERELLE
          ? 'une décision est rendue, cohérente avec ce qui a pu tourner'
          : 'REWORK : la QA ne peut pas tourner, rien n\'est déployé'
      },
      'spec-inexploitable': {
        titre: 'une demande vide : le VRAI portier doit arrêter la chaîne',
        requete: 'fais une app',
        env: { TRIAL_URL: 'http://127.0.0.1:' + apiPort },
        interdits: ['Agent Backend', 'Agent Frontend', 'Agent DevOps/Deploy', 'Agent DAST'],
        verdict: function (r) { return r && r.success === false; },
        verdictTexte: 'réponse d\'échec, aucune génération'
      },
      // Le scénario « socle injoignable » a été RETIRÉ, et il faut dire
      // pourquoi : LLM coupé, la chaîne s'arrête à la barrière de sûreté
      // avant d'approcher le socle. Il passerait donc pour la bonne raison
      // mais sans jamais éprouver ce qu'il prétend — un contrôle qui réussit
      // sans mesurer ce qu'il annonce est pire qu'un contrôle absent. Il
      // revient avec le pas IV-b, quand la QA pourra s'exécuter.
    };

    const fiches = [];
    for (const nom of Object.keys(SCENARIOS)) {
      if (voulus.length && voulus.indexOf(nom) < 0) continue;
      const sc = SCENARIOS[nom];
      scope = nom;
      console.log('\n── ' + nom + ' : ' + sc.titre);

      const appels = [];
      const reponses = {};
      const horsTable = [];

      // Le cœur de ce banc : exécuter le VRAI agent.
      const http = async function (node, url, body) {
        appels.push(node);
        const prefixe = AGENTS[node];
        if (!prefixe) {
          // Tous les nœuds httpRequest ne sont pas des agents : l'Orchestrateur
          // en porte deux qui parlent au socle ou au web. Les traiter comme des
          // agents les faisait signaler à tort ; leur rendre un objet vide
          // serait pire — on les APPELLE pour de vrai, comme en production.
          if (NON_AGENTS.indexOf(node) >= 0) {
            return await vraiHttp({ method: 'POST', url: String(url || ''), body: body, json: true });
          }
          horsTable.push(node);
          return {};
        }
        let corps = body;
        if (typeof corps === 'string') { try { corps = JSON.parse(corps.replace(/^=+/, '')); } catch (e) { corps = { brut: body }; } }
        const wf = charger(prefixe);
        // L'agent reçoit de VRAIS services non-LLM : le socle pour les agents
        // dynamiques, la mémoire pour Knowledge, OSV pour le SCA. Seul le
        // modèle de langage est coupé.
        const helper = async function (o) {
          const u = String((o && o.url) || '');
          if (estUnModele(u)) return await appelModele((o && o.body) || {});
          if (/forge-memory|forge-panel|localhost:4002/.test(u)) {
            if (!memUp) return { __error: 'mémoire indisponible' };
            const re = u.replace(/https?:\/\/[^/]+/, 'http://127.0.0.1:' + memPort);
            return await vraiHttp(Object.assign({}, o, { url: re }));
          }
          return await vraiHttp(o);
        };
        // Un nœud httpRequest d'agent n'est pas forcément un appel de modèle :
        // le SCA interroge OSV ainsi. Les couper tous faisait planter le SCA
        // sur « LLM coupé » — un défaut de ce banc, pas du produit. On ne
        // coupe donc que ce qui est vraiment un modèle de langage.
        const httpAgent = async function (node2, url2, body2) {
          const u = String(url2 || '');
          if (estUnModele(u)) return await appelModele(body2 || {});
          return await vraiHttp({ method: 'POST', url: u, body: body2, json: true });
        };
        let r;
        try {
          r = await n8n.run(wf, corps, { http: httpAgent, helperHttp: helper,
            env: Object.assign({ MEMORY_URL: 'http://127.0.0.1:' + memPort, MEMORY_TOKEN: 'banc-iva' },
              PASSERELLE ? { LLM_GATEWAY_URL: PASSERELLE, LLM_GATEWAY_TOKEN: PASSERELLE_TOKEN } : {},
              sc.env) });
        } catch (e) {
          reponses[node] = { __plantage: e.message };
          return { status: 'ERROR', error: 'agent en exception : ' + e.message };
        }
        if (r.crash) { reponses[node] = { __plantage: r.crash }; return { status: 'ERROR', error: r.crash }; }
        reponses[node] = r.response || {};
        return r.response || {};
      };

      const r = await n8n.run(JSON.parse(fs.readFileSync(WF, 'utf8')),
        // Le contrat d'entrée réel est `userRequest` — « Detect Input » le lit
        // sous ce nom, et génère un task_id s'il manque. Le banc simulé
        // envoyait `user_request` : il faisait donc tourner les 102 nœuds avec
        // une demande VIDE depuis le 4 décembre, sans que rien ne le dise,
        // puisque tous les agents étaient simulés. Trouvé le 7 décembre 2026
        // en les remplaçant par les vrais.
        { task_id: 'IVA-' + nom, userRequest: sc.requete, project_name: 'BancIVa',
          environment: 'staging', language: 'javascript', framework: 'express' },
        { http: http, helperHttp: async function () { return {}; },
          env: Object.assign({ PUBLIC_APP_URL: 'http://127.0.0.1:' + (apiPort + 1) }, sc.env) });

      check(!r.crash, nom + ' — le pipeline s\'exécute sans plantage', r.crash || '');
      check(r.response != null, nom + ' — une réponse est renvoyée au webhook',
        r.response == null ? 'aucune réponse : l\'appelant resterait sans retour' : '');
      check(!(r.mergeWarnings || []).length, nom + ' — aucun Merge laissé sans toutes ses entrées',
        (r.mergeWarnings || []).join(' ; '));
      check(!horsTable.length, nom + ' — chaque nœud d\'agent appelé est un agent connu du banc',
        horsTable.length ? 'hors table : ' + Array.from(new Set(horsTable)).join(', ')
          : appels.length + ' appel(s) d\'agent, tous exécutés pour de vrai');

      // AUCUN agent ne doit lever une exception quand c'est l'Orchestrateur
      // qui construit son entrée. C'est la jonction que rien ne mesurait.
      const plantes = Object.keys(reponses).filter(k => reponses[k] && reponses[k].__plantage);
      check(!plantes.length, nom + ' — aucun agent ne plante sur l\'entrée que l\'Orchestrateur lui donne',
        plantes.length ? plantes.map(k => k + ' : ' + String(reponses[k].__plantage).slice(0, 110)).join('\n         ')
          : Object.keys(reponses).length + ' agent(s) ont répondu');

      // Le CONTRAT : chaque agent appelé rend les champs que l'Orchestrateur lit.
      const manquesContrat = [];
      Object.keys(reponses).forEach(function (k) {
        const attendu = CONTRAT[k];
        if (!attendu || (reponses[k] && reponses[k].__plantage)) return;
        const abs = attendu.filter(function (c) { return reponses[k][c] === undefined; });
        if (abs.length) manquesContrat.push(k + ' sans ' + abs.join(', '));
      });
      check(!manquesContrat.length, nom + ' — chaque agent rend les champs que l\'Orchestrateur lit',
        manquesContrat.length ? manquesContrat.join(' ; ')
          : Object.keys(CONTRAT).filter(k => reponses[k]).length + ' contrat(s) vérifié(s) sur des réponses réelles');

      if (sc.attendus) {
        const manquants = sc.attendus.filter(a => appels.indexOf(a) < 0);
        check(!manquants.length, nom + ' — tous les agents attendus sont appelés',
          manquants.length ? 'jamais appelé(s) : ' + manquants.join(', ') : appels.length + ' appels');
      }
      if (sc.interdits) {
        const fautifs = sc.interdits.filter(a => appels.indexOf(a) >= 0);
        check(!fautifs.length, nom + ' — les agents qui ne doivent pas tourner ne tournent pas',
          fautifs.length ? 'appelé(s) à tort : ' + fautifs.join(', ') : sc.interdits.length + ' agent(s) bien écartés');
      }
      check(sc.verdict(r.response), nom + ' — la réponse est celle attendue (' + sc.verdictTexte + ')',
        'décision ' + String((r.response || {}).decision) + ', niveau de preuve '
          + String((r.response || {}).proof_level) + ', succès ' + String((r.response || {}).success));

      // Jamais de faux succès : un agent en ERROR ne doit pas ressortir en
      // « prouvé par exécution ». C'est R5, mesuré sur de vraies erreurs.
      const enErreur = Object.keys(reponses).filter(k => String((reponses[k] || {}).status) === 'ERROR');
      if (enErreur.length) {
        check(String((r.response || {}).proof_level) !== 'prouve_par_execution',
          nom + ' — avec ' + enErreur.length + ' agent(s) en ERROR, le verdict n\'est pas « prouvé par exécution »',
          'en erreur : ' + enErreur.join(', ') + ' → verdict « ' + String((r.response || {}).verdict_label) + ' »');
      }
      info('agents réellement exécutés : ' + Array.from(new Set(appels)).length
        + ' | statuts : ' + Object.keys(reponses).map(k => k.replace(/^Agent /, '')
          + '=' + String((reponses[k] || {}).status || (reponses[k] || {}).decision
            || (reponses[k] || {}).linter_status || '?')).join(' '));

      fiches.push({ scenario: nom, appels: Array.from(new Set(appels)).length,
        decision: (r.response || {}).decision || null,
        niveau: (r.response || {}).proof_level || null,
        statuts: Object.keys(reponses).reduce(function (o, k) {
          o[k] = (reponses[k] || {}).status || (reponses[k] || {}).decision || (reponses[k] || {}).linter_status || null;
          return o;
        }, {}) });
    }

    // Qui a servi, et pour combien de jetons : c'est ce relevé qui donne son
    // sens à « 21 agents fonctionnels ».
    let servi = null;
    if (PASSERELLE) {
      const etatApres = await lirePasserelle('/llm/etat');
      servi = releve(etatAvant, etatApres);
      console.log('\n' + '═'.repeat(78));
      console.log('Ce que la passerelle a réellement servi pendant ce banc');
      console.log('─'.repeat(78));
      if (!servi.lignes.length) {
        console.log('  aucun appel consigné — les agents n\'ont pas emprunté la passerelle');
      } else {
        console.log('Agent'.padEnd(30) + 'Appels'.padEnd(7) + 'Servis par'.padEnd(20) + 'Hôte joint'.padEnd(22) + 'Jetons');
        servi.lignes.forEach(function (l) {
          const qui = Object.keys(l.moteurs).map(function (id) { return id + '×' + l.moteurs[id]; }).join(' ');
          console.log(String(l.agent).padEnd(30) + String(l.appels).padEnd(7)
            + (qui || ('aucun — ' + l.echecs + ' échec(s)')).padEnd(20)
            + (l.hotes.join(' ') || '—').padEnd(22) + String(l.jetons || '—'));
        });
        console.log('─'.repeat(78));
        console.log('  ' + servi.appels + ' appel(s) consigné(s) au total');
      }
    }

    const ko = checks.filter(c => !c.ok);
    console.log('\n' + '═'.repeat(78));
    console.log('Scénario'.padEnd(22) + 'Agents'.padEnd(8) + 'Décision'.padEnd(12) + 'Niveau de preuve');
    console.log('─'.repeat(78));
    fiches.forEach(f => console.log(String(f.scenario).padEnd(22) + String(f.appels).padEnd(8)
      + String(f.decision || '—').padEnd(12) + String(f.niveau || '—')));
    console.log('─'.repeat(78));
    console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
    if (ko.length) {
      console.log('');
      ko.forEach(c => console.log('  ÉCHEC ' + c.label + (c.detail ? '\n         ' + String(c.detail).split('\n')[0] : '')));
    }
    fs.writeFileSync(RAPPORT, JSON.stringify({
      date: new Date().toISOString(),
      pas: PASSERELLE ? 'IV-b' : 'IV-a',
      llm: PASSERELLE ? 'branché sur ' + PASSERELLE : 'coupé (volontaire)',
      perimetre: PASSERELLE
        ? 'la jonction Orchestrateur × agents RÉELS, LLM branché sur la passerelle'
        : 'la jonction Orchestrateur × agents RÉELS ; les chemins LLM des agents ne sont pas exercés (pas IV-b)',
      servi_par_la_passerelle: servi,
      scenarios: fiches, verifications: checks, en_echec: ko.length
    }, null, 1));
    arreter();
    process.exit(ko.length ? 1 : 0);
  } catch (e) {
    arreter();
    console.error('banc interrompu :', e.stack);
    process.exit(2);
  }
})();

// Un vrai appel HTTP, pour tout ce qui n'est pas un modèle de langage.
function vraiHttp(o) {
  const url = new URL(String(o.url));
  const lib = url.protocol === 'https:' ? require('https') : require('http');
  const corps = o.body === undefined ? null : (typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
  const entetes = Object.assign({}, o.headers || {});
  if (corps && !entetes['Content-Type'] && !entetes['content-type']) entetes['Content-Type'] = 'application/json';
  return new Promise(function (res) {
    const req = lib.request({
      hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, method: o.method || 'GET', headers: entetes,
      timeout: o.timeout || 60000
    }, function (r) {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', function () {
        let j = b; try { j = JSON.parse(b); } catch (e) {}
        if (o.returnFullResponse) return res({ statusCode: r.statusCode, body: j, headers: r.headers });
        res(j);
      });
    });
    req.on('timeout', function () { req.destroy(); res({ __error: 'délai dépassé : ' + url.href }); });
    req.on('error', function (e) { res({ __error: String(e.code || e.message) + ' : ' + url.href }); });
    if (corps) req.write(corps);
    req.end();
  });
}
