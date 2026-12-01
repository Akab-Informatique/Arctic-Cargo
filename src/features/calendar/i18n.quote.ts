import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  price: {
    postal: "Code postal de livraison",
    postalHint: "Facultatif. Calcule la livraison selon les zones tarifaires.",
    postalBad: "Code postal invalide (format A1A 1A1).",
    deliveryNote: "Adresse de livraison (note)",
    zoneLegacy: "Zone de livraison (ancien forfait)",
    quoteNumber: "Soumission {{number}}",
    callbackWarning: "Livraison à confirmer : adresse hors des zones ou incertaine. Utilisez le prix manuel pour fixer le total.",
  },
});

addTranslations("en", "translation", {
  price: {
    postal: "Delivery postal code",
    postalHint: "Optional. Computes delivery from the pricing zones.",
    postalBad: "Invalid postal code (format A1A 1A1).",
    deliveryNote: "Delivery address (note)",
    zoneLegacy: "Delivery zone (legacy flat fee)",
    quoteNumber: "Quote {{number}}",
    callbackWarning: "Delivery to be confirmed: address is outside the zones or uncertain. Use the manual price override to set the total.",
  },
});
