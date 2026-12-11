// DB-bound helpers for pricing, payments and notifications of rentals.
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { bad } from "./http.ts";
import { paymentSummary, type PriceBreakdown, type PricingRules } from "./pricing.ts";
import { computeQuote, pricingModelId, rulesForConfig } from "./quotes.ts";
import { publishedConfig } from "./pricingVersions.ts";
import type { Q } from "./scheduling.ts";

type Rental = typeof schema.rentals.$inferSelect;
type Customer = typeof schema.customers.$inferSelect;

export async function readAllSettings(q: Q = db()): Promise<Record<string, string>> {
  const rows = await q.select().from(schema.settings);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function zoneFee(q: Q, zoneId: string | null | undefined): Promise<number> {
  if (!zoneId) return 0;
  const [z] = await q.select().from(schema.deliveryZones).where(eq(schema.deliveryZones.id, zoneId));
  if (!z) throw bad("Zone de livraison inconnue", "unknown_zone");
  return Number(z.fee);
}

/** Rules of the PUBLISHED pricing version for a model. */
export async function rulesForModel(_q: Q, modelId: string | null | undefined): Promise<PricingRules> {
  return rulesForConfig((await publishedConfig(_q)).config, await pricingModelId(modelId, _q));
}

export type QuoteInput = {
  modelId?: string | null; trailerId?: string | null; startAt: Date; endAt: Date; zoneId?: string | null; hasInsuranceProof?: boolean;
  /** Delivery fee frozen from a linked quote (postal-code pricing). */
  fixedDeliveryFee?: number | null;
  options?: { id: string; quantity: number }[] | null;
  /** Option ids that may stay selected although deactivated since (existing rental). */
  allowInactiveOptions?: string[];
  /** Price without the card markup (bank transfer, setting transfer_remove_card_fee). */
  noCardFee?: boolean;
};

/** Breakdown of the published version (legacy flat zone fee or a frozen quote delivery fee; no geocoding here). */
export async function buildQuote(q: Q, i: QuoteInput): Promise<PriceBreakdown> {
  let modelId = i.modelId ?? null;
  if (i.trailerId) {
    const [t] = await q.select({ modelId: schema.trailers.modelId }).from(schema.trailers).where(eq(schema.trailers.id, i.trailerId));
    if (!t) throw bad("Remorque inconnue", "unknown_trailer");
    modelId = t.modelId;
  }
  const r = await computeQuote({ modelId, startAt: i.startAt, endAt: i.endAt, zoneId: i.zoneId, fixedDeliveryFee: i.fixedDeliveryFee, hasInsuranceProof: i.hasInsuranceProof, options: i.options, allowInactiveOptions: i.allowInactiveOptions, noCardFee: i.noCardFee }, q);
  if (r.outcome !== "priced") throw bad("Prix impossible", "no_price");
  return r.breakdown;
}

/** A customer proof counts when a file exists and it has not expired by the end of the rental. */
export function customerProofValid(c: Pick<Customer, "insuranceFileId" | "insuranceExpiresAt">, endAt: Date): boolean {
  if (!c.insuranceFileId) return false;
  if (!c.insuranceExpiresAt) return true;
  return c.insuranceExpiresAt >= endAt.toISOString().slice(0, 10);
}

export const effectiveTotal = (r: Pick<Rental, "pricing" | "totalOverride">): number =>
  r.totalOverride != null ? Number(r.totalOverride) : Number((r.pricing as { total?: number } | null)?.total ?? 0);

export type Finance = ReturnType<typeof paymentSummary>;

/** Payment figures for several rentals (one query for all payments). */
export async function financeFor(rows: Rental[], now = new Date()): Promise<Map<string, Finance>> {
  const out = new Map<string, Finance>();
  if (!rows.length) return out;
  const P = schema.rentalPayments;
  const pays = await db().select().from(P).where(inArray(P.rentalId, rows.map((r) => r.id)));
  const base = rulesForConfig((await publishedConfig()).config);
  for (const r of rows) {
    out.set(r.id, paymentSummary({
      total: effectiveTotal(r),
      depositPct: (r.pricing as { rules?: PricingRules } | null)?.rules?.depositPct ?? base.depositPct,
      startAt: r.startAt,
      balanceHoursBeforeStart: (r.pricing as { rules?: PricingRules } | null)?.rules?.balanceHoursBeforeStart ?? base.balanceHoursBeforeStart,
      payments: pays.filter((p) => p.rentalId === r.id).map((p) => ({ kind: p.kind, amount: Number(p.amount) })),
      now,
      cancelled: r.status === "cancelled",
    }));
  }
  return out;
}

export const financeJson = (f: Finance | undefined) => f ?? null;
