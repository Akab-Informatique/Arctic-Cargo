import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  claude: {
    state: { active: "Active", revoked: "Révoquée", expired: "Expirée" },
    cols: { user: "Utilisateur", client: "Client", created: "Créée", lastUsed: "Dernier usage", expires: "Expire", status: "Statut" },
    never: "Jamais", revoke: "Révoquer", revoked: "Connexion révoquée",
    revokeTitle: "Révoquer la connexion « {{name}} » ?", revokeText: "Claude perdra immédiatement l'accès au portail avec cette connexion. Cette action est irréversible.",
    copy: "Copier", copied: "Copié",
    mine: {
      menu: "Mes connexions Claude", title: "Mes connexions Claude", subtitle: "Les applications Claude autorisées à agir en votre nom sur le portail.",
      empty: "Aucune connexion Claude.", guide: "Pour connecter Claude, suivez le guide : docs/connecter-claude.md (ou la section « Connexions Claude » de l'administration de l'API, pour les administrateurs).",
    },
    consent: {
      title: "Autoriser Claude", loading: "Vérification de la demande…",
      text: "Claude ({{client}}) veut accéder au portail Arctic Cargo en votre nom — lecture des disponibilités, locations, livraisons, soumissions.",
      note: "Claude agit avec vos permissions, ni plus ni moins. Vous pouvez révoquer cet accès à tout moment dans « Mes connexions Claude ».",
      redirect: "Après votre choix, vous serez redirigé vers :",
      redirectWarn: "N'autorisez que si vous reconnaissez cette adresse.",
      allow: "Autoriser", deny: "Refuser", invalid: "Demande d'autorisation invalide ou expirée.", back: "Retour au portail",
    },
    tab: {
      urlTitle: "Adresse du connecteur", urlHelp: "Adresse à fournir à Claude pour se connecter au portail.",
      grantsTitle: "Connexions actives", grantsEmpty: "Aucune connexion active.",
      guideTitle: "Guide de connexion", webTitle: "claude.ai",
      web: [
        "Dans claude.ai, ouvrez Paramètres, puis Connecteurs.", "Cliquez sur « Ajouter un connecteur personnalisé ».",
        "Collez l'adresse du connecteur ci-dessus.", "Connectez-vous avec votre compte du portail.", "Cliquez sur « Autoriser ».",
      ],
      desktopTitle: "Claude Desktop", desktop: "Le connecteur ajouté dans claude.ai est synchronisé avec votre compte : il apparaît automatiquement dans Claude Desktop.",
      codeTitle: "Claude Code", codeOauth: "Ajoutez le serveur, puis lancez /mcp dans Claude Code et choisissez arctic-cargo pour vous authentifier (OAuth) :",
      codeKey: "Ou avec une clé API (onglet Clés API) :",
      httpsNote: "Le portail doit être accessible en HTTPS public pour claude.ai : une adresse localhost ne fonctionne pas avec claude.ai, mais fonctionne avec Claude Code en local.",
      examplesTitle: "Exemples de questions",
      examples: ["Est-ce qu'on a une 8x20 libre du 12 au 20 juillet ?", "Quelles livraisons demain ?", "Combien pour 3 semaines livré à J7Z 1A1 ?"],
    },
  },
});

addTranslations("en", "translation", {
  claude: {
    state: { active: "Active", revoked: "Revoked", expired: "Expired" },
    cols: { user: "User", client: "Client", created: "Created", lastUsed: "Last used", expires: "Expires", status: "Status" },
    never: "Never", revoke: "Revoke", revoked: "Connection revoked",
    revokeTitle: "Revoke the connection \"{{name}}\"?", revokeText: "Claude will immediately lose access to the portal through this connection. This cannot be undone.",
    copy: "Copy", copied: "Copied",
    mine: {
      menu: "My Claude connections", title: "My Claude connections", subtitle: "Claude apps allowed to act on your behalf in the portal.",
      empty: "No Claude connections.", guide: "To connect Claude, follow the guide: docs/connecter-claude.md (or the \"Claude connections\" section of API administration, for administrators).",
    },
    consent: {
      title: "Authorize Claude", loading: "Checking the request…",
      text: "Claude ({{client}}) wants to access the Arctic Cargo portal on your behalf — reading availability, rentals, deliveries and quotes.",
      note: "Claude acts with your permissions, no more and no less. You can revoke this access at any time in \"My Claude connections\".",
      redirect: "After your choice you will be redirected to:",
      redirectWarn: "Only allow if you recognise this address.",
      allow: "Authorize", deny: "Deny", invalid: "Invalid or expired authorization request.", back: "Back to the portal",
    },
    tab: {
      urlTitle: "Connector URL", urlHelp: "Address to give Claude so it can connect to the portal.",
      grantsTitle: "Active connections", grantsEmpty: "No active connections.",
      guideTitle: "Connection guide", webTitle: "claude.ai",
      web: [
        "In claude.ai, open Settings, then Connectors.", "Click \"Add custom connector\".",
        "Paste the connector URL above.", "Sign in with your portal account.", "Click \"Authorize\".",
      ],
      desktopTitle: "Claude Desktop", desktop: "The connector added in claude.ai is synced with your account: it shows up automatically in Claude Desktop.",
      codeTitle: "Claude Code", codeOauth: "Add the server, then run /mcp in Claude Code and pick arctic-cargo to authenticate (OAuth):",
      codeKey: "Or with an API key (API keys tab):",
      httpsNote: "The portal must be reachable over public HTTPS for claude.ai: a localhost address does not work with claude.ai, but works with Claude Code locally.",
      examplesTitle: "Example questions",
      examples: ["Do we have a free 8x20 from July 12 to 20?", "Which deliveries tomorrow?", "How much for 3 weeks delivered to J7Z 1A1?"],
    },
  },
});
