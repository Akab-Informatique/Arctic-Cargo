# Connecter Claude au portail Arctic Cargo

Le portail expose un serveur MCP distant à l'adresse `<APP_URL>/mcp`, protégé par OAuth. Une fois connecté, Claude (claude.ai, Claude Desktop, Claude Code) peut répondre à des questions sur la flotte, les locations et les livraisons, avec vos permissions.

## claude.ai

1. Ouvrez claude.ai, puis Paramètres, puis Connecteurs.
2. Cliquez sur « Ajouter un connecteur personnalisé ».
3. Collez `<APP_URL>/mcp`.
4. Connectez-vous avec votre compte du portail.
5. Cliquez sur « Autoriser ».

## Claude Desktop

Le connecteur ajouté dans claude.ai est synchronisé avec votre compte et apparaît automatiquement dans Claude Desktop.

## Claude Code

Avec OAuth :

```
claude mcp add --transport http arctic-cargo <APP_URL>/mcp
```

Puis lancez `/mcp` dans Claude Code et choisissez `arctic-cargo` pour vous authentifier.

Avec une clé API (créée dans /admin/api, onglet Clés API) :

```
claude mcp add --transport http arctic-cargo <APP_URL>/mcp --header "Authorization: Bearer ac_live_..."
```

Important : pour claude.ai, le portail doit être accessible en HTTPS public. Une adresse `localhost` ne fonctionne pas avec claude.ai, mais fonctionne avec Claude Code en local.

## Exemples de questions

- Est-ce qu'on a une 8x20 libre du 12 au 20 juillet ?
- Quelles livraisons demain ?
- Combien pour 3 semaines livré à J7Z 1A1 ?

## Outils disponibles

| Outil | Rôle | Permission requise |
| --- | --- | --- |
| `verifier_disponibilite` | Vérifier la disponibilité d'une remorque sur une période | `calendar.view` |
| `prochaine_disponibilite` | Trouver la prochaine période libre | `calendar.view` |
| `etat_flotte` | État de la flotte | `trailers.view` |
| `locations` | Consulter les locations | `rentals.view` |
| `agenda_livraisons` | Agenda des livraisons et retours | `agenda.view` |
| `calculer_soumission` | Calculer un prix de soumission | `pricing.view` |
| `demandes_reservation` | Consulter les demandes de réservation | `booking_requests.view` |

## Permissions

Claude agit exactement avec les permissions de l'employé qui a autorisé la connexion, ni plus ni moins. Si l'employé n'a pas la permission requise par un outil, l'outil est refusé.

## Révocation

Chaque employé peut révoquer ses connexions dans « Mes connexions Claude » (menu du compte, `/mes-connexions-claude`). Les administrateurs peuvent révoquer toutes les connexions dans `/admin/api`, onglet « Connexions Claude ». La révocation est immédiate.

## Sécurité

- Le jeton d'accès dure 1 heure, le jeton de renouvellement 30 jours.
- Les connexions sont révocables à tout moment, depuis « Mes connexions Claude » ou `/admin/api`.
- Une clé API (Claude Code) agit avec les permissions de son propriétaire et se révoque dans `/admin/api`.
- Chaque autorisation passe par un écran de consentement qui indique le client et le domaine de redirection.
