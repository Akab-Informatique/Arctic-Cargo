import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatDate, formatMoney } from "@/lib/format";
import type { StoredQuote } from "@/lib/types";
import { Button } from "@/components/ui/button";
import "./i18n.quote";
import "@/features/calendar/i18n.options";

function Row({ label, value, strong }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 text-sm ${strong ? "font-semibold" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Full stored quote attached to a booking request (staff view). */
export function QuoteCard({ quote: q }: { quote: StoredQuote }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const b = q.breakdown;
  const lines = b?.lines ?? [];
  const geo = q.geo;
  const d = q.delivery;
  const dPriced = d && d.outcome === "priced" ? d : null;
  const dCallback = d && d.outcome === "callback" ? d : null;
  const km = dPriced?.km ?? dCallback?.km ?? null;
  const disclaimer = q.disclaimer ? q.disclaimer[lang] : "";
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base">{t("bq.title")} {q.number}</h2>
        <Button asChild size="sm" variant="outline"><a href={`/api/pricing/quotes/${q.id}/pdf`} target="_blank" rel="noreferrer"><ExternalLink />{t("bq.pdf")}</a></Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("bq.number")} : {q.number}{q.validUntil ? ` · ${t("bq.validUntil")} ${formatDate(q.validUntil.slice(0, 10))}` : ""} · {t(`bq.outcomes.${q.outcome}`)}
      </p>
      {q.firstName || q.lastName || q.phone || q.company ? (
        <p className="text-sm">
          <span className="font-medium">{`${q.firstName ?? ""} ${q.lastName ?? ""}`.trim()}</span>
          {q.company ? ` · ${q.company}` : ""}
          {q.phone ? <> · <a className="text-primary underline" href={`tel:${q.phone}`}>{q.phone}</a></> : null}
        </p>
      ) : null}
      {q.outcome === "callback" || dCallback ? (
        <p role="alert" className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
          {t("bq.callback")}{dCallback ? ` (${t(`bq.callbackReason.${dCallback.reason}`, { defaultValue: dCallback.reason })})` : ""}
        </p>
      ) : null}
      <div className="grid gap-5 md:grid-cols-2">
        {lines.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {lines.filter((l) => l.kind !== "tps" && l.kind !== "tvq").map((l, i) => (
              <div key={`${l.kind}-${i}`} className="flex flex-col">
                <Row label={<>{l.kind === "option" && l.name ? l.name[lang] : t(`bq.line.${l.kind}`)}{l.quantity > 1 ? <span className="text-muted-foreground"> × {l.quantity}</span> : null}</>} value={formatMoney(l.amount)} />
                {l.note ? <span className="text-xs text-muted-foreground">{l.note}</span> : null}
              </div>
            ))}
            {b?.subtotal != null ? <div className="border-t pt-1.5"><Row label={t("bq.subtotal")} value={formatMoney(b.subtotal)} /></div> : null}
            {lines.filter((l) => l.kind === "tps" || l.kind === "tvq").map((l) => <Row key={l.kind} label={t(`bq.line.${l.kind}`)} value={formatMoney(l.amount)} />)}
            {q.total != null ? <div className="border-t pt-1.5"><Row label={t("bq.total")} value={formatMoney(q.total)} strong /></div> : null}
            {q.deposit != null ? <Row label={t("bq.deposit")} value={formatMoney(q.deposit)} /> : null}
            {q.total != null && q.deposit != null ? <Row label={t("bq.balance")} value={formatMoney(Math.max(0, q.total - q.deposit))} /> : null}
          </div>
        ) : <div />}
        <div className="flex flex-col gap-1.5 rounded-md bg-muted/50 p-3 text-sm">
          <p className="font-medium">{t("bq.geo")}</p>
          <Row label={t("bq.postalCode")} value={geo?.postalCode ?? (q.inputs.postalCode as string | undefined) ?? "—"} />
          <Row label={t("bq.precision")} value={geo?.precision ?? "—"} />
          <Row label={t("bq.zone")} value={dPriced?.zoneName ?? "—"} />
          <Row label={t("bq.km")} value={km != null ? `${Math.round(km)} km` : "—"} />
          {dPriced ? <Row label={t("bq.fee")} value={formatMoney(dPriced.fee)} /> : null}
          <Row label={t("bq.outcome")} value={t(`bq.outcomes.${q.outcome}`)} />
        </div>
      </div>
      {disclaimer ? <p className="border-t pt-2 text-xs text-muted-foreground"><span className="font-medium">{t("bq.disclaimer")} : </span>{disclaimer}</p> : null}
    </section>
  );
}
