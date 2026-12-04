import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  turnstile: {
    title: "Cloudflare Turnstile (anti-robot)",
    desc: "Vérification anti-robot sur la page de réservation publique (soumission, demande de réservation, envoi par courriel). Créez un widget dans le tableau de bord Cloudflare > Turnstile, puis collez ici la clé de site et la clé secrète.",
    siteKey: "Clé de site (publique)",
    secretKey: "Clé secrète",
    testOk: "Cloudflare Turnstile : configuration valide",
    invalidSiteKey: "La clé de site est requise.",
  },
});
addTranslations("en", "translation", {
  turnstile: {
    title: "Cloudflare Turnstile (anti-bot)",
    desc: "Anti-bot check on the public booking page (quote, booking request, emailed quote). Create a widget in the Cloudflare dashboard > Turnstile, then paste the site key and secret key here.",
    siteKey: "Site key (public)",
    secretKey: "Secret key",
    testOk: "Cloudflare Turnstile: configuration valid",
    invalidSiteKey: "The site key is required.",
  },
});
