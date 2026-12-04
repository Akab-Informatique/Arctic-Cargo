import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  rentalDocs: {
    title: "Documents et dépôt",
    quotePdf: "Imprimer la soumission (PDF)",
    contractPdf: "Imprimer le contrat (PDF)",
    sendDeposit: "Envoyer le lien de dépôt",
    sentAt: "Envoyé le {{date}}",
    sentTo: "à {{email}}",
    saveFirst: "Enregistrez d'abord la location pour générer les documents.",
    unsavedHint: "Les documents reflètent la dernière version enregistrée.",
    confirmTitle: "Envoyer le lien de dépôt",
    confirmBody: "Un courriel sera envoyé à {{email}} avec le lien de paiement du dépôt ({{amount}}), la soumission et le contrat en pièces jointes.",
    confirmSend: "Envoyer",
    sent: "Lien de dépôt envoyé à {{email}}",
    reason: {
      zero_total: "Le total est de 0 $ : saisissez les prix avant d'envoyer.",
      stripe_not_configured: "Stripe n'est pas activé (Paramètres > Intégrations).",
      mail_not_configured: "Aucun service de courriel n'est configuré (Mailjet).",
      no_email: "Le client n'a pas de courriel.",
      nothing_due: "Aucun dépôt à percevoir.",
      cancelled: "La location est annulée.",
      amount_too_small: "Le dépôt est inférieur au minimum de 0,50 $.",
    },
  },
});
addTranslations("en", "translation", {
  rentalDocs: {
    title: "Documents and deposit",
    quotePdf: "Print the quote (PDF)",
    contractPdf: "Print the contract (PDF)",
    sendDeposit: "Send the deposit link",
    sentAt: "Sent on {{date}}",
    sentTo: "to {{email}}",
    saveFirst: "Save the rental first to generate the documents.",
    unsavedHint: "Documents reflect the last saved version.",
    confirmTitle: "Send the deposit link",
    confirmBody: "An email will be sent to {{email}} with the deposit payment link ({{amount}}), the quote and the contract attached.",
    confirmSend: "Send",
    sent: "Deposit link sent to {{email}}",
    reason: {
      zero_total: "The total is $0: enter the prices before sending.",
      stripe_not_configured: "Stripe is not enabled (Settings > Integrations).",
      mail_not_configured: "No email service is configured (Mailjet).",
      no_email: "The customer has no email address.",
      nothing_due: "No deposit to collect.",
      cancelled: "The rental is cancelled.",
      amount_too_small: "The deposit is below the $0.50 minimum.",
    },
  },
});
