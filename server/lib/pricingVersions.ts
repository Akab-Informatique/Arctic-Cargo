// Versioned pricing configuration: the engine always uses the single published version.
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import {
  DEFAULT_DEPOTS, DEFAULT_DISCLAIMER, DEFAULT_OPTIONS, DEFAULT_PRICING_CONFIG, DELIVERY_MODES, MODEL_OVERRIDE_KEYS, OPTION_BILLINGS, ROUNDING_RULES,
  type PricingConfig, type PricingVersion,
} from "../../shared/pricingConfig.ts";
import { HttpError, notFound } from "./http.ts";
import type { Q } from "./scheduling.ts";

type Row = typeof schema.pricingVersions.$inferSelect;
const PV = schema.pricingVersions;

const money = z.number().min(0).max(1_000_000);
const pctN = z.number().min(0).max(1000);
const ring = z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(4).max(20000);
const polygon = z.array(ring).min(1).max(50);
const geometry = z.union([
  z.object({ type: z.literal("Polygon"), coordinates: polygon }),
  z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(polygon).min(1).max(100) }),
]);
const mmdd = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ymd = /^\d{4}-\d{2}-\d{2}$/;

export const pricingConfigSchema = z.object({
  rates: z.object({
    weeklyMin: money, extraDay: money, month: money, extraMonth: money, cleaning: money,
    insurancePct: pctN, depositPct: z.number().min(0).max(100), balanceHoursBeforeStart: z.number().min(0).max(8760),
    taxesEnabled: z.boolean(), tpsPct: pctN, tvqPct: pctN, rounding: z.enum(ROUNDING_RULES as [string, ...string[]]),
    quoteValidDays: z.number().int().min(1).max(365),
    cardFeePct: z.number().min(0).max(20).optional(),
  }),
  modelOverrides: z.record(z.string().max(64), z.object(Object.fromEntries(MODEL_OVERRIDE_KEYS.map((k) => [k, money.optional()])))).default({}),
  highSeason: z.object({
    enabled: z.boolean(),
    ranges: z.array(z.object({
      id: z.string().max(64), name: z.string().max(100), recurring: z.boolean(), start: z.string(), end: z.string(), pct: z.number().min(-100).max(1000),
    }).refine((r) => (r.recurring ? mmdd.test(r.start) && mmdd.test(r.end) : ymd.test(r.start) && ymd.test(r.end)), "dates invalides")).max(50),
  }),
  delivery: z.object({
    mode: z.enum(DELIVERY_MODES as [string, ...string[]]),
    perKmRate: money, roundTrip: z.boolean(), minFee: money, roadFactor: z.number().min(1).max(3),
    fsaBoundaryKm: z.number().min(0).max(100), maxRadiusKm: z.number().min(1).max(5000),
    depots: z.array(z.object({ id: z.string().max(64), name: z.string().trim().min(1).max(100), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })).min(1).max(20),
    zones: z.array(z.object({
      id: z.string().max(64), name: z.string().trim().min(1).max(200), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), fee: money,
      priority: z.number().int().min(-1000).max(1000), active: z.boolean(), notes: z.string().max(2000), geometry: geometry.nullable(),
    })).max(200),
  }),
  disclaimer: z.object({ fr: z.string().trim().min(1).max(4000), en: z.string().trim().min(1).max(4000) }),
  options: z.array(z.object({
    id: z.string().trim().min(1).max(64),
    name: z.object({ fr: z.string().trim().min(1).max(120), en: z.string().trim().min(1).max(120) }),
    description: z.object({ fr: z.string().trim().max(1000), en: z.string().trim().max(1000) }),
    price: money, billing: z.enum(OPTION_BILLINGS as [string, ...string[]]), maxQuantity: z.number().int().min(0).max(100),
    taxable: z.boolean(), active: z.boolean(), sortOrder: z.number().int().min(-100000).max(100000),
  })).max(100).default([]).refine((a) => new Set(a.map((o) => o.id)).size === a.length, "identifiants d'options en double"),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function shape(r: Row): Promise<PricingVersion> {
  const names = async (id: string | null) => {
    if (!id) return null;
    const [u] = await db().select({ n: schema.users.name }).from(schema.users).where(eq(schema.users.id, id));
    return u?.n ?? null;
  };
  return {
    id: r.id, status: r.status, data: r.data, notes: r.notes, createdBy: r.createdBy, createdByName: await names(r.createdBy),
    publishedBy: r.publishedBy, publishedByName: await names(r.publishedBy), publishedAt: iso(r.publishedAt),
    createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  };
}
export const versionJson = shape;

/** First version: legacy settings + legacy delivery_zones (zones without geometry) + per-model overrides. */
async function legacyConfig(q: Q): Promise<PricingConfig> {
  const settings = Object.fromEntries((await q.select().from(schema.settings)).map((s) => [s.key, s.value]));
  const num = (k: string, d: number) => (settings[k] !== undefined && settings[k] !== "" && Number.isFinite(Number(settings[k])) ? Number(settings[k]) : d);
  const d = DEFAULT_PRICING_CONFIG;
  const zones = await q.select().from(schema.deliveryZones);
  const models = await q.select({ id: schema.trailerModels.id, pricing: schema.trailerModels.pricing }).from(schema.trailerModels);
  const modelOverrides: PricingConfig["modelOverrides"] = {};
  for (const m of models) {
    const o: Record<string, number> = {};
    for (const k of MODEL_OVERRIDE_KEYS) if (typeof m.pricing?.[k] === "number") o[k] = m.pricing[k];
    if (Object.keys(o).length) modelOverrides[m.id] = o;
  }
  return {
    ...d,
    rates: {
      ...d.rates,
      weeklyMin: num("price_weekly_min", d.rates.weeklyMin), extraDay: num("price_extra_day", d.rates.extraDay), month: num("price_month", d.rates.month),
      extraMonth: num("price_extra_month", d.rates.extraMonth), cleaning: num("price_cleaning", d.rates.cleaning),
      insurancePct: num("price_insurance_pct", d.rates.insurancePct), depositPct: num("price_deposit_pct", d.rates.depositPct),
      balanceHoursBeforeStart: num("balance_hours_before_start", d.rates.balanceHoursBeforeStart),
      taxesEnabled: !["false", "0", "no", "non"].includes((settings.taxes_enabled ?? "true").trim().toLowerCase()),
      tpsPct: num("tax_tps_pct", d.rates.tpsPct), tvqPct: num("tax_tvq_pct", d.rates.tvqPct), cardFeePct: num("price_card_fee_pct", d.rates.cardFeePct ?? 3),
    },
    modelOverrides,
    delivery: {
      ...d.delivery, depots: DEFAULT_DEPOTS.map((x) => ({ ...x })),
      zones: zones.map((z, i) => ({
        id: z.id, name: z.name + (z.depot ? ` (${z.depot})` : ""), color: PALETTE[i % PALETTE.length], fee: Number(z.fee), priority: i, active: z.active,
        notes: "Zone migrée : à dessiner sur la carte.", geometry: null,
      })),
    },
    disclaimer: { ...DEFAULT_DISCLAIMER },
    options: DEFAULT_OPTIONS.map((o) => ({ ...o })),
  };
}
const PALETTE = ["#67B1E2", "#E2A267", "#7BC47F", "#C77FE0", "#E26767", "#E2D667", "#67E2D0", "#8D8DE2"];

let ensuring: Promise<Row> | null = null;
/** The published version row; creates version 1 from the legacy settings when none exists. */
export async function publishedRow(q: Q = db()): Promise<Row> {
  const [r] = await q.select().from(PV).where(eq(PV.status, "published"));
  if (r) return r;
  ensuring ??= (async () => {
    try {
      const [again] = await q.select().from(PV).where(eq(PV.status, "published"));
      if (again) return again;
      const [row] = await q.insert(PV).values({
        status: "published", data: await legacyConfig(q), publishedAt: new Date(), notes: "Version initiale (migrée des paramètres existants)",
      }).returning();
      return row;
    } finally {
      ensuring = null;
    }
  })();
  return ensuring;
}

export async function publishedConfig(q: Q = db()): Promise<{ id: string; config: PricingConfig }> {
  const r = await publishedRow(q);
  return { id: r.id, config: r.data };
}

export async function draftRow(q: Q = db()): Promise<Row | null> {
  const [r] = await q.select().from(PV).where(eq(PV.status, "draft"));
  return r ?? null;
}

/** Config of a version by selector (draft falls back to published when there is none). */
export async function configFor(which: "published" | "draft", q: Q = db()): Promise<{ id: string; status: "published" | "draft"; config: PricingConfig }> {
  if (which === "draft") {
    const d = await draftRow(q);
    if (d) return { id: d.id, status: "draft", config: d.data };
  }
  const p = await publishedConfig(q);
  return { id: p.id, status: "published", config: p.config };
}

export async function saveDraft(data: PricingConfig, notes: string | undefined, userId: string): Promise<Row> {
  await publishedRow();
  const cur = await draftRow();
  if (cur) {
    const [r] = await db().update(PV).set({ data, notes: notes ?? cur.notes, updatedAt: new Date() }).where(eq(PV.id, cur.id)).returning();
    return r;
  }
  const [r] = await db().insert(PV).values({ status: "draft", data, notes: notes ?? "", createdBy: userId }).returning();
  return r;
}

export async function discardDraft() {
  await db().delete(PV).where(eq(PV.status, "draft"));
}

export async function publishDraft(userId: string, notes?: string): Promise<Row> {
  const draft = await draftRow();
  if (!draft) throw new HttpError(409, "Aucun brouillon à publier", "no_draft");
  pricingConfigSchema.parse(draft.data);
  return db().transaction(async (tx) => {
    await tx.update(PV).set({ status: "archived", updatedAt: new Date() }).where(eq(PV.status, "published"));
    const [r] = await tx.update(PV).set({
      status: "published", publishedBy: userId, publishedAt: new Date(), updatedAt: new Date(), ...(notes !== undefined ? { notes } : {}),
    }).where(and(eq(PV.id, draft.id), eq(PV.status, "draft"))).returning();
    return r;
  });
}

export async function listVersions(): Promise<Row[]> {
  await publishedRow();
  return db().select().from(PV).orderBy(desc(PV.createdAt));
}

export async function versionRow(id: string): Promise<Row> {
  const [r] = await db().select().from(PV).where(eq(PV.id, id));
  if (!r) throw notFound();
  return r;
}
