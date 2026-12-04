import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  price: { line: { option: "Option" } },
  bq: { line: { option: "Option" } },
  rentalOptions: {
    title: "Options", perRental: "par location", perDay: "par jour", less: "Retirer un", more: "Ajouter un", inactive: "désactivée", none: "Aucune option.",
  },
});

addTranslations("en", "translation", {
  price: { line: { option: "Option" } },
  bq: { line: { option: "Option" } },
  rentalOptions: {
    title: "Options", perRental: "per rental", perDay: "per day", less: "Remove one", more: "Add one", inactive: "disabled", none: "No options.",
  },
});
