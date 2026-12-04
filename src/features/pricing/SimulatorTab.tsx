import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { DeliveryOutcome, GeoResult } from "@shared/pricingConfig";
import { api } from "@/lib/api";
import type { PricingSimResult } from "@/lib/types";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PriceBreakdown } from "@/features/calendar/PriceBreakdown";
import { EmptyState, Field, NONE, Panel, Pill, QueryBoundary, SimpleSelect, TableWrap, tableCls, tdCls, thCls, trCls, useMutate } from "@/features/inventory/shared";
import "./i18n";

type Marker = { lat: number; lng: number; label?: string } | null;

const pad = (n: number) => String(n).padStart(2, "0");
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function defaults() {
  const s = new Date();
  s.setDate(s.getDate() + 1);
  s.setHours(9, 0, 0, 0);
  const e = new Date(s);
  e.setDate(e.getDate() + 7);
  return { start: local(s), end: local(e) };
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm">{children}</dd></div>
  );
}

function GeoDelivery({ geo, delivery }: { geo: GeoResult | null; delivery: DeliveryOutcome | null }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Info label={t("pricing.sim.geo")}>
          {geo?.ok ? (geo.label || geo.postalCode) : <span className="text-muted-foreground">{geo?.reason ?? t("pricing.sim.notGeocoded")}</span>}
        </Info>
        {geo?.ok && geo.precision && <Info label={t("pricing.sim.precision")}>{t(`pricing.sim.precisions.${geo.precision}`)}</Info>}
        {geo?.ok && geo.source && <Info label={t("pricing.sim.source")}>{t(`pricing.sim.sources.${geo.source}`)}</Info>}
        {delivery?.outcome === "priced" && (
          <>
            <Info label={t("pricing.sim.mode")}>{t(`pricing.delivery.modes.${delivery.mode}`)}</Info>
            <Info label={t("pricing.sim.matchedZone")}>{delivery.zoneName ?? t("pricing.sim.noZone")}</Info>
            <Info label={t("pricing.sim.km")}>
              {delivery.km !== null ? t("pricing.sim.kmValue", { km: Math.round(delivery.km * 10) / 10, source: delivery.kmSource ? t(`pricing.sim.kmSources.${delivery.kmSource}`) : "-" }) : "—"}
            </Info>
            <Info label={t("pricing.sim.depot")}>{delivery.depot ?? "—"}</Info>
            <Info label={t("pricing.sim.fee")}>{formatMoney(delivery.fee)}</Info>
          </>
        )}
      </dl>
    </div>
  );
}

function Result({ r }: { r: PricingSimResult }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill tone={r.outcome === "priced" ? "ok" : "warning"}>{t(r.outcome === "priced" ? "pricing.sim.priced" : "pricing.sim.callback")}</Pill>
        <span className="text-muted-foreground">{t("pricing.sim.versionUsed", { status: t(`pricing.history.statuses.${r.versionStatus}`) })}</span>
        {r.outcome === "priced" && <span className="text-muted-foreground">{t("pricing.sim.days", { count: r.days })}</span>}
      </div>
      {r.outcome === "callback" && (
        <p role="alert" className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
          <span className="font-medium">{t("pricing.sim.reason")} : </span>
          {t(`pricing.sim.reasons.${r.reason}`, { defaultValue: r.reason })}
        </p>
      )}
      {r.outcome === "priced" && (
        <div className="max-w-md"><PriceBreakdown quote={r} /></div>
      )}
      {(r.geo || r.delivery) && <GeoDelivery geo={r.geo} delivery={r.delivery} />}
      {r.outcome === "priced" && r.quote && <p className="text-xs text-muted-foreground">{t("pricing.sim.quoteNumber", { number: r.quote.number, date: formatDate(r.quote.validUntil) })}</p>}
      {r.outcome === "priced" && (
        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("pricing.sim.disclaimer")}</h3>
          <p className="text-xs text-muted-foreground">{r.disclaimer[lang]}</p>
        </div>
      )}
    </div>
  );
}

function RecentQuotes() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["pricing", "quotes"], queryFn: () => api.pricing.quotes(30) });
  return (
    <Panel title={t("pricing.sim.recent")}>
      <QueryBoundary query={q} rows={3}>
        {({ items }) => items.length === 0 ? <EmptyState text={t("pricing.sim.recentEmpty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  {(["number", "sourceCol", "outcome", "contact", "total", "model", "dates", "created"] as const).map((k) => (
                    <th key={k} className={thCls}>{k === "model" ? t("pricing.sim.model") : t(`pricing.sim.${k}`)}</th>
                  ))}
                  <th className={thCls}>{t("pricing.sim.pdf")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((x) => (
                  <tr key={x.id} className={trCls}>
                    <td className={`${tdCls} font-medium`}>{x.number}</td>
                    <td className={tdCls}>{t(`pricing.sim.sources2.${x.source}`)}</td>
                    <td className={tdCls}><Pill tone={x.outcome === "priced" ? "ok" : "warning"}>{t(`pricing.sim.outcomes.${x.outcome}`)}</Pill></td>
                    <td className={tdCls}>
                      {x.firstName || x.lastName ? <div className="font-medium">{`${x.firstName} ${x.lastName}`.trim()}</div> : "—"}
                      {x.company ? <div className="text-xs text-muted-foreground">{x.company}</div> : null}
                      {x.phone ? <a className="text-xs text-primary underline" href={`tel:${x.phone}`}>{x.phone}</a> : null}
                    </td>
                    <td className={`${tdCls} tabular-nums`}>{x.total === null ? "—" : formatMoney(x.total)}</td>
                    <td className={tdCls}>{x.modelName ?? "—"}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{formatDate(x.startAt)} – {formatDate(x.endAt)}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{formatDateTime(x.createdAt)}</td>
                    <td className={tdCls}>
                      {x.outcome === "priced" ? <a className="text-primary underline" href={`/api/pricing/quotes/${x.id}/pdf`} target="_blank" rel="noreferrer">{t("pricing.sim.pdf")}</a> : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
    </Panel>
  );
}

export function SimulatorTab({ hasDraft, dirty, onMarker }: { hasDraft: boolean; dirty: boolean; onMarker: (m: Marker) => void }) {
  const { t } = useTranslation();
  const d = useState(defaults)[0];
  const [start, setStart] = useState(d.start);
  const [end, setEnd] = useState(d.end);
  const [modelId, setModelId] = useState(NONE);
  const [postal, setPostal] = useState("");
  const [address, setAddress] = useState("");
  const [proof, setProof] = useState(false);
  const [version, setVersion] = useState<"draft" | "published">(hasDraft ? "draft" : "published");
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<PricingSimResult | null>(null);
  const models = useQuery({ queryKey: ["models"], queryFn: api.models.list });

  const run = useMutate(
    () => api.pricing.simulate({
      modelId: modelId === NONE ? undefined : modelId, startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString(),
      postalCode: postal.trim() || undefined, address: address.trim() || undefined, hasInsuranceProof: proof, version, save: false,
    }),
    {
      onSuccess: (r) => {
        setResult(r);
        onMarker(r.geo?.ok && r.geo.lat !== null && r.geo.lng !== null ? { lat: r.geo.lat, lng: r.geo.lng, label: r.geo.postalCode ?? undefined } : null);
      },
    },
  );
  const submit = () => {
    if (!start || !end) return setErr(t("pricing.sim.needDates"));
    if (new Date(end) <= new Date(start)) return setErr(t("pricing.sim.invalidDates"));
    setErr(null);
    run.mutate();
  };

  return (
    <div className="space-y-4">
      <Panel title={t("pricing.sim.title")}>
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t("pricing.sim.start")} htmlFor="sm-start"><Input id="sm-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label={t("pricing.sim.end")} htmlFor="sm-end"><Input id="sm-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            <Field label={t("pricing.sim.model")} htmlFor="sm-model">
              <SimpleSelect
                id="sm-model" value={modelId} onChange={setModelId}
                options={[{ value: NONE, label: t("pricing.sim.anyModel") }, ...(models.data ?? []).map((m) => ({ value: m.id, label: m.name }))]}
              />
            </Field>
            <Field label={t("pricing.sim.postalCode")} htmlFor="sm-postal"><Input id="sm-postal" value={postal} maxLength={10} placeholder="J7Z 1A1" onChange={(e) => setPostal(e.target.value)} /></Field>
            <Field label={t("pricing.sim.address")} htmlFor="sm-address" className="sm:col-span-2">
              <Textarea id="sm-address" rows={1} value={address} onChange={(e) => setAddress(e.target.value)} />
            </Field>
            <Field label={t("pricing.sim.version")} htmlFor="sm-version">
              <SimpleSelect
                id="sm-version" value={version} onChange={(v) => setVersion(v as "draft" | "published")}
                options={[{ value: "draft", label: t("pricing.sim.draft") }, { value: "published", label: t("pricing.sim.publishedVersion") }]}
              />
            </Field>
            <div className="flex items-center gap-2 pb-2">
              <Checkbox id="sm-proof" checked={proof} onCheckedChange={(v) => setProof(v === true)} />
              <Label htmlFor="sm-proof">{t("pricing.sim.insuranceProof")}</Label>
            </div>
          </div>
          {version === "draft" && (
            <p className="text-xs text-muted-foreground">
              {hasDraft ? (dirty ? t("pricing.sim.draftNote") : "") : t("pricing.sim.noDraftYet")}
            </p>
          )}
          {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
          <Button type="submit" disabled={run.isPending}>{run.isPending ? t("pricing.sim.running") : t("pricing.sim.run")}</Button>
        </form>
      </Panel>
      {result && <Panel title={t("pricing.sim.title")}><Result r={result} /></Panel>}
      <RecentQuotes />
    </div>
  );
}
