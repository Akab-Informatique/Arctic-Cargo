import { useTranslation } from "react-i18next";

/** Face view of a NEMA 5-15 plug (two parallel flat blades above a round ground pin) with its cord. */
export function PlugNote() {
  const { t } = useTranslation();
  // TODO ampérage : l'ampérage requis n'est pas connu, le texte ne le mentionne donc pas (voir docs/a-finaliser.md).
  return (
    <aside className="flex items-center gap-4 rounded-xl border bg-white p-4 shadow-sm sm:p-5" aria-labelledby="pub-plug-t">
      <svg viewBox="0 0 124 64" className="h-14 w-28 shrink-0 text-navy sm:h-16 sm:w-32" role="img" aria-label={t("pub.plug.alt")} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 54C22 54 26 32 46 32H62" />
        <rect x="62" y="6" width="58" height="52" rx="14" fill="#C0DFF3" />
        <g fill="currentColor" stroke="none">
          <rect x="80" y="15" width="5" height="17" rx="1" />
          <rect x="97" y="15" width="5" height="17" rx="1" />
          <circle cx="91" cy="44" r="4.5" />
        </g>
      </svg>
      <div>
        <p id="pub-plug-t" className="text-base font-semibold text-navy">{t("pub.plug.title")}</p>
        <p className="text-sm text-muted-foreground">{t("pub.plug.text")}</p>
      </div>
    </aside>
  );
}
