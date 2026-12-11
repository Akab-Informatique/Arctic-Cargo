import { z } from "zod";
import { withCardFee } from "../../shared/pricingConfig.ts";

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
  /** INTERNAL card-fee markup (%), baked into every computed amount before taxes. Never shown to customers; stripped from breakdown.rules. */
  cardFeePct?: number;
};

export const DEFAULT_RULES: PricingRules = {
  weeklyMin: 700, extraDay: 100, month: 1700, extraMonth: 1500, cleaning: 60,
  insurancePct: 16, depositPct: 25, taxesEnabled: true, tpsPct: 5, tvqPct: 9.975, balanceHoursBeforeStart: 48, cardFeePct: 3,
};

/** Settings keys (strings in the `settings` table) for each rule. */
export const RULE_SETTING_KEYS: Record<keyof PricingRules, string> = {
  weeklyMin: "price_weekly_min", extraDay: "price_extra_day", month: "price_month", extraMonth: "price_extra_month",
  cleaning: "price_cleaning", insurancePct: "price_insurance_pct", depositPct: "price_deposit_pct",
  taxesEnabled: "taxes_enabled", tpsPct: "tax_tps_pct", tvqPct: "tax_tvq_pct", balanceHoursBeforeStart: "balance_hours_before_start", cardFeePct: "price_card_fee_pct",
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
  | "base" | "extra_days" | "month" | "extra_months" | "season" | "cleaning" | "insurance" | "delivery" | "option" | "adjustment" | "manual" | "tps" | "tvq";
export type PriceLine = {
  kind: LineKind; quantity: number; unitAmount: number; amount: number; note?: string;
  /** Set when a manual override replaced the computed amount (see applyOverrides). */
  overridden?: boolean; computedAmount?: number; computedUnitAmount?: number;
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
  /** Manual overrides (staff): present only when some override is applied. */
  overrides?: PriceOverrides;
  computedSubtotal?: number; computedTotal?: number;
  /** No computed price existed: every amount is typed by staff. */
  manual?: boolean;
  /** Overridden line keys whose computed amount changed since the override was set (after a re-pricing). */
  overrideWarning?: string[];
};

/** Staff overrides. lines: key -> amount ($, before taxes). adjustment: free signed "Rabais / Ajustement" line. subtotalOverride: fixed pre-tax subtotal. */
export type PriceOverrides = { lines?: Record<string, number>; adjustment?: number | null; subtotalOverride?: number | null; reason?: string };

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
  const fee = r.cardFeePct ?? 0;
  const mk = (c: number) => Math.round(withCardFee(dollars(c), fee) * 100); // card-fee markup (same helper as every screen), rounded to the cent
  const rawBase = rentalBaseCents(days, r);
  // Markup applied per line (amounts and unit amounts), so every displayed line adds up to the total.
  const baseLines: PriceLine[] = rawBase.lines.map((l) => ({ ...l, unitAmount: dollars(mk(cents(l.unitAmount))), amount: dollars(mk(cents(l.amount))) }));
  const base = { total: baseLines.reduce((s, l) => s + cents(l.amount), 0), lines: baseLines };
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

  const clean = mk(cents(r.cleaning));
  if (clean > 0) { lines.push({ kind: "cleaning", quantity: 1, unitAmount: dollars(clean), amount: dollars(clean) }); subtotal += clean; }

  const waived = !!input.hasInsuranceProof;
  if (!waived && r.insurancePct > 0) {
    const ins = pct(rental, r.insurancePct);
    lines.push({ kind: "insurance", quantity: 1, unitAmount: dollars(ins), amount: dollars(ins), note: `${r.insurancePct}%` });
    subtotal += ins;
  }
  const del = roundCents(mk(cents(input.deliveryFee ?? 0)), rounding);
  if (del > 0) { lines.push({ kind: "delivery", quantity: 1, unitAmount: dollars(del), amount: dollars(del) }); subtotal += del; }

  // Options: after delivery, before taxes. The insurance % was computed on the rental only.
  let optionsCents = 0, optionsTaxable = 0;
  for (const o of input.options ?? []) {
    const unit = mk(cents(o.unitPrice));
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
    rules: (({ cardFeePct: _fee, ...rest }) => rest)(r) as PricingRules, // the markup never leaves the engine
  };
}

// ── Manual overrides ─────────────────────────────────────────────────────────
export const lineKey = (l: Pick<PriceLine, "kind" | "optionId">): string => (l.kind === "option" ? `option:${l.optionId ?? ""}` : l.kind);
const OVERRIDABLE_KINDS = ["base", "month", "extra_months", "extra_days", "season", "cleaning", "insurance", "delivery"];
const RANK: Record<string, number> = Object.fromEntries(OVERRIDABLE_KINDS.map((k, i) => [k, i]));
const RENTAL_KINDS = new Set(["base", "month", "extra_months", "extra_days", "season"]);

export const priceOverridesSchema = z.object({
  lines: z.record(z.string().max(80), z.number().min(0).max(10_000_000)).optional(),
  adjustment: z.number().min(-10_000_000).max(10_000_000).nullable().optional(),
  subtotalOverride: z.number().min(0).max(10_000_000).nullable().optional(),
  reason: z.string().max(500).optional(),
});

export function cleanOverrides(o: PriceOverrides | null | undefined): PriceOverrides | null {
  if (!o) return null;
  const lines: Record<string, number> = {};
  for (const [k, v] of Object.entries(o.lines ?? {})) {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && (OVERRIDABLE_KINDS.includes(k) || k.startsWith("option:"))) lines[k] = v;
  }
  const out: PriceOverrides = {};
  if (Object.keys(lines).length) out.lines = lines;
  if (typeof o.adjustment === "number" && Number.isFinite(o.adjustment) && o.adjustment !== 0) out.adjustment = o.adjustment;
  if (typeof o.subtotalOverride === "number" && Number.isFinite(o.subtotalOverride) && o.subtotalOverride >= 0) out.subtotalOverride = o.subtotalOverride;
  const reason = (o.reason ?? "").trim();
  if (reason) out.reason = reason;
  return out.lines || out.adjustment !== undefined || out.subtotalOverride !== undefined ? out : null;
}

type Assembled = Omit<PriceBreakdown, "days" | "seasonPct" | "insuranceWaived" | "balanceDueAt" | "rules">;
function assemble(lines: PriceLine[], r: PricingRules): Assembled {
  let subtotal = 0, nonTaxable = 0, optionsC = 0, rental = 0;
  for (const l of lines) {
    const c = cents(l.amount);
    subtotal += c;
    if (l.kind === "option") { optionsC += c; if (l.taxable === false) nonTaxable += c; }
    if (RENTAL_KINDS.has(l.kind)) rental += c;
  }
  const out = [...lines];
  let tps = 0, tvq = 0;
  if (r.taxesEnabled) {
    const base = Math.max(0, subtotal - nonTaxable);
    tps = pct(base, r.tpsPct); tvq = pct(base, r.tvqPct);
    out.push({ kind: "tps", quantity: 1, unitAmount: dollars(tps), amount: dollars(tps), note: `${r.tpsPct}%` });
    out.push({ kind: "tvq", quantity: 1, unitAmount: dollars(tvq), amount: dollars(tvq), note: `${r.tvqPct}%` });
  }
  const total = subtotal + tps + tvq;
  const deposit = pct(total, r.depositPct);
  return { lines: out, rentalBase: dollars(rental), optionsTotal: dollars(optionsC), subtotal: dollars(subtotal), tps: dollars(tps), tvq: dollars(tvq), total: dollars(total), deposit: dollars(deposit), balance: dollars(total - deposit) };
}

/** Strips manual lines/taxes and restores computed amounts. */
function rawLines(bd: PriceBreakdown): PriceLine[] {
  return bd.lines.filter((l) => !["tps", "tvq", "adjustment", "manual"].includes(l.kind)).map((l) => {
    if (l.computedAmount === undefined) return { ...l };
    const { overridden: _o, computedAmount, computedUnitAmount, ...rest } = l;
    return { ...rest, amount: computedAmount, unitAmount: computedUnitAmount ?? computedAmount };
  });
}

/**
 * Applies staff overrides to a breakdown (computed or already overridden) and recomputes subtotal, taxes (on the adjusted subtotal,
 * unless taxes are disabled), total, deposit and balance. Overridden lines keep the computed amount in computedAmount.
 */
export function applyOverrides(bd: PriceBreakdown, input: PriceOverrides | null | undefined): PriceBreakdown {
  const ov = cleanOverrides(input);
  const raw = rawLines(bd);
  const computed = assemble(raw, bd.rules);
  const { overrides: _a, computedSubtotal: _b, computedTotal: _c, ...rest } = bd;
  if (!ov) return { ...rest, ...computed };
  let lines: PriceLine[] = raw.map((l) => {
    const o = ov.lines?.[lineKey(l)];
    if (o === undefined) return l;
    return { ...l, amount: o, unitAmount: l.quantity > 1 ? dollars(Math.round(cents(o) / l.quantity)) : o, overridden: true, computedAmount: l.amount, computedUnitAmount: l.unitAmount };
  });
  for (const [k, v] of Object.entries(ov.lines ?? {})) {
    if (k.startsWith("option:") || lines.some((l) => lineKey(l) === k)) continue;
    lines.push({ kind: k as LineKind, quantity: 1, unitAmount: v, amount: v, overridden: true, computedAmount: 0, computedUnitAmount: 0 });
  }
  lines = lines.map((l, i) => ({ l, i })).sort((a, b) => (RANK[a.l.kind] ?? 99) - (RANK[b.l.kind] ?? 99) || a.i - b.i).map((x) => x.l);
  if (ov.adjustment) lines.push({ kind: "adjustment", quantity: 1, unitAmount: ov.adjustment, amount: ov.adjustment, note: ov.reason });
  if (ov.subtotalOverride != null) {
    const have = lines.reduce((s, l) => s + cents(l.amount), 0);
    const diff = cents(ov.subtotalOverride) - have;
    if (diff !== 0) lines.push({ kind: "manual", quantity: 1, unitAmount: dollars(diff), amount: dollars(diff), note: ov.reason });
  }
  return { ...rest, ...assemble(lines, bd.rules), overrides: ov, computedSubtotal: computed.subtotal, computedTotal: computed.total };
}

/** Breakdown without any computed price (e.g. 7' x 20' requests): zero lines staff can override. */
export function emptyBreakdown(rules: PricingRules, startAt: Date, endAt: Date): PriceBreakdown {
  const zero = (kind: LineKind): PriceLine => ({ kind, quantity: 1, unitAmount: 0, amount: 0 });
  return {
    ...applyOverrides({
      days: billableDays(startAt, endAt), lines: [zero("base"), zero("cleaning"), zero("insurance"), zero("delivery")], rentalBase: 0, optionsTotal: 0, insuranceWaived: false,
      subtotal: 0, tps: 0, tvq: 0, total: 0, deposit: 0, balance: 0, seasonPct: 0, rules,
      balanceDueAt: new Date(startAt.getTime() - rules.balanceHoursBeforeStart * 3600_000).toISOString(),
    }, null),
    manual: true,
  };
}

/** Overridden line keys whose computed amount differs between the previous stored pricing and a fresh computation. */
export function overrideDrift(prev: PriceBreakdown | null | undefined, fresh: PriceBreakdown): string[] {
  if (!prev?.overrides) return [];
  const prevMap = new Map(prev.lines.filter((l) => l.overridden).map((l) => [lineKey(l), l.computedAmount ?? 0]));
  const freshMap = new Map(rawLines(fresh).map((l) => [lineKey(l), l.amount]));
  return [...prevMap].filter(([k, v]) => cents(freshMap.get(k) ?? 0) !== cents(v)).map(([k]) => k);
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
