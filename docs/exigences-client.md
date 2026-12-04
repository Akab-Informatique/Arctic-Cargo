# Exigences du client — Arctic Cargo

Source : réponses au questionnaire de démarrage (30 novembre 2026).

## Tarifs

| Élément | Règle |
|---|---|
| Durée minimale | Aucune, mais frais minimum de **700 $ pour 1 à 7 jours** |
| Jour additionnel (après 7 jours) | **100 $ / jour** |
| Location au mois | **1 700 $ / mois**, puis **1 500 $ / mois additionnel** |
| Nettoyage | **60 $** par location |
| Assurance | **16 % du montant de location**, sauf si le client fournit une preuve d'assurance |
| Livraison | Selon le **temps et la zone** (grille à obtenir) |
| Clients réguliers | Aucune condition particulière |

À clarifier : la réponse contient « =4 900 jours·are·$ » (texte illisible). Les prix sont-ils les mêmes pour les deux formats (7'x10' et 8'x20') ? À partir de combien de jours le tarif mensuel s'applique-t-il ? Taxes TPS/TVQ en sus ?

## Réservations

- Heure de livraison et de récupération idéale : **10 h**, à cause du trafic.
- Délai entre deux locations : **variable**, selon la distance entre les deux lieux ; il faut le temps de nettoyer la remorque.
- Réservation à l'avance : aucune limite (le plus tôt possible en été).
- **Dépôt non remboursable de 25 %** à la réservation.
- **Paiement complet exigé 48 h avant** la date de début.

## Clients

- À recueillir : nom, entreprise, téléphone, adresse, **preuve d'assurance** (téléversement).
- Pas de permis de conduire : personne d'autre qu'Arctic Cargo ne déplace la remorque.
- Rapport souhaité : **historique client**.

## Logistique

- Deux points de départ : **Saint-Jérôme** et **Lanoraie**.
- Frais de livraison selon le temps et la zone.

## Documents et communications

- **Contrat de location signé en ligne.**
- Personnes à aviser à chaque nouvelle réservation : Marie, Raphaël, Mathieu.

## Gestion interne

- Utilisateurs : Marie, Raphaël, Mathieu (3).
- Blocage manuel de dates : parfois.

## Site web et image

- Personne ne gère le site présentement.
- Logo et couleurs : pas encore reçus.
- Portail en **français et en anglais**.

## Sans réponse

- Photos et fiches descriptives des modèles.
- Logo et image de marque (fichiers sources).
- Grille des zones de livraison et leurs prix.

## Hypothèses

- **Tarif mensuel** : le client n'a pas précisé à partir de quand le tarif mensuel s'applique. Le moteur (`server/lib/pricing.ts`) retient la combinaison valide la MOINS CHÈRE entre « 700 $ (1-7 j) + 100 $/jour additionnel » et « k mois (1 700 $, puis 1 500 $/mois additionnel) + jours restants à 100 $ ». Ex. : 18 à 30 jours = 1 700 $; 45 jours = 3 200 $. En cas d'égalité, la combinaison avec le moins de mois est retenue.
- **Durée facturée** : nombre de jours de 24 h entamés (minimum 1).
- **Assurance** : 16 % du montant de location seulement (sans nettoyage ni livraison), annulée avec preuve d'assurance valide (non expirée à la fin de la location).
- **Livraison** : le tarif de la zone est facturé une fois et couvre l'aller-retour (livraison + récupération). Les zones se dessinent sur la carte de la page Tarification (/pricing).
- **Taxes** : TPS 5 % et TVQ 9,975 % calculées sur le sous-total (désactivables dans les paramètres).
- **Dépôt** : 25 % du total (non remboursable); solde exigible 48 h avant le début. Statut « en retard » dès que le solde n'est pas payé à cette échéance.
- **Délai entre locations** : l'écart minimal entre deux locations est le délai de la location qui se termine en premier (valeur propre à la location, sinon valeur globale).
- **Paiements** : saisis manuellement, ou reçus en ligne par Stripe (voir `docs/stripe.md`). La suppression d'un paiement exige la permission `rentals.delete`.

- **Tarification (source unique)** : toutes les règles de prix (tarifs, taxes, haute saison, remplacements par modèle, livraison par zone/km, zones dessinées, texte d'avis) vivent dans une version de tarification (brouillon puis publiée) éditée sur /pricing; le moteur n'utilise que la version publiée. Hors zones, position incertaine (code postal approximatif près d'une frontière de zone) ou géocodage impossible : aucun prix, la demande publique devient « à rappeler ». Position : cache, puis Google (intégration google_maps) puis table des centroïdes de RTA (`server/data/qc-fsa.json`, GeoNames CC BY 4.0, approximative). Distance routière : Google Routes sinon vol d'oiseau x 1,25. Soumissions numérotées S-AAAA-NNNNNN, valides 7 jours par défaut.
