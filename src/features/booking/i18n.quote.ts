import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  bq: {
    title: "Soumission",
    number: "No de soumission",
    validUntil: "Valide jusqu'au",
    pdf: "Ouvrir le PDF",
    callback: "Prix de livraison à confirmer : appeler le client",
    callbackReason: { geocode_failed: "adresse introuvable", outside_zones: "hors des zones", near_boundary: "près de la limite d'une zone", no_zones_drawn: "aucune zone dessinée", outside_radius: "hors du rayon", bad_postal_code: "code postal invalide" },
    geo: "Livraison (géolocalisation)",
    postalCode: "Code postal", precision: "Précision", zone: "Zone", km: "Distance", outcome: "Résultat", fee: "Frais de livraison",
    outcomes: { priced: "Prix calculé", callback: "À rappeler" },
    subtotal: "Sous-total", total: "Total", deposit: "Dépôt", balance: "Solde", disclaimer: "Avis au client", none: "Aucune soumission liée.",
    line: { base: "Location de base", extra_days: "Jours supplémentaires", month: "Forfait mensuel", extra_months: "Mois supplémentaires", season: "Haute saison", cleaning: "Nettoyage", insurance: "Assurance", delivery: "Livraison", tps: "TPS", tvq: "TVQ" },
  },
});

addTranslations("en", "translation", {
  bq: {
    title: "Quote",
    number: "Quote number",
    validUntil: "Valid until",
    pdf: "Open PDF",
    callback: "Delivery price to confirm: call the customer",
    callbackReason: { geocode_failed: "address not found", outside_zones: "outside zones", near_boundary: "near a zone boundary", no_zones_drawn: "no zones drawn", outside_radius: "outside radius", bad_postal_code: "invalid postal code" },
    geo: "Delivery (geolocation)",
    postalCode: "Postal code", precision: "Precision", zone: "Zone", km: "Distance", outcome: "Outcome", fee: "Delivery fee",
    outcomes: { priced: "Priced", callback: "Call back" },
    subtotal: "Subtotal", total: "Total", deposit: "Deposit", balance: "Balance", disclaimer: "Customer notice", none: "No linked quote.",
    line: { base: "Base rental", extra_days: "Extra days", month: "Monthly rate", extra_months: "Extra months", season: "High season", cleaning: "Cleaning", insurance: "Insurance", delivery: "Delivery", tps: "GST", tvq: "QST" },
  },
});
