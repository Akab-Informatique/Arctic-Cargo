import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  pricing: {
    tabs: { options: "Options" },
    options: {
      title: "Options de location", help: "Suppléments facultatifs que le client ou l'équipe peut ajouter à une location. Les prix sont toujours recalculés par le serveur.",
      add: "Ajouter une option", empty: "Aucune option.", newName: "Nouvelle option", item: "Option {{n}}",
      id: "Identifiant", nameFr: "Nom (français)", nameEn: "Nom (anglais)", descFr: "Description (français)", descEn: "Description (anglais)",
      price: "Prix ($)", billed: "Facturé au client : {{price}}", billing: "Facturation", billings: { flat: "Par location", per_day: "Par jour" },
      maxQuantity: "Quantité maximale", maxQuantityHint: "1 = case à cocher, plus de 1 = quantité ajustable, 0 = quantité illimitée.",
      taxable: "Taxable", active: "Active", remove: "Supprimer l'option", moveUp: "Monter", moveDown: "Descendre",
    },
  },
});

addTranslations("en", "translation", {
  pricing: {
    tabs: { options: "Options" },
    options: {
      title: "Rental options", help: "Optional extras the customer or staff can add to a rental. Prices are always recomputed by the server.",
      add: "Add an option", empty: "No options.", newName: "New option", item: "Option {{n}}",
      id: "Identifier", nameFr: "Name (French)", nameEn: "Name (English)", descFr: "Description (French)", descEn: "Description (English)",
      price: "Price ($)", billed: "Billed to the customer: {{price}}", billing: "Billing", billings: { flat: "Per rental", per_day: "Per day" },
      maxQuantity: "Maximum quantity", maxQuantityHint: "1 = checkbox, more than 1 = adjustable quantity, 0 = unlimited quantity.",
      taxable: "Taxable", active: "Active", remove: "Remove option", moveUp: "Move up", moveDown: "Move down",
    },
  },
});
