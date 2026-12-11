import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  m365: {
    title: "Microsoft 365 (calendrier)",
    desc: "À la confirmation d'une location, une livraison et une récupération sont ajoutées au calendrier de la boîte ci-dessous (Microsoft Graph), puis mises à jour si les dates ou l'adresse changent, et supprimées si la location est annulée. Voir docs/microsoft365.md pour créer l'application dans Entra ID (permission Calendars.ReadWrite, application).",
    tenantId: "Tenant ID (ID de l'annuaire)", clientId: "Client ID (ID de l'application)", clientSecret: "Client secret (valeur du secret)",
    test: "Tester la connexion", mailbox: "Boîte calendrier cible", mailboxHelp: "Vide : info@arctic-cargo.com.",
    testOk: "Microsoft 365 : connexion et accès au calendrier valides", invalid: "Tenant ID et Client ID requis.", mailboxInvalid: "Adresse courriel invalide.",
  },
  company: { calTitle: "Invitations calendrier (.ics)", calLabel: "Courriel de repli des invitations", calHelp: "Utilisé seulement si Microsoft 365 n'est pas configuré : une invitation .ics de livraison et une de récupération y sont envoyées à la confirmation d'une location. Vide (par défaut) : aucune invitation n'est envoyée ; saisir une adresse pour activer ce repli." },
});
addTranslations("en", "translation", {
  m365: {
    title: "Microsoft 365 (calendar)",
    desc: "When a rental is confirmed, a delivery and a pickup event are added to the calendar of the mailbox below (Microsoft Graph), updated if the dates or address change, and deleted if the rental is cancelled. See docs/microsoft365.md to create the app in Entra ID (Calendars.ReadWrite application permission).",
    tenantId: "Tenant ID (directory ID)", clientId: "Client ID (application ID)", clientSecret: "Client secret (secret value)",
    test: "Test connection", mailbox: "Target calendar mailbox", mailboxHelp: "Empty: info@arctic-cargo.com.",
    testOk: "Microsoft 365: connection and calendar access are valid", invalid: "Tenant ID and Client ID are required.", mailboxInvalid: "Invalid email address.",
  },
  company: { calTitle: "Calendar invitations (.ics)", calLabel: "Fallback invitation email", calHelp: "Used only when Microsoft 365 is not configured: one .ics invitation for the delivery and one for the pickup are sent here when a rental is confirmed. Empty (default): no invitation is sent; enter an address to turn this fallback on." },
});
