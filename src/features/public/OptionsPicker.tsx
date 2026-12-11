import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import "./i18n.quote";
import { publicApi, type PublicOption } from "./api";
import { money2 } from "./QuotePanel";

export type SelectedOption = { id: string; quantity: number };

/** Active options of the published pricing; empty on any failure (nothing is shown then). */
export function usePublicOptions(): PublicOption[] {
  const q = useQuery({ queryKey: ["pub", "options"], queryFn: publicApi.options, staleTime: 5 * 60_000, retry: false });
  return q.data ?? [];
}

export const cleanOptions = (sel: SelectedOption[]) => sel.filter((o) => o.quantity > 0);

export default function OptionsPicker({ value, onChange }: { value: SelectedOption[]; onChange: (v: SelectedOption[]) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const options = usePublicOptions();
  if (options.length === 0) return null;
  const qty = (id: string) => value.find((o) => o.id === id)?.quantity ?? 0;
  const set = (id: string, n: number) => onChange(cleanOptions([...value.filter((o) => o.id !== id), { id, quantity: n }]).sort((a, b) => a.id.localeCompare(b.id)));
  return (
    <fieldset className="space-y-2 sm:col-span-2">
      <legend className="mb-1 text-sm font-medium text-navy">{t("pubq.options.title")}</legend>
      <ul className="space-y-2">
        {options.map((o) => {
          const n = qty(o.id);
          const price = `${money2(o.price, lang)} ${o.billing === "per_day" ? t("pubq.options.perDay") : t("pubq.options.perRental")}`;
          const text = (
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-medium text-navy">{o.name[lang]}</span>
              {o.description[lang] ? <span className="block text-xs text-muted-foreground">{o.description[lang]}</span> : null}
              <span className="block text-xs font-medium">{price}</span>
            </span>
          );
          return (
            <li key={o.id} className={`flex items-start justify-between gap-3 rounded-lg border bg-white p-3 ${n > 0 ? "border-navy" : ""}`}>
              {o.maxQuantity === 1 ? (
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                  <Checkbox checked={n > 0} onCheckedChange={(c) => set(o.id, c === true ? 1 : 0)} className="mt-0.5 size-5" />
                  {text}
                </label>
              ) : (
                <>
                  {text}
                  <span className="flex shrink-0 items-center gap-2" role="group" aria-label={o.name[lang]}>
                    <button type="button" className="flex size-10 items-center sm:size-9 justify-center rounded-md border bg-white disabled:opacity-40" aria-label={t("pubq.options.less")} disabled={n <= 0} onClick={() => set(o.id, n - 1)}>
                      <Minus className="size-4" aria-hidden="true" />
                    </button>
                    <span className="w-6 text-center text-sm tabular-nums" aria-live="polite">{n}</span>
                    <button type="button" className="flex size-10 items-center sm:size-9 justify-center rounded-md border bg-white disabled:opacity-40" aria-label={t("pubq.options.more")} disabled={o.maxQuantity > 0 && n >= o.maxQuantity} onClick={() => set(o.id, n + 1)}>
                      <Plus className="size-4" aria-hidden="true" />
                    </button>
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
