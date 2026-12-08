import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import "./i18n";
import PublicLayout from "./PublicLayout";
import ConditionsContent from "./ConditionsContent";

/** Public rental terms: `/conditions` (FR) and `/terms` (EN). */
export default function ConditionsPage({ lang }: { lang: "fr" | "en" }) {
  const { t, i18n } = useTranslation();
  useEffect(() => { if (i18n.language !== lang) void i18n.changeLanguage(lang); }, [lang, i18n]);
  useEffect(() => {
    const prev = document.title;
    document.title = `${t("pub.form.conditionsTitle")} | Arctic Cargo`;
    return () => { document.title = prev; };
  }, [t, lang]);
  return (
    <PublicLayout embed={false}>
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="mb-6 text-2xl font-semibold text-navy">{t("pub.form.conditionsTitle")}</h1>
        <ConditionsContent lang={lang} />
        <Link to={lang === "en" ? "/book" : "/reserver"} className="mt-8 inline-block font-medium text-navy underline underline-offset-4">{lang === "en" ? "Back to the booking site" : "Retour au site de réservation"}</Link>
      </main>
    </PublicLayout>
  );
}
