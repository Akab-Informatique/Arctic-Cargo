import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  nav: { fleetMap: "Carte" },
  roles: { modules: { fleet_map: "Carte de la flotte" } },
  fmap: {
    title: "Carte de la flotte", subtitle: "Position déduite de l'adresse de livraison de chaque location (pas de traceur GPS pour l'instant).",
    date: "Date", today: "Aujourd'hui", zones: "Zones de livraison", units: "Unités", empty: "Aucune unité active.",
    legend: "Légende", rented: "En location", delivery_today: "Livraison aujourd'hui", pickup_today: "Récupération aujourd'hui", depot: "Au dépôt",
    delivery_day: "Livraison ce jour-là", pickup_day: "Récupération ce jour-là",
    trailer: "Remorque", box: "Boîte", rentedFromTo: "louée du {{from}} au {{to}}", openRental: "Ouvrir la location",
    overdue: "retour en retard", notLocated: "Adresse en cours de localisation", notLocatedHelp: "Ces unités sont en location, mais leur adresse n'est pas encore sur la carte.",
    approx: "position approximative (code postal)", depotLabel: "Dépôt", radius: "Rayon de service {{km}} km", at: "à",
    mapLabel: "Carte de la flotte", loading: "Chargement de la carte…", pending: "{{count}} adresse(s) en cours de localisation…",
  },
  fleetSettings: {
    title: "Carte de la flotte", help: "Position des unités sans location en cours. Vide : 202-770 rue De Martigny O, Saint-Jérôme.",
    label: "Nom du dépôt", lat: "Latitude", lng: "Longitude", invalid: "Latitude et longitude valides requises (ex. 45.7768 et -74.0440).",
  },
});
addTranslations("en", "translation", {
  nav: { fleetMap: "Map" },
  roles: { modules: { fleet_map: "Fleet map" } },
  fmap: {
    title: "Fleet map", subtitle: "Position deduced from each rental's delivery address (no GPS tracker yet).",
    date: "Date", today: "Today", zones: "Delivery zones", units: "Units", empty: "No active unit.",
    legend: "Legend", rented: "Rented", delivery_today: "Delivery today", pickup_today: "Pickup today", depot: "At the depot",
    delivery_day: "Delivery that day", pickup_day: "Pickup that day",
    trailer: "Trailer", box: "Box", rentedFromTo: "rented {{from}} to {{to}}", openRental: "Open the rental",
    overdue: "return overdue", notLocated: "Address being located", notLocatedHelp: "These units are rented out, but their address is not on the map yet.",
    approx: "approximate position (postal code)", depotLabel: "Depot", radius: "Service radius {{km}} km", at: "at",
    mapLabel: "Fleet map", loading: "Loading the map…", pending: "{{count}} address(es) being located…",
  },
  fleetSettings: {
    title: "Fleet map", help: "Where units without a current rental are shown. Empty: 202-770 rue De Martigny O, Saint-Jérôme.",
    label: "Depot name", lat: "Latitude", lng: "Longitude", invalid: "A valid latitude and longitude are required (e.g. 45.7768 and -74.0440).",
  },
});
