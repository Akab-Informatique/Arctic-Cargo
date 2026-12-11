import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  price: {
    title: "Prix de la location", zone: "Zone de livraison", noZone: "Aucune", insuranceProof: "Preuve d'assurance du client fournie",
    insuranceHint: "Sans preuve d'assurance, des frais d'assurance s'appliquent.", turnaround: "Délai de préparation (heures)",
    turnaroundPlaceholder: "vide = valeur globale ({{hours}} h)", override: "Prix total manuel", overrideReason: "Raison du prix manuel",
    overrideHint: "Remplace le total calculé. Une raison est obligatoire.", overrideReasonRequired: "Indiquez la raison du prix manuel.",
    days: "{{count}} jour(s)", calculating: "Calcul du prix…", quoteError: "Impossible de calculer le prix.", pickToQuote: "Choisissez une remorque et des dates pour voir le prix.",
    subtotal: "Sous-total", tps: "TPS", tvq: "TVQ", total: "Total", calculatedTotal: "Total calculé", effectiveTotal: "Total retenu", overrideApplied: "Prix manuel appliqué",
    deposit: "Dépôt non remboursable", balance: "Solde", balanceDue: "Solde à payer avant le {{date}}", depositNote: "Le dépôt est non remboursable.",
    insuranceWaived: "Assurance non facturée (preuve fournie)",
    line: {
      base: "Location de base", extra_days: "Jours supplémentaires", month: "Forfait mensuel", extra_months: "Mois supplémentaires",
      season: "Haute saison", cleaning: "Nettoyage", insurance: "Assurance", delivery: "Livraison", tps: "TPS", tvq: "TVQ",
      adjustment: "Rabais / Ajustement", manual: "Ajustement manuel",
    },
    edit: {
      badge: "Modifié manuellement", edit: "Modifier le montant : {{label}}", reset: "Rétablir le montant calculé : {{label}}", apply: "Appliquer",
      reason: "Raison", reasonPlaceholder: "Raison de la modification (facultatif)", addAdjustment: "Ajouter un rabais / ajustement",
      manualOnly: "Aucun prix calculé pour cette location : saisissez les montants avec les crayons.",
      drift: "Les valeurs calculées ont changé (dates, code postal ou grille de prix). Les montants modifiés manuellement sont conservés : vérifiez-les.",
    },
    qty: "{{qty}} × {{unit}}",
  },
  pay: {
    overdueBadge: "Paiement en retard",
    status: { unpaid: "Non payée", deposit_paid: "Dépôt payé", paid: "Payée", overdue: "En retard" },
    transfer: {
      button: "Virement reçu", title: "Virement reçu", amount: "Montant reçu", date: "Date de réception", note: "Note (banque, référence…)", kind: "Applicable à",
      saved: "Virement enregistré", invalid: "Montant invalide.", announced: "Le client a choisi de payer par virement. Montant annoncé : {{deposit}} (dépôt).",
      announcedNoFee: "Le client a choisi de payer par virement. Montant annoncé : {{deposit}} (dépôt, sans la majoration carte).", pendingHint: "La location reste en attente de paiement tant que le dépôt n'est pas couvert.",
      bankMissing: "Coordonnées bancaires non configurées : Paramètres > Coordonnées de l'entreprise.",
    },
    title: "Paiements", empty: "Aucun paiement enregistré.", record: "Enregistrer un paiement", recordTitle: "Enregistrer un paiement",
    kind: { deposit: "Dépôt", balance: "Solde", refund: "Remboursement", other: "Autre" },
    method: { cash: "Comptant", cheque: "Chèque", transfer: "Virement", card: "Carte", stripe: "Stripe (en ligne)", other: "Autre" },
    amount: "Montant", methodLabel: "Mode de paiement", kindLabel: "Type", paidAt: "Date du paiement", reference: "Référence", notes: "Notes",
    saved: "Paiement enregistré", deleted: "Paiement supprimé", deleteTitle: "Supprimer ce paiement ?", deleteBody: "Le solde de la location sera recalculé.",
    amountInvalid: "Indiquez un montant valide.", date: "Date", recordedBy: "Saisi par",
    summary: { total: "Total", deposit: "Dépôt requis", paid: "Payé", balance: "Solde à payer", balanceDueAt: "Échéance du solde", override: "Prix manuel", overrideReason: "Raison" },
    loadError: "Impossible de charger les paiements.",
  },
  insProof: {
    title: "Preuve d'assurance", present: "Preuve fournie", missing: "Aucune preuve au dossier", upload: "Téléverser", replace: "Remplacer", view: "Voir le fichier", remove: "Retirer",
    uploaded: "Preuve téléversée", removed: "Preuve retirée", removeTitle: "Retirer la preuve d'assurance ?",
  },
});

addTranslations("en", "translation", {
  price: {
    title: "Rental price", zone: "Delivery zone", noZone: "None", insuranceProof: "Customer insurance proof provided",
    insuranceHint: "Without proof of insurance, an insurance fee applies.", turnaround: "Turnaround buffer (hours)",
    turnaroundPlaceholder: "empty = global value ({{hours}} h)", override: "Manual total price", overrideReason: "Reason for the manual price",
    overrideHint: "Replaces the calculated total. A reason is required.", overrideReasonRequired: "Enter the reason for the manual price.",
    days: "{{count}} day(s)", calculating: "Calculating price…", quoteError: "Unable to calculate the price.", pickToQuote: "Select a trailer and dates to see the price.",
    subtotal: "Subtotal", tps: "GST", tvq: "QST", total: "Total", calculatedTotal: "Calculated total", effectiveTotal: "Total charged", overrideApplied: "Manual price applied",
    deposit: "Non-refundable deposit", balance: "Balance", balanceDue: "Balance due before {{date}}", depositNote: "The deposit is non-refundable.",
    insuranceWaived: "Insurance not charged (proof provided)",
    line: {
      base: "Base rental", extra_days: "Extra days", month: "Monthly rate", extra_months: "Extra months",
      season: "High season", cleaning: "Cleaning", insurance: "Insurance", delivery: "Delivery", tps: "GST", tvq: "QST",
      adjustment: "Discount / Adjustment", manual: "Manual adjustment",
    },
    edit: {
      badge: "Manually edited", edit: "Edit amount: {{label}}", reset: "Restore computed amount: {{label}}", apply: "Apply",
      reason: "Reason", reasonPlaceholder: "Reason for the change (optional)", addAdjustment: "Add a discount / adjustment",
      manualOnly: "No computed price for this rental: type the amounts with the pencils.",
      drift: "The computed values changed (dates, postal code or price grid). Manually edited amounts were kept: please review them.",
    },
    qty: "{{qty}} × {{unit}}",
  },
  pay: {
    overdueBadge: "Payment overdue",
    status: { unpaid: "Unpaid", deposit_paid: "Deposit paid", paid: "Paid", overdue: "Overdue" },
    transfer: {
      button: "Transfer received", title: "Transfer received", amount: "Amount received", date: "Date received", note: "Note (bank, reference…)", kind: "Applies to",
      saved: "Transfer recorded", invalid: "Invalid amount.", announced: "The customer chose to pay by bank transfer. Announced amount: {{deposit}} (deposit).",
      announcedNoFee: "The customer chose to pay by bank transfer. Announced amount: {{deposit}} (deposit, card markup removed).", pendingHint: "The rental stays awaiting payment until the deposit is covered.",
      bankMissing: "Bank details are not set: Settings > Company information.",
    },
    title: "Payments", empty: "No payments recorded.", record: "Record a payment", recordTitle: "Record a payment",
    kind: { deposit: "Deposit", balance: "Balance", refund: "Refund", other: "Other" },
    method: { cash: "Cash", cheque: "Cheque", transfer: "Transfer", card: "Card", stripe: "Stripe (online)", other: "Other" },
    amount: "Amount", methodLabel: "Payment method", kindLabel: "Type", paidAt: "Payment date", reference: "Reference", notes: "Notes",
    saved: "Payment recorded", deleted: "Payment deleted", deleteTitle: "Delete this payment?", deleteBody: "The rental balance will be recalculated.",
    amountInvalid: "Enter a valid amount.", date: "Date", recordedBy: "Recorded by",
    summary: { total: "Total", deposit: "Deposit required", paid: "Paid", balance: "Balance due", balanceDueAt: "Balance due date", override: "Manual price", overrideReason: "Reason" },
    loadError: "Unable to load payments.",
  },
  insProof: {
    title: "Proof of insurance", present: "Proof provided", missing: "No proof on file", upload: "Upload", replace: "Replace", view: "View file", remove: "Remove",
    uploaded: "Proof uploaded", removed: "Proof removed", removeTitle: "Remove the proof of insurance?",
  },
});
