import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import PublicLayout from "@/features/public/PublicLayout";
import "@/features/public/i18n";
import "./i18n";

const LANG_PATHS = { fr: "/desabonnement", en: "/unsubscribe" };

/** Landing page of the unsubscribe link of the marketing email: works without signing in and processes the request on arrival. */
export default function UnsubscribePage({ lang }: { lang: "fr" | "en" }) {
  const { t, i18n } = useTranslation();
  const [sp] = useSearchParams();
  const token = sp.get("t") ?? "";
  const [state, setState] = useState<"busy" | "done" | "bad">(token ? "busy" : "bad");
  useEffect(() => { if (i18n.language !== lang) void i18n.changeLanguage(lang); }, [lang, i18n]);
  useEffect(() => {
    const p = document.title;
    document.title = t("acct.unsub.metaTitle");
    return () => { document.title = p; };
  }, [t]);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch("/api/public/marketing/unsubscribe", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ token }) })
      .then((r) => { if (!cancelled) setState(r.ok ? "done" : "bad"); })
      .catch(() => { if (!cancelled) setState("bad"); });
    return () => { cancelled = true; };
  }, [token]);
  return (
    <PublicLayout embed={false} langPaths={LANG_PATHS}>
      <div className="mx-auto w-full max-w-xl px-4 py-10 sm:px-6 sm:py-16">
        <div className="rounded-xl border bg-white p-6 text-center shadow-sm sm:p-8" role="status" aria-live="polite">
          {state === "busy" ? (<><Loader2 className="mx-auto size-10 animate-spin text-navy" aria-hidden="true" /><p className="mt-3 text-muted-foreground">{t("acct.unsub.busy")}</p></>) : null}
          {state === "done" ? (<><CircleCheck className="mx-auto size-12 text-emerald-600" aria-hidden="true" /><h1 className="mt-3 text-2xl font-semibold text-navy">{t("acct.unsub.doneTitle")}</h1><p className="mt-2 text-muted-foreground">{t("acct.unsub.doneText")}</p></>) : null}
          {state === "bad" ? (<><TriangleAlert className="mx-auto size-12 text-amber-600" aria-hidden="true" /><h1 className="mt-3 text-2xl font-semibold text-navy">{t("acct.unsub.badTitle")}</h1><p className="mt-2 text-muted-foreground">{t("acct.unsub.badText")}</p></>) : null}
        </div>
      </div>
    </PublicLayout>
  );
}
