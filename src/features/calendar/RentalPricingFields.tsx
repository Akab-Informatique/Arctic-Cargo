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
import "./i18n";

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
}

export function PricingFields({ value, onChange, trailerId, startIso, endIso, globalTurnaround, canOverride, locked }: {
  value: PricingState;
  onChange: (patch: Partial<PricingState>) => void;
  trailerId: string;
  startIso: string;
  endIso: string;
  globalTurnaround: number;
  canOverride: boolean;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const zones = useQuery({ queryKey: ["delivery-zones", "active"], queryFn: () => api.deliveryZones.list(true), staleTime: 60_000 });
  const dk = useDebouncedKey(JSON.stringify([trailerId, startIso, endIso, value.zoneId, value.hasInsurance]), 400);
  const [dTrailer, dStart, dEnd, dZone, dIns] = JSON.parse(dk) as [string, string, string, string, boolean];
  const ready = !!dTrailer && !!dStart && !!dEnd && dEnd > dStart;
  const quote = useQuery({
    queryKey: ["quote", dk],
    queryFn: () => api.pricing.quote({ trailerId: dTrailer, startAt: dStart, endAt: dEnd, zoneId: dZone || null, hasInsuranceProof: dIns }),
    enabled: ready,
    staleTime: 30_000,
  });
  const overrideNum = value.override.trim() === "" ? null : Number(value.override.replace(",", "."));
  const override = overrideNum !== null && isFinite(overrideNum) ? overrideNum : null;

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <h2 className="text-base">{t("price.title")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("price.zone")}>
          <NativeSelect value={value.zoneId} onChange={(e) => onChange({ zoneId: e.target.value })} disabled={locked}>
            <option value="">{t("price.noZone")}</option>
            {(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.name} · {formatMoney(z.fee)}</option>)}
          </NativeSelect>
        </Field>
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
        {!ready ? <p className="text-sm text-muted-foreground">{t("price.pickToQuote")}</p>
          : quote.isError ? <p role="alert" className="text-sm text-destructive">{errorMessage(quote.error, t) || t("price.quoteError")}</p>
          : quote.data ? (
            <div className={quote.isFetching ? "opacity-60" : undefined}>
              <p className="mb-2 text-xs text-muted-foreground">{t("price.days", { count: quote.data.days })}</p>
              <PriceBreakdown quote={quote.data} override={override} overrideReason={value.overrideReason} />
            </div>
          ) : <p className="text-sm text-muted-foreground">{t("price.calculating")}</p>}
      </div>
    </section>
  );
}
