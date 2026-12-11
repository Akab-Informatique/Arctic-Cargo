import { Hono } from "hono";
import { asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, hasPermission, requireAuth, requirePermission, type Env } from "../lib/auth.ts";
import { HttpError, bad, isoDate, notFound, param, readJson, readQuery, uuidSchema } from "../lib/http.ts";
import { optionsOf, withCardFee, type PricingConfig } from "../../shared/pricingConfig.ts";
import { normalizePostalCode } from "../lib/geo.ts";
import {
  discardDraft, draftRow, listVersions, pricingConfigSchema, publishDraft, publishedConfig, publishedRow, saveDraft, versionJson, versionRow,
} from "../lib/pricingVersions.ts";
import { applyOverrides, emptyBreakdown, priceOverridesSchema } from "../lib/pricing.ts";
import { rulesForModel } from "../lib/finance.ts";
import { computeQuote, loadQuote, modelName, quoteJson, quotePdf, saveQuote } from "../lib/quotes.ts";

// ── Pricing: versions, quotes ────────────────────────────────────────────────
export const pricingRoutes = new Hono<Env>();
const pview = requirePermission("pricing", "view");
const pedit = requirePermission("pricing", "edit");

pricingRoutes.get("/config", pview, async (c) => {
  const pub = await publishedRow();
  const draft = await draftRow();
  return c.json({ published: await versionJson(pub), draft: draft ? await versionJson(draft) : null });
});

pricingRoutes.put("/draft", pedit, async (c) => {
  const b = await readJson(c, z.object({ data: pricingConfigSchema, notes: z.string().max(2000).optional() }));
  const row = await saveDraft(b.data as unknown as PricingConfig, b.notes, c.get("auth").user.id);
  await audit(c, "save_draft", "pricing_version", row.id, {});
  return c.json(await versionJson(row));
});

pricingRoutes.delete("/draft", pedit, async (c) => {
  await discardDraft();
  await audit(c, "discard_draft", "pricing_version", "", {});
  return c.json({ ok: true });
});

pricingRoutes.post("/publish", pedit, async (c) => {
  const b = await readJson(c, z.object({ notes: z.string().max(2000).optional() }));
  const row = await publishDraft(c.get("auth").user.id, b.notes);
  await audit(c, "publish", "pricing_version", row.id, {});
  return c.json({ published: await versionJson(row) });
});

pricingRoutes.get("/versions", pview, async (c) => c.json(await Promise.all((await listVersions()).map(versionJson))));

pricingRoutes.post("/versions/:id/restore", pedit, async (c) => {
  const src = await versionRow(param(c));
  const row = await saveDraft(src.data, `Copie de la version du ${src.createdAt.toISOString().slice(0, 10)}`, c.get("auth").user.id);
  await audit(c, "restore_draft", "pricing_version", row.id, { from: src.id });
  return c.json(await versionJson(row));
});

const quoteBody = z.object({
  modelId: uuidSchema.nullable().optional(),
  trailerId: uuidSchema.nullable().optional(),
  startAt: isoDate,
  endAt: isoDate,
  zoneId: uuidSchema.nullable().optional(),
  postalCode: z.string().max(20).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  hasInsuranceProof: z.boolean().optional(),
  options: z.array(z.object({ id: z.string().min(1).max(64), quantity: z.number().int().min(0).max(100) })).max(50).optional(),
  priceOverrides: priceOverridesSchema.nullable().optional(),
  /** Staff form: when no price can be computed, return a zero breakdown whose amounts are typed by hand. */
  manual: z.boolean().optional(),
  version: z.enum(["published", "draft"]).default("published"),
  save: z.boolean().optional(),
});

pricingRoutes.post("/quote", requireAuth, async (c) => {
  const auth = c.get("auth");
  if (!hasPermission(auth, "rentals.view") && !hasPermission(auth, "pricing.view")) {
    throw new HttpError(403, "Permission refusée", "forbidden", { permission: "rentals.view" });
  }
  const b = await readJson(c, quoteBody);
  if (b.endAt <= b.startAt) throw bad("La fin doit suivre le début");
  if (b.version === "draft" && !hasPermission(auth, "pricing.view")) throw new HttpError(403, "Permission refusée", "forbidden", { permission: "pricing.view" });
  let modelId = b.modelId ?? null;
  if (b.trailerId) {
    const [t] = await db().select({ modelId: schema.trailers.modelId }).from(schema.trailers).where(eq(schema.trailers.id, b.trailerId));
    if (!t) throw bad("Remorque inconnue", "unknown_trailer");
    modelId = t.modelId;
  }
  const postalCode = b.postalCode?.trim() || null;
  if (postalCode && !normalizePostalCode(postalCode)) throw bad("Code postal invalide", "bad_postal_code");
  const req = {
    modelId, startAt: b.startAt, endAt: b.endAt, postalCode, address: b.address ?? null, hasInsuranceProof: b.hasInsuranceProof, options: b.options,
    zoneId: postalCode ? null : b.zoneId ?? null, version: b.version,
  };
  const r = await computeQuote(req);
  const meta = { versionId: r.versionId, versionStatus: r.versionStatus };
  if (r.outcome === "callback" && b.manual && hasPermission(auth, "rentals.edit")) {
    const empty = emptyBreakdown(await rulesForModel(db(), modelId), b.startAt, b.endAt);
    return c.json({ outcome: "priced", ...applyOverrides(empty, b.priceOverrides), quote: null, delivery: null, geo: null, ...meta, disclaimer: "", validDays: 0 });
  }
  if (r.outcome === "callback") return c.json({ outcome: "callback", reason: r.reason, delivery: r.delivery, geo: r.geo, ...meta });
  const save = b.version === "published" && (b.save ?? !!postalCode);
  const row = save ? await saveQuote(req, r, { source: "internal", createdBy: auth.user.id, modelName: await modelName(modelId) }) : null;
  return c.json({
    outcome: "priced", ...applyOverrides(r.breakdown, b.priceOverrides), quote: row ? { id: row.id, number: row.number, validUntil: row.validUntil } : null,
    delivery: r.delivery, geo: r.geo, ...meta, disclaimer: r.config.disclaimer, validDays: r.config.rates.quoteValidDays,
  });
});

pricingRoutes.get("/quotes", pview, async (c) => {
  const q = readQuery(c, z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }));
  const rows = await db().select().from(schema.quotes).orderBy(desc(schema.quotes.createdAt)).limit(q.limit);
  return c.json({
    items: rows.map((r) => {
      const i = r.inputs as { postalCode?: string; modelName?: string; startAt?: string; endAt?: string };
      return {
        id: r.id, number: r.number, source: r.source, outcome: r.outcome, firstName: r.firstName, lastName: r.lastName, phone: r.phone, company: r.company, total: r.total == null ? null : Number(r.total), validUntil: r.validUntil,
        createdAt: r.createdAt, postalCode: i.postalCode ?? null, modelName: i.modelName ?? null, startAt: i.startAt ?? null, endAt: i.endAt ?? null,
      };
    }),
  });
});

async function quoteOr404(id: string) {
  const q = await loadQuote(id);
  if (!q) throw notFound();
  return q;
}

/** Options of the published version (with taxable) for the rental form. */
pricingRoutes.get("/options-catalog", requireAuth, async (c) => {
  const auth = c.get("auth");
  if (!hasPermission(auth, "pricing.view") && !hasPermission(auth, "rentals.view") && !hasPermission(auth, "booking_requests.view")) {
    throw new HttpError(403, "Permission refusée", "forbidden");
  }
  const { config: cfg } = await publishedConfig();
  return c.json(optionsOf(cfg).sort((a, b) => a.sortOrder - b.sortOrder).map((o) => ({ ...o, finalPrice: withCardFee(o.price, cfg.rates.cardFeePct) })));
});

pricingRoutes.get("/quotes/:id", requireAuth, async (c) => {
  const auth = c.get("auth");
  if (!hasPermission(auth, "pricing.view") && !hasPermission(auth, "rentals.view") && !hasPermission(auth, "booking_requests.view")) {
    throw new HttpError(403, "Permission refusée", "forbidden");
  }
  return c.json(await quoteJson(await quoteOr404(param(c))));
});

pricingRoutes.get("/quotes/:id/pdf", requireAuth, async (c) => {
  const auth = c.get("auth");
  if (!hasPermission(auth, "pricing.view") && !hasPermission(auth, "rentals.view") && !hasPermission(auth, "booking_requests.view")) {
    throw new HttpError(403, "Permission refusée", "forbidden");
  }
  const q = await quoteOr404(param(c));
  const lang = c.req.query("lang") === "en" ? "en" : q.language === "en" ? "en" : "fr";
  const { config } = await publishedConfig();
  const cfg = q.pricingVersionId ? (await versionRow(q.pricingVersionId).catch(() => null))?.data ?? config : config;
  const pdf = await quotePdf(q, lang, cfg);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${q.number}.pdf"` } });
});

// ── Delivery zones ───────────────────────────────────────────────────────────
export const deliveryZonesRoutes = new Hono<Env>();
const Z = schema.deliveryZones;
const shape = (z: typeof Z.$inferSelect) => ({ ...z, fee: Number(z.fee) });

deliveryZonesRoutes.get("/", requireAuth, async (c) => {
  const auth = c.get("auth");
  if (!hasPermission(auth, "rentals.view") && !hasPermission(auth, "settings.view")) {
    throw new HttpError(403, "Permission refusée", "forbidden", { permission: "rentals.view" });
  }
  const q = readQuery(c, z.object({ active: z.enum(["true", "false"]).optional() }));
  const rows = await db().select().from(Z).orderBy(asc(Z.depot), asc(Z.name));
  return c.json(rows.filter((r) => q.active === undefined || r.active === (q.active === "true")).map(shape));
});

const zoneBody = z.object({
  name: z.string().trim().min(1).max(200),
  depot: z.string().trim().max(100).default(""),
  fee: z.number().min(0).max(100000).transform((n) => n.toFixed(2)),
  travelMinutes: z.number().int().min(0).max(100000).default(0),
  active: z.boolean().default(true),
});

deliveryZonesRoutes.post("/", requirePermission("settings", "edit"), async (c) => {
  const b = await readJson(c, zoneBody);
  const [row] = await db().insert(Z).values(b).returning();
  await audit(c, "create", "delivery_zone", row.id, { name: row.name, fee: Number(row.fee) });
  return c.json(shape(row), 201);
});

deliveryZonesRoutes.patch("/:id", requirePermission("settings", "edit"), async (c) => {
  const id = param(c);
  const b = await readJson(c, zoneBody.partial());
  const [row] = await db().update(Z).set({ ...b, updatedAt: new Date() }).where(eq(Z.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "update", "delivery_zone", id, { fields: Object.keys(b) });
  return c.json(shape(row));
});

deliveryZonesRoutes.delete("/:id", requirePermission("settings", "edit"), async (c) => {
  const id = param(c);
  const [row] = await db().select().from(Z).where(eq(Z.id, id));
  if (!row) throw notFound();
  const [{ n }] = await db().select({ n: count() }).from(schema.rentals).where(eq(schema.rentals.zoneId, id));
  if (Number(n) > 0) throw new HttpError(409, "Cette zone est utilisée par des locations : désactivez-la plutôt", "zone_in_use");
  await db().delete(Z).where(eq(Z.id, id));
  await audit(c, "delete", "delivery_zone", id, { name: row.name });
  return c.json({ ok: true });
});
