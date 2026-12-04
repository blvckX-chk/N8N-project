Nom du projet : CaisseNumérique

Plateforme d'épargne et de crédit pour un système financier décentralisé (SFD) au Bénin.

Une caisse d'épargne et de crédit agréée veut digitaliser ses opérations avec la clientèle. Les agents de crédit enrôlent les membres sur le terrain avec une tablette ou un téléphone, ouvrent leurs comptes, saisissent les dépôts, les retraits, les demandes de crédit et les remboursements. La direction vérifie l'identité des membres, valide les opérations, décide des crédits et traite les réclamations. Chaque membre consulte ses comptes, ses opérations, ses crédits et dépose ses réclamations. Tous les montants sont en francs CFA (FCFA), sans centimes.

Rôles : membre, agent de crédit, administrateur.

Entités :
- Membres : nom, prénom, téléphone, type de pièce, numéro de pièce, date de naissance, commune, activité, consentement BIC, statut KYC
- Comptes : membre, type de compte, numéro de compte, statut
- Opérations : compte, type d'opération, montant (FCFA), canal, référence, statut
- Crédits : membre, montant (FCFA), durée en mois, taux d'intérêt, objet, garantie, statut
- Remboursements : crédit, montant (FCFA), date d'échéance, canal, statut
- Réclamations : objet, description, statut


Règles :
Le type de pièce est cni, passeport ou carte consulaire.
Le consentement BIC vaut oui ou non.
Le statut KYC d'un membre vaut en_attente à la création, puis verifie ou rejete ; seul un administrateur peut le changer.
Un seul membre par numéro de pièce d'identité.
Le type de compte est libre, obligatoire ou depot_a_terme ; le statut d'un compte est actif, bloque, inactif ou dormant.
Le type d'opération est depot ou retrait ; le canal est agence, agent_terrain ou mobile_money.
Le statut d'une opération vaut en_attente à la création, puis validee ou rejetee ; seul un administrateur peut le changer.
Le montant d'une opération est d'au moins 500 FCFA.
Le montant d'un crédit est compris entre 50000 et 5000000 FCFA.
La durée d'un crédit est comprise entre 1 et 36 mois.
Le taux d'intérêt ne peut pas dépasser 24 pour cent par an.
Un membre ne peut pas avoir plus de 1 crédit en cours.
Le statut d'un crédit vaut soumise à la création, puis en_etude, approuvee, rejetee, decaissee ou soldee ; seul un administrateur peut le changer.
Une demande de crédit n'est recevable que si le membre a donné son consentement au Bureau d'Information sur le Crédit.
La date d'échéance d'un remboursement est dans le futur ; le statut d'un remboursement est a_payer, paye ou en_retard.
Le statut d'une réclamation vaut ouverte à la création, puis en_traitement, resolue ou rejetee ; seul un administrateur peut le changer.
Chaque membre est notifié du dénouement de ses opérations, de la décision sur ses crédits et du traitement de ses réclamations.
Un membre ne voit que ses propres comptes, opérations, crédits, remboursements et réclamations.

Obligations réglementaires :
Une opération en espèces d'un montant égal ou supérieur à 15000000 FCFA doit être déclarée à la CENTIF.
Une opération d'au moins 10000000 FCFA effectuée dans des conditions inhabituelles fait l'objet d'un examen particulier.
Les opérations en espèces d'une même personne qui dépassent au total 9000000 FCFA dans la journée exigent une identité vérifiée.
Un compte sans aucune intervention de son titulaire depuis 8 ans déclenche la recherche du titulaire.
Un compte sans intervention depuis 10 ans devient dormant et ses frais de gestion cessent.
Les avoirs d'un compte dormant clôturé sont transférés à la BCEAO dans les 30 jours.

Hors périmètre de cette version, la comptabilité générale, la paie, la monétique, le canal USSD, l'interconnexion au système de paiement régional, le scoring automatique et le rapport annuel réglementaire.

Sources, le Guide BCEAO pour la digitalisation des opérations financières des SFD (juin 2022), le rapport d'évaluation des SIG de microfinance au Bénin (2022), les Décisions n°021 du 21/12/2023 et n°003 du 28/03/2024 du Conseil des Ministres de l'UMOA sur les seuils LBC/FT, la loi n°2016-10 du 8 juillet 2016 sur les comptes dormants et la loi n°2016-36 sur les Bureaux d'Information sur le Crédit.
