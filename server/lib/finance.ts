// DB-bound helpers for pricing, payments and notifications of rentals.
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { bad } from "./http.ts";
import { computePrice, paymentSummary, rulesFromSettings, type PriceBreakdown, type PricingRules } from "./pricing.ts";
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

export async function rulesForModel(q: Q, modelId: string | null | undefined, settings?: Record<string, string>): Promise<PricingRules> {
  const s = settings ?? (await readAllSettings(q));
  let override: Record<string, number> = {};
  if (modelId) {
    const [m] = await q.select({ pricing: schema.trailerModels.pricing }).from(schema.trailerModels).where(eq(schema.trailerModels.id, modelId));
    override = m?.pricing ?? {};
  }
  return rulesFromSettings(s, override);
}

export type QuoteInput = {
  modelId?: string | null; trailerId?: string | null; startAt: Date; endAt: Date; zoneId?: string | null; hasInsuranceProof?: boolean;
};

export async function buildQuote(q: Q, i: QuoteInput): Promise<PriceBreakdown> {
  let modelId = i.modelId ?? null;
  if (i.trailerId) {
    const [t] = await q.select({ modelId: schema.trailers.modelId }).from(schema.trailers).where(eq(schema.trailers.id, i.trailerId));
    if (!t) throw bad("Remorque inconnue", "unknown_trailer");
    modelId = t.modelId;
  }
  const rules = await rulesForModel(q, modelId);
  return computePrice({ startAt: i.startAt, endAt: i.endAt, rules, deliveryFee: await zoneFee(q, i.zoneId), hasInsuranceProof: !!i.hasInsuranceProof });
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
  const settings = await readAllSettings();
  const base = rulesFromSettings(settings);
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
