import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  inv: {
    tarifs: {
      title: "Tarifs", saved: "Tarifs enregistrés", invalid: "Valeur invalide : {{field}}.",
      weeklyMin: "Location minimale (7 jours, $)", extraDay: "Jour supplémentaire ($)", month: "Forfait mensuel ($)", extraMonth: "Mois supplémentaire ($)",
      cleaning: "Nettoyage ($)", insurancePct: "Assurance (% de la location)", depositPct: "Dépôt non remboursable (%)",
      balanceHours: "Solde dû (heures avant le début)", taxesEnabled: "Appliquer les taxes", tps: "TPS (%)", tvq: "TVQ (%)",
      notifications: "Notifications", notifyEmails: "Courriels à aviser lors d'une nouvelle location", notifyHelp: "Séparez les adresses par des virgules.",
      emailsInvalid: "Une ou plusieurs adresses courriel sont invalides.",
    },
    zones: {
      title: "Zones de livraison", new: "Nouvelle zone", edit: "Modifier la zone", name: "Nom", depot: "Dépôt", fee: "Frais ($)", travel: "Trajet (min)",
      active: "Active", inactive: "Inactive", empty: "Aucune zone de livraison.", depotOther: "Autre…", depotCustom: "Dépôt (texte libre)",
      deleteTitle: "Supprimer la zone", deleteText: "Supprimer la zone « {{name}} » ?", inUse: "Cette zone est utilisée par des locations. Désactivez-la plutôt.",
      saved: "Zone enregistrée", numberInvalid: "Nombre invalide.", yes: "Oui", no: "Non",
    },
    depots: { "saint-jerome": "Saint-Jérôme", lanoraie: "Lanoraie", none: "Aucun" },
    pricing: {
      group: "Tarifs spécifiques (optionnel)", hint: "Laissez vide pour utiliser le tarif global.",
      weeklyMin: "Location minimale ($)", extraDay: "Jour supplémentaire ($)", month: "Forfait mensuel ($)", extraMonth: "Mois supplémentaire ($)", cleaning: "Nettoyage ($)",
    },
    trailerDepot: { label: "Dépôt" },
    insurance: {
      title: "Preuve d'assurance", valid: "Valide", expired: "Expirée", none: "Aucune preuve", expiresAt: "Expire le", file: "Fichier",
      upload: "Téléverser", replace: "Remplacer", view: "Voir le fichier", remove: "Retirer", uploaded: "Preuve téléversée", removed: "Preuve retirée",
      removeTitle: "Retirer la preuve d'assurance ?", removeText: "Le fichier sera supprimé du dossier du client.", pickFile: "Choisissez un fichier.",
    },
    history: {
      title: "Historique", count: "Locations", revenue: "Revenu", outstanding: "Solde à recevoir", paid: "Encaissé", cancelled: "Annulées",
      trailer: "Remorque", period: "Période", total: "Total", balance: "Solde", payment: "Paiement", empty: "Aucune location.",
      payStatus: { unpaid: "Non payée", deposit_paid: "Dépôt payé", paid: "Payée", overdue: "En retard" },
    },
  },
});

addTranslations("en", "translation", {
  inv: {
    tarifs: {
      title: "Pricing", saved: "Pricing saved", invalid: "Invalid value: {{field}}.",
      weeklyMin: "Minimum rental (7 days, $)", extraDay: "Extra day ($)", month: "Monthly rate ($)", extraMonth: "Extra month ($)",
      cleaning: "Cleaning ($)", insurancePct: "Insurance (% of rental)", depositPct: "Non-refundable deposit (%)",
      balanceHours: "Balance due (hours before start)", taxesEnabled: "Apply taxes", tps: "GST (%)", tvq: "QST (%)",
      notifications: "Notifications", notifyEmails: "Emails to notify on a new rental", notifyHelp: "Separate addresses with commas.",
      emailsInvalid: "One or more email addresses are invalid.",
    },
    zones: {
      title: "Delivery zones", new: "New zone", edit: "Edit zone", name: "Name", depot: "Depot", fee: "Fee ($)", travel: "Travel (min)",
      active: "Active", inactive: "Inactive", empty: "No delivery zones.", depotOther: "Other…", depotCustom: "Depot (free text)",
      deleteTitle: "Delete zone", deleteText: "Delete the zone “{{name}}”?", inUse: "This zone is used by rentals. Deactivate it instead.",
      saved: "Zone saved", numberInvalid: "Invalid number.", yes: "Yes", no: "No",
    },
    depots: { "saint-jerome": "Saint-Jérôme", lanoraie: "Lanoraie", none: "None" },
    pricing: {
      group: "Specific pricing (optional)", hint: "Leave empty to use the global rate.",
      weeklyMin: "Minimum rental ($)", extraDay: "Extra day ($)", month: "Monthly rate ($)", extraMonth: "Extra month ($)", cleaning: "Cleaning ($)",
    },
    trailerDepot: { label: "Depot" },
    insurance: {
      title: "Proof of insurance", valid: "Valid", expired: "Expired", none: "No proof", expiresAt: "Expires on", file: "File",
      upload: "Upload", replace: "Replace", view: "View file", remove: "Remove", uploaded: "Proof uploaded", removed: "Proof removed",
      removeTitle: "Remove the proof of insurance?", removeText: "The file will be removed from the customer record.", pickFile: "Choose a file.",
    },
    history: {
      title: "History", count: "Rentals", revenue: "Revenue", outstanding: "Outstanding balance", paid: "Collected", cancelled: "Cancelled",
      trailer: "Trailer", period: "Period", total: "Total", balance: "Balance", payment: "Payment", empty: "No rentals.",
      payStatus: { unpaid: "Unpaid", deposit_paid: "Deposit paid", paid: "Paid", overdue: "Overdue" },
    },
  },
});
