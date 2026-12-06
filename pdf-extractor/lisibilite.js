// ════════════════════════════════════════════════════════════════════════════
// Diagnostic de lisibilité d'un document — et ce qu'il faut y changer
// ----------------------------------------------------------------------------
// Pourquoi ce module existe
//   Jusqu'au 6 décembre 2026, un PDF scanné traversait la Forge et ressortait
//   en « Spec trop courte (0 caractères) ». Le message accusait le CONTENU du
//   cahier des charges alors que le problème était le FICHIER, et il ne disait
//   pas quoi faire. L'utilisateur relisait sa spécification, qui n'avait rien.
//
//   Un générateur qui refuse un document doit dire POURQUOI et COMMENT le
//   corriger (R9 : ce qu'un générateur impose, il le déclare).
//
// Les seuils ne sont pas des intuitions. Mesurés le 6 décembre 2026 sur les
// onze cahiers des charges professionnels du corpus, et sur deux témoins :
//
//   · soudures (frontière chiffre↔lettre ou minuscule→majuscule sans
//     séparateur, pour mille caractères) :
//        onze documents bien extraits ........... 0 à 3,0
//        témoin « ancienne extraction collée » .. 17,6 et 18,9
//     Seuil retenu : 8 — cinq fois de marge de chaque côté.
//
//   · caractères par page :
//        onze documents ......................... 1 050 à 1 400
//        témoin sans couche texte ............... 0 (et pdf-parse lève)
//     Seuil retenu : 120 — un ordre de grandeur sous le plus pauvre.
//
//   · mojibake (caractères de remplacement, pour mille) :
//        onze documents ......................... 0
//     Seuil retenu : 5 — il faut une anomalie franche pour déclencher.
//
// Ce module ne corrige rien et n'invente rien : il observe et il conseille.
// ════════════════════════════════════════════════════════════════════════════
'use strict';

const SEUIL_SOUDURES = 8;    // pour mille caractères
const SEUIL_PAR_PAGE = 120;  // caractères par page
const SEUIL_MOJIBAKE = 5;    // pour mille caractères

// Conseils réutilisés : un même défaut se corrige de la même façon, qu'il
// vienne d'un PDF illisible ou d'un PDF pauvre en texte.
const CONSEIL_SOURCE =
  'Exportez le PDF depuis son document source (Word : Fichier > Exporter en PDF ; '
  + 'Google Docs : Fichier > Télécharger > PDF ; LibreOffice : Exporter au format PDF) '
  + 'au lieu de le scanner ou de le photographier.';
const CONSEIL_OCR =
  'Si vous ne disposez que d\'un scan, passez-le d\'abord par une reconnaissance de '
  + 'caractères (OCR) — « Reconnaissance de texte » dans Acrobat, ou l\'outil ocrmypdf — '
  + 'puis renvoyez le fichier.';
const CONSEIL_DOCX =
  'Forge lit aussi les fichiers .docx : envoyer le document source évite toute '
  + 'perte liée à la conversion en PDF.';

// ── Observation du texte extrait ─────────────────────────────────────────────
function mesurer(texte, pages) {
  const t = String(texte == null ? '' : texte);
  const utile = t.trim();
  const n = utile.length;
  const p = Number(pages) > 0 ? Number(pages) : 0;
  const soudures = (t.match(/[a-zà-ÿ][A-ZÀ-Ý]|[0-9][A-Za-zÀ-ÿ]|[a-zà-ÿ][0-9]/g) || []).length;
  const mojibake = (t.match(/[�\u0000-\u0008\u000E-\u001F]/g) || []).length;
  return {
    caracteres: n,
    pages: p || null,
    par_page: p ? Math.round(n / p) : null,
    soudures_pour_mille: n ? +(soudures * 1000 / n).toFixed(1) : 0,
    mojibake_pour_mille: n ? +(mojibake * 1000 / n).toFixed(2) : 0
  };
}

// ── Diagnostic complet ──────────────────────────────────────────────────────
// `echec` : message d'une exception d'extraction (le fichier n'a pas pu être
// ouvert du tout). Dans ce cas il n'y a pas de texte à mesurer.
function diagnostiquer(texte, pages, echec) {
  const m = mesurer(texte, pages);
  const signaux = [];
  const conseils = [];
  const ajouter = function (c) { if (conseils.indexOf(c) < 0) conseils.push(c); };

  if (echec) {
    signaux.push({
      signal: 'fichier_non_ouvrable',
      gravite: 'bloquant',
      detail: 'Le fichier n\'a pas pu être ouvert comme un PDF valide (' + String(echec).slice(0, 120) + ').'
    });
    ajouter('Réexportez le fichier depuis son logiciel d\'origine : un PDF tronqué, protégé par mot de passe ou produit par un outil exotique n\'est pas lisible.');
    ajouter(CONSEIL_DOCX);
  } else if (m.caracteres === 0) {
    signaux.push({
      signal: 'aucune_couche_texte',
      gravite: 'bloquant',
      // Sans nombre de pages (cas d'un .docx) on ne parle pas d'images : on ne
      // sait pas. On dit ce qu'on a observé, rien de plus.
      detail: m.pages
        ? 'Le document compte ' + m.pages + ' page(s) mais ne contient aucun texte sélectionnable : '
          + 'ce sont des images (document scanné, photographié, ou exporté en aplatissant le texte).'
        : 'Le document ne contient aucun texte exploitable.'
    });
    ajouter(CONSEIL_SOURCE);
    if (m.pages) ajouter(CONSEIL_OCR);
  } else if (m.par_page !== null && m.par_page < SEUIL_PAR_PAGE) {
    signaux.push({
      signal: 'couche_texte_trop_pauvre',
      gravite: 'bloquant',
      detail: m.par_page + ' caractères par page seulement (un cahier des charges rédigé en compte 1 000 à 1 400). '
        + 'L\'essentiel du document est probablement constitué d\'images.'
    });
    ajouter(CONSEIL_SOURCE);
    ajouter(CONSEIL_OCR);
  }

  if (m.soudures_pour_mille >= SEUIL_SOUDURES) {
    signaux.push({
      signal: 'texte_colle',
      gravite: 'bloquant',
      detail: 'Les mots et les cellules se touchent (' + m.soudures_pour_mille + ' soudures pour mille caractères, '
        + 'seuil ' + SEUIL_SOUDURES + ') : le document ne porte pas de séparation exploitable entre ses colonnes.'
    });
    ajouter('Construisez vos tableaux comme de vrais tableaux dans le document source, et non avec des zones de texte, des tabulations manuelles ou des espaces alignés à l\'œil.');
    ajouter(CONSEIL_SOURCE);
    ajouter(CONSEIL_DOCX);
  }

  if (m.mojibake_pour_mille >= SEUIL_MOJIBAKE) {
    signaux.push({
      signal: 'encodage_casse',
      gravite: 'bloquant',
      detail: 'Le texte extrait contient des caractères illisibles (' + m.mojibake_pour_mille + ' pour mille) : '
        + 'les polices du PDF n\'embarquent pas la table qui relie leurs dessins aux lettres.'
    });
    ajouter('Réexportez le PDF en activant l\'incorporation des polices, ou utilisez « Imprimer dans un fichier PDF ».');
    ajouter(CONSEIL_DOCX);
  }

  const bloquants = signaux.filter(function (s) { return s.gravite === 'bloquant'; });
  const verdict = bloquants.length ? 'illisible' : 'lisible';

  return {
    verdict: verdict,
    mesures: m,
    signaux: signaux,
    recommandations: conseils,
    // Un message prêt à être affiché tel quel : c'est lui que l'utilisateur lit.
    message: verdict === 'lisible'
      ? 'Document lisible.'
      : 'Forge n\'a pas pu lire ce document :\n'
        + bloquants.map(function (s) { return '  · ' + s.detail; }).join('\n')
        + '\n\nCe qu\'il faut changer :\n'
        + conseils.map(function (c, i) { return '  ' + (i + 1) + '. ' + c; }).join('\n')
  };
}

module.exports = {
  diagnostiquer: diagnostiquer,
  mesurer: mesurer,
  SEUIL_SOUDURES: SEUIL_SOUDURES,
  SEUIL_PAR_PAGE: SEUIL_PAR_PAGE,
  SEUIL_MOJIBAKE: SEUIL_MOJIBAKE
};
