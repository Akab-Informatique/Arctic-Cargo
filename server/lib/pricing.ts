// Pricing engine: pure functions, all arithmetic in integer cents.
//
// ASSUMPTION (the client has not said when the monthly rate kicks in): the engine picks the CHEAPEST valid
// combination of "weekly minimum + extra days" and "k months (first month, then extra months) + remaining days
// at the daily rate". Examples with the default grid: 18-30 days -> 1 700 $ (one month); 45 days -> 3 200 $
// (1 month + 15 days at 100 $, same price as 2 months). On a tie the combination with fewer months wins.
// Delivery: the zone fee is billed once and covers the round trip (delivery + pickup).

export type PricingRules = {
  weeklyMin: number; // $ for 1..7 days
  extraDay: number; // $ per day after 7 days
  month: number; // $ for the first month (30 days)
  extraMonth: number; // $ per additional month
  cleaning: number; // $ per rental
  insurancePct: number; // % of the rental base
  depositPct: number; // % of the total, non-refundable
  taxesEnabled: boolean;
  tpsPct: number;
  tvqPct: number;
  balanceHoursBeforeStart: number; // full payment due this many hours before start
};

export const DEFAULT_RULES: PricingRules = {
  weeklyMin: 700, extraDay: 100, month: 1700, extraMonth: 1500, cleaning: 60,
  insurancePct: 16, depositPct: 25, taxesEnabled: true, tpsPct: 5, tvqPct: 9.975, balanceHoursBeforeStart: 48,
};

/** Settings keys (strings in the `settings` table) for each rule. */
export const RULE_SETTING_KEYS: Record<keyof PricingRules, string> = {
  weeklyMin: "price_weekly_min", extraDay: "price_extra_day", month: "price_month", extraMonth: "price_extra_month",
  cleaning: "price_cleaning", insurancePct: "price_insurance_pct", depositPct: "price_deposit_pct",
  taxesEnabled: "taxes_enabled", tpsPct: "tax_tps_pct", tvqPct: "tax_tvq_pct", balanceHoursBeforeStart: "balance_hours_before_start",
};
/** Rules a trailer model may override. */
export const MODEL_OVERRIDABLE = ["weeklyMin", "extraDay", "month", "extraMonth", "cleaning"] as const;

export function rulesFromSettings(settings: Record<string, string>, modelOverride: Record<string, number> = {}): PricingRules {
  const out: PricingRules = { ...DEFAULT_RULES };
  for (const k of Object.keys(RULE_SETTING_KEYS) as (keyof PricingRules)[]) {
    const raw = settings[RULE_SETTING_KEYS[k]];
    if (raw === undefined || raw === "") continue;
    if (k === "taxesEnabled") out.taxesEnabled = !["false", "0", "no", "non"].includes(raw.trim().toLowerCase());
    else if (Number.isFinite(Number(raw)) && Number(raw) >= 0) (out[k] as number) = Number(raw);
  }
  for (const k of MODEL_OVERRIDABLE) {
    const v = modelOverride[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
  }
  return out;
}

export type LineKind =
  | "base" | "extra_days" | "month" | "extra_months" | "season" | "cleaning" | "insurance" | "delivery" | "option" | "tps" | "tvq";
export type PriceLine = {
  kind: LineKind; quantity: number; unitAmount: number; amount: number; note?: string;
  /** Option lines only. */
  optionId?: string; name?: { fr: string; en: string }; taxable?: boolean;
};

/** An option selected for a rental, resolved against the catalog of the pricing version (see resolveOptions). */
export type ResolvedOption = {
  id: string; name: { fr: string; en: string }; unitPrice: number; billing: "flat" | "per_day"; quantity: number; taxable: boolean;
};

export type PriceBreakdown = {
  days: number;
  lines: PriceLine[];
  rentalBase: number; // base + extra days/months (insurance basis)
  optionsTotal: number; // $ before taxes, all options
  insuranceWaived: boolean;
  subtotal: number;
  tps: number;
  tvq: number;
  total: number;
  deposit: number;
  balance: number;
  balanceDueAt: string; // ISO
  seasonPct: number;
  rules: PricingRules;
};

export type PriceInput = {
  startAt: Date;
  endAt: Date;
  rules: PricingRules;
  deliveryFee?: number; // $, zone fee (round trip)
  /** Selected options: separate lines before taxes, never subject to the insurance %, taxed unless taxable is false. */
  options?: ResolvedOption[];
  hasInsuranceProof?: boolean;
  /** Average high-season % over the rental days (see seasonPctForRange). */
  seasonPct?: number;
  rounding?: "none" | "dollar" | "five" | "ten";
};

const STEP = { none: 0, dollar: 1, five: 5, ten: 10 } as const;
/** Rounds an amount in cents to the rule (nearest). */
export function roundCents(c: number, rule: keyof typeof STEP = "none"): number {
  const step = STEP[rule] * 100;
  return step ? Math.round(c / step) * step : c;
}

/** Average % of the high-season ranges over the days of a rental (days outside any range count 0). Ranges: MM-DD (recurring, may wrap) or YYYY-MM-DD. */
export function seasonPctForRange(
  startKey: string, days: number,
  cfg: { enabled: boolean; ranges: { recurring: boolean; start: string; end: string; pct: number }[] },
): number {
  if (!cfg.enabled || !cfg.ranges.length) return 0;
  let sum = 0;
  const d0 = new Date(`${startKey}T12:00:00Z`);
  for (let i = 0; i < days; i++) {
    const key = new Date(d0.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    const md = key.slice(5);
    let hit: number | null = null;
    for (const r of cfg.ranges) {
      const v = r.recurring ? r.start <= r.end ? md >= r.start && md <= r.end : md >= r.start || md <= r.end : key >= r.start && key <= r.end;
      if (v) { hit = r.pct; break; }
    }
    sum += hit ?? 0;
  }
  return sum / days;
}

const cents = (d: number) => Math.round(d * 100);
const dollars = (c: number) => c / 100;
const pct = (c: number, p: number) => Math.round((c * p) / 100);

/** Billable days: ceil(duration / 24 h), minimum 1. */
export function billableDays(startAt: Date, endAt: Date): number {
  const ms = endAt.getTime() - startAt.getTime();
  return Math.max(1, Math.ceil(ms / 86_400_000 - 1e-9));
}

/** Cheapest rental base for `days` (see the assumption above). Amounts in cents. */
export function rentalBaseCents(days: number, r: PricingRules): { total: number; lines: PriceLine[] } {
  const wk = cents(r.weeklyMin), xd = cents(r.extraDay), mo = cents(r.month), xm = cents(r.extraMonth);
  type Option = { total: number; months: number; extra: number };
  let best: Option | null = null;
  const maxMonths = Math.ceil(days / 30);
  for (let k = 0; k <= maxMonths; k++) {
    let o: Option;
    if (k === 0) {
      o = { total: wk + Math.max(0, days - 7) * xd, months: 0, extra: Math.max(0, days - 7) };
    } else {
      const extra = Math.max(0, days - 30 * k);
      o = { total: mo + (k - 1) * xm + extra * xd, months: k, extra };
    }
    if (!best || o.total < best.total) best = o;
  }
  const b = best!;
  const lines: PriceLine[] = [];
  if (b.months === 0) {
    lines.push({ kind: "base", quantity: 1, unitAmount: dollars(wk), amount: dollars(wk) });
  } else {
    lines.push({ kind: "month", quantity: 1, unitAmount: dollars(mo), amount: dollars(mo) });
    if (b.months > 1) lines.push({ kind: "extra_months", quantity: b.months - 1, unitAmount: dollars(xm), amount: dollars((b.months - 1) * xm) });
  }
  if (b.extra > 0) lines.push({ kind: "extra_days", quantity: b.extra, unitAmount: dollars(xd), amount: dollars(b.extra * xd) });
  return { total: b.total, lines };
}

export function computePrice(input: PriceInput): PriceBreakdown {
  const r = input.rules;
  const days = billableDays(input.startAt, input.endAt);
  const base = rentalBaseCents(days, r);
  const lines: PriceLine[] = [...base.lines];
  const rounding = input.rounding ?? "none";
  const seasonPct = input.seasonPct ?? 0;
  let rental = base.total;
  const seasonAdj = seasonPct ? pct(base.total, seasonPct) : 0;
  rental += seasonAdj;
  const roundDelta = roundCents(rental, rounding) - rental;
  rental += roundDelta;
  if (seasonAdj + roundDelta !== 0) {
    lines.push({ kind: "season", quantity: 1, unitAmount: dollars(seasonAdj + roundDelta), amount: dollars(seasonAdj + roundDelta), note: seasonPct ? `${Math.round(seasonPct * 100) / 100}%` : undefined });
  }
  let subtotal = rental;

  const clean = cents(r.cleaning);
  if (clean > 0) { lines.push({ kind: "cleaning", quantity: 1, unitAmount: dollars(clean), amount: dollars(clean) }); subtotal += clean; }

  const waived = !!input.hasInsuranceProof;
  if (!waived && r.insurancePct > 0) {
    const ins = pct(rental, r.insurancePct);
    lines.push({ kind: "insurance", quantity: 1, unitAmount: dollars(ins), amount: dollars(ins), note: `${r.insurancePct}%` });
    subtotal += ins;
  }
  const del = roundCents(cents(input.deliveryFee ?? 0), rounding);
  if (del > 0) { lines.push({ kind: "delivery", quantity: 1, unitAmount: dollars(del), amount: dollars(del) }); subtotal += del; }

  // Options: after delivery, before taxes. The insurance % was computed on the rental only.
  let optionsCents = 0, optionsTaxable = 0;
  for (const o of input.options ?? []) {
    const unit = cents(o.unitPrice);
    const qty = o.billing === "per_day" ? o.quantity * days : o.quantity;
    const amount = unit * qty;
    lines.push({ kind: "option", quantity: qty, unitAmount: dollars(unit), amount: dollars(amount), optionId: o.id, name: o.name, taxable: o.taxable, note: o.billing === "per_day" ? `${o.quantity} x ${days}` : undefined });
    optionsCents += amount;
    if (o.taxable) optionsTaxable += amount;
  }
  subtotal += optionsCents;
  const taxBase = subtotal - optionsCents + optionsTaxable;

  let tps = 0, tvq = 0;
  if (r.taxesEnabled) {
    tps = pct(taxBase, r.tpsPct);
    tvq = pct(taxBase, r.tvqPct);
    lines.push({ kind: "tps", quantity: 1, unitAmount: dollars(tps), amount: dollars(tps), note: `${r.tpsPct}%` });
    lines.push({ kind: "tvq", quantity: 1, unitAmount: dollars(tvq), amount: dollars(tvq), note: `${r.tvqPct}%` });
  }
  const total = subtotal + tps + tvq;
  const deposit = pct(total, r.depositPct);
  return {
    days, lines, rentalBase: dollars(rental), optionsTotal: dollars(optionsCents), seasonPct, insuranceWaived: waived,
    subtotal: dollars(subtotal), tps: dollars(tps), tvq: dollars(tvq), total: dollars(total),
    deposit: dollars(deposit), balance: dollars(total - deposit),
    balanceDueAt: new Date(input.startAt.getTime() - r.balanceHoursBeforeStart * 3600_000).toISOString(),
    rules: r,
  };
}

// ── Payments ─────────────────────────────────────────────────────────────────
export type PaymentStatus = "unpaid" | "deposit_paid" | "paid" | "overdue";
export type PaymentLike = { kind: string; amount: number };

/**
 * Deposit/balance figures for a rental. `total` is the effective total (manual override or computed).
 * - amountPaid = payments (deposit, balance, other) minus refunds.
 * - depositDue = deposit still to collect; balanceDue = whole amount still outstanding.
 * - status: paid > overdue (unpaid balance and balanceDueAt reached; never for cancelled rentals) > deposit_paid > unpaid.
 */
export function paymentSummary(p: {
  total: number; depositPct: number; startAt: Date; balanceHoursBeforeStart: number; payments: PaymentLike[]; now?: Date; cancelled?: boolean;
}) {
  const total = cents(p.total);
  const deposit = pct(total, p.depositPct);
  const paid = p.payments.reduce((s, x) => s + (x.kind === "refund" ? -cents(x.amount) : cents(x.amount)), 0);
  const balanceDueAt = new Date(p.startAt.getTime() - p.balanceHoursBeforeStart * 3600_000);
  const now = p.now ?? new Date();
  let status: PaymentStatus;
  if (paid >= total) status = "paid";
  else if (!p.cancelled && now.getTime() >= balanceDueAt.getTime()) status = "overdue";
  else if (deposit > 0 && paid >= deposit) status = "deposit_paid";
  else status = "unpaid";
  return {
    total: dollars(total),
    depositAmount: dollars(deposit),
    depositDue: dollars(Math.max(0, deposit - paid)),
    amountPaid: dollars(paid),
    balanceDue: dollars(Math.max(0, total - paid)),
    balanceDueAt: balanceDueAt.toISOString(),
    paymentStatus: status,
  };
}
