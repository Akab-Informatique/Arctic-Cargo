import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  nav: { apiAdmin: "API et intégrations" },
  inv: { roles: { modules: { api: "API et intégrations" } } },
  apiAdmin: {
    title: "API et intégrations", subtitle: "Clés d'accès, services externes et journal des appels.",
    tabs: { keys: "Clés API", integrations: "Intégrations", log: "Journal des appels", claude: "Connexions Claude" },
    keys: {
      new: "Nouvelle clé", empty: "Aucune clé API.", name: "Nom", owner: "Propriétaire", scopes: "Portées", created: "Créée", lastUsed: "Dernier usage",
      expires: "Expire", status: "Statut", never: "Jamais", allScopes: "Toutes les permissions du propriétaire", revoke: "Révoquer",
      revokeTitle: "Révoquer la clé « {{name}} » ?", revokeText: "Les applications qui l'utilisent perdront l'accès immédiatement. Cette action est irréversible.",
      revoked: "Clé révoquée", createTitle: "Nouvelle clé API", createDesc: "La clé agit avec les permissions de son propriétaire, limitées aux portées choisies.",
      ownerHelp: "La clé ne peut jamais faire plus que ce propriétaire.", chooseOwner: "Choisir un utilisateur", scopesHelp: "Sans portée cochée, la clé reçoit toutes les permissions du propriétaire (sauf l'administration de l'API).",
      expiryHelp: "Facultatif. La clé cesse de fonctionner à la fin de cette journée.", expiryInvalid: "La date doit être dans le futur.", nameRequired: "Nom requis.", ownerRequired: "Propriétaire requis.",
      secretTitle: "Votre clé API", secretWarn: "Copiez cette clé maintenant : elle ne sera plus jamais affichée.", copy: "Copier", copied: "Copiée", done: "J'ai copié la clé",
      view: "Lecture", edit: "Écriture", last4: "se termine par {{last4}}",
      state: { active: "Active", revoked: "Révoquée", expired: "Expirée" },
    },
    int: {
      mailStatus: "Courriel", activeProvider: "Fournisseur actif", providers: { mailjet: "Mailjet", smtp: "SMTP", log: "Journal seulement" },
      providerHelp: { mailjet: "Les courriels sont envoyés par l'API Mailjet.", smtp: "Les courriels sont envoyés par le serveur SMTP défini dans l'environnement.", log: "Aucun fournisseur actif : les courriels sont seulement inscrits dans le journal." },
      mailjet: "Mailjet", mailjetDesc: "Envoi des courriels (notifications, confirmations aux clients) par l'API Mailjet.",
      enabled: "Activée", apiKey: "Clé API", secretKey: "Clé secrète", senderEmail: "Courriel de l'expéditeur", senderName: "Nom de l'expéditeur", replyTo: "Adresse de réponse",
      secretHelp: "Secret chiffré, jamais affiché. Laissez vide pour le conserver.", replace: "Remplacer", cancelReplace: "Annuler", notSet: "Non défini",
      test: "Tester", testing: "Envoi…", testOk: "Courriel de test envoyé à {{to}}", testFail: "Échec du test : {{error}}", saved: "Intégration enregistrée",
      statusLabel: "État", s: { ok: "Fonctionne", failed: "Test échoué", untested: "Non testée", off: "Désactivée" }, lastTest: "Dernier test", noTest: "Jamais testée",
      emailInvalid: "Courriel invalide.", incomplete: "Clés et courriel de l'expéditeur requis pour activer.",
    },
    log: {
      key: "Clé", allKeys: "Toutes les clés", status: "Statut", allStatus: "Tous", path: "Chemin", pathPlaceholder: "/customers", when: "Date", method: "Méthode",
      code: "Code", ms: "Durée", ip: "IP", empty: "Aucun appel.", count: "{{count}} appel(s)", prev: "Précédent", next: "Suivant", deletedKey: "(clé supprimée)",
    },
    claude: { title: "Connexions Claude", soon: "Bientôt disponible", text: "Le connecteur MCP permettant à Claude d'accéder à la flotte arrivera à la prochaine étape." },
  },
});

addTranslations("en", "translation", {
  nav: { apiAdmin: "API & integrations" },
  inv: { roles: { modules: { api: "API & integrations" } } },
  apiAdmin: {
    title: "API & integrations", subtitle: "Access keys, external services and the call log.",
    tabs: { keys: "API keys", integrations: "Integrations", log: "Call log", claude: "Claude connections" },
    keys: {
      new: "New key", empty: "No API keys.", name: "Name", owner: "Owner", scopes: "Scopes", created: "Created", lastUsed: "Last used",
      expires: "Expires", status: "Status", never: "Never", allScopes: "All of the owner's permissions", revoke: "Revoke",
      revokeTitle: "Revoke the key \"{{name}}\"?", revokeText: "Applications using it will lose access immediately. This cannot be undone.",
      revoked: "Key revoked", createTitle: "New API key", createDesc: "The key acts with its owner's permissions, limited to the chosen scopes.",
      ownerHelp: "The key can never do more than this owner.", chooseOwner: "Choose a user", scopesHelp: "With no scope ticked, the key gets all of the owner's permissions (except API administration).",
      expiryHelp: "Optional. The key stops working at the end of that day.", expiryInvalid: "The date must be in the future.", nameRequired: "Name required.", ownerRequired: "Owner required.",
      secretTitle: "Your API key", secretWarn: "Copy this key now: it will never be shown again.", copy: "Copy", copied: "Copied", done: "I copied the key",
      view: "Read", edit: "Write", last4: "ends with {{last4}}",
      state: { active: "Active", revoked: "Revoked", expired: "Expired" },
    },
    int: {
      mailStatus: "Email", activeProvider: "Active provider", providers: { mailjet: "Mailjet", smtp: "SMTP", log: "Log only" },
      providerHelp: { mailjet: "Emails are sent through the Mailjet API.", smtp: "Emails are sent through the SMTP server set in the environment.", log: "No active provider: emails are only recorded in the log." },
      mailjet: "Mailjet", mailjetDesc: "Sends emails (notifications, customer confirmations) through the Mailjet API.",
      enabled: "Enabled", apiKey: "API key", secretKey: "Secret key", senderEmail: "Sender email", senderName: "Sender name", replyTo: "Reply-to address",
      secretHelp: "Encrypted secret, never displayed. Leave empty to keep it.", replace: "Replace", cancelReplace: "Cancel", notSet: "Not set",
      test: "Test", testing: "Sending…", testOk: "Test email sent to {{to}}", testFail: "Test failed: {{error}}", saved: "Integration saved",
      statusLabel: "Status", s: { ok: "Working", failed: "Test failed", untested: "Not tested", off: "Disabled" }, lastTest: "Last test", noTest: "Never tested",
      emailInvalid: "Invalid email.", incomplete: "Keys and sender email are required to enable.",
    },
    log: {
      key: "Key", allKeys: "All keys", status: "Status", allStatus: "All", path: "Path", pathPlaceholder: "/customers", when: "Date", method: "Method",
      code: "Code", ms: "Time", ip: "IP", empty: "No calls.", count: "{{count}} call(s)", prev: "Previous", next: "Next", deletedKey: "(deleted key)",
    },
    claude: { title: "Claude connections", soon: "Coming soon", text: "The MCP connector that lets Claude access the fleet arrives in the next step." },
  },
});
