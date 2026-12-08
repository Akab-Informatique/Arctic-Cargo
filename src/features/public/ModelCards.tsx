import { useTranslation } from "react-i18next";
import { Check, MousePointerClick, Snowflake } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PublicModel } from "./api";

// The animated figure (public/anatomie) exists for these trailer lengths only.
const ANIMATED_SIZES = new Set([10, 20]);

export function ModelCards({ models, value, onChange }: { models: PublicModel[]; value: string | null; onChange: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.startsWith("en") ? "en" : "fr";

  function onKey(e: React.KeyboardEvent, i: number) {
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = models[(i + dir + models.length) % models.length];
    onChange(next.id);
    requestAnimationFrame(() => document.getElementById(`pub-model-${next.id}`)?.focus());
  }

  return (
    <div role="radiogroup" aria-label={t("pub.modelsLabel")} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {models.map((m, i) => {
        const selected = m.id === value;
        const animated = m.lengthFt != null && ANIMATED_SIZES.has(m.lengthFt);
        const photo = m.photoUrl ? (
          <img src={m.photoUrl} alt={m.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-navy/70">
            <Snowflake className="size-10" aria-hidden="true" />
            <span className="text-xs">{t("pub.noPhoto")}</span>
          </div>
        );
        return (
          <div
            key={m.id}
            className={cn(
              "group flex flex-col overflow-hidden rounded-xl border-2 bg-white transition-[box-shadow,border-color] duration-200 motion-reduce:transition-none",
              selected ? "border-navy shadow-lg ring-2 ring-primary" : "border-border shadow-card hover:border-primary hover:shadow-pop",
            )}
          >
            {/* Media area: not part of the radio, so the iframe stays interactive. */}
            <div className="relative w-full bg-[#C0DFF3]">
              {animated ? (
                <>
                  {/* Below sm the figure is too small to read: photo only. */}
                  <div className="aspect-[16/10] sm:hidden">{photo}</div>
                  <div className="hidden sm:block">
                    <iframe
                      src={`/anatomie/remorque.html?embed=1&lang=${lang}&size=${m.lengthFt}`}
                      title={t("pub.animTitle", { name: m.name })}
                      loading="lazy"
                      scrolling="no"
                      className="block aspect-[3/4] w-full border-0 bg-white"
                      style={{ colorScheme: "light" }}
                    />
                    <span className="pointer-events-none absolute left-3 top-3 flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-xs font-medium text-navy shadow-sm">
                      <MousePointerClick className="size-3.5" aria-hidden="true" />
                      {t("pub.clickToPlay")}
                    </span>
                  </div>
                </>
              ) : (
                <div className="aspect-[16/10]">{photo}</div>
              )}
              {selected && (
                <span className="pointer-events-none absolute right-3 top-3 flex size-8 items-center justify-center rounded-full bg-navy text-white shadow" aria-hidden="true">
                  <Check className="size-5" />
                </span>
              )}
            </div>
            <button
              id={`pub-model-${m.id}`}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected || (!value && i === 0) ? 0 : -1}
              onClick={() => onChange(m.id)}
              onKeyDown={(e) => onKey(e, i)}
              className="flex flex-1 cursor-pointer flex-col gap-2 p-4 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-navy"
            >
              <span className="flex flex-wrap items-center gap-2 text-lg font-semibold text-navy">{m.name}</span>
              <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium text-brand-deep">
                {m.lengthFt != null && m.widthFt != null && <span>{t("pub.dims", { l: m.lengthFt, w: m.widthFt })}</span>}
                {m.tempMinC != null && m.tempMaxC != null && <span>{t("pub.temp", { min: m.tempMinC, max: m.tempMaxC })}</span>}
              </span>
              <span className="text-sm text-muted-foreground">{m.description}</span>
              <span
                className={cn(
                  "mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors",
                  selected ? "bg-navy text-white" : "border border-navy text-navy group-hover:bg-navy/5",
                )}
              >
                {selected && <Check className="size-4" aria-hidden="true" />}
                {selected ? t("pub.selectedModel") : t("pub.selectModel")}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
