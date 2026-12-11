# À finaliser — Arctic Cargo

Liste des points en attente avant la mise en ligne. Mise à jour : 11 décembre 2026.

## Domaine et Cloudflare (à voir avec la personne responsable du web d'Arctic Cargo)

- [ ] arctic-cargo.com est actif dans un **autre compte Cloudflare** (serveurs de noms `elly` / `zeus`). Une copie inactive existe dans le compte It@agencesoluti.com (serveurs `kareem` / `malavika`, statut « Invalid nameservers »).
- [ ] Décider : garder le domaine dans le compte actuel (recommandé : on y ajoute seulement l'enregistrement de l'app) **ou** le déplacer (exporter le fichier de zone du compte actuel, l'importer, tout comparer, puis changer les serveurs de noms).
- [ ] Ne pas casser l'existant : site WordPress (`@`, `www`, derrière le proxy), courriels Microsoft 365 (MX `arcticcargo-com01e.mail.protection.outlook.com`, SPF Outlook, `MS=ms22652371`), `autodiscover`.
- [ ] Choisir l'adresse de l'app (ex. `reservation.arctic-cargo.com`) et l'hébergement ; créer l'enregistrement proxifié ou un tunnel Cloudflare ; SSL « Full (strict) ».
- [ ] Supprimer la copie inactive d'arctic-cargo.com du compte It@agencesoluti.com si on ne déplace pas le domaine.

## Clés à entrer dans Intégrations (local et production)

- [ ] **Turnstile** (CAPTCHA) : widget « Arctic Cargo - Reservation » déjà créé (compte It@agencesoluti.com, domaines arctic-cargo.com + localhost) ; copier la clé du site et la clé secrète.
- [ ] **Mailjet** : clés API, adresse d'envoi validée, SPF/DKIM Mailjet ajoutés au DNS d'arctic-cargo.com.
- [ ] **Stripe** : clés + webhook `https://<APP_URL>/api/stripe/webhook` (voir `docs/stripe.md`). Tester en mode test avant le mode réel.
- [ ] **Google Maps** (recommandé) : géocodage précis des adresses et distance routière.

## Production

- [ ] Héberger l'app en HTTPS et régler les variables (voir `docs/securite.md` : `APP_URL`, `APP_SECRET`, `APP_ENCRYPTION_KEY`, `COOKIE_SECURE`, `TRUST_PROXY=cloudflare`, `PUBLIC_EMBED_ORIGINS`).
- [x] Fusionner la branche `design/refonte-visuelle` dans `main` (fait le 4 déc., commit 3df62f6).
- [ ] Déployer `main` sur le serveur.
- [ ] Transférer les données locales avec Paramètres > Sauvegarde (voir `docs/sauvegarde.md`).
- [ ] Intégrer `/reserver?embed=1` dans le site WordPress.
- [ ] Activer la double authentification (MFA) pour chaque administrateur.

## Tarification

- [ ] Remplacer la version de test « TEST — zones aléatoires (à remplacer) » par les vraies zones et prix de livraison, puis publier.
- [ ] Décider de la correction de la vérification des limites de zones (beaucoup de « rappels » près des limites quand la position vient du code postal).

## Contrat et signature électronique

- [x] Contrat reçu (« Contrat de location ARCTIC CARGO », 5 pages : conditions générales 1-18, fiche technique, option d'exonération 16 %). Il ne contient aucun champ à remplir : l'app ajoutera une page « Détails de la location » (parties, remorque, dates, adresse, prix, dépôt, exonération ou preuve d'assurance).
- [ ] Faire valider par la cliente les incohérences du contrat :
  - art. 4 renvoie aux « tarifs prévus à la section 17 », mais la section 17 porte sur la compensation ;
  - art. 7 : frais de nettoyage de 150 $, alors que la grille donne 60 $ par location ;
  - art. 15 i : « résigne » (probablement « résilie ») et 50 % facturés après 48 h, à concilier avec le dépôt non remboursable de 25 % ;
  - page 4 : formats annoncés 7x10, 8x12, 8x20, mais le grand format réel est 7' x 20' (confirmé le 4 déc.) ; -18 °C à 4 °C (l'app affiche 2-4 °C, et le format 8x12 n'existe pas encore) ;
  - ~~l'exonération de 16 % : location seule ou total ?~~ Réglé (4 déc.) : 16 % sur la location de la remorque seulement, jamais sur la livraison, le nettoyage ni les options. Le texte du contrat (« prix total de location ») pourrait être précisé.
  - frais d'escalier (150 $) et de câbles (100 $) non remis : à ajouter à la tarification ?
  - version anglaise du contrat (le portail est bilingue).
- [x] Méthode de signature choisie : signature intégrée au portail (code par courriel, PDF signé avec empreinte et journal de preuve) — en ligne le 7 déc. 2026.
- [ ] **À jaser avec la cliente : faire vérifier par son avocat AVANT d'utiliser la signature avec de vrais clients.** Points à faire valider :
  - le texte du contrat (incohérences ci-dessus) ;
  - le processus de signature (LCCJTI art. 39-40, C.c.Q. 2827) : identité par code courriel seulement (SMS ou pièce d'identité à ajouter ?) ;
  - la Charte de la langue française (loi 96) : contrat d'adhésion présenté d'abord en français, l'anglais seulement au choix du client après ;
  - les clients particuliers : Loi sur la protection du consommateur (contrat à distance : informations, copie, résolution).
- [ ] Mailjet requis pour la signature (lien et code envoyés par courriel).

## Données

- [ ] NIV de la remorque Krystal à corriger (14 caractères au lieu de 17).
- [ ] Dimensions et photos des modèles ; dépôt de chaque remorque.
- [ ] Remettre RICHE REMOR en ligne quand la cliente le voudra (interrupteur « Visible sur la page publique »).

## Développement prévu

- [ ] Outils MCP « action » pour Claude (créer une location, accepter une demande, etc., avec confirmation en deux étapes) — reporté.
- [ ] Illustration interactive de la remorque (skill anatomy) : intégrer à la page publique si elle convient.

## Lot du 11 décembre 2026 (sections 1 à 3)

- [ ] **Ampérage de la prise 120 V** : la page publique dit « Se branche dans une prise standard 120 V, aussi simplement qu'un frigo » (pictogramme 5-15) sans ampérage. À confirmer avec la cliente puis compléter le texte (`// TODO ampérage` dans `src/features/public/PlugNote.tsx`). L'animation dessine encore l'entrée 220 V (NEMA L14-30R / 14-50R) sur la remorque : à valider.
- [ ] **Contrat de la cliente** : le titre de la fiche technique dit « de -18°C à 4°C » (`docs/contrat/`) et la page publique /conditions l'affiche. Texte juridique non modifié : à faire retirer par la cliente si elle veut aucune plage en public.
- [ ] **Boîtes** : créer les unités (boîtes) dans Flotte (modèles « Boîte 7' x 10' » et « Boîte 7' x 20' » déjà créés par la migration 0022) ; la boîte 7' x 10' n'apparaît en public qu'avec au moins une unité. Prix = grille de la remorque de même format (Tarification, onglet Modèles : modifier la remorque).
- [ ] **Photos des modèles** (téléversées dans le portail) : l'animation remplace maintenant la photo sur téléphone pour les formats 10 et 20 pi ; vérifier les photos de l'autre cas (modèle sans animation) : plus de tablettes visibles.
- [ ] **Options** : rallonge supplémentaire illimitée (100 $), cadenas 8,95 $ ajouté par la migration 0023, génératrice reléguée à la fin si elle existe dans la tarification. Vérifier l'ordre et les prix dans Tarification, puis publier si une version brouillon existe.

## Lot du 11 décembre 2026 (sections 4 à 9 et déploiement)

Voir `docs/lot-2026-12-11.md` (décisions en suspens et commandes de déploiement).

- [ ] **Mailjet** : entrer les clés (Paramètres > Intégrations). Sans elles, ni les relances marketing, ni les courriels de virement, ni le repli .ics ne partent.
- [ ] **Virement et marketing** : saisir dans Paramètres > Coordonnées de l'entreprise les coordonnées bancaires (virement) et l'**adresse postale complète** (sans elle, le marketing reste bloqué : exigence LCAP).
- [ ] **Ampérage de la prise** : confirmer avec la cliente, compléter `PlugNote.tsx` et corriger l'entrée 220 V dessinée dans l'animation.
- [ ] **Microsoft 365** : créer l'application Entra ID (`docs/microsoft365.md`), entrer Tenant ID, Client ID, secret et boîte dans Intégrations, cliquer « Tester la connexion », puis confirmer une location de test et vérifier les deux événements dans le calendrier d'info@. Le repli .ics reste désactivé tant qu'aucune adresse n'est saisie dans Coordonnées de l'entreprise.
- [ ] **Permissions Carte et Marketing** : donner les modules `fleet_map` (Carte) et `marketing` (Marketing) aux bons rôles dans Paramètres > Rôles ; l'Administrateur les a ; la Carte a été ajoutée une fois aux rôles par défaut existants, mais vérifier chaque rôle (Marketing en particulier).
- [ ] **PDF** : vérifier à l'œil une soumission et un contrat générés (mot « boîte » pour une boîte, prix avec le 3 %, page « Détails de la location »).
- [x] **Vrai Postgres** : migrations 0021 à 0028 appliquées sans erreur le 2026-12-11 sur Postgres 16 (conteneur jetable sur le VPS) avec une copie de la base de production ; 0023 relancée sans erreur (idempotente).
- [ ] **Marketing** : avant la première activation, relire les envois prévus (rattrapage de 30 jours) et faire relire les textes LCAP par un juriste.
- [ ] **Texte légal** : faire revoir par l'avocat le mot « boîte » dans le contrat et les conditions.
