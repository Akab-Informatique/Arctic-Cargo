# À finaliser — Arctic Cargo

Liste des points en attente avant la mise en ligne. Mise à jour : 4 décembre 2026.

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
