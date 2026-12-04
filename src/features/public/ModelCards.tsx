import { useTranslation } from "react-i18next";
import { Check, Snowflake } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PublicModel } from "./api";

export function ModelCards({ models, value, onChange }: { models: PublicModel[]; value: string | null; onChange: (id: string) => void }) {
  const { t } = useTranslation();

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
        return (
          <button
            key={m.id}
            id={`pub-model-${m.id}`}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (!value && i === 0) ? 0 : -1}
            onClick={() => onChange(m.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "group flex cursor-pointer flex-col overflow-hidden rounded-xl border-2 bg-white text-left outline-none transition-[box-shadow,border-color,transform] duration-200 active:scale-[0.99] motion-reduce:transition-none",
              "focus-visible:ring-[3px] focus-visible:ring-navy focus-visible:ring-offset-2",
              selected ? "border-navy shadow-lg ring-2 ring-primary" : "border-border shadow-card hover:border-primary hover:shadow-pop",
            )}
          >
            <div className="relative aspect-[16/10] w-full bg-[#C0DFF3]">
              {m.photoUrl ? (
                <img src={m.photoUrl} alt={m.name} loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-navy/70">
                  <Snowflake className="size-10" aria-hidden="true" />
                  <span className="text-xs">{t("pub.noPhoto")}</span>
                </div>
              )}
              {selected && (
                <span className="absolute right-3 top-3 flex size-8 items-center justify-center rounded-full bg-navy text-white shadow" aria-hidden="true">
                  <Check className="size-5" />
                </span>
              )}
            </div>
            <div className="flex flex-1 flex-col gap-2 p-4">
              <span className="flex flex-wrap items-center gap-2 text-lg font-semibold text-navy">
                {m.name}
              </span>
              <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium text-brand-deep">
                {m.lengthFt != null && m.widthFt != null && <span>{t("pub.dims", { l: m.lengthFt, w: m.widthFt })}</span>}
                {m.tempMinC != null && m.tempMaxC != null && <span>{t("pub.temp", { min: m.tempMinC, max: m.tempMaxC })}</span>}
              </span>
              <span className="text-sm text-muted-foreground">{m.description}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
