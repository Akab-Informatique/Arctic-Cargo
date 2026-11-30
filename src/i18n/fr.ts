const fr = {
  common: {
    save: "Enregistrer", cancel: "Annuler", delete: "Supprimer", edit: "Modifier", create: "Créer",
    add: "Ajouter", close: "Fermer", confirm: "Confirmer", back: "Retour", search: "Rechercher",
    loading: "Chargement…", yes: "Oui", no: "Non", actions: "Actions", none: "Aucun", all: "Tous",
    saved: "Enregistré", deleted: "Supprimé", error: "Une erreur est survenue", retry: "Réessayer",
    code: "Code", password: "Mot de passe", email: "Courriel", name: "Nom", continue: "Continuer",
  },
  nav: {
    dashboard: "Tableau de bord", inventory: "Inventaire", models: "Modèles", maintenance: "Entretien",
    calendar: "Calendrier", agenda: "Livraisons & récupérations", customers: "Clients",
    settingsGroup: "Paramètres", users: "Utilisateurs & rôles", settings: "Paramètres", audit: "Journal d'audit",
    openMenu: "Ouvrir le menu",
  },
  header: {
    myAccount: "Mon compte", logout: "Déconnexion", language: "Langue",
  },
  login: {
    title: "Connexion", subtitle: "Gestion de flotte de remorques réfrigérées",
    email: "Courriel", password: "Mot de passe", submit: "Se connecter",
    totpTitle: "Vérification en deux étapes", totpHelp: "Entrez le code à 6 chiffres de votre application d'authentification.",
    totpSubmit: "Vérifier", totpBack: "Retour",
    failed: "Connexion impossible.",
  },
  auth: {
    changePasswordTitle: "Changer le mot de passe",
    changePasswordForced: "Vous devez choisir un nouveau mot de passe avant de continuer.",
    currentPassword: "Mot de passe actuel", newPassword: "Nouveau mot de passe", confirmPassword: "Confirmer le mot de passe",
    passwordMin: "Au moins {{min}} caractères.", passwordMismatch: "Les mots de passe ne correspondent pas.",
    passwordChanged: "Mot de passe modifié",
    totpSetupTitle: "Activer l'authentification à deux facteurs",
    totpSetupForced: "Votre rôle exige l'authentification à deux facteurs. Configurez-la pour continuer.",
    totpScan: "Scannez ce code QR avec votre application d'authentification, puis entrez le code généré.",
    totpSecret: "Clé manuelle", totpEnable: "Activer", totpEnabled: "Authentification à deux facteurs activée",
    totpDisable: "Désactiver", totpDisabled: "Authentification à deux facteurs désactivée",
    totpStart: "Configurer", totpDisableHelp: "Confirmez avec votre mot de passe pour désactiver.",
    totpRequiredByRole: "Exigée par votre rôle: ne peut pas être désactivée.",
  },
  account: {
    title: "Mon compte", profile: "Profil", role: "Rôle", lastLogin: "Dernière connexion",
    security: "Sécurité", twoFactor: "Authentification à deux facteurs", twoFactorOn: "Activée", twoFactorOff: "Désactivée",
  },
  errors: {
    denied: "Accès refusé", deniedHelp: "Vous n'avez pas la permission d'accéder à cette page.",
    notFound: "Page introuvable", network: "Impossible de joindre le serveur.",
    unauthorized: "Session expirée, veuillez vous reconnecter.",
    forbidden: "Action non permise.", rateLimited: "Trop de tentatives. Réessayez plus tard.",
    conflict: "Conflit détecté.", home: "Retour à l'accueil",
  },
  pages: {
    dashboard: "Tableau de bord", inventory: "Inventaire", inventoryNew: "Nouvelle remorque", inventoryDetail: "Remorque",
    inventoryEdit: "Modifier la remorque", models: "Modèles", modelsNew: "Nouveau modèle", modelsDetail: "Modèle",
    maintenance: "Entretien", customers: "Clients", customersNew: "Nouveau client", customersDetail: "Client",
    adminUsers: "Utilisateurs & rôles", adminSettings: "Paramètres", adminAudit: "Journal d'audit",
    calendar: "Calendrier", agenda: "Livraisons & récupérations", rentalsNew: "Nouvelle location",
    rentalsDetail: "Location", rentalsEdit: "Modifier la location",
  },
};

export default fr;
export type Messages = typeof fr;
