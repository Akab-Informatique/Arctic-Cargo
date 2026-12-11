# Microsoft 365 : événements de livraison et de récupération

À la confirmation d'une location (statut « Confirmée »), le portail ajoute deux événements au calendrier de la boîte `info@arctic-cargo.com` (ou celle réglée dans la carte) par Microsoft Graph :

- **Livraison — [Remorque ou Boîte] [Unité] — [Client]**
- **Récupération — [Remorque ou Boîte] [Unité] — [Client]**

Lieu = adresse complète. Description = client, téléphone, options (rallonges avec quantité, cadenas, génératrice) et lien vers la location. Fuseau `Eastern Standard Time` (heure de Montréal, heure d'été incluse). Durée : 1 heure à l'heure de livraison (`deliveryAt`, sinon le début de la location) et de récupération (`pickupAt`, sinon la fin).

- Dates, adresse, unité ou options modifiées : l'événement est mis à jour (PATCH), une seule fois par changement.
- Location annulée : les deux événements sont supprimés (DELETE). Un événement supprimé à la main dans Outlook est recréé au prochain changement.
- Les appels sont faits en arrière-plan, jamais pendant la requête de l'utilisateur. En cas d'erreur temporaire (réseau, 429, 5xx), 3 nouvelles tentatives (5 s, 30 s, 2 min) ; ensuite l'état « échec » et le message d'erreur (sans secret) restent dans la table `rental_calendar_events` et un nouvel essai a lieu au prochain changement de la location.
- Les identifiants d'événements Graph sont stockés par location et par type (`rental_calendar_events`). La création utilise un `transactionId`, donc un nouvel essai ne crée pas de doublon.
- Si Microsoft 365 n'est **pas** configuré, aucun appel Graph n'est fait. Repli simple : une invitation `.ics` (`METHOD:REQUEST`, même UID, `SEQUENCE` + 1 à chaque changement, `METHOD:CANCEL` à l'annulation) est envoyée par courriel à l'adresse de Paramètres > Coordonnées de l'entreprise > « Invitations calendrier » (vide par défaut : aucun envoi tant qu'une adresse n'est pas saisie volontairement).

## 1. Créer l'application dans Entra ID (Azure)

Un administrateur général (ou administrateur d'applications) du locataire Microsoft 365 d'Arctic Cargo fait ceci.

1. Ouvrir <https://entra.microsoft.com> > **Identité** > **Applications** > **Inscriptions d'applications** > **Nouvelle inscription**.
2. Nom : `Arctic Cargo Portail`. Types de comptes : **Comptes dans cet annuaire d'organisation uniquement** (un seul locataire). URI de redirection : aucun. **Inscrire**.
3. Sur la page « Vue d'ensemble », copier :
   - **ID de l'application (client)** = *Client ID* ;
   - **ID de l'annuaire (locataire)** = *Tenant ID*.
4. **Certificats et secrets** > **Nouveau secret client** > description `Portail`, expiration 24 mois > **Ajouter**. Copier tout de suite la colonne **Valeur** (et non « ID du secret »). Elle ne s'affiche qu'une fois. Noter la date d'expiration : le calendrier s'arrêtera ce jour-là si le secret n'est pas renouvelé.
5. **Autorisations de l'API** > **Ajouter une autorisation** > **Microsoft Graph** > **Autorisations de l'application** (pas « déléguées ») > cocher **Calendars.ReadWrite** > **Ajouter**.
6. Cliquer **Accorder le consentement administrateur pour [organisation]** et confirmer. La colonne « État » doit afficher une coche verte.

## 2. Restreindre l'accès à la seule boîte info@ (recommandé)

Sans restriction, `Calendars.ReadWrite` en mode application donne accès aux calendriers de **toute** l'organisation. Limitez-le à `info@arctic-cargo.com`.

Option A, RBAC for Applications d'Exchange Online (recommandé par Microsoft) :

```powershell
Connect-ExchangeOnline
New-ServicePrincipal -AppId <ClientId> -ObjectId <ObjectId de l'application d'entreprise> -DisplayName "Arctic Cargo Portail"
New-ManagementScope -Name "ArcticCargoInfo" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'info@arctic-cargo.com'"
New-ManagementRoleAssignment -App <ClientId> -Role "Application Calendars.ReadWrite" -CustomResourceScope "ArcticCargoInfo"
Test-ServicePrincipalAuthorization -Identity <ClientId> -Resource info@arctic-cargo.com
```

Avec cette option, les droits viennent de l'attribution Exchange ; les permissions Graph larges des étapes 1.5 et 1.6 s'additionnent si elles sont accordées. Pour que seule la boîte info@ soit accessible, ne donnez pas le consentement administrateur large (ou retirez-le) et validez avec `Test-ServicePrincipalAuthorization`. Se fier à la documentation Microsoft « Role Based Access Control for Applications in Exchange Online », qui fait foi.

Option B, Application Access Policy (méthode classique, encore acceptée) :

```powershell
Connect-ExchangeOnline
New-DistributionGroup -Name "ArcticCargoCalendrier" -Type Security -Members info@arctic-cargo.com   # groupe de sécurité à extension messagerie
New-ApplicationAccessPolicy -AppId <ClientId> -PolicyScopeGroupId ArcticCargoCalendrier@<domaine> -AccessRight RestrictAccess -Description "Portail Arctic Cargo : info@ seulement"
Test-ApplicationAccessPolicy -Identity info@arctic-cargo.com -AppId <ClientId>   # AccessCheckResult : Granted
Test-ApplicationAccessPolicy -Identity quelquun-d-autre@arctic-cargo.com -AppId <ClientId>   # Denied
```

La politique peut prendre jusqu'à 30 minutes à s'appliquer.

## 3. Entrer les clés dans le portail

1. Portail > **API et intégrations** > onglet **Intégrations** > carte **Microsoft 365 (calendrier)**.
2. Remplir **Tenant ID**, **Client ID**, **Client secret** (la valeur de l'étape 1.4 ; elle est chiffrée en base et n'est plus jamais réaffichée, seulement masquée) et **Boîte calendrier cible** (`info@arctic-cargo.com`).
3. Activer l'interrupteur, **Enregistrer**, puis **Tester la connexion**. Le test demande un jeton (flux *client credentials*, `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token`, scope `https://graph.microsoft.com/.default`) et lit le calendrier de la boîte. « Valide » = tout est bon.
4. Erreurs courantes du test : `AADSTS7000215` (mauvaise valeur de secret : recopier la *Valeur*, pas l'ID), `AADSTS700016` (Client ID inconnu dans ce locataire), `403 ErrorAccessDenied` (consentement admin manquant, ou restriction Exchange qui exclut la boîte), `404 MailboxNotFound` (adresse de la boîte incorrecte).

## 4. Vérifier de bout en bout

1. Créer une location de test, la confirmer (contrat signé + dépôt payé, ou « Confirmer » dans le portail).
2. Dans Outlook ou Outlook sur le Web, ouvrir le calendrier de `info@arctic-cargo.com` : deux rendez-vous apparaissent (livraison et récupération), avec titre, lieu, téléphone, options et lien.
3. Changer l'adresse de livraison de la location : les deux événements sont mis à jour. Annuler la location : ils disparaissent.
4. En cas de doute, la table `rental_calendar_events` (état, tentatives, dernière erreur) et les journaux du serveur (`[calendrier]`) donnent la cause. Aucun secret n'y est écrit.

## Renouvellement du secret

Avant l'expiration (étape 1.4) : créer un nouveau secret dans Entra ID, le coller dans la carte (« Remplacer ») et tester. L'ancien peut ensuite être supprimé.
