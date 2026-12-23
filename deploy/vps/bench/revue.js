// ════════════════════════════════════════════════════════════════════════════
// Génère la section MESURÉE de REVUE-AGENTS.md depuis les rapports des bancs
// ----------------------------------------------------------------------------
// La revue des agents dérivait : les numéros de version étaient mis à jour à la
// main, donc elle paraissait fraîche alors que son contenu vieillissait. La
// partie mesurable est désormais produite par les bancs eux-mêmes et réécrite
// entre deux marqueurs du document. Seuls les jugements (notes, « reste à
// faire ») restent rédigés.
//
//   node deploy/vps/bench/bench.js <app>    # produit report.json
//   node deploy/vps/bench/apps.js           # produit apps-report.json
//   node deploy/vps/bench/socle.js          # produit socle-report.json
//   node deploy/vps/bench/orchestrateur.js  # produit orchestrateur-report.json
//   node deploy/vps/bench/front.js          # produit front-report.json (navigateur réel)
//   node deploy/vps/bench/llm.js            # produit llm-report.json (passerelle de modèles)
//   node deploy/vps/bench/sources.js        # produit sources-report.json (sources officielles)
//   node deploy/vps/bench/cycle.js          # produit cycle-report.json (v1.0 -> v1.1 -> v1.2)
//   node deploy/vps/bench/orchestrateur-reel.js  # IV-a : les 102 noeuds x agents REELS
//   node deploy/vps/bench/images.js         # chaque service embarque ce qu'il exige
//   FORGE_SPECS_DIR=… node .../chaine.js    # produit chaine-report.json
//   node deploy/vps/bench/revue.js          # réécrit la section mesurée
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const DOC = path.join(HERE, '..', 'REVUE-AGENTS.md');
const START = '<!-- MESURES:DEBUT (produit par bench/revue.js — ne pas éditer à la main) -->';
const END = '<!-- MESURES:FIN -->';

// Statuts qui valent « succès ». Un succès sur une entrée dégradée est suspect.
const SUCCES = ['PASS', 'CONTINUE', 'HEALTHY', 'OK', 'SUCCESS'];
// Entrées dégradées, nommées explicitement : tout autre nom de cas est nominal.
// (Knowledge Memory a des cas nominaux « ecriture » et « lecture » : les compter
// comme dégradés produisait deux faux positifs.)
const DEGRADES = ['vide', 'illisible', 'pauvre', 'fuite', 'erreurs', 'corrompu'];
// Exceptions acceptées, avec leur raison : un succès attendu sur entrée dégradée.
const EXCEPTIONS = {
  'Spec Normalizer': 'une spec vide reste acceptée si le LLM répond — le Spec Linter la bloque en amont',
  'Architect': 'le modèle vide produit une architecture vide mais valide — le Linter bloque en amont',
  'ZIP Analyzer': "n'est appelé qu'avec un ZIP ; sans ZIP il n'a rien à contredire"
};
// Précisions à porter dans la table : un statut qui surprend doit s'expliquer
// dans le document, pas dans la tête de celui qui l'a écrit.
const NOTES = {
  'DevOps': 'ERROR sur le cas nominal est ATTENDU ici : ce banc ne fournit pas de socle d\'épreuve, '
    + 'et un déploiement qui n\'a pas eu lieu n\'est pas un succès (R5). Sa preuve réelle est produite '
    + 'par `bench/socle.js`, qui le rejoue contre un socle vivant.',
  'Monitoring': 'ERROR partout est ATTENDU ici : l\'agent ne fabrique plus de métriques, il sonde une instance, '
    + 'et ce banc ne lui en fournit aucune. Sa preuve réelle est dans `bench/socle.js` (8 sondes HTTP par analyse).',
  'Cost & Performance': 'ERROR partout est ATTENDU ici, pour la même raison que la supervision. Preuve réelle dans '
    + '`bench/socle.js` : temps de réponse mesurés sur les vraies routes, mémoire et processeur lus sur le processus.',
  'Runtime Feedback': 'ERROR partout est ATTENDU ici : les incidents sont désormais OBSERVÉS sur l\'instance '
    + '(journaux, arrêt, taux d\'erreur) et non plus attendus en entrée. Preuve réelle dans `bench/socle.js`.',
  'DAST': 'ERROR partout est ATTENDU ici : l\'agent n\'analyse plus de motifs dans un fichier, il interroge '
    + 'une instance vivante, et ce banc ne lui en fournit aucune. Sa preuve réelle est produite par '
    + '`bench/socle.js` : 14 contrôles et ~48 requêtes réelles contre l\'instance que DevOps vient de déployer.'
};

function lire(f) {
  try { return JSON.parse(fs.readFileSync(path.join(HERE, f), 'utf8')); } catch (e) { return null; }
}

const agents = lire('report.json');
const apps = lire('apps-report.json');
const socle = lire('socle-report.json');
const orch = lire('orchestrateur-report.json');
const chaine = lire('chaine-report.json');
const front = lire('front-report.json');
const passerelle = lire('llm-report.json');
const sources = lire('sources-report.json');
const cycle = lire('cycle-report.json');
const orchReel = lire('orchestrateur-reel-report.json');
const images = lire('images-report.json');
const generation = lire('generation-report.json');
const adversaire = lire('adversaire-report.json');
if (!agents) {
  console.error('report.json absent : lance d\'abord `node deploy/vps/bench/bench.js <dossier app>`');
  process.exit(2);
}

let plantages = 0, fauxSucces = [], execs = 0;
const lignes = [];
Object.keys(agents).sort().filter(n => n.charAt(0) !== '_').forEach(nom => {
  const a = agents[nom];
  const versions = {};
  const cases = (a.runs || []).map(r => {
    execs++;
    if (r.crash) plantages++;
    if (r._version) versions[r._version] = 1;
    const degrade = DEGRADES.indexOf(r.cas) >= 0 || ['llm_down', 'llm_garbage'].indexOf(r.llm) >= 0;
    const succes = SUCCES.indexOf(String(r.status || '').toUpperCase()) >= 0;
    if (degrade && succes && !EXCEPTIONS[nom]) fauxSucces.push(nom + ' / ' + r.cas + (r.llm && r.llm !== '-' ? ' + ' + r.llm : ''));
    const et = r.crash ? 'PLANTAGE' : (r.status || '—');
    return (r.cas + (r.llm && r.llm !== '-' ? '+' + r.llm.replace('llm_', '') : '')) + ' → ' + et;
  });
  const note = NOTES[nom] || (EXCEPTIONS[nom] ? 'succès attendu : ' + EXCEPTIONS[nom] : '—');
  lignes.push('| **' + nom + '** | `' + (Object.keys(versions).join(', ') || '—') + '` | '
    + cases.join(' · ') + ' | ' + note + ' |');
});

let bloc = START + '\n\n';
bloc += '### Mesures du ' + new Date().toISOString().slice(0, 10) + '\n\n';
bloc += '| Mesure | Valeur |\n|---|---|\n';
bloc += '| Agents rejoués | ' + Object.keys(agents).length + ' |\n';
bloc += '| Exécutions | ' + execs + ' |\n';
bloc += '| Plantages | ' + plantages + ' |\n';
// R6 : relevé par bench.js sur TOUS les workflows, exercés ou non. La mesure
// affichait « 0 » depuis le 24 novembre sans plus rien contrôler ; elle est
// désormais produite par un banc qui échoue dessus.
bloc += '| Versions annoncées différentes du nom du workflow (R6) | '
  + ((agents && agents._versions_incoherentes) ? agents._versions_incoherentes.length : 'non relevé') + ' |\n';
bloc += '| Faux succès (succès sur entrée dégradée, hors exceptions déclarées) | ' + fauxSucces.length
  + (fauxSucces.length ? ' — ' + fauxSucces.join(', ') : '') + ' |\n';
if (apps) {
  bloc += '| Applications générées rejouées | ' + apps.cas.length + ' |\n';
  bloc += '| Tests des applications | ' + apps.total_tests + ' |\n';
  bloc += '| Applications en échec | ' + apps.cas_en_echec + ' |\n';
}
if (socle) {
  bloc += '| Socle d\'épreuve — vérifications | ' + (socle.verifications || []).length + ' |\n';
  bloc += '| Socle d\'épreuve — en échec | ' + socle.en_echec + ' |\n';
}
if (orch) {
  bloc += '| Orchestrateur — vérifications (' + (orch.scenarios || []).length + ' scénarios) | ' + (orch.verifications || []).length + ' |\n';
  bloc += '| Orchestrateur — en échec | ' + orch.en_echec + ' |\n';
  bloc += '| Orchestrateur — constats connus non résolus | ' + orch.constats_connus_ouverts + ' |\n';
}
if (chaine) {
  const docs = chaine.documents || [];
  const lus = docs.filter(function (d) { return !((d.couverture || {}).bloquants > 0); }).length;
  // Un nombre de vérifications ne veut rien dire sans son corpus : le
  // 7 décembre, la chaîne a tourné sur 11 conversions Markdown au lieu des
  // 14 PDF du Drive, et le total est passé de 393 à 23 sans qu'aucune ligne
  // ne l'explique. Le chiffre porte donc désormais la nature de ses entrées.
  const parType = docs.reduce(function (o, d) {
    const e = String(d.fichier || d.nom || '').toLowerCase().replace(/^.*\./, '');
    o[e] = (o[e] || 0) + 1; return o;
  }, {});
  bloc += '| Chaîne complète — cahiers des charges réels | ' + docs.length
    + ' (' + (Object.keys(parType).map(function (e) { return parType[e] + ' ' + e; }).join(', ') || 'type inconnu') + ') |\n';
  bloc += '| Chaîne complète — lectures qui couvrent leur document | ' + lus + ' / ' + docs.length + ' |\n';
  bloc += '| Chaîne complète — vérifications | ' + (chaine.verifications || []).length + ' |\n';
  bloc += '| Chaîne complète — en échec | ' + chaine.en_echec + ' |\n';
}
if (adversaire) {
  // La matrice dit combien de paires agent × adversaire ont été RÉELLEMENT
  // éprouvées : une cellule où le modèle n'a pas été appelé ne compte pas.
  const ag = adversaire.agents || [];
  const nAdv = (adversaire.adversaires || []).length;
  bloc += '| Adversaire modèle — agents à chemin LLM éprouvés | ' + ag.length + ' × ' + nAdv + ' comportements hostiles |\n';
  bloc += '| Adversaire modèle — vérifications | ' + (adversaire.verifications || []).length + ' |\n';
  bloc += '| Adversaire modèle — en échec | ' + adversaire.en_echec + ' |\n';
}
if (generation) {
  const v = generation.verifications || [];
  bloc += '| Modes de génération — vérifications | ' + v.length + ' |\n';
  bloc += '| Modes de génération — en échec | ' + generation.en_echec + ' |\n';
}
if (front) {
  // Un banc d'interface sans navigateur ne vaut rien : s'il n'a pas pu
  // s'exécuter, la revue le dit au lieu de taire la ligne.
  if (front.executed === false) {
    bloc += '| Interface — banc NON EXÉCUTÉ | ' + (front.reason || 'raison non précisée') + ' |\n';
  } else {
    bloc += '| Interface — cas ouverts dans un vrai navigateur (' + front.navigateur + ') | ' + (front.cas || []).length + ' |\n';
    bloc += '| Interface — vérifications | ' + front.total + ' |\n';
    bloc += '| Interface — en échec | ' + front.echecs + ' |\n';
  }
}
if (passerelle) {
  bloc += '| Passerelle de modèles — vérifications | ' + (passerelle.verifications || []).length + ' |\n';
  bloc += '| Passerelle de modèles — en échec | ' + passerelle.en_echec + ' |\n';
}
if (sources) {
  bloc += '| Sources officielles — URL citées par le rapport | ' + (sources.urls || []).length + ' |\n';
  // Un lien qui n'a pas été appelé n'est pas un lien vérifié : la revue dit
  // lequel des deux contrôles a tourné, au lieu de laisser croire au plus fort.
  bloc += '| Sources officielles — disponibilité vérifiée en direct | '
    + (sources.reseau ? 'oui (HTTP 200 sur chaque URL)' : 'non — motifs canoniques seulement') + ' |\n';
  bloc += '| Sources officielles — vérifications | ' + (sources.verifications || []).length + ' |\n';
  bloc += '| Sources officielles — en échec | ' + sources.en_echec + ' |\n';
}
if (cycle) {
  const sc = (cycle.scenarios || []).filter(function (s) { return s.chemin; });
  bloc += '| Cycle d\'amélioration — scénarios (v1.0 → v1.1 → v1.2) | ' + sc.length + ' |\n';
  bloc += '| Cycle d\'amélioration — données préservées | '
    + (sc.map(function (s) { return s.scenario + ' ' + (s.donnees_conservees || '-'); }).join(', ') || '—') + ' |\n';
  bloc += '| Cycle d\'amélioration — vérifications | ' + (cycle.verifications || []).length + ' |\n';
  bloc += '| Cycle d\'amélioration — en échec | ' + cycle.en_echec + ' |\n';
  // Un banc qui ne mesure qu'une moitié du sujet doit le dire là où on lit
  // ses chiffres, pas seulement dans son propre en-tête.
  bloc += '| Cycle d\'amélioration — périmètre | ' + (cycle.perimetre || 'non précisé') + ' |\n';
}

if (orchReel) {
  const sc = orchReel.scenarios || [];
  bloc += '| Orchestrateur × agents RÉELS (IV-a) — scénarios | ' + sc.length + ' |\n';
  bloc += '| Orchestrateur × agents réels — agents exécutés pour de vrai | '
    + (sc.map(function (x) { return x.scenario + ' : ' + x.appels; }).join(', ') || '—') + ' |\n';
  bloc += '| Orchestrateur × agents réels — vérifications | ' + (orchReel.verifications || []).length + ' |\n';
  bloc += '| Orchestrateur × agents réels — en échec | ' + orchReel.en_echec + ' |\n';
  bloc += '| Orchestrateur × agents réels — périmètre | ' + (orchReel.perimetre || 'non précisé') + ' |\n';
}

if (images) {
  const svc = images.services || [];
  bloc += '| Images — services contrôlés | ' + svc.length + ' |\n';
  // La mesure qui manquait : les autres bancs exécutent le code depuis le
  // dépôt, où tous les fichiers sont là. En production, c'est l'image.
  bloc += '| Images — fichiers exigés mais non copiés | '
    + svc.reduce(function (n, x) { return n + (x.manquants || []).length; }, 0) + ' |\n';
  bloc += '| Images — vérifications | ' + (images.verifications || []).length + ' |\n';
  bloc += '| Images — en échec | ' + images.en_echec + ' |\n';
}

// ── Le total, calculé ici et nulle part ailleurs ───────────────────────────
// Il était recopié à la main dans le README, le RUNBOOK et la feuille de
// route — et il y a dérivé : 845 écrits là où la somme faisait 875. Un
// chiffre recopié est un chiffre qui finit par mentir. On l'additionne donc
// au même endroit que ses composantes, et les documents y renvoient.
const total = [
  apps ? (apps.total_tests || 0) : 0,
  socle ? (socle.verifications || []).length : 0,
  orch ? (orch.verifications || []).length : 0,
  chaine ? (chaine.verifications || []).length : 0,
  (front && front.executed !== false) ? (front.total || (front.verifications || []).length) : 0,
  passerelle ? (passerelle.verifications || []).length : 0,
  sources ? (sources.verifications || []).length : 0,
  cycle ? (cycle.verifications || []).length : 0,
  orchReel ? (orchReel.verifications || []).length : 0,
  images ? (images.verifications || []).length : 0,
  generation ? (generation.verifications || []).length : 0,
  adversaire ? (adversaire.verifications || []).length : 0
].reduce(function (a, b) { return a + b; }, 0);
const echecs = [apps && apps.cas_en_echec, socle && socle.en_echec, orch && orch.en_echec,
  chaine && chaine.en_echec, front && front.echecs, passerelle && passerelle.en_echec,
  sources && sources.en_echec, cycle && cycle.en_echec, orchReel && orchReel.en_echec, images && images.en_echec,
  generation && generation.en_echec, adversaire && adversaire.en_echec]
  .reduce(function (a, b) { return a + (Number(b) || 0); }, 0);
bloc += '| **Total des bancs — vérifications** | **' + total + '** |\n';
bloc += '| **Total des bancs — en échec** | **' + echecs + '** |\n';
bloc += '\n**Statut de chaque agent, par cas d\'entrée**\n\n';
bloc += '| Agent | Version(s) renvoyée(s) | Entrée → statut | Exception ou précision déclarée |\n|---|---|---|---|\n';
bloc += lignes.join('\n') + '\n';
if (apps) {
  bloc += '\n**Applications générées** (banc `apps.js`)\n\n';
  bloc += '| Cas | État | Tests | Échecs |\n|---|---|---|---|\n';
  apps.cas.forEach(c => {
    bloc += '| `' + c.name + '` | ' + c.etat + ' | ' + (c.tests == null ? '—' : c.tests) + ' | ' + (c.fail == null ? '—' : c.fail) + ' |\n';
  });
}
if (socle) {
  bloc += '\n**Socle d\'épreuve** (banc `socle.js` — ' + (socle.cas || []).join(', ') + ')\n\n';
  bloc += '| Vérification | Résultat |\n|---|---|\n';
  (socle.verifications || []).forEach(function (v) {
    bloc += '| ' + (v.cas && v.cas.indexOf('(') === 0 ? v.cas + ' ' : '') + v.label.replace(/\|/g, '\\|')
      + ' | ' + (v.ok ? 'ok' : '**ÉCHEC**') + (v.detail ? ' — ' + String(v.detail).split('\n')[0].replace(/\|/g, '\\|') : '') + ' |\n';
  });
}
if (front && front.executed !== false) {
  bloc += '\n**Interface générée** (banc `front.js` — parcours réel dans ' + front.navigateur + ', LLM ' + front.llm + ')\n\n';
  bloc += '| Cas | Appels refusés avant connexion | Création par le formulaire | Console |\n|---|---|---|---|\n';
  (front.cas || []).forEach(function (c) {
    bloc += '| `' + c.cas + '` | ' + (c.arret ? 'ARRÊT — ' + c.arret : (c.appels_non_connecte == null ? '—' : c.appels_non_connecte))
      + ' | ' + (c.creation ? (c.creation.avant + ' → ' + c.creation.apres + (c.creation.affichee ? ', ligne affichée' : '')) : '—')
      + ' | ' + ((c.erreurs_console || []).length ? '**' + c.erreurs_console.length + ' erreur(s)**' : 'propre') + ' |\n';
  });
}
if (orch && (orch.constats_connus || []).length) {
  bloc += '\n**Constats connus de l\'Orchestrateur** (mesurés à chaque passage, non encore corrigés)\n\n';
  bloc += '| Constat | État | Lot | Détail |\n|---|---|---|---|\n';
  orch.constats_connus.forEach(function (g) {
    bloc += '| ' + g.label.replace(/\|/g, '\\|') + ' | ' + (g.tenu ? 'résolu' : '**ouvert**')
      + ' | ' + (g.lot || '—') + ' | ' + String(g.detail || '').replace(/\|/g, '\\|') + ' |\n';
  });
}
bloc += '\n' + END;

let doc = fs.readFileSync(DOC, 'utf8');
const i = doc.indexOf(START), j = doc.indexOf(END);
if (i >= 0 && j > i) doc = doc.slice(0, i) + bloc + doc.slice(j + END.length);
else {
  const anchor = '## Agent par agent';
  const at = doc.indexOf(anchor);
  doc = at >= 0 ? doc.slice(0, at) + bloc + '\n\n' + doc.slice(at) : doc + '\n\n' + bloc + '\n';
}
fs.writeFileSync(DOC, doc);
console.log('section mesurée réécrite dans ' + path.relative(process.cwd(), DOC));
console.log('TOTAL : ' + total + ' vérifications, ' + echecs + ' en échec');
console.log(execs + ' exécutions, ' + plantages + ' plantage(s), ' + fauxSucces.length + ' faux succès'
  + (apps ? ', ' + apps.total_tests + ' tests d\'applications, ' + apps.cas_en_echec + ' en échec' : '')
  + (socle ? ', socle : ' + (socle.verifications || []).length + ' vérifications, ' + socle.en_echec + ' en échec' : '')
  + (orch ? ', orchestrateur : ' + (orch.verifications || []).length + ' vérifications, ' + orch.en_echec + ' en échec, '
    + orch.constats_connus_ouverts + ' constat(s) connu(s)' : '')
  + (chaine ? ', chaîne : ' + (chaine.verifications || []).length + ' vérifications, ' + chaine.en_echec + ' en échec' : '')
  + (front ? (front.executed === false ? ', interface : BANC NON EXÉCUTÉ (' + (front.reason || '') + ')'
    : ', interface : ' + front.total + ' vérifications, ' + front.echecs + ' en échec') : '')
  + (passerelle ? ', passerelle : ' + (passerelle.verifications || []).length + ' vérifications, ' + passerelle.en_echec + ' en échec' : '')
  + (sources ? ', sources : ' + (sources.verifications || []).length + ' vérifications, ' + sources.en_echec + ' en échec' : '')
  + (cycle ? ', cycle : ' + (cycle.verifications || []).length + ' vérifications, ' + cycle.en_echec + ' en échec' : '')
  + (orchReel ? ', IV-a : ' + (orchReel.verifications || []).length + ' vérifications, ' + orchReel.en_echec + ' en échec' : '')
  + (images ? ', images : ' + (images.verifications || []).length + ' vérifications, ' + images.en_echec + ' en échec' : ''));
process.exit(plantages || fauxSucces.length || (apps && apps.cas_en_echec) || (socle && socle.en_echec)
  || (orch && orch.en_echec) || (chaine && chaine.en_echec)
  || (front && (front.executed === false || front.echecs))
  || (passerelle && passerelle.en_echec) || (sources && sources.en_echec)
  || (cycle && cycle.en_echec) || (orchReel && orchReel.en_echec)
  || (images && images.en_echec) ? 1 : 0);
