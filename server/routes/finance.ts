import { Hono } from "hono";
import { asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, hasPermission, requireAuth, requirePermission, type Env } from "../lib/auth.ts";
import { HttpError, bad, isoDate, notFound, param, readJson, readQuery, uuidSchema } from "../lib/http.ts";
import { buildQuote } from "../lib/finance.ts";

// ── Pricing quote ────────────────────────────────────────────────────────────
export const pricingRoutes = new Hono<Env>();

pricingRoutes.post("/quote", requirePermission("rentals", "view"), async (c) => {
  const b = await readJson(c, z.object({
    modelId: uuidSchema.nullable().optional(),
    trailerId: uuidSchema.nullable().optional(),
    startAt: isoDate,
    endAt: isoDate,
    zoneId: uuidSchema.nullable().optional(),
    hasInsuranceProof: z.boolean().optional(),
  }));
  if (b.endAt <= b.startAt) throw bad("La fin doit suivre le début");
  return c.json(await buildQuote(db(), b));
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
