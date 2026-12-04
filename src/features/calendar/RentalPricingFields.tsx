import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Field, NativeSelect } from "./shared";
import { PriceBreakdown } from "./PriceBreakdown";
import { RentalOptionsEditor } from "./RentalOptions";
import type { SelectedOption } from "@shared/pricingConfig";
import "./i18n";
import "./i18n.quote";
import type { PriceOverrides, PricingSimPriced } from "@/lib/types";

function useDebouncedKey(key: string, ms: number): string {
  const [d, setD] = useState(key);
  useEffect(() => {
    const id = setTimeout(() => setD(key), ms);
    return () => clearTimeout(id);
  }, [key, ms]);
  return d;
}

export interface PricingState {
  zoneId: string;
  hasInsurance: boolean;
  turnaround: string;
  override: string;
  overrideReason: string;
  postalCode: string;
  deliveryNote: string;
  quoteId: string;
  /** Staff amount overrides (see PriceBreakdown); the server recomputes the totals. */
  overrides: PriceOverrides;
  /** Computed amounts saved with the rental (to warn when they changed). */
  baseline: Record<string, number>;
}

const POSTAL_RE = /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/;

export function PricingFields({ value, onChange, options, onOptions, trailerId, startIso, endIso, globalTurnaround, canOverride, locked, modelId }: {
  value: PricingState;
  onChange: (patch: Partial<PricingState>) => void;
  options: SelectedOption[];
  onOptions: (v: SelectedOption[]) => void;
  trailerId: string;
  startIso: string;
  endIso: string;
  globalTurnaround: number;
  canOverride: boolean;
  locked?: boolean;
  /** Model of the booking request being accepted: prices the rental before a trailer is chosen. */
  modelId?: string;
}) {
  const { t } = useTranslation();
  const zones = useQuery({ queryKey: ["delivery-zones", "active"], queryFn: () => api.deliveryZones.list(true), staleTime: 60_000 });
  const dk = useDebouncedKey(JSON.stringify([trailerId, startIso, endIso, value.zoneId, value.hasInsurance, value.postalCode.trim(), value.deliveryNote.trim(), options, trailerId ? "" : modelId ?? ""]), 400);
  const [dTrailer, dStart, dEnd, dZone, dIns, dPostal, dNote, dOpts, dModel] = JSON.parse(dk) as [string, string, string, string, boolean, string, string, SelectedOption[], string];
  const who = dTrailer ? { trailerId: dTrailer } : dModel ? { modelId: dModel } : {};
  const postalFilled = value.postalCode.trim() !== "";
  const postalOk = POSTAL_RE.test(dPostal);
  const ready = !!dStart && !!dEnd && dEnd > dStart;
  const quote = useQuery({
    queryKey: ["quote", dk],
    queryFn: async () => {
      if (postalOk) {
        return api.pricing.simulate({
          ...who, startAt: dStart, endAt: dEnd, postalCode: dPostal.toUpperCase(), address: dNote || undefined,
          hasInsuranceProof: dIns, options: dOpts, version: "published", save: true,
        });
      }
      return { outcome: "priced" as const, ...(await api.pricing.quote({ ...who, startAt: dStart, endAt: dEnd, zoneId: dZone || null, hasInsuranceProof: dIns, options: dOpts })) };
    },
    enabled: ready && (!postalFilled || postalOk),
    staleTime: 30_000,
  });
  const hasOv = !!(Object.keys(value.overrides.lines ?? {}).length || value.overrides.adjustment || value.overrides.subtotalOverride != null);
  const baseCallback = quote.data?.outcome === "callback";
  const needPreview = canOverride && ready && (hasOv || baseCallback);
  const ovKey = JSON.stringify([dk, value.overrides]);
  // Preview with the staff overrides (or a zero breakdown to type amounts into when no price can be computed); never saves a quote.
  const preview = useQuery({
    queryKey: ["quote", "overrides", ovKey],
    queryFn: async () => {
      const ovBody = { priceOverrides: value.overrides, manual: true };
      if (postalOk) {
        return api.pricing.simulate({
          ...who, startAt: dStart, endAt: dEnd, postalCode: dPostal.toUpperCase(), address: dNote || undefined,
          hasInsuranceProof: dIns, options: dOpts, version: "published", save: false, ...ovBody,
        });
      }
      return { outcome: "priced" as const, ...(await api.pricing.quote({ ...who, startAt: dStart, endAt: dEnd, zoneId: dZone || null, hasInsuranceProof: dIns, options: dOpts, ...ovBody })) };
    },
    enabled: needPreview && quote.isSuccess && (!postalFilled || postalOk),
    placeholderData: (prev) => prev,
    staleTime: 10_000,
  });
  const shown = needPreview && preview.data ? preview : quote;
  const qd = shown.data;
  const priced = qd && qd.outcome === "priced" ? (qd as PricingSimPriced) : null;
  const callback = qd && qd.outcome === "callback" ? qd : null;
  const newQuoteId = postalOk && priced?.quote ? priced.quote.id : "";
  useEffect(() => {
    if (value.quoteId !== newQuoteId) onChange({ quoteId: newQuoteId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newQuoteId]);
  const overrideNum = value.override.trim() === "" ? null : Number(value.override.replace(",", "."));
  const override = overrideNum !== null && isFinite(overrideNum) ? overrideNum : null;

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <h2 className="text-base">{t("price.title")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("price.postal")} hint={postalFilled && !postalOk ? <span className="text-destructive">{t("price.postalBad")}</span> : t("price.postalHint")}>
          <Input value={value.postalCode} maxLength={7} className="uppercase" disabled={locked} onChange={(e) => onChange({ postalCode: e.target.value })} />
        </Field>
        {postalFilled ? (
          <Field label={t("price.deliveryNote")}>
            <Input value={value.deliveryNote} maxLength={300} disabled={locked} onChange={(e) => onChange({ deliveryNote: e.target.value })} />
          </Field>
        ) : (
          <Field label={t("price.zoneLegacy")}>
            <NativeSelect value={value.zoneId} onChange={(e) => onChange({ zoneId: e.target.value })} disabled={locked}>
              <option value="">{t("price.noZone")}</option>
              {(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.name} · {formatMoney(z.fee)}</option>)}
            </NativeSelect>
          </Field>
        )}
        <Field label={t("price.turnaround")}>
          <Input type="number" min={0} max={720} step={1} value={value.turnaround} placeholder={t("price.turnaroundPlaceholder", { hours: globalTurnaround })} onChange={(e) => onChange({ turnaround: e.target.value })} />
        </Field>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox id="ins-proof" checked={value.hasInsurance} onCheckedChange={(c) => onChange({ hasInsurance: c === true })} className="mt-0.5" />
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="ins-proof">{t("price.insuranceProof")}</Label>
          <p className="text-xs text-muted-foreground">{t("price.insuranceHint")}</p>
        </div>
      </div>

      <RentalOptionsEditor value={options} onChange={onOptions} locked={locked} />

      {canOverride ? (
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Field label={t("price.override")}>
            <Input inputMode="decimal" value={value.override} onChange={(e) => onChange({ override: e.target.value })} />
          </Field>
          <Field label={t("price.overrideReason")} hint={t("price.overrideHint")}>
            <Textarea rows={2} value={value.overrideReason} maxLength={1000} required={override !== null} onChange={(e) => onChange({ overrideReason: e.target.value })} />
          </Field>
        </div>
      ) : null}

      <div className="rounded-md border bg-background p-3">
        {postalFilled && !postalOk ? <p className="text-sm text-muted-foreground">{t("price.postalBad")}</p>
          : !ready ? <p className="text-sm text-muted-foreground">{t("price.pickToQuote")}</p>
          : quote.isError ? <p role="alert" className="text-sm text-destructive">{errorMessage(quote.error, t) || t("price.quoteError")}</p>
          : callback ? (
            <p role="alert" className="rounded-md border border-warning/50 bg-warning/10 p-2 text-sm">{t("price.callbackWarning")}</p>
          ) : priced ? (
            <div className={shown.isFetching ? "opacity-60" : undefined}>
              <p className="mb-2 text-xs text-muted-foreground">
                {t("price.days", { count: priced.days })}{priced.quote ? ` · ${t("price.quoteNumber", { number: priced.quote.number })}` : ""}
              </p>
              <PriceBreakdown
                quote={priced} override={override} overrideReason={value.overrideReason}
                {...(canOverride && !locked ? { overrides: value.overrides, onOverrides: (o: PriceOverrides) => onChange({ overrides: o }), baseline: value.baseline } : {})}
              />
            </div>
          ) : <p className="text-sm text-muted-foreground">{t("price.calculating")}</p>}
      </div>
    </section>
  );
}
