import { addTranslations } from "@/i18n";
import "./i18n.pricing";
import "./i18n.availability";

addTranslations("fr", "translation", {
  cal: {
    today: "Aujourd'hui", prev: "Précédent", next: "Suivant", week: "Semaine", twoWeeks: "2 semaines", month: "Mois",
    trailer: "Remorque", allModels: "Tous les modèles", allStatuses: "Tous les statuts", searchTrailer: "Chercher une unité…",
    noModel: "Sans modèle", noTrailers: "Aucune remorque à afficher.", loadError: "Impossible de charger le calendrier.",
    legend: { rental: "Location", tentative: "Provisoire", confirmed: "Confirmée", maintenance: "Entretien", block: "Blocage", buffer: "Délai de préparation", delivery: "Livraison", pickup: "Récupération" },
    kind: { rental: "Location", maintenance: "Entretien", block: "Blocage" },
    trailerStatus: { available: "Disponible", rented: "Louée", maintenance: "En entretien", out_of_service: "Hors service" },
    dragHint: "Cliquez ou glissez sur une ligne pour créer une période.",
    avail: {
      title: "Disponibilité", start: "Début", end: "Fin", model: "Modèle (optionnel)", search: "Chercher", none: "Aucune remorque disponible pour cette période.",
      results: "{{count}} remorque(s) disponible(s)", startRental: "Démarrer une location", badge: "Disponible", clear: "Effacer", invalidRange: "La fin doit suivre le début.",
    },
    quick: {
      title: "Nouvelle période", type: "Type", rental: "Location", maintenance: "Entretien", block: "Blocage", start: "Début", end: "Fin",
      titleField: "Titre", notes: "Notes", goRental: "Continuer vers la location", create: "Créer la période", created: "Période créée",
      invalidRange: "La fin doit suivre le début.",
    },
    panel: {
      period: "Période", customer: "Client", status: "Statut", dates: "Dates", delivery: "Livraison", pickup: "Récupération", notes: "Notes",
      openRental: "Ouvrir la location", changeStatus: "Changer le statut", deleteTitle: "Supprimer cette période ?",
      deleteRentalTitle: "Supprimer cette location ?", deleteBody: "Cette action est irréversible.", deleted: "Supprimé", updated: "Mis à jour",
      editPeriod: "Modifier la période", savePeriod: "Enregistrer",
    },
    conflict: {
      title: "Conflit avec une autre période", intro: "Cette remorque est déjà occupée (délai de préparation inclus) :", force: "Forcer malgré le conflit",
      noForce: "Vous n'avez pas la permission de forcer un conflit.", cancel: "Annuler", liveTitle: "Conflit détecté", ok: "Aucun conflit pour ces dates.",
      checking: "Vérification…", withBuffer: "Le délai de préparation de {{hours}} h est inclus.",
    },
  },
  rental: {
    status: { tentative: "Provisoire", confirmed: "Confirmée", delivered: "Livrée", picked_up: "Récupérée", closed: "Fermée", cancelled: "Annulée" },
    action: { confirmed: "Confirmer", delivered: "Marquer livrée", picked_up: "Marquer récupérée", closed: "Fermer", cancelled: "Annuler la location" },
    statusUpdated: "Statut mis à jour", notFound: "Location introuvable.", loadError: "Impossible de charger la location.",
    form: {
      customer: "Client", searchCustomer: "Chercher un client…", newCustomer: "Nouveau client", noCustomer: "Aucun client trouvé.", change: "Changer",
      company: "Entreprise", contactName: "Contact", phone: "Téléphone", email: "Courriel", address: "Adresse", customerCreated: "Client créé",
      trailer: "Remorque", selectTrailer: "Choisir une remorque", unavailable: "conflit", period: "Période de location", start: "Début", end: "Fin",
      delivery: "Livraison", pickup: "Récupération", deliveryAt: "Date et heure", assignedTo: "Assignée à", sameAsDelivery: "Adresse de récupération : identique à la livraison (la remorque ne doit pas être déplacée).",
      status: "Statut", statusLocked: "Le statut se modifie depuis la fiche de la location.", priceNotes: "Notes de prix", notes: "Notes",
      saved: "Location enregistrée", requiredCustomer: "Choisissez un client.", requiredTrailer: "Choisissez une remorque.", requiredDates: "Indiquez les dates de début et de fin.",
      invalidRange: "La fin doit suivre le début.", locked: "Une location annulée ou fermée ne peut plus changer de client, de remorque ou de dates.",
    },
    detail: {
      timeline: "Progression", customer: "Client", trailer: "Remorque", rental: "Location", delivery: "Livraison", pickup: "Récupération",
      assigned: "Assignée à", unassigned: "Non assignée", noAddress: "Aucune adresse", priceNotes: "Notes de prix", notes: "Notes", deleteTitle: "Supprimer cette location ?",
      cancelTitle: "Annuler cette location ?", cancelBody: "La période sera retirée du calendrier.", back: "Retour au calendrier", map: "Carte", openTrailer: "Fiche de la remorque",
    },
  },
  agenda: {
    title: "Livraisons et récupérations", today: "Aujourd'hui", tomorrow: "Demain", thisWeek: "Cette semaine", custom: "Période", from: "Du", to: "Au",
    print: "Imprimer", empty: "Aucune livraison ni récupération pour cette période.", loadError: "Impossible de charger l'agenda.",
    delivery: "Livraison", pickup: "Récupération", markDelivered: "Marquer livrée", markPickedUp: "Marquer récupérée", editAssignee: "Modifier l'assignation",
    assignee: "Assignée à", unassigned: "Non assignée", noAddress: "Adresse non précisée", openMap: "Ouvrir dans Google Maps", saveAssignee: "Enregistrer",
    assigneeSaved: "Assignation mise à jour", count: "{{count}} événement(s)", done: "Fait", printedOn: "Imprimé le {{date}}",
  },
});

addTranslations("en", "translation", {
  cal: {
    today: "Today", prev: "Previous", next: "Next", week: "Week", twoWeeks: "2 weeks", month: "Month",
    trailer: "Trailer", allModels: "All models", allStatuses: "All statuses", searchTrailer: "Search a unit…",
    noModel: "No model", noTrailers: "No trailers to display.", loadError: "Unable to load the calendar.",
    legend: { rental: "Rental", tentative: "Tentative", confirmed: "Confirmed", maintenance: "Maintenance", block: "Block", buffer: "Turnaround buffer", delivery: "Delivery", pickup: "Pickup" },
    kind: { rental: "Rental", maintenance: "Maintenance", block: "Block" },
    trailerStatus: { available: "Available", rented: "Rented", maintenance: "In maintenance", out_of_service: "Out of service" },
    dragHint: "Click or drag on a row to create a period.",
    avail: {
      title: "Availability", start: "Start", end: "End", model: "Model (optional)", search: "Search", none: "No trailer available for this period.",
      results: "{{count}} trailer(s) available", startRental: "Start a rental", badge: "Available", clear: "Clear", invalidRange: "The end must be after the start.",
    },
    quick: {
      title: "New period", type: "Type", rental: "Rental", maintenance: "Maintenance", block: "Block", start: "Start", end: "End",
      titleField: "Title", notes: "Notes", goRental: "Continue to rental", create: "Create period", created: "Period created",
      invalidRange: "The end must be after the start.",
    },
    panel: {
      period: "Period", customer: "Customer", status: "Status", dates: "Dates", delivery: "Delivery", pickup: "Pickup", notes: "Notes",
      openRental: "Open rental", changeStatus: "Change status", deleteTitle: "Delete this period?",
      deleteRentalTitle: "Delete this rental?", deleteBody: "This cannot be undone.", deleted: "Deleted", updated: "Updated",
      editPeriod: "Edit period", savePeriod: "Save",
    },
    conflict: {
      title: "Conflict with another period", intro: "This trailer is already busy (turnaround buffer included):", force: "Force despite the conflict",
      noForce: "You do not have permission to force a conflict.", cancel: "Cancel", liveTitle: "Conflict detected", ok: "No conflict for these dates.",
      checking: "Checking…", withBuffer: "The {{hours}} h turnaround buffer is included.",
    },
  },
  rental: {
    status: { tentative: "Tentative", confirmed: "Confirmed", delivered: "Delivered", picked_up: "Picked up", closed: "Closed", cancelled: "Cancelled" },
    action: { confirmed: "Confirm", delivered: "Mark delivered", picked_up: "Mark picked up", closed: "Close", cancelled: "Cancel rental" },
    statusUpdated: "Status updated", notFound: "Rental not found.", loadError: "Unable to load the rental.",
    form: {
      customer: "Customer", searchCustomer: "Search a customer…", newCustomer: "New customer", noCustomer: "No customer found.", change: "Change",
      company: "Company", contactName: "Contact", phone: "Phone", email: "Email", address: "Address", customerCreated: "Customer created",
      trailer: "Trailer", selectTrailer: "Select a trailer", unavailable: "conflict", period: "Rental period", start: "Start", end: "End",
      delivery: "Delivery", pickup: "Pickup", deliveryAt: "Date and time", assignedTo: "Assigned to", sameAsDelivery: "Pickup address: same as delivery (the trailer must not be moved).",
      status: "Status", statusLocked: "Status is changed from the rental page.", priceNotes: "Price notes", notes: "Notes",
      saved: "Rental saved", requiredCustomer: "Select a customer.", requiredTrailer: "Select a trailer.", requiredDates: "Enter the start and end dates.",
      invalidRange: "The end must be after the start.", locked: "A cancelled or closed rental can no longer change customer, trailer or dates.",
    },
    detail: {
      timeline: "Progress", customer: "Customer", trailer: "Trailer", rental: "Rental", delivery: "Delivery", pickup: "Pickup",
      assigned: "Assigned to", unassigned: "Unassigned", noAddress: "No address", priceNotes: "Price notes", notes: "Notes", deleteTitle: "Delete this rental?",
      cancelTitle: "Cancel this rental?", cancelBody: "The period will be removed from the calendar.", back: "Back to calendar", map: "Map", openTrailer: "Trailer page",
    },
  },
  agenda: {
    title: "Deliveries and pickups", today: "Today", tomorrow: "Tomorrow", thisWeek: "This week", custom: "Range", from: "From", to: "To",
    print: "Print", empty: "No deliveries or pickups for this period.", loadError: "Unable to load the agenda.",
    delivery: "Delivery", pickup: "Pickup", markDelivered: "Mark delivered", markPickedUp: "Mark picked up", editAssignee: "Edit assignee",
    assignee: "Assigned to", unassigned: "Unassigned", noAddress: "No address", openMap: "Open in Google Maps", saveAssignee: "Save",
    assigneeSaved: "Assignee updated", count: "{{count}} event(s)", done: "Done", printedOn: "Printed on {{date}}",
  },
});
