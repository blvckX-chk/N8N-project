// ════════════════════════════════════════════════════════════════════════════
// Couverture de lecture — ce que le document DIT contre ce que Forge en A LU
// ----------------------------------------------------------------------------
// Pourquoi ce module existe
//   Le 6 décembre 2026, deux cahiers des charges professionnels (DiaspoKoli,
//   PickUp) ont traversé la chaîne complète : 29 vérifications, 0 échec,
//   verdict « prouvé par exécution ». Et la lecture était mauvaise. DiaspoKoli
//   avait rendu quatre ressources — tirées de la section « consignes par agent »
//   du document, pas de la description du métier — zéro acteur et zéro règle,
//   alors que le document nomme explicitement six tables, trois acteurs et des
//   dizaines de règles chiffrées. PickUp avait pris des puces d'écran
//   (« authentification », « bannières promotionnelles ») pour des entités.
//
//   Le seul contrôle de lecture de la chaîne était « au moins deux ressources ».
//   Une application couvrant un quart du document passait donc au vert.
//
// Le principe
//   On ne juge PAS la qualité du modèle produit — c'est affaire d'appréciation.
//   On compare ce que le document DÉCLARE EXPLICITEMENT à ce qui a été lu, et
//   on ne retient que les écarts qu'aucune interprétation ne peut excuser :
//
//     · le document énumère ses tables et Forge en a lu moins de la moitié ;
//     · le document a une section d'acteurs et Forge n'en a lu aucun ;
//     · le document porte des dizaines de règles chiffrées et Forge n'en a lu
//       aucune.
//
//   Chaque signal est calibré sur les onze cahiers des charges du banc : il doit
//   rester muet sur ceux qui se lisent bien, et parler sur ceux qui se lisent
//   mal. Un détecteur qui crie au loup partout ne vaut pas mieux que pas de
//   détecteur — il se fait désactiver au bout d'une semaine.
//
//   node deploy/vps/bench/couverture.js <document.md> [sortie-normalizer.json]
// ════════════════════════════════════════════════════════════════════════════
'use strict';

function sansAccents(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function singulier(m) {
  return sansAccents(m).replace(/[^a-z0-9_]/g, '').replace(/s$/, '');
}

// ── Ce que le document déclare ──────────────────────────────────────────────

// Une énumération explicite d'entités : « tables : users, trips, requests ».
// C'est la déclaration la moins discutable qui soit — l'auteur a listé son
// modèle. Ne pas la lire n'a aucune excuse.
function entitesDeclarees(texte) {
  const out = [];
  // Le mot doit être AU PLURIEL et ne pas suivre un article singulier. La
  // phrase « rattachées à la saisie de l'entité : … » d'ÉtatsSFD parlait de
  // tout autre chose, et « avec le montant et la part détenue » en ressortait
  // comme deux entités — sur un document qui se lit pourtant très bien.
  const re = /(^|[^'’\w])(tables|entit[ée]s|ressources|collections|mod[èe]le de donn[ée]es)\s*(?:de donn[ée]es)?\s*[:=]\s*([^\n.;]{6,300})/gi;
  let m;
  while ((m = re.exec(texte))) {
    const liste = m[3].split(/[,;]|\bet\b|·/)
      // La ponctuation de fin de phrase n'appartient pas au nom de l'entité :
      // le dernier item d'une énumération la porte presque toujours.
      .map(function (x) { return x.trim().replace(/[.;,:!?]+$/, '').trim(); })
      // Une entité porte un nom d'un seul mot. « avec le montant » n'en est pas une.
      .filter(function (x) { return /^[A-Za-zÀ-ÿ_][A-Za-zÀ-ÿ0-9_-]{2,27}$/.test(x); });
    // Trois éléments au moins : deux mots se retrouvent côte à côte par
    // accident, une énumération de modèle de données non.
    if (liste.length >= 3) liste.forEach(function (x) { if (out.indexOf(x) < 0) out.push(x); });
  }

  // ── Un TABLEAU d'entités : « Entité | Champs principaux | Remarque » ──────
  // Ekklesia déclare ses six entités dans un tableau, sous une section
  // intitulée « 7. Modèle de données ». L'énumération ci-dessus ne voyait
  // rien, donc la mesure n'avait rien à comparer — et elle est restée muette
  // pendant que le lecteur fabriquait six ressources à partir de la prose
  // (« son_logos », « sa_places », « administrateur_principals »). Une mesure
  // qui se taît faute de point de comparaison ne protège de rien : elle doit
  // savoir lire toutes les formes de déclaration qu'elle prétend contrôler.
  // Mesuré le 7 décembre 2026.
  const lignes = String(texte || '').split('\n');
  const ENTETE = /^(entit[ée]s?|tables?|ressources?|collections?|objets?)(?![A-Za-zÀ-ÿ])/i;
  const CHAMPS = /^(champs?|donn[ée]es?|attributs?|colonnes?|propri[ée]t[ée]s?|rubriques?)(?![A-Za-zÀ-ÿ])/i;
  const TITRE = /^\d{1,2}(?:\.\d{1,2}){0,2}[.)]?\s+\S/;
  for (let i = 0; i < lignes.length; i++) {
    const c = lignes[i].split('\t').map(function (x) { return x.trim(); }).filter(Boolean);
    if (c.length < 2) continue;
    if (!(ENTETE.test(c[0]) && c.slice(1).some(function (x) { return CHAMPS.test(x); }))) continue;
    // En-tête reconnu : les lignes suivantes donnent une entité par ligne,
    // dans leur première cellule. Un nom peut tenir sur une ou deux lignes
    // (« Journal » / « d'audit »), auquel cas la cellule de champs arrive
    // après : on accumule tant qu'il n'y a pas de tabulation.
    let attente = '';
    for (let j = i + 1; j < lignes.length; j++) {
      const l = lignes[j].trim();
      if (!l) continue;
      if (TITRE.test(l)) break;                     // section suivante
      const cc = lignes[j].split('\t').map(function (x) { return x.trim(); }).filter(Boolean);
      if (cc.length >= 2) {
        const nom = (attente ? attente + ' ' + cc[0] : cc[0]).trim();
        attente = '';
        if (/^[A-ZÀ-ÝŒ]/.test(nom) && nom.length >= 3 && nom.length <= 40
            && nom.split(/\s+/).length <= 3 && out.indexOf(nom) < 0) out.push(nom);
        continue;
      }
      // Une seule cellule : un nom qui déborde, sa suite, ou les champs.
      // « Journal » / « d'audit » / « utilisateur, action, … » : le nom tient
      // sur deux lignes et ses champs arrivent sur une troisième, sans
      // tabulation. Sans ce cas, l'entité restait invisible.
      if (attente && /^(d['’]|l['’]|de |du |des )/i.test(l) && l.length <= 24) {
        attente = (attente + ' ' + l).trim();
      } else if (attente && (l.match(/,/g) || []).length >= 2) {
        if (attente.length >= 3 && attente.length <= 40 && out.indexOf(attente) < 0) out.push(attente);
        attente = '';
      } else if (/^[A-ZÀ-ÝŒ]/.test(l) && l.length <= 24 && !/[.,;:]$/.test(l)) {
        attente = (attente + ' ' + l).trim();
      } else attente = '';
    }
    break;   // un seul tableau d'entités par document
  }
  return out;
}

// Une section d'acteurs, et les noms qu'elle porte. Les titres d'un PDF mis en
// page arrivent souvent en capitales, parfois précédés d'un reste d'emoji que
// l'extraction a réduit à une ou deux lettres (« nn ADMIN », « (n LE VOYAGEUR »).
function acteursDeclares(texte) {
  const lignes = String(texte).split('\n');
  const noms = [];
  const ajoute = function (n) {
    n = String(n || '').trim().replace(/^(le|la|les|l')\s*/i, '').trim();
    if (n.length < 3 || n.length > 40) return;
    const c = singulier(n);
    if (!c) return;
    if (noms.every(function (x) { return singulier(x) !== c; })) noms.push(n);
  };

  // 1. Déclaration en ligne : « Rôles : voyageur, expéditeur, administrateur ».
  const reInline = /\b(acteurs?|r[ôo]les?|profils? utilisateurs?|personas?|utilisateurs? cibles?)\s*[:=]\s*([^\n.;]{5,220})/gi;
  let m;
  while ((m = reInline.exec(texte))) {
    m[2].split(/[,;]|\bet\b|·|\//).forEach(ajoute);
  }

  // 2. Section dédiée : un titre qui parle d'acteurs, puis les sous-titres en
  //    capitales jusqu'au titre numéroté suivant.
  for (let i = 0; i < lignes.length; i++) {
    const t = sansAccents(lignes[i]);
    if (!/\b(acteurs|roles|profils|personas)\b/.test(t)) continue;
    if (lignes[i].trim().length > 60) continue;              // c'est une phrase, pas un titre
    // Un VRAI titre de section, et non de la prose qui mentionne le mot.
    // « 8.2 Double authentification des acteurs internes » et « acteurs
    // internes. » déclenchaient ce balayage, qui ramassait ensuite les huit
    // termes du glossaire de PharmaGarde — « Idempotent », « Moindre
    // privilege », « Donnee sensible » — et la mesure croyait donc que le
    // document déclarait ces acteurs. Mesuré le 7 décembre 2026.
    const brutTitre = lignes[i].trim();
    const estTitre = /^(?:\d{1,2}(?:\.\d{1,2}){0,2}[.)]?\s+)?[A-ZÀ-ÝŒ]/.test(brutTitre)
      && !/[.;!?]$/.test(brutTitre)
      && /\b(acteurs|roles|profils|personas)\b/.test(sansAccents(brutTitre).toLowerCase().split(/\s+/).slice(0, 4).join(' '));
    if (!estTitre) continue;
    for (let j = i + 1; j < Math.min(lignes.length, i + 80); j++) {
      const brut = lignes[j].trim();
      if (/^\d{2}\s+[A-ZÀ-Ý]/.test(brut)) break;             // titre numéroté suivant
      // Un sous-titre d'acteur : surtout des capitales, court, sans ponctuation
      // de phrase. On tolère un préfixe non alphabétique (emoji dégradé).
      const sansPrefixe = brut.replace(/^[^A-Za-zÀ-Ý]{0,4}\s*/, '');
      if (sansPrefixe.length < 3 || sansPrefixe.length > 40) continue;
      if (/[.;:!?]$/.test(sansPrefixe)) continue;
      const lettres = sansPrefixe.replace(/[^A-Za-zÀ-ÿ]/g, '');
      if (lettres.length < 3) continue;
      const majuscules = sansPrefixe.replace(/[^A-ZÀ-Ý]/g, '').length;
      if (majuscules / lettres.length >= 0.8) ajoute(sansPrefixe);
    }
  }

  // 2 bis. « Nom : ce qu'il fait », sous un titre d'acteurs — la forme
  // d'Ekklesia. Sans elle, le document déclarait zéro acteur pour la mesure,
  // qui n'avait donc rien à comparer aux trois que Forge lit.
  const LIGNE_ACTEUR = /^([A-ZÀ-ÝŒ][^\t:]{2,41})\s*:\s*(\S[\s\S]{14,})$/;
  for (let i = 0; i < lignes.length; i++) {
    const brut = lignes[i].trim();
    if (brut.length > 60) continue;
    if (!/^(?:\d{1,2}(?:\.\d{1,2}){0,2}[.)]?\s*)?acteurs?(?:\s+et\s+(?:r[ôo]les?|profils?))?\s*:?\s*$/i.test(sansAccents(brut).replace(/^(\d[\d.)\s]*)/, '$1'))
        && !/^(?:\d{1,2}(?:\.\d{1,2}){0,2}[.)]?\s+)?acteurs?\b/i.test(brut)) continue;
    for (let j = i + 1; j < Math.min(lignes.length, i + 30); j++) {
      const l = lignes[j].trim();
      if (!l) continue;
      if (/^\d{1,2}(?:\.\d{1,2})?[.)]?\s+\S/.test(l)) break;     // section suivante
      if (l.indexOf('\t') >= 0) break;                            // un tableau commence
      const a = l.match(LIGNE_ACTEUR);
      if (a && a[1].trim().split(/\s+/).length <= 4) ajoute(a[1]);
    }
  }

  // 3. Un TABLEAU d'acteurs : « Acteur | Nature | Droits principaux ».
  // PharmaGarde déclare ainsi ses deux rôles — Pharmacien et Gestionnaire de
  // stock — et la mesure n'en voyait aucun : elle n'avait donc rien à
  // comparer pendant que Forge en fabriquait huit à partir d'un glossaire
  // (« idempotent », « moindre_privilege », « donnee_sensible »). Mesuré le
  // 7 décembre 2026. L'en-tête se répète à chaque saut de page : on le
  // reconnaît à chaque fois, et la première cellule de chaque ligne donne
  // l'acteur.
  const ENTETE_ACTEUR = new RegExp('^(acteurs?|r[ôo]les?|profils?|personas?)(?![A-Za-zÀ-ÿ])', 'i');
  const COL_ACTEUR = new RegExp('^(nature|droits?|description|r[ôo]les?|permissions?|habilitations?|responsabilit[ée]s?)(?![A-Za-zÀ-ÿ])', 'i');
  for (let i = 0; i < lignes.length; i++) {
    const c = lignes[i].split('\t').map(function (x) { return x.trim(); }).filter(Boolean);
    if (c.length < 2) continue;
    if (!(ENTETE_ACTEUR.test(c[0]) && c.slice(1).some(function (x) { return COL_ACTEUR.test(x); }))) continue;
    // Un en-tête porte des LIBELLÉS courts, pas des définitions. Le glossaire
    // de PharmaGarde définit le mot « Acteur » : sa première ligne est
    // « Acteur | Role d'authentification interagissant avec le systeme, » —
    // elle passait donc pour un en-tête de tableau d'acteurs, et les huit
    // termes suivants du glossaire étaient pris pour des acteurs déclarés.
    // La mesure croyait alors que le document déclarait ce que Forge avait
    // inventé, et son signal se taisait. Mesuré le 7 décembre 2026.
    if (c.some(function (x) { return x.length > 24; })) continue;
    for (let j = i + 1; j < Math.min(lignes.length, i + 40); j++) {
      const l = lignes[j];
      if (/^\d{1,2}(?:\.\d{1,2})?[.)]?\s+\S/.test(l.trim())) break;   // section suivante
      const cc = l.split('\t').map(function (x) { return x.trim(); }).filter(Boolean);
      if (cc.length < 2) continue;
      if (ENTETE_ACTEUR.test(cc[0])) continue;              // en-tête répété en haut de page
      // Un pied de page se présente comme une ligne de deux cellules :
      // « PharmaGarde - Specification V3.0 | Page 5 ». Ce n'est pas un acteur.
      if (cc.some(function (x) { return /^page\s*\d+/i.test(x); })) continue;
      // Un nom d'acteur est court et commence par une capitale.
      if (/^[A-ZÀ-ÝŒ]/.test(cc[0]) && cc[0].split(/\s+/).length <= 4) ajoute(cc[0]);
    }
  }
  return noms;
}

// Les phrases qui portent une règle : un chiffre contraignant, une obligation,
// une interdiction, un délai. On compte les PHRASES, pas les occurrences : une
// même règle répétée ne gonfle pas le total.
const MARQUEURS = [
  /\d+\s*%/,                                              // un taux
  /\b\d[\d\s.,]*\s*(fcfa|xof|eur|€|\$|usd)\b/i,           // un montant
  /\bsous\s+\d+\s*(h|heures?|jours?|mois|ans?)\b/i,       // un délai
  /\b(dans|sous|au-del[àa] de|apr[èe]s)\s+(les\s+)?\d+\s*(h|heures?|jours?|mois|ans?|minutes?)\b/i,
  /\b(ne peut pas|ne doit pas|interdit|interdite|obligatoire|obligatoirement)\b/i,
  /\b(doit|doivent)\s+(être|etre|avoir|comporter|respecter|contenir)\b/i,
  /\b(maximum|minimum|au plus|au moins|plafonn|born)\w*\b/i,
  /\b(unique|un seul|jamais deux)\b/i,
  /\b(si et seulement si|uniquement si|à condition que)\b/i
];
function phrasesDeRegle(texte) {
  const phrases = String(texte).replace(/\n+/g, '\n').split(/(?<=[.;!?])\s+|\n/);
  const retenues = [];
  phrases.forEach(function (p) {
    const s = p.trim();
    if (s.length < 25 || s.length > 400) return;
    if (!MARQUEURS.some(function (r) { return r.test(s); })) return;
    retenues.push(s);
  });
  return retenues;
}

// ── Ce que Forge en a lu ────────────────────────────────────────────────────
function lecture(norm) {
  const n = norm || {};
  const res = (n.data_model && n.data_model.resources) || n.resources || [];
  return {
    read_as: n.read_as || null,
    ressources: res.map(function (r) { return r.name || r.name_plural || ''; }).filter(Boolean),
    champs: res.reduce(function (t, r) { return t + Object.keys(r.fields || {}).length; }, 0),
    acteurs: (n.actors_found || n.actors || []).map(String),
    regles: (n.business_rules || []).length
  };
}

// ── La comparaison, et le verdict ───────────────────────────────────────────
function mesurer(texte, norm) {
  const dit = {
    entites: entitesDeclarees(texte),
    acteurs: acteursDeclares(texte),
    phrases_de_regle: phrasesDeRegle(texte).length,
    taille: String(texte).length
  };
  const lu = lecture(norm);
  const ecarts = [];

  // 1. Entités explicitement énumérées et non lues.
  let entitesManquees = [];
  if (dit.entites.length >= 2) {
    const lues = lu.ressources.map(singulier);
    entitesManquees = dit.entites.filter(function (e) {
      const c = singulier(e);
      return !lues.some(function (l) { return l === c || l.indexOf(c) === 0 || c.indexOf(l) === 0; });
    });
    if (entitesManquees.length > dit.entites.length / 2) {
      ecarts.push({ signal: 'entites_declarees_non_lues', gravite: 'bloquant',
        detail: 'le document énumère ' + dit.entites.length + ' entité(s) (' + dit.entites.join(', ')
          + ') et ' + entitesManquees.length + ' n\'ont pas été lues : ' + entitesManquees.join(', ') });
    }
  }

  // 2. Le document a des acteurs, Forge n'en a lu aucun.
  if (dit.acteurs.length >= 2 && lu.acteurs.length === 0) {
    ecarts.push({ signal: 'acteurs_non_lus', gravite: 'bloquant',
      detail: 'le document déclare ' + dit.acteurs.length + ' acteur(s) (' + dit.acteurs.slice(0, 6).join(', ')
        + ') et aucun n\'a été lu' });
  }

  // 3. Le document est truffé de règles chiffrées, Forge n'en a lu aucune.
  //    Le seuil est haut (20) à dessein : une spécification courte peut
  //    légitimement n'en porter aucune.
  if (dit.phrases_de_regle >= 20 && lu.regles === 0) {
    ecarts.push({ signal: 'regles_non_lues', gravite: 'bloquant',
      detail: dit.phrases_de_regle + ' phrase(s) du document portent une contrainte chiffrée, '
        + 'une obligation ou un délai, et aucune règle métier n\'a été lue' });
  }

  // 4. Aucun acteur, ou aucune règle, dans un document long.
  //    Deux signaux SÉPARÉS, et c'est délibéré. Groupés en « ni l'un ni
  //    l'autre », ils se seraient tus dès qu'on corrige la moitié du problème,
  //    en laissant l'autre moitié invisible — une mesure qui s'éteint quand on
  //    la satisfait à moitié ne mesure plus rien.
  //    Sur les onze cahiers des charges du banc, les neuf qui se lisent bien
  //    rendent 3 à 5 acteurs ET 23 à 45 règles : aucun zéro nulle part. Le
  //    seuil de taille garde une spécification courte hors de portée.
  if (dit.taille > 8000 && lu.acteurs.length === 0) {
    ecarts.push({ signal: 'aucun_acteur_lu', gravite: 'bloquant',
      detail: 'document de ' + dit.taille + ' caractères lu sans aucun acteur' });
  }
  if (dit.taille > 8000 && lu.regles === 0) {
    ecarts.push({ signal: 'aucune_regle_lue', gravite: 'bloquant',
      detail: 'document de ' + dit.taille + ' caractères lu sans aucune règle métier' });
  }

  // 4 bis. Des acteurs LUS qui ne sont pas ceux du document.
  //    La mesure ne regardait que ce qui MANQUE. Or inventer est aussi grave :
  //    PharmaGarde déclare deux rôles (Pharmacien, Gestionnaire de stock) et
  //    Forge en lisait huit, tous pris dans un glossaire — « idempotent »,
  //    « moindre_privilege », « donnee_sensible ». L'application recevait huit
  //    rôles qui n'existent pas, et aucun signal ne se levait, parce qu'il y
  //    avait « assez » d'acteurs pour que « aucun_acteur_lu » se taise.
  //    Mesuré le 7 décembre 2026.
  //    Les deux côtés doivent être ramenés à la MÊME forme avant d'être
  //    comparés : le document écrit « Agent d'enregistrement », la lecture
  //    rend « agent_enregistrement ». Comparés tels quels, sept documents qui
  //    se lisent parfaitement étaient accusés d'invention — le premier
  //    passage de ce signal l'a montré, et c'est la comparaison qu'il fallait
  //    corriger, pas les lectures.
  const cle = function (x) {
    return sansAccents(String(x || '')).toLowerCase()
      .replace(/^(le|la|les|l|un|une)[\s_]+/, '')
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/s$/, '');
  };
  // Deux noms désignent le même acteur si l'un des deux mots-clés de l'un se
  // retrouve dans l'autre : « administrateur_principal » et « admin »,
  // « correspondant_entite » et « correspondant d'entité ».
  const memeActeur = function (a, b) {
    const x = cle(a), y = cle(b);
    if (!x || !y) return false;
    if (x === y || x.indexOf(y) === 0 || y.indexOf(x) === 0) return true;
    const mx = x.split('_').filter(function (w) { return w.length >= 4; });
    const my = y.split('_').filter(function (w) { return w.length >= 4; });
    return mx.some(function (w) { return my.some(function (v) { return v.indexOf(w) === 0 || w.indexOf(v) === 0; }); });
  };
  let acteursInventes = [];
  if (dit.acteurs.length >= 2 && lu.acteurs.length) {
    acteursInventes = lu.acteurs.filter(function (a) {
      return !dit.acteurs.some(function (d) { return memeActeur(a, d); });
    });
    if (acteursInventes.length > lu.acteurs.length / 2) {
      ecarts.push({ signal: 'acteurs_inventes', gravite: 'bloquant',
        detail: 'le document déclare ' + dit.acteurs.length + ' acteur(s) (' + dit.acteurs.slice(0, 6).join(', ')
          + ') et ' + acteursInventes.length + ' des ' + lu.acteurs.length + ' acteurs lus n\'en font pas partie : '
          + acteursInventes.slice(0, 8).join(', ') });
    }
  }

  // 5. Signal d'alerte, non bloquant : la lecture structurée n'a pas pris sur
  //    un document long. Ce n'est pas une faute en soi — certains documents
  //    sont de la prose — mais c'est l'indice qui précède les trois écarts
  //    ci-dessus, et il mérite d'être vu.
  if (lu.read_as === 'mots_cles' && dit.taille > 8000) {
    ecarts.push({ signal: 'lecture_non_structuree', gravite: 'avertissement',
      detail: 'document de ' + dit.taille + ' caractères lu par mots-clés : la lecture structurée n\'a pas pris' });
  }

  const bloquants = ecarts.filter(function (e) { return e.gravite === 'bloquant'; });
  return {
    document: dit, lecture: lu, ecarts: ecarts,
    bloquants: bloquants.length,
    entites_manquees: entitesManquees,
    acteurs_inventes: acteursInventes,
    // Une couverture lisible : la part des entités déclarées qui ont été lues.
    // Rendue seulement quand le document énumère ses entités, sinon elle serait
    // une invention de plus.
    couverture_entites: dit.entites.length >= 2
      ? Math.round(100 * (dit.entites.length - entitesManquees.length) / dit.entites.length) : null
  };
}

module.exports = { mesurer, entitesDeclarees, acteursDeclares, phrasesDeRegle };

// ── Mode autonome : inspecter un document ───────────────────────────────────
if (require.main === module) {
  const fs = require('fs');
  const f = process.argv[2];
  if (!f) { console.error('usage : node couverture.js <document.md> [sortie-normalizer.json]'); process.exit(2); }
  const texte = fs.readFileSync(f, 'utf8');
  const norm = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : {};
  const r = mesurer(texte, norm);
  console.log('Ce que le document DÉCLARE');
  console.log('  entités énumérées :', r.document.entites.length ? r.document.entites.join(', ') : '(aucune énumération explicite)');
  console.log('  acteurs           :', r.document.acteurs.length ? r.document.acteurs.join(', ') : '(aucun)');
  console.log('  phrases de règle  :', r.document.phrases_de_regle);
  console.log('Ce que Forge en A LU');
  console.log('  mode de lecture   :', r.lecture.read_as || '(non déclaré)');
  console.log('  ressources        :', r.lecture.ressources.join(', ') || '(aucune)');
  console.log('  acteurs           :', r.lecture.acteurs.join(', ') || '(aucun)');
  console.log('  règles            :', r.lecture.regles);
  console.log('Verdict');
  if (r.couverture_entites != null) console.log('  couverture des entités déclarées :', r.couverture_entites + ' %');
  if (!r.ecarts.length) console.log('  aucun écart');
  r.ecarts.forEach(function (e) { console.log('  [' + e.gravite + '] ' + e.signal + ' — ' + e.detail); });
  process.exit(r.bloquants ? 1 : 0);
}
