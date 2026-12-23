// ════════════════════════════════════════════════════════════════════════════
// Les entrées d'épreuve des agents — UNE source pour tous les bancs
// ----------------------------------------------------------------------------
// Ces entrées vivaient à l'intérieur de bench.js. Le banc de l'adversaire
// modèle en a besoin aussi : les recopier aurait fait deux vérités qui
// divergent à la première retouche — exactement le défaut que CLAUDE.md
// interdit (« préférer la dérivation à la duplication »). Les deux bancs
// lisent donc ce module.
//
// On y trouve aussi la reconnaissance des nœuds qui appellent un modèle,
// DÉRIVÉE de l'URL qu'ils visent dans le workflow, et non devinée à leur nom.
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs'), path = require('path');
const W = path.join(__dirname, '..', 'workflows') + path.sep;

const S = o => JSON.stringify(o), SE = o => '=' + JSON.stringify(o);   // formats réellement envoyés par l'Orchestrateur
const LLM_OK = c => ({ choices: [{ message: { content: typeof c === 'string' ? c : JSON.stringify(c) } }], model: 'claude-sonnet-5', usage: { total_tokens: 1000 } });
const helperHttp = async (o) => { if (/mistral\.ai/.test(o.url)) throw new Error('401'); if (/forge-memory/.test(o.url)) return /search/.test(o.url) ? { count: 0, results: [] } : { id: 1, dim: 512 }; return {}; };

// Résoudre le fichier d'un workflow par son préfixe : le nom porte une
// version qui change, et un nom recopié finit par mentir.
function fichierWorkflow(file) {
  const base = file.replace(/_V[\d.]+\.json$/, '').replace(/\.json$/, '');
  return fs.readdirSync(W).find(x => x.startsWith(base) && x.endsWith('.json')) || file;
}
function lireWorkflow(file) { return JSON.parse(fs.readFileSync(W + fichierWorkflow(file), 'utf8')); }

// Un nœud appelle un modèle s'il vise la passerelle ou un fournisseur. On le
// lit dans ses paramètres : l'URL d'un httpRequest, ou une URL de modèle écrite
// dans le code d'un nœud Code. Le simulateur de bench.js reconnaissait les
// appels au NOM du nœud (/LLM|Mistral|HTTP Request/) : un nœud nommé « HTTP
// Request » qui ne vise aucun modèle y était compté comme un appel de modèle.
const MODELE_URL = /chat\/completions|\/llm\/chat|LLM_GATEWAY_URL|tchavi\.com|api\.groq|api\.mistral\.ai\/v1\/chat|api\.cerebras|openrouter\.ai|api\.openai|api\.anthropic/i;
function noeudsModele(wf) {
  return (wf.nodes || []).filter(function (n) {
    const t = String(n.type || '');
    if (!/httpRequest$/.test(t)) return false;
    return MODELE_URL.test(JSON.stringify(n.parameters || {}));
  }).map(function (n) { return n.name; });
}

// Le prompt d'amélioration du Frontend CONTIENT le app.js de base. Un
// simulateur fidèle fait ce que ferait un modèle : il lit ce code dans la
// requête et le rend modifié. Une réponse figée ne passerait pas la
// vérification de l'agent et n'éprouverait donc rien.
const DEBUT_BASE = 'CODE APP.JS DE BASE (a ameliorer) :\n';
const FIN_BASE = '\n\nCODE INDEX.HTML DE BASE';
function baseAppJs(corps) {
  let c = corps;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch (e) { c = {}; } }
  const msgs = (c && c.messages) || [];
  const u = String((msgs.filter(function (m) { return m && m.role === 'user'; })[0] || {}).content || '');
  const a = u.indexOf(DEBUT_BASE), b = u.indexOf(FIN_BASE);
  return (a >= 0 && b > a) ? u.slice(a + DEBUT_BASE.length, b) : '';
}

// Le cas biblio est un fichier de cas partagé : le Backend et le Frontend le
// lisent tels quels, sans recopie.
const BIBLIO = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases', 'biblio.json'), 'utf8'));

// ── Entrées qui ne dépendent d'aucune application générée ────────────────
// Déclarées au niveau du module : un banc qui n'a pas d'application (le banc
// d'interface) les lit sans appeler fixtures(), qui parcourt le dossier qu'on
// lui donne.
const TYPES_LLM = { livre: { disponible: { type: 'boolean' } },
  emprunt: { statut: { type: 'enum', values: ['en_cours', 'rendu', 'retard'] } } };
// Une amélioration légitime, dans le protocole du 23 décembre 2026 : le
// modèle ne rend plus d'app.js, il traduit la demande en DIRECTIVES dans un
// vocabulaire fermé, que les gabarits appliquent.
const FRONT_LLM = { directives: [
  { op: 'colonnes', ressource: 'emprunts', champs: ['statut', 'date_retour_prevue', 'livre_id'] },
  { op: 'libelle', ressource: 'emprunts', champ: 'date_retour_prevue', texte: 'Retour prévu le' },
  { op: 'tri', ressource: 'emprunts', champ: 'date_retour_prevue', ordre: 'asc' },
  { op: 'par_page', ressource: 'emprunts', valeur: 25 }
], non_applicable: [] };
// Ce que ces directives doivent produire dans un vrai navigateur. Il vit ICI,
// à côté des directives qu'il juge : changer l'une sans l'autre serait tester
// une chose et en attendre une autre.
const FRONT_ATTENDU = { ecran: 'emprunts', entetes: ['Statut', 'Retour prévu le', 'Livre'],
  par_page: '25', requete: { sort: 'date_retour_prevue', order: 'asc', limit: '25' } };
const FRONT_DEMANDE = 'Dans la liste des emprunts, affiche le statut, la date de retour et le livre ; '
  + 'libelle la date « Retour prévu le », trie par date de retour et affiche 25 emprunts par page';

function fixtures(APP) {
  const files = []; (function walk(d) { fs.readdirSync(d).forEach(f => { const p = path.join(d, f); if (f === 'node_modules' || /\.(db|jar|log|db-wal|db-shm)$/.test(f)) return; if (fs.statSync(p).isDirectory()) walk(p); else files.push({ path: path.relative(APP, p), content: fs.readFileSync(p, 'utf8') }); }); })(APP);
  const backendFiles = files.filter(f => !f.path.startsWith('frontend/'));
  const code = files.map(f => '// FILE: ' + f.path + '\n' + f.content).join('\n\n');
  const SPEC = 'DiaspoKoli — plateforme de transport de colis entre la diaspora et le Bénin.\nEntités :\n- Trajets : ville de départ, ville d’arrivée, date du vol, kilos disponibles, prix par kilo (FCFA)\n- Réservations : trajet, description du colis, poids estimé, statut\n- Transactions : réservation, montant, statut escrow\nRègles : le poids estimé ne peut pas dépasser 30 kg. Les paiements sont libérés 48h après la confirmation de livraison.\nRôles : voyageur, expéditeur, administrateur.';
  const T = 'TASK-BENCH';
  // Un document dont les cellules de tableau se touchent : c'est ce que donnait
  // l'extraction avant le 6 décembre 2026, et ce que donne encore un PDF dont
  // les tableaux sont bricolés en zones de texte.
  const SPEC_COLLE = 'SPEC PickUpNiveauValeur Fib.Type de livraisonCommission PickUpFrais client (FCFA)'
    + 'Tier 11Livraison express < 1 km5%200Tier 22Livraison standard 1-3 km8%350'
    + 'Tier 33Livraison personnalisee 3-8 km13%550Palier4Course zem urbaine21%800'
    + 'Segment1Zemidjan moto-taxiLivreur et chauffeur2Benin TaxiTaxi urbainChauffeur VTC'
    + 'Gamification34Champion Coursier55Priorite absolue89Kit materiel offert';
  // Un cahier des charges long, plein de regles et d'acteurs, qui ne declare
  // aucune donnee : il decrit des ecrans. Forge doit le reclamer, pas deviner.
  const SPEC_SANS_MODELE = 'Application de livraison pour le marche beninois.\n'
    + 'Ecrans prevus : authentification, portefeuille, tableau de bord, historique, parametres.\n'
    + 'Les utilisateurs sont : le client, le livreur, l administrateur et le partenaire.\n'
    + 'La commission de la plateforme est de 5 % sur une livraison express et de 8 % en standard.\n'
    + 'Le paiement doit etre libere au plus tard 48 heures apres la livraison.\n'
    + 'Un livreur ne peut pas accepter plus de trois courses simultanement.\n'
    + 'L interface doit etre disponible en francais et en anglais, et fonctionner hors ligne.';
  // Fuite factice assemblée à l'exécution (aucune vraie clé, et rien que les scanners de dépôt confondent)
  const FAKE_LEAK = 'const k = "' + ['sk', 'live', '51Hc8fJ2eZvKYlo2C0aBcDeFgHiJkLmNoP'].join('_') + '";\nconst aws="' + 'AKIA' + 'IOSFODNN7EXAMPLE";';
  const S = o => JSON.stringify(o), SE = o => '=' + JSON.stringify(o);   // formats réellement envoyés par l'Orchestrateur
  const LLM_OK = c => ({ choices: [{ message: { content: typeof c === 'string' ? c : JSON.stringify(c) } }], model: 'claude-sonnet-5', usage: { total_tokens: 1000 } });
  const NORM = { project_name: 'DiaspoKoli', resources: [{ name: 'trajet', name_plural: 'trajets', fields: { ville_depart: 'string', ville_arrivee: 'string', date_vol: 'string', kilos_disponibles: 'number', prix_par_kilo: 'number' }, required_fields: ['ville_depart', 'ville_arrivee', 'date_vol'] }, { name: 'reservation', name_plural: 'reservations', fields: { trajet_id: 'number', description_colis: 'string', poids_estime: 'number', statut: 'string' }, required_fields: ['trajet_id', 'poids_estime'] }], routes: [{ method: 'GET', path: '/trajets' }], business_rules: ['Le poids estimé ne peut pas dépasser 30 kg'], actors: ['voyageur', 'expediteur'], permissions: {}, normalized_spec: 'DiaspoKoli' };
  const QA_LLM = { issues: [{ severity: 'medium', category: 'quality', file: 'server.js', description: 'x', evidence: "app.use(helmet(" }, { severity: 'high', category: 'security', file: 'server.js', description: 'inventée', evidence: 'eval(req.body)' }], coverage: 10, security_score: 10, quality_score: 10, verdict: 'FAIL', summary: 's' };
  const DOC_LLM = { agent: 'documentation', files: [{ path: 'README.md', content: '# DiaspoKoli\n\nApplication.' }], errors: [] };
  const ARCH_LLM = { agent: 'architect', artifacts: { project_name: 'DiaspoKoli', stack: 'Node.js / Express / SQLite', stores: { trajet: { store_name: 'trajets', required_fields: ['ville_depart'] } }, data_model: { trajet: { ville_depart: 'string' } }, priority_endpoints: [{ method: 'GET', path: '/trajets' }], mvp_scope: ['trajets'] } };

  const AGENTS = {
    // Le portier est éprouvé sur ce qu'il doit laisser passer ET sur les quatre
    // façons de lui soumettre un document inexploitable. Chaque refus doit
    // nommer la cause et ce qu'il faut changer — c'est vérifié plus bas.
    'Spec Linter': ['Agent_Spec_Linter_V1.0.json', {
      ok: SE({ task_id: T, improve_mode: false, userRequest: SPEC }),
      pauvre: SE({ task_id: T, userRequest: 'fais une app' }),
      // Document illisible : le diagnostic vient du service d'extraction.
      scanne: SE({ task_id: T, userRequest: '', document_diagnostic: {
        verdict: 'illisible',
        signaux: [{ signal: 'aucune_couche_texte', gravite: 'bloquant',
          detail: 'Le document compte 9 page(s) mais ne contient aucun texte sélectionnable.' }],
        recommandations: ['Exportez le PDF depuis son document source.', 'Sinon, passez-le par une reconnaissance de caractères (OCR).'] } }),
      // Texte collé : cellules de tableau fondues, sans diagnostic transmis.
      colle: SE({ task_id: T, userRequest: SPEC_COLLE }),
      // Long, riche, et sans aucune donnée déclarée : Forge devinerait.
      sans_modele: SE({ task_id: T, userRequest: SPEC_SANS_MODELE })
    }],
    'Spec Normalizer': ['Agent_Spec_Normalizer_V1.12.json', { ok: S({ task_id: T, userRequest: SPEC, language: 'javascript', framework: 'express' }) }, NORM],
    // Avec un contexte structuré, l'Architecte prend son chemin DÉTERMINISTE et
  // n'appelle jamais le modèle : sur cette seule entrée, tout contrôle de son
  // chemin LLM passait à vide. La seconde entrée, sans contexte, l'y conduit.
  'Architect': ['Agent_Architect_V5.6.json', { ok: S({ task_id: T, userRequest: SPEC, structured_context: S(NORM), project_name: 'DiaspoKoli' }),
    sans_contexte: S({ task_id: T, userRequest: SPEC, project_name: 'DiaspoKoli' }) }, ARCH_LLM],
    'Code Review': ['Agent_Code_Review_V5.0.json', { ok: S({ task_id: T, language: 'javascript', code, files }) }],
    'SAST': ['Agent_SAST_V5.5.json', { ok: S({ task_id: T, language: 'javascript', code, files }) }],
    'SCA': ['Agent_SCA_V5.1.json', { ok: S({ task_id: T, language: 'javascript', package_json: JSON.parse(files.find(f => f.path === 'package.json').content.replace(/^\/\/.*\n/, '')) }) }],
    'Secrets': ['Agent_Secrets_Scanning_V5.1.json', { ok: S({ task_id: T, language: 'javascript', files }), fuite: S({ task_id: T, language: 'javascript', files: [{ path: 'frontend/app.js', content: FAKE_LEAK }] }) }],
    'QA': ['Agent_QA_V5.7.json', { ok: S({ task_id: T, userRequest: SPEC, language: 'javascript', code, files }) }, QA_LLM],
    'DAST': ['Agent_DAST_V1.4.json', { ok: S({ task_id: T, server_js: files.find(f => f.path === 'server.js').content, environment: 'staging', target_url: 'http://localhost:3000', endpoints: ['/trajets'], simulate: 'pass' }) }],
    'Go/No-Go': ['Agent_Go_NoGo_V1.1.json', { ok: SE({ task_id: T, results: { qa: { status: 'NEEDSIMPROVEMENT', global_score: 90 }, sast: { status: 'PASS', global_score: 100 }, sca: { status: 'PASS', global_score: 100 }, secrets: { status: 'PASS', global_score: 100 }, dast: { status: 'PASS', global_score: 100, simulated: true } } }), erreurs: SE({ task_id: T, results: { qa: { status: 'ERROR', global_score: 100 }, sast: {}, sca: {}, secrets: {}, dast: {} } }) }],
    'DevOps': ['Agent_DevOps_Deploy.json', { ok: S({ task_id: T, environment: 'staging', gonogo_decision: 'CONTINUE', code: { language: 'javascript', framework: 'express', files: backendFiles } }) }],
    'Monitoring': ['Agent_Monitoring.json', { ok: S({ task_id: T, environment: 'staging', service_url: 'https://app.exemple.bj', deployed_at: new Date().toISOString(), simulate: 'healthy' }) }],
    'Cost & Performance': ['Agent_Cost_Performance.json', { ok: S({ task_id: T, environment: 'staging', service: { url: 'https://app.exemple.bj', framework: 'express', language: 'javascript', status: 'HEALTHY' }, thresholds: { max_cost_per_hour_usd: 0.5, max_response_time_ms: 1000, max_cpu_percent: 80, max_memory_percent: 85 }, simulate: '' }) }],
    'Runtime Feedback': ['Agent_Runtime_Feedback.json', { ok: S({ task_id: T, environment: 'staging', incident: { type: 'none', severity: 'low', service_url: 'https://app.exemple.bj', error_message: 'Aucun incident', duration_minutes: 0 }, monitoring_report: { status: 'HEALTHY', violations: [] } }) }],
    'Documentation': ['Agent_Documentation_V5.5.json', { ok: S({ task_id: T, project_name: 'DiaspoKoli', userRequest: SPEC, architecture: { stack: 'Node.js', endpoints: [{ method: 'GET', path: '/trajets' }], data_model: {} }, rules_header: 'Trajets : consultables par tous.', env_example: 'PORT=3000', files }) }, DOC_LLM],
    'Knowledge Memory': ['Agent_Knowledge_Memory_V2.0.json', { ecriture: SE({ task_id: T, operation: 'WRITE', kind: 'generation', project: 'diaspokoli', text: 'DiaspoKoli v1.0 générée' }), lecture: SE({ task_id: T, operation: 'READ', kind: 'generation', project: 'diaspokoli', query: 'DiaspoKoli' }) }],
    'Tests L0': ['Agent_Tests_L0_V1.0.json', { ok: SE({ task_id: T, language: 'javascript', framework: 'express', files }) }],
    'Version Manager': ['Agent_Version_Manager_V1.0.json', { ok: SE({ task_id: T, userRequest: 'Ajoute un champ téléphone aux voyageurs', existing_version: '1.0', existing_stores: { trajet: { store_name: 'trajets' } } }) }],
    'ZIP Analyzer': ['Agent_ZIP_Analyzer_V2.3.json', { vide: SE({ task_id: T, improve_mode: true, existing_zip_base64: '', userRequest: 'x' }) }],
  };
  // ── Les deux agents à chemin LLM qui n'avaient aucune entrée d'épreuve ──
  // Trouvés le 23 décembre 2026 en DÉRIVANT la liste des agents qui
  // appellent un modèle au lieu de la recopier : le Backend (types de champs,
  // mode « llm ») et le Frontend (amélioration d'app.js). Le second était la
  // tâche 3.7, jamais faite.
  AGENTS['Backend'] = ['Agent_Backend_V6.26.json', {
    ok: S(Object.assign({}, BIBLIO, { task_id: T, generation_mode: 'llm', generated_at: '2026-12-07T00:00:00.000Z' })) }, TYPES_LLM];
  AGENTS['Frontend'] = ['Agent_Frontend_V6.22.json', {
    ok: S(Object.assign({}, BIBLIO, { task_id: T, improve_mode: true,
      userRequest: FRONT_DEMANDE })) }, FRONT_LLM];

  return { AGENTS, SPEC, T, files, code, backendFiles, NORM, QA_LLM, DOC_LLM, ARCH_LLM, FAKE_LEAK, TYPES_LLM, FRONT_LLM };
}

module.exports = { fixtures, fichierWorkflow, lireWorkflow, noeudsModele, MODELE_URL, S, SE, LLM_OK, helperHttp, W, baseAppJs, BIBLIO,
  TYPES_LLM, FRONT_LLM, FRONT_ATTENDU, FRONT_DEMANDE };
