import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Pencil, Plus, RotateCcw, X } from "lucide-react";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { PaymentStatus, PriceOverrides, Quote, QuoteLine } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

const keyOf = (l: Pick<QuoteLine, "kind" | "optionId">) => (l.kind === "option" ? `option:${l.optionId ?? ""}` : l.kind);
const parseAmount = (v: string): number | null => {
  const n = Number(v.trim().replace(/\s/g, "").replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

/** Inline amount input shown after a click on a pencil. Enter applies, Escape cancels. */
function AmountEditor({ initial, allowNegative, onSave, onCancel, label }: { initial: number; allowNegative?: boolean; onSave: (n: number) => void; onCancel: () => void; label: string }) {
  const { t } = useTranslation();
  const [v, setV] = useState(String(initial));
  const n = parseAmount(v);
  const ok = n !== null && (allowNegative || n >= 0);
  const commit = () => { if (ok) onSave(n); };
  return (
    <span className="flex items-center gap-1">
      <Input
        autoFocus inputMode="decimal" aria-label={label} value={v} className="h-7 w-24 text-right tabular-nums"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") { e.preventDefault(); onCancel(); } }}
      />
      <Button type="button" variant="ghost" size="icon-sm" disabled={!ok} onClick={commit} aria-label={t("price.edit.apply")}><Check /></Button>
      <Button type="button" variant="ghost" size="icon-sm" onClick={onCancel} aria-label={t("common.cancel")}><X /></Button>
    </span>
  );
}

const ADJUST = "__adjustment";
const SUBTOTAL = "__subtotal";

/**
 * Price breakdown of a quote or of a stored rental pricing snapshot. With `onOverrides`, staff get a pencil next to each line
 * (plus the subtotal and a free "Rabais / Ajustement" line); the server recomputes everything from the overrides.
 * `baseline` = computed amounts saved with the rental, to warn when the computed values changed since.
 */
export function PriceBreakdown({ quote, override, overrideReason, overrides, onOverrides, baseline }: {
  quote: Quote; override?: number | null; overrideReason?: string | null;
  overrides?: PriceOverrides; onOverrides?: (o: PriceOverrides) => void; baseline?: Record<string, number>;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const [editing, setEditing] = useState<string | null>(null);
  const hasOverride = override !== null && override !== undefined;
  const editable = !!onOverrides;
  const lines = quote.lines.filter((l) => l.kind !== "tps" && l.kind !== "tvq");
  const total = hasOverride ? override : quote.total;
  const ov = overrides ?? quote.overrides ?? {};
  const hasAny = !!(Object.keys(ov.lines ?? {}).length || ov.adjustment || ov.subtotalOverride != null);
  const set = (patch: Partial<PriceOverrides>) => { onOverrides?.({ ...ov, ...patch }); setEditing(null); };
  const setLine = (key: string, amount: number | null) => {
    const next = { ...(ov.lines ?? {}) };
    if (amount === null) delete next[key]; else next[key] = amount;
    set({ lines: next });
  };
  const drift = [...new Set([
    ...(quote.overrideWarning ?? []),
    ...lines.filter((l) => l.overridden && baseline && keyOf(l) in baseline && Math.abs((l.computedAmount ?? 0) - baseline[keyOf(l)]) > 0.004).map(keyOf),
  ])];
  const hasAdjustLine = lines.some((l) => l.kind === "adjustment");

  const pencil = (key: string, label: string) => editable && editing !== key ? (
    <Button type="button" variant="ghost" size="icon-sm" className="size-6 text-muted-foreground" aria-label={t("price.edit.edit", { label })} title={t("price.edit.edit", { label })} onClick={() => setEditing(key)}><Pencil className="size-3.5" /></Button>
  ) : null;
  const reset = (label: string, onReset: () => void) => editable ? (
    <Button type="button" variant="ghost" size="icon-sm" className="size-6 text-muted-foreground" aria-label={t("price.edit.reset", { label })} title={t("price.edit.reset", { label })} onClick={onReset}><RotateCcw className="size-3.5" /></Button>
  ) : null;
  const badge = <Badge variant="outline" className="border-warning/50 bg-warning/10 text-xs font-normal">{t("price.edit.badge")}</Badge>;

  return (
    <div className="flex flex-col gap-1.5 text-sm">
      {quote.manual ? <p className="rounded-md border border-warning/50 bg-warning/10 p-2 text-xs">{t("price.edit.manualOnly")}</p> : null}
      {drift.length ? (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/10 p-2 text-xs"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{t("price.edit.drift")}</p>
      ) : null}
      {lines.map((l, i) => {
        const key = keyOf(l);
        const label = l.kind === "option" && l.name ? l.name[lang] : t(`price.line.${l.kind}`);
        const isAdjust = l.kind === "adjustment", isManual = l.kind === "manual";
        const editKey = isAdjust ? ADJUST : key;
        const canEdit = editable && !isManual;
        return (
          <div key={`${l.kind}-${i}`} className="flex flex-col">
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex flex-wrap items-center gap-1.5">
                {label}
                {l.quantity > 1 && !l.overridden ? <span className="text-muted-foreground"> ({t("price.qty", { qty: l.quantity, unit: formatMoney(l.unitAmount) })})</span> : null}
                {l.overridden || isManual ? badge : null}
              </span>
              {canEdit && editing === editKey ? (
                <AmountEditor
                  initial={l.amount} allowNegative={isAdjust} label={label}
                  onSave={(n) => (isAdjust ? set({ adjustment: n === 0 ? null : n }) : setLine(key, n))} onCancel={() => setEditing(null)}
                />
              ) : (
                <span className="flex items-center gap-1 tabular-nums">
                  {l.overridden && l.computedAmount !== undefined ? <span className="text-xs text-muted-foreground line-through">{formatMoney(l.computedAmount)}</span> : null}
                  <span>{l.amount === 0 && l.kind === "insurance" && !l.overridden ? t("price.insuranceWaived") : formatMoney(l.amount)}</span>
                  {canEdit ? pencil(editKey, label) : null}
                  {canEdit && l.overridden ? reset(label, () => setLine(key, null)) : null}
                  {canEdit && isAdjust ? reset(label, () => set({ adjustment: null })) : null}
                  {isManual ? reset(label, () => set({ subtotalOverride: null })) : null}
                </span>
              )}
            </div>
            {l.note && !isAdjust && !isManual ? <span className="text-xs text-muted-foreground">{l.note}</span> : null}
          </div>
        );
      })}
      {editable && !hasAdjustLine ? (
        editing === ADJUST ? (
          <div className="flex items-center justify-between gap-3">
            <span>{t("price.line.adjustment")}</span>
            <AmountEditor initial={0} allowNegative label={t("price.line.adjustment")} onSave={(n) => set({ adjustment: n === 0 ? null : n })} onCancel={() => setEditing(null)} />
          </div>
        ) : (
          <Button type="button" variant="ghost" size="xs" className="w-fit text-muted-foreground" onClick={() => setEditing(ADJUST)}><Plus />{t("price.edit.addAdjustment")}</Button>
        )
      ) : null}
      <div className="flex items-baseline justify-between gap-3 border-t pt-1.5">
        <span className="flex flex-wrap items-center gap-1.5">{t("price.subtotal")}{ov.subtotalOverride != null ? badge : null}</span>
        {editable && editing === SUBTOTAL ? (
          <AmountEditor initial={quote.subtotal} label={t("price.subtotal")} onSave={(n) => set({ subtotalOverride: n })} onCancel={() => setEditing(null)} />
        ) : (
          <span className="flex items-center gap-1 tabular-nums">
            {ov.subtotalOverride != null && quote.computedSubtotal !== undefined ? <span className="text-xs text-muted-foreground line-through">{formatMoney(quote.computedSubtotal)}</span> : null}
            {formatMoney(quote.subtotal)}
            {pencil(SUBTOTAL, t("price.subtotal"))}
          </span>
        )}
      </div>
      <Row label={t("price.tps")} value={formatMoney(quote.tps)} className="text-muted-foreground" />
      <Row label={t("price.tvq")} value={formatMoney(quote.tvq)} className="text-muted-foreground" />
      <Row label={hasOverride ? t("price.calculatedTotal") : t("price.total")} value={formatMoney(quote.total)} strong={!hasOverride} className={cn("border-t pt-1.5", hasOverride && "text-muted-foreground line-through")} />
      {editable && hasAny ? (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("price.edit.reason")}
          <Input value={ov.reason ?? ""} maxLength={500} placeholder={t("price.edit.reasonPlaceholder")} onChange={(e) => onOverrides?.({ ...ov, reason: e.target.value })} />
        </label>
      ) : ov.reason ? <p className="text-xs text-muted-foreground">{t("price.edit.reason")} : {ov.reason}</p> : null}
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
