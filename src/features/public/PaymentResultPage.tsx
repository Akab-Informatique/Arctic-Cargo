import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX } from "lucide-react";
import "./i18n";
import PublicLayout from "./PublicLayout";

const COPY = {
  fr: {
    thanks: { title: "Merci pour votre paiement", body: "Votre paiement a bien été reçu. Une confirmation sera enregistrée à votre dossier dans les prochaines minutes. Notre équipe vous contactera au besoin." },
    cancelled: { title: "Paiement annulé", body: "Aucun montant n'a été prélevé. Vous pouvez reprendre le paiement avec le lien reçu par courriel (valide 24 h) ou nous contacter pour en recevoir un nouveau." },
    home: "Retour au site de réservation",
  },
  en: {
    thanks: { title: "Thank you for your payment", body: "Your payment has been received. A confirmation will be added to your file within a few minutes. Our team will contact you if needed." },
    cancelled: { title: "Payment cancelled", body: "You have not been charged. You can try again with the link in your email (valid for 24 hours) or contact us to receive a new one." },
    home: "Back to the booking site",
  },
} as const;

/** Public landing page after Stripe Checkout (`/paiement/merci`, `/paiement/annule`, `/payment/thanks`, `/payment/cancelled`). */
export default function PaymentResultPage({ result, lang }: { result: "thanks" | "cancelled"; lang?: "fr" | "en" }) {
  const [sp] = useSearchParams();
  const { i18n } = useTranslation();
  const l: "fr" | "en" = sp.get("lang") === "en" || (!sp.get("lang") && lang === "en") ? "en" : "fr";
  useEffect(() => { if (i18n.language !== l) void i18n.changeLanguage(l); }, [l, i18n]);
  const c = COPY[l];
  const Icon = result === "thanks" ? CircleCheck : CircleX;
  return (
    <PublicLayout embed={false}>
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center">
        <Icon className={result === "thanks" ? "size-14 text-success" : "size-14 text-muted-foreground"} aria-hidden="true" />
        <h1 className="text-2xl font-semibold">{c[result].title}</h1>
        <p className="text-muted-foreground">{c[result].body}</p>
        <Link to={l === "en" ? "/book" : "/reserver"} className="font-medium text-navy underline underline-offset-4">{c.home}</Link>
      </div>
    </PublicLayout>
  );
}
