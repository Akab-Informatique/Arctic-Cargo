import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Phone, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { PHONE_DISPLAY, PHONE_HREF } from "./lib";

export default function PublicLayout({ embed, children, langPaths }: { embed: boolean; children: ReactNode; langPaths?: { fr: string; en: string } }) {
  const { t, i18n } = useTranslation();
  const { search } = useLocation();
  const lang = i18n.language === "en" ? "en" : "fr";

  useEffect(() => {
    if (!embed) return;
    const prevBody = document.body.style.background;
    const prevHtml = document.documentElement.style.background;
    document.body.style.background = "transparent";
    document.documentElement.style.background = "transparent";
    return () => {
      document.body.style.background = prevBody;
      document.documentElement.style.background = prevHtml;
    };
  }, [embed]);

  const langLink = (target: "fr" | "en", path: string) => (
    <Link
      to={{ pathname: path, search }}
      lang={target}
      hrefLang={target}
      aria-current={lang === target ? "true" : undefined}
      className={cn(
        "flex h-11 min-w-11 items-center justify-center rounded-md px-3 text-sm font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-primary",
        lang === target ? "bg-primary text-navy" : "text-white hover:bg-white/10",
      )}
    >
      {target.toUpperCase()}
    </Link>
  );

  return (
    <div className={cn("flex min-h-screen flex-col [&_h1]:normal-case [&_h2]:normal-case [&_h3]:normal-case [&_h1]:tracking-normal [&_h2]:tracking-normal [&_h3]:tracking-normal", embed ? "bg-transparent" : "bg-background")}>
      <a href="#pub-main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-navy">
        {t("pub.skip")}
      </a>
      {!embed && (
        <header className="relative bg-navy text-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <img src="/logo.png" alt="Arctic Cargo" width={156} height={111} decoding="async" className="h-10 w-auto sm:h-12" />
            <div className="flex items-center gap-2 sm:gap-4">
              <Link
                to={lang === "en" ? "/my-account" : "/compte"}
                aria-label={t("pub.account")}
                className="flex h-11 items-center gap-2 rounded-md px-2 text-sm font-medium outline-none hover:bg-white/10 focus-visible:ring-[3px] focus-visible:ring-primary sm:px-3"
              >
                <UserRound className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t("pub.account")}</span>
              </Link>
              <a
                href={PHONE_HREF}
                aria-label={`${t("pub.phoneLabel")} ${PHONE_DISPLAY}`}
                className="flex h-11 items-center gap-2 rounded-md px-2 text-sm font-medium outline-none hover:bg-white/10 focus-visible:ring-[3px] focus-visible:ring-primary sm:px-3"
              >
                <Phone className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{PHONE_DISPLAY}</span>
              </a>
              <nav aria-label={t("pub.langLabel")} className="flex gap-1">
                {langLink("fr", langPaths?.fr ?? "/reserver")}
                {langLink("en", langPaths?.en ?? "/book")}
              </nav>
            </div>
          </div>
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-gradient-to-r from-primary via-secondary to-transparent" />
        </header>
      )}
      <main id="pub-main" className="flex-1">
        {children}
      </main>
      {!embed && (
        <footer className="border-t bg-white/60 py-6 text-center text-sm text-muted-foreground">
          <p>{t("pub.footer", { year: new Date().getFullYear() })}</p>
          <p className="mt-1">
            <a href={PHONE_HREF} className="font-medium text-navy underline-offset-4 hover:underline">
              {PHONE_DISPLAY}
            </a>
          </p>
        </footer>
      )}
    </div>
  );
}
