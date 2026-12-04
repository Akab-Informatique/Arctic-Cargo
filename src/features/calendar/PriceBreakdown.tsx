import { useTranslation } from "react-i18next";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { PaymentStatus, Quote } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import "./i18n";
import "./i18n.options";

const STATUS_CLASS: Record<PaymentStatus, string> = {
  unpaid: "bg-muted text-muted-foreground border-border",
  deposit_paid: "bg-primary/15 text-brand-deep border-primary/60",
  paid: "bg-success/15 text-success border-success/50",
  overdue: "bg-destructive/10 text-destructive border-destructive/50",
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn("border", STATUS_CLASS[status])}>{t(`pay.status.${status}`)}</Badge>;
}

function Row({ label, value, strong, className }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3", strong && "font-semibold", className)}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Price breakdown of a quote or of a stored rental pricing snapshot. */
export function PriceBreakdown({ quote, override, overrideReason }: { quote: Quote; override?: number | null; overrideReason?: string | null }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const hasOverride = override !== null && override !== undefined;
  const lines = quote.lines.filter((l) => l.kind !== "tps" && l.kind !== "tvq");
  const total = hasOverride ? override : quote.total;
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      {lines.map((l, i) => (
        <div key={`${l.kind}-${i}`} className="flex flex-col">
          <Row
            label={<>{l.kind === "option" && l.name ? l.name[lang] : t(`price.line.${l.kind}`)}{l.quantity > 1 ? <span className="text-muted-foreground"> ({t("price.qty", { qty: l.quantity, unit: formatMoney(l.unitAmount) })})</span> : null}</>}
            value={l.amount === 0 && l.kind === "insurance" ? t("price.insuranceWaived") : formatMoney(l.amount)}
          />
          {l.note ? <span className="text-xs text-muted-foreground">{l.note}</span> : null}
        </div>
      ))}
      <Row label={t("price.subtotal")} value={formatMoney(quote.subtotal)} className="border-t pt-1.5" />
      <Row label={t("price.tps")} value={formatMoney(quote.tps)} className="text-muted-foreground" />
      <Row label={t("price.tvq")} value={formatMoney(quote.tvq)} className="text-muted-foreground" />
      <Row label={hasOverride ? t("price.calculatedTotal") : t("price.total")} value={formatMoney(quote.total)} strong={!hasOverride} className={cn("border-t pt-1.5", hasOverride && "text-muted-foreground line-through")} />
      {hasOverride ? (
        <div className="rounded-md border border-warning/50 bg-warning/10 p-2">
          <Row label={t("price.overrideApplied")} value={formatMoney(total)} strong />
          {overrideReason ? <p className="mt-1 text-xs text-muted-foreground">{overrideReason}</p> : null}
        </div>
      ) : null}
      <div className="mt-1 flex flex-col gap-1 rounded-md bg-muted/50 p-2">
        <Row label={t("price.deposit")} value={formatMoney(quote.deposit)} />
        <Row label={t("price.balance")} value={formatMoney(hasOverride ? Math.max(0, total - quote.deposit) : quote.balance)} />
        {quote.balanceDueAt ? <p className="text-xs text-muted-foreground">{t("price.balanceDue", { date: formatDateTime(quote.balanceDueAt) })}</p> : null}
      </div>
    </div>
  );
}
