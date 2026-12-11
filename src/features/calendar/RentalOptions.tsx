import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import type { PricingOption, SelectedOption } from "@shared/pricingConfig";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { Checkbox } from "@/components/ui/checkbox";
import "./i18n.options";

/** Options of the published pricing version (staff-accessible). */
export function useOptionsCatalog(): (PricingOption & { finalPrice: number })[] {
  const q = useQuery({ queryKey: ["pricing", "options-catalog"], queryFn: api.pricing.optionsCatalog, staleTime: 60_000 });
  return q.data ?? [];
}

export const keepOptions = (sel: SelectedOption[]) => sel.filter((o) => o.quantity > 0);

export function parseOptionsParam(raw: string | null): SelectedOption[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? keepOptions(v.filter((o): o is SelectedOption => !!o && typeof o.id === "string" && Number.isInteger(o.quantity))) : [];
  } catch {
    return [];
  }
}

/** Human list of selected options, e.g. "Extra step stair x 2". */
export function useOptionLabels(sel: SelectedOption[] | undefined, lang: "fr" | "en"): string[] {
  const catalog = useOptionsCatalog();
  return keepOptions(sel ?? []).map((o) => `${catalog.find((c) => c.id === o.id)?.name[lang] ?? o.id}${o.quantity > 1 ? ` × ${o.quantity}` : ""}`);
}

export function RentalOptionsEditor({ value, onChange, locked }: { value: SelectedOption[]; onChange: (v: SelectedOption[]) => void; locked?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const catalog = useOptionsCatalog();
  // Active options, plus inactive ones that are already on this rental; unknown ids are kept visible too.
  const rows = catalog.filter((o) => o.active || value.some((v) => v.id === o.id && v.quantity > 0));
  const unknown = value.filter((v) => v.quantity > 0 && !catalog.some((c) => c.id === v.id));
  if (rows.length === 0 && unknown.length === 0) return null;
  const qty = (id: string) => value.find((o) => o.id === id)?.quantity ?? 0;
  const set = (id: string, n: number) => onChange(keepOptions([...value.filter((o) => o.id !== id), { id, quantity: n }]));
  return (
    <fieldset className="flex flex-col gap-2" disabled={locked}>
      <legend className="mb-1 text-sm font-medium">{t("rentalOptions.title")}</legend>
      {rows.map((o) => {
        const n = qty(o.id);
        const price = `${formatMoney(o.finalPrice)} ${o.billing === "per_day" ? t("rentalOptions.perDay") : t("rentalOptions.perRental")}`;
        const label = (
          <span className="min-w-0 flex-1 text-sm">
            <span className="block font-medium">{o.name[lang]}{!o.active ? <span className="font-normal text-muted-foreground"> ({t("rentalOptions.inactive")})</span> : null}</span>
            <span className="block text-xs text-muted-foreground">{price}</span>
          </span>
        );
        return (
          <div key={o.id} className="flex items-center justify-between gap-3 rounded-md border bg-background p-2.5">
            {o.maxQuantity === 1 ? (
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                <Checkbox checked={n > 0} onCheckedChange={(c) => set(o.id, c === true ? 1 : 0)} />
                {label}
              </label>
            ) : (
              <>
                {label}
                <span className="flex shrink-0 items-center gap-2" role="group" aria-label={o.name[lang]}>
                  <button type="button" className="flex size-10 items-center justify-center rounded-md border sm:size-8 disabled:opacity-40" aria-label={t("rentalOptions.less")} disabled={n <= 0} onClick={() => set(o.id, n - 1)}><Minus className="size-4" /></button>
                  <span className="w-6 text-center text-sm tabular-nums">{n}</span>
                  <button type="button" className="flex size-10 items-center justify-center rounded-md border sm:size-8 disabled:opacity-40" aria-label={t("rentalOptions.more")} disabled={o.maxQuantity > 0 && n >= o.maxQuantity} onClick={() => set(o.id, n + 1)}><Plus className="size-4" /></button>
                </span>
              </>
            )}
          </div>
        );
      })}
      {unknown.map((u) => (
        <div key={u.id} className="flex items-center justify-between gap-3 rounded-md border bg-background p-2.5 text-sm">
          <span className="font-medium">{u.id} × {u.quantity}</span>
          {!locked ? <button type="button" className="text-xs text-primary underline" onClick={() => set(u.id, 0)}>{t("rentalOptions.less")}</button> : null}
        </div>
      ))}
    </fieldset>
  );
}
