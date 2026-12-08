import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  stripe: {
    title: "Stripe (paiements en ligne)",
    desc: "Liens de paiement par carte envoyés aux clients après validation de leur demande. Les remboursements se font dans le tableau de bord Stripe.",
    mode: { test: "MODE TEST — aucun vrai paiement", live: "MODE RÉEL — les paiements sont réels" },
    modeUnknown: "Mode inconnu (aucune clé)",
    secretKey: "Clé secrète (sk_…)", publishableKey: "Clé publiable (pk_…, facultative)", webhookSecret: "Secret de signature du webhook (whsec_…)",
    webhookUrl: "URL du webhook à configurer dans Stripe", copy: "Copier",
    events: "Événements à sélectionner : checkout.session.completed, checkout.session.expired, payment_intent.succeeded",
    invalidKey: "Format de clé invalide.", testOk: "Connexion Stripe réussie ({{mode}})",
    send: {
      title: "Envoyer un lien de paiement", email: "Courriel où envoyer le lien", emailHint: "Vérifiez l'adresse : le lien sera envoyé ici.",
      deposit: "Envoyer le lien de paiement — dépôt ({{amount}})", full: "Envoyer le lien de paiement — facture complète ({{amount}})",
      notConfigured: "Stripe n'est pas encore configuré — Paramètres > Intégrations", invalidEmail: "Courriel invalide.",
      sentTo: "Lien envoyé à {{email}}", mailNotConfigured: "Lien créé, mais aucun courriel n'a été envoyé : Mailjet n'est pas configuré. Copiez le lien ci-dessous.",
      mailFailed: "Lien créé, mais l'envoi du courriel a échoué. Copiez le lien ci-dessous.", linkLabel: "Lien de paiement", copy: "Copier le lien", copied: "Lien copié",
      depositPaid: "Dépôt déjà payé", nothingDue: "Rien à payer",
    },
    links: {
      title: "Paiement en ligne (Stripe)", send: "Envoyer un lien de paiement", deposit: "Dépôt", balance: "Solde", other: "Montant libre",
      kind: "Type", amount: "Montant ($)", sendEmail: "Envoyer le lien par courriel au client", create: "Créer le lien",
      sent: "Lien créé et envoyé par courriel", created: "Lien créé", mailFailed: "Lien créé, mais le courriel a échoué", noEmail: "Lien créé (aucun courriel client)",
      empty: "Aucun lien de paiement.", copy: "Copier le lien", copied: "Lien copié", expires: "expire {{date}}", paidAt: "payé {{date}}",
      status: { open: "En attente", completed: "Payé", expired: "Expiré" }, source: { staff: "Manuel", accept: "À l'acceptation", auto: "Rappel automatique" },
    },
  },
});
addTranslations("en", "translation", {
  stripe: {
    title: "Stripe (online payments)",
    desc: "Card payment links emailed to customers once their request is validated. Refunds are handled in the Stripe dashboard.",
    mode: { test: "TEST MODE — no real payments", live: "LIVE MODE — payments are real" },
    modeUnknown: "Unknown mode (no key)",
    secretKey: "Secret key (sk_…)", publishableKey: "Publishable key (pk_…, optional)", webhookSecret: "Webhook signing secret (whsec_…)",
    webhookUrl: "Webhook URL to set in Stripe", copy: "Copy",
    events: "Events to select: checkout.session.completed, checkout.session.expired, payment_intent.succeeded",
    invalidKey: "Invalid key format.", testOk: "Stripe connection OK ({{mode}})",
    send: {
      title: "Send a payment link", email: "Email to send the link to", emailHint: "Check the address: the link will be sent here.",
      deposit: "Send payment link — deposit ({{amount}})", full: "Send payment link — full invoice ({{amount}})",
      notConfigured: "Stripe is not configured yet — Settings > Integrations", invalidEmail: "Invalid email.",
      sentTo: "Link sent to {{email}}", mailNotConfigured: "Link created, but no email was sent: Mailjet is not configured. Copy the link below.",
      mailFailed: "Link created, but the email failed. Copy the link below.", linkLabel: "Payment link", copy: "Copy link", copied: "Link copied",
      depositPaid: "Deposit already paid", nothingDue: "Nothing to pay",
    },
    links: {
      title: "Online payment (Stripe)", send: "Send a payment link", deposit: "Deposit", balance: "Balance", other: "Custom amount",
      kind: "Type", amount: "Amount ($)", sendEmail: "Email the link to the customer", create: "Create link",
      sent: "Link created and emailed", created: "Link created", mailFailed: "Link created, but the email failed", noEmail: "Link created (no customer email)",
      empty: "No payment links.", copy: "Copy link", copied: "Link copied", expires: "expires {{date}}", paidAt: "paid {{date}}",
      status: { open: "Pending", completed: "Paid", expired: "Expired" }, source: { staff: "Manual", accept: "On acceptance", auto: "Automatic reminder" },
    },
  },
});
