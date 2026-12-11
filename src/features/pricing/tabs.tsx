import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { DELIVERY_MODES, MODEL_OVERRIDE_KEYS, ROUNDING_RULES, withCardFee } from "@shared/pricingConfig";
import type { DeliveryConfig, DeliveryMode, ModelOverride, PricingConfig, Rates, RoundingRule, SeasonRange } from "@shared/pricingConfig";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, Field, Panel, QueryBoundary, SimpleSelect, TableWrap, tableCls, tdCls, thCls, trCls } from "@/features/inventory/shared";
import { NumInput, OptNumInput } from "./fields";
import "./i18n";

const ZonesEditor = lazy(() => import("./ZonesEditor"));

type Props = { cfg: PricingConfig; set: (next: PricingConfig) => void; canEdit: boolean };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now() + Math.random()));

// ---------- rates ----------
export function RatesTab({ cfg, set, canEdit }: Props) {
  const { t } = useTranslation();
  const r = cfg.rates;
  const up = (patch: Partial<Rates>) => set({ ...cfg, rates: { ...r, ...patch } });
  const MONEY = ["weeklyMin", "extraDay", "month", "extraMonth", "cleaning"];
  const num = (k: keyof Rates) => (
    <Field key={k} label={t(`pricing.rates.${k}`)} htmlFor={`r-${k}`} hint={MONEY.includes(k) ? t("pricing.rates.billedHint", { price: formatMoney(withCardFee(r[k] as number, r.cardFeePct)) }) : undefined}>
      <NumInput id={`r-${k}`} value={r[k] as number} disabled={!canEdit} onChange={(n) => up({ [k]: n } as Partial<Rates>)} />
    </Field>
  );
  return (
    <Panel title={t("pricing.rates.title")}>
      <fieldset disabled={!canEdit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(["weeklyMin", "extraDay", "month", "extraMonth", "cleaning", "insurancePct", "depositPct", "balanceHoursBeforeStart"] as const).map((k) => num(k))}
          <Field label={t("pricing.rates.cardFeePct")} htmlFor="r-cardFeePct" hint={t("pricing.rates.cardFeeHelp")}>
            <NumInput id="r-cardFeePct" value={r.cardFeePct ?? 3} disabled={!canEdit} onChange={(n) => up({ cardFeePct: n })} />
          </Field>
          <Field label={t("pricing.rates.rounding")} htmlFor="r-rounding" hint={t("pricing.rates.roundingHelp")}>
            <SimpleSelect
              id="r-rounding" value={r.rounding} disabled={!canEdit} onChange={(v) => up({ rounding: v as RoundingRule })}
              options={ROUNDING_RULES.map((x) => ({ value: x, label: t(`pricing.rates.roundings.${x}`) }))}
            />
          </Field>
        </div>
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Switch id="r-taxes" checked={r.taxesEnabled} disabled={!canEdit} onCheckedChange={(v) => up({ taxesEnabled: v })} />
            <Label htmlFor="r-taxes">{t("pricing.rates.taxesEnabled")}</Label>
          </div>
          {r.taxesEnabled && <div className="grid max-w-md gap-4 sm:grid-cols-2">{num("tpsPct")}{num("tvqPct")}</div>}
        </div>
      </fieldset>
    </Panel>
  );
}

// ---------- delivery ----------
export function DeliveryTab({ cfg, set, canEdit, marker }: Props & { marker: { lat: number; lng: number; label?: string } | null }) {
  const { t } = useTranslation();
  const d = cfg.delivery;
  const up = (patch: Partial<DeliveryConfig>) => set({ ...cfg, delivery: { ...d, ...patch } });
  const kmMode = d.mode !== "zone";
  const setDepot = (i: number, patch: Partial<DeliveryConfig["depots"][number]>) => up({ depots: d.depots.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const numField = (k: "perKmRate" | "minFee" | "roadFactor" | "fsaBoundaryKm" | "maxRadiusKm", hint?: string) => (
    <Field key={k} label={t(`pricing.delivery.${k}`)} htmlFor={`d-${k}`} hint={hint}>
      <NumInput id={`d-${k}`} value={d[k]} disabled={!canEdit} onChange={(n) => up({ [k]: n } as Partial<DeliveryConfig>)} />
    </Field>
  );
  return (
    <div className="space-y-4">
      <Panel title={t("pricing.delivery.title")}>
        <fieldset disabled={!canEdit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t("pricing.delivery.mode")} htmlFor="d-mode" className="sm:col-span-2">
              <SimpleSelect
                id="d-mode" value={d.mode} disabled={!canEdit} onChange={(v) => up({ mode: v as DeliveryMode })}
                options={DELIVERY_MODES.map((m) => ({ value: m, label: t(`pricing.delivery.modes.${m}`) }))}
              />
            </Field>
            {kmMode && numField("perKmRate")}
            {kmMode && numField("minFee")}
            {kmMode && numField("roadFactor")}
            {numField("fsaBoundaryKm", t("pricing.delivery.fsaBoundaryHelp"))}
            {numField("maxRadiusKm")}
          </div>
          {kmMode && (
            <div className="flex items-center gap-2">
              <Switch id="d-round" checked={d.roundTrip} disabled={!canEdit} onCheckedChange={(v) => up({ roundTrip: v })} />
              <Label htmlFor="d-round">{t("pricing.delivery.roundTrip")}</Label>
            </div>
          )}
        </fieldset>
      </Panel>
      <Panel
        title={t("pricing.delivery.depots")}
        actions={canEdit && (
          <Button size="sm" variant="outline" onClick={() => up({ depots: [...d.depots, { id: `depot-${uid().slice(0, 8)}`, name: t("pricing.delivery.newDepot"), lat: 45.5, lng: -73.6 }] })}>
            <Plus />{t("pricing.delivery.addDepot")}
          </Button>
        )}
      >
        {d.depots.length === 0 ? <EmptyState text={t("pricing.delivery.noDepots")} /> : (
          <ul className="space-y-3">
            {d.depots.map((p, i) => (
              <li key={p.id} className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
                <Field label={t("pricing.delivery.depotName")} htmlFor={`dp-n-${i}`}>
                  <Input id={`dp-n-${i}`} value={p.name} maxLength={200} disabled={!canEdit} onChange={(e) => setDepot(i, { name: e.target.value })} />
                </Field>
                <Field label={t("pricing.delivery.depotLat")} htmlFor={`dp-a-${i}`}>
                  <NumInput id={`dp-a-${i}`} min={-90} value={p.lat} disabled={!canEdit} onChange={(n) => n <= 90 && setDepot(i, { lat: n })} />
                </Field>
                <Field label={t("pricing.delivery.depotLng")} htmlFor={`dp-o-${i}`}>
                  <NumInput id={`dp-o-${i}`} min={-180} value={p.lng} disabled={!canEdit} onChange={(n) => n <= 180 && setDepot(i, { lng: n })} />
                </Field>
                {canEdit && (
                  <Button variant="ghost" size="icon" aria-label={t("pricing.delivery.removeDepot")} onClick={() => up({ depots: d.depots.filter((_, j) => j !== i) })}><Trash2 /></Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title={t("pricing.delivery.zonesTitle")}>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ZonesEditor cardFeePct={cfg.rates.cardFeePct} delivery={d} onChange={(next) => set({ ...cfg, delivery: next })} canEdit={canEdit} marker={marker} />
        </Suspense>
      </Panel>
    </div>
  );
}

// ---------- high season ----------
export function SeasonTab({ cfg, set, canEdit }: Props) {
  const { t } = useTranslation();
  const hs = cfg.highSeason;
  const up = (patch: Partial<PricingConfig["highSeason"]>) => set({ ...cfg, highSeason: { ...hs, ...patch } });
  const setRange = (i: number, patch: Partial<SeasonRange>) => up({ ranges: hs.ranges.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const year = new Date().getFullYear();
  const toggleRecurring = (i: number, rec: boolean) => {
    const x = hs.ranges[i];
    setRange(i, rec
      ? { recurring: true, start: x.start.slice(-5), end: x.end.slice(-5) }
      : { recurring: false, start: `${year}-${x.start.slice(-5)}`, end: `${year}-${x.end.slice(-5)}` });
  };
  const dateInput = (i: number, x: SeasonRange, k: "start" | "end") => (
    <Field label={x.recurring ? t(k === "start" ? "pricing.season.startMD" : "pricing.season.endMD") : t(`pricing.season.${k}`)} htmlFor={`hs-${k}-${i}`}>
      {x.recurring
        ? <Input id={`hs-${k}-${i}`} value={x[k]} placeholder="MM-DD" pattern="\d{2}-\d{2}" maxLength={5} disabled={!canEdit} onChange={(e) => setRange(i, { [k]: e.target.value })} />
        : <Input id={`hs-${k}-${i}`} type="date" value={x[k]} disabled={!canEdit} onChange={(e) => setRange(i, { [k]: e.target.value })} />}
    </Field>
  );
  return (
    <Panel
      title={t("pricing.season.title")}
      actions={canEdit && (
        <Button size="sm" variant="outline" onClick={() => up({ ranges: [...hs.ranges, { id: uid(), name: t("pricing.season.newName"), recurring: true, start: "07-01", end: "08-15", pct: 10 }] })}>
          <Plus />{t("pricing.season.add")}
        </Button>
      )}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Switch id="hs-on" checked={hs.enabled} disabled={!canEdit} onCheckedChange={(v) => up({ enabled: v })} />
          <Label htmlFor="hs-on">{t("pricing.season.enabled")}</Label>
        </div>
        <p className="text-sm text-muted-foreground">{t("pricing.season.help")}</p>
        {hs.ranges.length === 0 ? <EmptyState text={t("pricing.season.empty")} /> : (
          <ul className="space-y-3">
            {hs.ranges.map((x, i) => (
              <li key={x.id} role="group" aria-label={t("pricing.season.range", { n: i + 1 })} className="grid items-end gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[2fr_auto_1fr_1fr_1fr_auto]">
                <Field label={t("pricing.season.name")} htmlFor={`hs-n-${i}`}>
                  <Input id={`hs-n-${i}`} value={x.name} maxLength={200} disabled={!canEdit} onChange={(e) => setRange(i, { name: e.target.value })} />
                </Field>
                <div className="flex items-center gap-2 pb-2">
                  <Switch id={`hs-r-${i}`} checked={x.recurring} disabled={!canEdit} onCheckedChange={(v) => toggleRecurring(i, v)} />
                  <Label htmlFor={`hs-r-${i}`}>{t("pricing.season.recurring")}</Label>
                </div>
                {dateInput(i, x, "start")}
                {dateInput(i, x, "end")}
                <Field label={t("pricing.season.pct")} htmlFor={`hs-p-${i}`}>
                  <NumInput id={`hs-p-${i}`} min={-100} value={x.pct} disabled={!canEdit} onChange={(n) => setRange(i, { pct: n })} />
                </Field>
                {canEdit && <Button variant="ghost" size="icon" aria-label={t("pricing.season.remove")} onClick={() => up({ ranges: hs.ranges.filter((_, j) => j !== i) })}><Trash2 /></Button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ---------- per-model overrides ----------
export function OverridesTab({ cfg, set, canEdit }: Props) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["models"], queryFn: api.models.list });
  const setOv = (id: string, k: (typeof MODEL_OVERRIDE_KEYS)[number], v: number | undefined) => {
    const cur: ModelOverride = { ...(cfg.modelOverrides[id] ?? {}) };
    if (v === undefined) delete cur[k]; else cur[k] = v;
    const next = { ...cfg.modelOverrides };
    if (Object.keys(cur).length === 0) delete next[id]; else next[id] = cur;
    set({ ...cfg, modelOverrides: next });
  };
  return (
    <Panel title={t("pricing.overrides.title")}>
      <p className="mb-3 text-sm text-muted-foreground">{t("pricing.overrides.help")}</p>
      <QueryBoundary query={q} rows={3}>
        {(all) => { const models = all.filter((m) => m.kind !== "box"); return models.length === 0 ? <EmptyState text={t("pricing.overrides.noModels")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("pricing.overrides.model")}</th>
                  {MODEL_OVERRIDE_KEYS.map((k) => <th key={k} className={thCls}>{t(`pricing.overrides.fields.${k}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.id} className={trCls}>
                    <td className={`${tdCls} font-medium`}>{m.name}</td>
                    {MODEL_OVERRIDE_KEYS.map((k) => (
                      <td key={k} className={tdCls}>
                        <label htmlFor={`ov-${m.id}-${k}`} className="sr-only">{m.name} - {t(`pricing.overrides.fields.${k}`)}</label>
                        <OptNumInput
                          id={`ov-${m.id}-${k}`} value={cfg.modelOverrides[m.id]?.[k]} disabled={!canEdit}
                          placeholder={t("pricing.overrides.general", { value: formatMoney(cfg.rates[k]) })}
                          onChange={(v) => setOv(m.id, k, v)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ); }}
      </QueryBoundary>
    </Panel>
  );
}

// ---------- quote settings ----------
export function QuoteTab({ cfg, set, canEdit }: Props) {
  const { t } = useTranslation();
  const setD = (lang: "fr" | "en", v: string) => set({ ...cfg, disclaimer: { ...cfg.disclaimer, [lang]: v } });
  return (
    <Panel title={t("pricing.quote.title")}>
      <fieldset disabled={!canEdit} className="space-y-5">
        <Field label={t("pricing.quote.validDays")} htmlFor="q-valid" className="max-w-xs">
          <NumInput id="q-valid" value={cfg.rates.quoteValidDays} disabled={!canEdit} onChange={(n) => set({ ...cfg, rates: { ...cfg.rates, quoteValidDays: Math.round(n) } })} />
        </Field>
        <div>
          <h3 className="text-sm font-medium">{t("pricing.quote.disclaimerTitle")}</h3>
          <p className="mb-3 text-xs text-muted-foreground">{t("pricing.quote.disclaimerHelp")}</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label={t("pricing.quote.disclaimerFr")} htmlFor="q-dfr"><Textarea id="q-dfr" rows={7} value={cfg.disclaimer.fr} disabled={!canEdit} onChange={(e) => setD("fr", e.target.value)} /></Field>
            <Field label={t("pricing.quote.disclaimerEn")} htmlFor="q-den"><Textarea id="q-den" rows={7} value={cfg.disclaimer.en} disabled={!canEdit} onChange={(e) => setD("en", e.target.value)} /></Field>
          </div>
        </div>
      </fieldset>
    </Panel>
  );
}
