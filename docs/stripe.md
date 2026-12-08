# Paiements en ligne avec Stripe

Le personnel valide d'abord; le client paie ensuite par un lien Stripe Checkout (CAD, taxes incluses).

## Fonctionnement

1. **Demande publique** (`/reserver`) : le client est informé que l'équipe valide sa demande.
2. **Acceptation** : quand le personnel accepte la demande et crée la location, le portail crée un lien de paiement du **dépôt (25 %)** et l'envoie par courriel au client (FR/EN selon la langue de la demande). Source « À l'acceptation ».
3. **Manuel** : dans la fiche d'une location, panneau Paiements, bloc « Paiement en ligne (Stripe) », bouton **Envoyer un lien de paiement** : dépôt, solde ou montant libre (permission `rentals.edit`, la même que pour enregistrer un paiement). Un nouveau lien du même type expire le précédent. Les liens, leur statut (en attente, payé, expiré) et leur URL sont visibles; l'URL peut être copiée.
4. **Webhook** `POST /api/stripe/webhook` (corps brut, signature vérifiée) : sur `checkout.session.completed` / `payment_intent.succeeded`, un paiement (méthode « Stripe », référence = identifiant du payment intent) est ajouté à la location, une entrée est inscrite au journal d'audit (source `stripe`) et les destinataires de « nouvelle location » (réglage `notify_new_rental_emails`) sont avisés par courriel. Chaque événement n'est traité qu'une fois (table `stripe_events`) et un payment intent ne crée qu'un seul paiement. Si le dépôt est couvert, la demande liée est marquée acceptée (la retenue est libérée, comme à l'acceptation) et la location provisoire passe à « confirmée » (sans conflit). `checkout.session.expired` marque le lien comme expiré.
5. **Rappel du solde** : toutes les 6 heures (et sur demande par `POST /api/stripe/balance-reminders`, permission `rentals.edit`), les locations non annulées qui commencent dans **3 jours ou moins** avec un solde impayé reçoivent un lien Stripe du solde restant. Un seul rappel automatique par location (sans danger si la tâche tourne deux fois). Le solde reste exigible 48 h avant le début : le statut « en retard » est inchangé. Les liens expirent après 23 h (maximum Stripe : 24 h); le personnel peut en renvoyer un.
6. **Remboursements** : toujours manuels, dans le tableau de bord Stripe (le dépôt est non remboursable). Un remboursement n'est pas répercuté automatiquement : enregistrez-le dans le panneau Paiements si nécessaire.

## Configuration

1. Créez un compte sur https://dashboard.stripe.com. Activez d'abord le **mode test**.
2. Développeurs > Clés API : copiez la **clé secrète** (`sk_test_…`) et, facultativement, la clé publiable (`pk_test_…`).
3. Développeurs > Webhooks > Ajouter un point de terminaison :
   - URL : `https://<APP_URL>/api/stripe/webhook` (HTTPS public; `APP_URL` doit être défini sur le serveur, c'est aussi la base des pages `/paiement/merci` et `/paiement/annule`).
   - Événements : `checkout.session.completed`, `checkout.session.expired`, `payment_intent.succeeded`.
   - Copiez le **secret de signature** (`whsec_…`).
4. Dans le portail, **API et intégrations > Intégrations > Stripe** (administrateurs seulement) : collez les clés, activez, enregistrez, puis **Tester** la connexion. Le mode (TEST/RÉEL) est déduit de la clé et affiché en évidence. Les clés sont chiffrées (AES-256-GCM, `APP_ENCRYPTION_KEY`) et jamais réaffichées.
5. En local, relayez les webhooks avec la CLI Stripe : `stripe listen --forward-to localhost:3001/api/stripe/webhook` (elle affiche un `whsec_…` à utiliser).

## Tester en mode test

Utilisez les cartes de test de Stripe, avec n'importe quelle date future et n'importe quel CVC :

- `4242 4242 4242 4242` : paiement réussi
- `4000 0000 0000 9995` : refus (fonds insuffisants)
- `4000 0025 0000 3155` : exige une authentification 3D Secure

Vérifiez ensuite : paiement « Stripe » dans la location, entrée d'audit `payment_add`, courriel au personnel, lien « Payé ».

## Liste de mise en production

- [ ] `APP_URL` = URL publique HTTPS; `APP_ENCRYPTION_KEY` défini.
- [ ] Compte Stripe activé (identité, compte bancaire, profil public).
- [ ] Clé secrète **live** (`sk_live_…`) enregistrée; l'indicateur affiche « MODE RÉEL ».
- [ ] Nouveau point de terminaison webhook **en mode live** (le secret `whsec_…` diffère du mode test) avec les trois événements; secret enregistré.
- [ ] « Tester » la connexion réussit; un petit paiement réel de bout en bout est vérifié puis remboursé dans Stripe.
- [ ] Courriels fonctionnels (Mailjet ou SMTP) et destinataires de notification définis dans les réglages.
- [ ] Taxes TPS/TVQ et tarification publiées (le montant du lien vient du total calculé de la location).
- [ ] Les remboursements restent manuels dans Stripe.

## Envoyer un lien de paiement (dépôt ou facture complète)

Dans la fiche d'une location (panneau Paiements, bloc « Envoyer un lien de paiement »), le personnel (permission `rentals.edit`) confirme le courriel de destination (prérempli avec celui du client, modifiable) puis choisit :

- **Dépôt** : montant du dépôt encore dû (désactivé si déjà payé).
- **Facture complète** : solde restant = total moins les paiements déjà reçus (désactivé si 0 $).

Le lien Stripe Checkout (métadonnées `rental_id`, `kind`, `payment_type` = `deposit` ou `full`; URLs de retour basées sur `APP_URL`) est envoyé par courriel (Mailjet) et affiché avec un bouton « Copier le lien » (utile si Mailjet n'est pas configuré). Le paiement est enregistré par le webhook existant. Sans clés Stripe, les boutons sont désactivés avec le message « Stripe n'est pas encore configuré — Paramètres > Intégrations ». Journal d'audit : `payment_link_send`.

**À faire côté Stripe** (rien de plus que pour les liens existants) : dans Développeurs > Webhooks, point d'accès `https://<APP_URL>/api/stripe/webhook` avec les événements `checkout.session.completed`, `checkout.session.expired` et `payment_intent.succeeded`; copier le secret `whsec_…` dans Paramètres > Intégrations avec la clé secrète.
