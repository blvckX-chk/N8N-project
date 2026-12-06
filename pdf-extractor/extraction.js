// ════════════════════════════════════════════════════════════════════════════
// Assemblage du texte d'un PDF — rendre les colonnes séparables
// ----------------------------------------------------------------------------
// Pourquoi ce module existe
//   `pdf-parse` concatène par défaut les fragments de texte d'une même ligne
//   SANS rien entre eux. Sur de la prose cela ne se voit pas — le producteur du
//   PDF émet ses propres espaces. Sur un TABLEAU, les cellules se collent :
//
//     task_idSPEC-DIASPOKOLI-PHASE1-001
//     NiveauValeur Fib.Type de livraisonCommission PickUpFrais client (FCFA)
//     Tier 11Livraison express < 1 km5%200
//
//   Mesuré le 6 décembre 2026 : deux cahiers des charges professionnels en PDF
//   traversaient toute la chaîne avec zéro acteur et zéro règle, et des
//   « ressources » tirées de puces d'écran. La cause n'était ni le lecteur de
//   spécification ni les agents : c'était l'extraction, en amont de tout.
//
// Ce qu'on fait
//   On regarde l'ÉCART HORIZONTAL entre deux fragments d'une même ligne. La
//   mesure sur onze documents est sans ambiguïté :
//
//     · écart < 0,5 pt  : 11 400 cas — continuation d'un mot, on ne touche à rien
//     · écart > 15 pt   :  1 050 cas — frontière de colonne
//     · entre les deux  :     45 cas — espacement de texte justifié
//
//   Deux populations nettes, rien au milieu. On insère donc une TABULATION
//   au-delà de 15 points (le lecteur de spécification sait déjà reconstituer
//   un tableau à partir de tabulations) et une simple espace entre 2 et 15.
//
//   On n'invente aucune structure : on rétablit une séparation que la mise en
//   page portait et que la concaténation avait perdue.
// ════════════════════════════════════════════════════════════════════════════
'use strict';

// Seuils en points typographiques, établis par mesure et non par intuition.
const ECART_COLONNE = 15;   // au-delà : deux cellules distinctes
const ECART_MOT = 2;        // au-delà : deux mots, en deçà : un mot coupé

function rendrePage(pageData) {
  return pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
    .then(function (contenu) {
      let out = '';
      let dernierY = null;
      let finX = null;
      for (const it of contenu.items) {
        const s = String(it.str == null ? '' : it.str);
        const x = it.transform[4];
        const y = it.transform[5];
        const largeur = it.width || 0;

        if (dernierY === null) {
          out += s;
        } else if (Math.abs(y - dernierY) > 1) {
          // Changement de ligne : même comportement que le rendu par défaut.
          out += '\n' + s;
        } else {
          const ecart = x - finX;
          let sep = '';
          if (ecart > ECART_COLONNE) sep = '\t';
          else if (ecart > ECART_MOT) sep = ' ';
          // Ne pas doubler une séparation que le document portait déjà : un
          // fragment qui finit par une espace, ou qui commence par une, se
          // suffit à lui-même.
          if (sep === ' ' && (/\s$/.test(out) || /^\s/.test(s))) sep = '';
          out += sep + s;
        }
        dernierY = y;
        finX = x + largeur;
      }
      return out;
    });
}

// Options à passer telles quelles à pdf-parse.
const OPTIONS = { pagerender: rendrePage };

module.exports = { rendrePage, OPTIONS, ECART_COLONNE, ECART_MOT };
