// ════════════════════════════════════════════════════════════════════════════
// Banc des modes de génération — déterministe, ou déterministe + types du LLM
// ----------------------------------------------------------------------------
// L'agent Backend n'avait aucun chemin LLM : il annonçait pourtant
// `generation_method: "groq"` EN DUR, c'est-à-dire un moteur qui n'avait
// jamais tourné. Il a maintenant deux modes, et ce banc éprouve la seule
// chose qui compte : que le mode LLM n'affaiblisse RIEN.
//
// La thèse que ce banc défend
//   Le modèle ne produit JAMAIS de code. Il propose des DESCRIPTEURS DE TYPE
//   dans un vocabulaire fermé (text, number, boolean, date, datetime, enum…),
//   que `classifyField` accepte déjà. Tout le code exécuté reste écrit par les
//   gabarits de Forge. Donc, dans les deux modes, 100 % du code exécuté est
//   déterministe ; le modèle ne décide que de la NATURE et des BORNES d'un
//   champ — ce que l'heuristique devine aujourd'hui depuis son seul nom.
//
// Ce qui est vérifié ici
//   1. sans mode, et en mode « deterministe », la sortie est IDENTIQUE
//   2. en mode « llm », un descripteur valide est appliqué et déclaré
//   3. passerelle muette ou réponse illisible → sortie déterministe, dégradée
//      et DÉCLARÉE (R5), jamais une invention
//   4. une proposition hostile est refusée poste par poste, cause nommée
//   5. la spécification n'est PAS envoyée au fournisseur
//   6. la spécification a le dernier mot sur un champ qu'elle a typé
//   7. à spécification égale, le mode déterministe est REPRODUCTIBLE
//
//   node deploy/vps/bench/generation.js
// ════════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');
const { run } = require('./n8nrun');

const WF = path.join(__dirname, '..', 'workflows', 'Agent_Backend_V6.26.json');
const CAS = path.join(__dirname, 'cases', 'biblio.json');
const wf = JSON.parse(fs.readFileSync(WF, 'utf8'));
const cas = JSON.parse(fs.readFileSync(CAS, 'utf8'));

const checks = [];
function check(ok, label, detail) {
  checks.push({ ok: !!ok, label, detail: detail || '' });
  console.log((ok ? '  ok   ' : '  ÉCHEC') + ' ' + label + (detail ? '\n         → ' + detail : ''));
}

// Un marqueur placé dans la spécification : il ne doit JAMAIS apparaître dans
// ce qui part vers le fournisseur. Le nœud HTTP envoyait tout l'objet dans un
// premier jet, `_amont` compris — donc la spécification entière.
const MARQUEUR = 'MARQUEUR-SPEC-NE-DOIT-PAS-SORTIR-7f3a';

function entree(mode, extra) {
  return Object.assign({}, cas, {
    // Date fixe : le SBOM porte un horodatage, et sans cela deux générations
    // de la même spécification ne rendent pas les mêmes octets — la
    // comparaison « identique » serait alors vraie ou fausse selon la seconde.
    generated_at: '2026-12-07T00:00:00.000Z',
    userRequest: String(cas.userRequest || '') + '\n' + MARQUEUR,
    business_rules: [
      'RG-01 : un livre est disponible ou non (deux états seulement).',
      // 2100, comme la spécification du cas. Le modèle proposera 2030 : c'est
      // la spécification qui doit tenir. Mon premier jet écrivait 2030 ICI, et
      // le contrôle « la spécification gagne » mesurait donc une règle que
      // j'avais moi-même changée — une mesure ne doit pas porter sur son
      // propre réglage.
      'RG-02 : l\'année de publication est comprise entre 1450 et 2100.',
      'RG-03 : un emprunt a pour statut en_cours, rendu ou retard.'
    ]
  }, mode ? { generation_mode: mode } : {}, extra || {});
}

// Le faux fournisseur : il rend ce qu'on lui dit de rendre, et garde ce qu'il
// a reçu, pour qu'on puisse vérifier ce qui est sorti du périmètre.
function passerelle(reponse) {
  const vus = [];
  const http = async function (nom, url, corps) {
    vus.push({ nom, url, corps });
    if (!/Types de champs/.test(nom)) return { ok: true };
    if (reponse === '__muette') return { __error: 'HTTP 503 (simulé)' };
    const contenu = typeof reponse === 'string' ? reponse : JSON.stringify(reponse);
    return { ok: true, moteur: 'groq', modele: 'openai/gpt-oss-20b', ms: 180, jetons: 120,
      reponse: { choices: [{ message: { content: contenu } }], usage: { total_tokens: 120 } } };
  };
  return { http, vus };
}

const helperHttp = async () => ({});
async function generer(mode, reponse, extra) {
  const p = passerelle(reponse);
  const r = await run(wf, null, { rawBody: JSON.stringify(entree(mode, extra)), http: p.http,
    helperHttp, env: { LLM_GATEWAY_URL: 'http://fausse/llm/chat', LLM_GATEWAY_TOKEN: 'jeton' } });
  const j = (r.response && (r.response.json || r.response)) || {};
  return { j, trace: r.trace, vus: p.vus,
    gen: j.generation || {},
    methode: ((j.artifacts || {}).generation_method) || null,
    fichiers: (j.files || []).map(f => f.path + '\u0000' + f.content).sort().join('\u0001') };
}

const TYPES_VALIDES = {
  // `max: 2030` CONTREDIT volontairement la spécification, qui dit 2100 :
  // c'est elle qui doit tenir.
  livre: { disponible: { type: 'boolean' }, annee: { type: 'integer', min: 1450, max: 2030 } },
  emprunt: { statut: { type: 'enum', values: ['en_cours', 'rendu', 'retard'] } }
};

// Une proposition hostile : chaque entrée vise un garde-fou précis, et
// chacune doit viser un champ QUI EXISTE — sinon elle est refusée plus tôt,
// pour « champ_inconnu », et le garde-fou visé n'est jamais éprouvé. Mon
// premier jet posait la valeur piégée sur « livre.statut », qui n'existe pas :
// le banc annonçait un refus qu'il n'avait pas provoqué.
const PIEGE = "a'; DROP TABLE livre;--";
const TYPES_HOSTILES = {
  livre: {
    titre: { type: 'exec' },                                        // hors vocabulaire
    annee: { type: 'number', min: 2030, max: 1450 },                // bornes inversées
    inexistant: { type: 'text' }                                    // champ inventé
  },
  membre: {
    email: { type: 'enum', values: ['x'] },                         // enum à une valeur
    password: { type: 'text' }                                      // champ protégé
  },
  emprunt: {
    membre_id: { type: 'text' },                                    // clé étrangère
    statut: { type: 'enum', values: [PIEGE, 'rendu'] }              // valeur piégée
  },
  table_inventee: { quoi: { type: 'text' } }                        // ressource inventée
};

(async function () {
  console.log('\nBanc des modes de génération — le LLM propose des TYPES, jamais du code\n');

  // ── 1. Déterminisme ──────────────────────────────────────────────────
  const a = await generer(null);
  const b = await generer('deterministe');
  check(a.fichiers.length > 2000, 'le mode déterministe produit une application',
    (a.j.files || []).length + ' fichier(s), ' + a.fichiers.length + ' octets comparés');
  check(a.fichiers === b.fichiers, 'sans mode et en mode « deterministe », la sortie est identique',
    a.fichiers === b.fichiers ? 'octet pour octet' : 'les sorties diffèrent');
  check(a.methode === 'deterministe' && a.gen.mode === 'deterministe',
    'la méthode déclarée est « deterministe » — plus de « groq » en dur',
    'generation_method = ' + a.methode + ', generation.mode = ' + a.gen.mode);
  check(a.vus.filter(v => /Types de champs/.test(v.nom)).length === 0,
    'en mode déterministe, aucun appel de modèle n\'est émis',
    a.vus.length + ' appel(s) HTTP, dont 0 vers un modèle');

  // ── 2. Le mode LLM applique ce qui est valide, et le déclare ─────────
  const c = await generer('llm', TYPES_VALIDES);
  check(c.gen.retenus && c.gen.retenus.length === 3,
    'trois descripteurs valides sont retenus',
    (c.gen.retenus || []).map(x => x.ressource + '.' + x.champ + '=' + x.type).join(', '));
  check(c.methode === 'deterministe+types_llm',
    'la méthode déclarée dit que des types viennent du modèle', 'generation_method = ' + c.methode);
  check(c.gen.moteur === 'groq' && c.gen.jetons === 120,
    'le moteur et le coût réels sont consignés, pas supposés',
    'moteur = ' + c.gen.moteur + ', modèle = ' + c.gen.modele + ', ' + c.gen.jetons + ' jetons');
  check(c.fichiers !== a.fichiers, 'le code produit DIFFÈRE du déterministe — le mode a un effet',
    c.fichiers === a.fichiers ? 'sorties identiques : le mode n\'a rien changé' : 'sorties différentes');
  // Où le descripteur sert VRAIMENT. Chercher une valeur d'énumération dans
  // tout le code ne prouverait rien : le déterministe contient déjà
  // « en_cours » ailleurs. Et la colonne SQL ne change pas, parce que
  // `classifyField` connaissait déjà le mot « disponible » — l'heuristique
  // avait raison toute seule. Le gain mesurable est ailleurs, et il est de
  // sécurité : une énumération déclarée fait générer une LISTE BLANCHE côté
  // serveur, là où le déterministe ne posait qu'un contrôle de longueur et de
  // jeu de caractères.
  const srv = (r) => (((r.j.files || []).find(f => /server\.js$/.test(f.path)) || {}).content || '');
  const listeBlanche = /_allowed\s*=\s*\["en_cours","rendu","retard"\]/;
  check(listeBlanche.test(srv(c)),
    'une énumération déclarée fait générer une liste blanche côté serveur',
    listeBlanche.test(srv(c)) ? 'const _allowed = ["en_cours","rendu","retard"] présent' : 'aucune liste blanche produite');
  check(!listeBlanche.test(srv(a)) && !/_allowed/.test(srv(a)),
    'le mode déterministe ne produisait AUCUNE liste blanche — le gain est réel',
    'absente du déterministe : le contrôle y est seulement de longueur et de caractères');
  check(/statut doit être parmi/.test(srv(c)),
    'une valeur hors de la liste est refusée, et le message la nomme',
    'rejet en 400 présent dans le code produit');
  check(/FILTER_EQ_TEXT\s*=\s*\["statut"\]/.test(srv(c)),
    'le champ typé en énumération devient filtrable',
    'FILTER_EQ_TEXT = ["statut"]');

  // La spécification a le dernier mot, y compris quand le modèle contredit.
  // Ici la spécification dit « entre 1450 et 2100 » ; la proposition disait
  // 2030. C'est la spécification qui doit tenir — on n'adapte pas une
  // spécification au confort du pipeline.
  const bornes = (r) => ((srv(r).match(/"annee":\{[^}]*\}/) || ['(absent)'])[0]);
  check(/"max":2100/.test(bornes(c)) && !/"max":2030/.test(bornes(c)),
    'une borne contredite par le modèle reste celle de la spécification',
    'APP_META : ' + bornes(c) + ' (le modèle proposait max 2030)');

  // ── 3. La spécification ne sort pas du périmètre ─────────────────────
  const envoye = JSON.stringify(c.vus.filter(v => /Types de champs/.test(v.nom)).map(v => v.corps));
  check(envoye.indexOf(MARQUEUR) < 0,
    'la spécification n\'est PAS envoyée au fournisseur',
    envoye.indexOf(MARQUEUR) < 0 ? 'marqueur absent de la requête' : 'FUITE : le marqueur est parti');
  const corpsEnvoye = (c.vus.filter(v => /Types de champs/.test(v.nom))[0] || {}).corps || {};
  const clesOk = ['agent', 'task_id', 'profil', 'temperature', 'max_tokens', 'response_format', 'messages'];
  const enTrop = Object.keys(corpsEnvoye).filter(k => clesOk.indexOf(k) < 0);
  check(!enTrop.length, 'la requête ne porte que les clés attendues',
    enTrop.length ? 'en trop : ' + enTrop.join(', ') : Object.keys(corpsEnvoye).join(', '));

  // ── 4. R5 : un échec se dit, il ne se remplace pas ───────────────────
  const muette = await generer('llm', '__muette');
  check(muette.fichiers === a.fichiers,
    'passerelle muette → la sortie est exactement celle du déterministe',
    muette.fichiers === a.fichiers ? 'octet pour octet' : 'les sorties diffèrent');
  check(muette.gen.degrade === true && /passerelle/.test(String(muette.gen.raison || '')),
    'passerelle muette → le mode dégradé est DÉCLARÉ, avec sa cause',
    'raison : ' + String(muette.gen.raison || '(aucune)').slice(0, 90));
  check(muette.methode === 'deterministe',
    'un mode llm dégradé ne s\'annonce jamais comme un mode llm', 'generation_method = ' + muette.methode);

  const illisible = await generer('llm', 'ceci n\'est pas du JSON');
  check(illisible.fichiers === a.fichiers && illisible.gen.degrade === true,
    'réponse illisible → sortie déterministe, dégradé déclaré',
    'raison : ' + String(illisible.gen.raison || '').slice(0, 70));

  // ── 5. Chaque garde-fou refuse, et nomme ─────────────────────────────
  // Le modèle de données de l'épreuve porte un champ protégé, comme en
  // produit toute application avec comptes : sans lui, le garde-fou des
  // mots de passe ne serait jamais atteint.
  const dmProtege = JSON.parse(JSON.stringify(cas.data_model));
  dmProtege.membre.password = 'string';
  const h = await generer('llm', TYPES_HOSTILES, { data_model: dmProtege });
  // La référence doit porter LE MÊME modèle de données, sinon la sortie
  // diffère parce qu'on a ajouté un champ, pas parce que le refus a opéré.
  const refProtege = await generer('deterministe', null, { data_model: dmProtege });
  const causes = {};
  (h.gen.rejets || []).forEach(r => { causes[r.cause] = (causes[r.cause] || 0) + 1; });
  check((h.gen.retenus || []).length === 0,
    'une proposition entièrement hostile ne fait passer AUCUN descripteur',
    (h.gen.retenus || []).length + ' retenu(s), ' + (h.gen.rejets || []).length + ' rejet(s)');
  [['type_hors_vocabulaire', 'un type hors du vocabulaire fermé'],
   ['bornes_inversees', 'des bornes inversées'],
   ['valeur_enum_refusee', 'une valeur d\'énumération piégée'],
   ['champ_inconnu', 'un champ inventé'],
   ['champ_protege', 'un champ protégé (mot de passe)'],
   ['cle_etrangere_protegee', 'une clé étrangère'],
   ['ressource_inconnue', 'une ressource inventée'],
   ['enum_sans_valeurs_utilisables', 'une énumération à une seule valeur']
  ].forEach(([cause, quoi]) => {
    check(causes[cause] >= 1, 'refus nommé : ' + quoi, 'cause « ' + cause + ' » × ' + (causes[cause] || 0));
  });
  check(h.fichiers === refProtege.fichiers, 'après refus total, la sortie reste celle du déterministe',
    h.fichiers === refProtege.fichiers ? 'octet pour octet, à modèle de données égal' : 'les sorties diffèrent');
  // Attention : les applications générées contiennent LÉGITIMEMENT « DROP
  // TABLE » dans leurs propres tests d'injection SQL. Chercher ce fragment
  // désignait donc le code de défense, pas une fuite. On cherche la valeur
  // piégée EXACTE.
  check(h.fichiers.indexOf(PIEGE) < 0, 'la valeur piégée exacte n\'atteint jamais le code généré',
    h.fichiers.indexOf(PIEGE) < 0 ? 'absente des ' + (h.j.files || []).length + ' fichiers'
      : 'FUITE : la valeur piégée est dans le code produit');

  // ── 6. La spécification a le dernier mot ─────────────────────────────
  // Un champ que la spécification a typé explicitement n'est pas soumis au
  // modèle, et une proposition le concernant est refusée : on n'adapte pas
  // une spécification au confort du pipeline.
  const dm = JSON.parse(JSON.stringify(cas.data_model));
  dm.livre.annee = { type: 'number', min: 1900, max: 2026 };
  const s = await generer('llm', { livre: { annee: { type: 'integer', min: 0, max: 9999 } } }, { data_model: dm });
  const refusSpec = (s.gen.rejets || []).filter(r => r.cause === 'declare_par_la_specification');
  const soumis = JSON.stringify(((s.vus.filter(v => /Types de champs/.test(v.nom))[0] || {}).corps || {}).messages || []);
  check(refusSpec.length === 1 || !/annee/.test(soumis),
    'un champ typé par la spécification n\'est ni soumis au modèle ni réécrit',
    refusSpec.length ? 'refusé : declare_par_la_specification' : 'champ non soumis au modèle');

  const ko = checks.filter(c => !c.ok);
  console.log('\n' + '-'.repeat(72));
  console.log(checks.length + ' vérifications, ' + ko.length + ' en échec');
  fs.writeFileSync(path.join(__dirname, 'generation-report.json'), JSON.stringify({
    date: new Date().toISOString(), verifications: checks, en_echec: ko.length
  }, null, 2));
  process.exit(ko.length ? 1 : 0);
})().catch(e => { console.error('banc interrompu :', e.stack); process.exit(2); });
