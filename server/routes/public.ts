// PUBLIC endpoints (no authentication). Confidentiality: never expose unit numbers, VINs, plates, customers,
// rentals, periods, notes or fleet counts. Only per-model availability and public model info.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import { clientIp, rateHit, rateLimit } from "../lib/auth.ts";
import { HttpError, bad, param, readQuery } from "../lib/http.ts";
import { readAllSettings, rulesForModel } from "../lib/finance.ts";
import { computePrice } from "../lib/pricing.ts";
import { addDaysKey, torontoDateKey, torontoDayStart } from "../lib/scheduling.ts";
import { blocking, loadAvailabilityData } from "./schedule.ts";
import { cleanName, removeFileRow, saveUpload, sniff } from "../lib/files.ts";
import { holdHours, insertWithHold, requestWindow, sendCustomerEmail, sendStaffEmail } from "../lib/booking.ts";

export const publicRoutes = new Hono();

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "AAAA-MM-JJ attendu").refine((s) => !isNaN(Date.parse(`${s}T00:00:00Z`)), "date invalide");
const MAX_INSURANCE_FILE = 10 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same-origin only: no CORS headers are ever sent, and cross-origin browser requests are refused.
publicRoutes.use("*", async (c, next) => {
  const origin = c.req.header("origin");
  if (origin) {
    let host = "";
    try { host = new URL(origin).host; } catch { /* invalid origin */ }
    const mine = [c.req.header("host"), c.req.header("x-forwarded-host")].filter(Boolean);
    if (!host || !mine.includes(host)) throw new HttpError(403, "Origine non autorisée", "cross_origin" as never);
  }
  await next();
});

const ip = (c: Context) => clientIp(c) || "unknown";

// Generous limit on reads.
publicRoutes.use("*", async (c, next) => {
  if (c.req.method === "GET") {
    const key = `pub-get:${ip(c)}`;
    if (!rateLimit(key, 240, 60_000)) throw new HttpError(429, "Trop de requêtes, réessayez dans un instant", "rate_limited");
    rateHit(key);
  }
  await next();
});

/** Models that currently have at least one usable trailer (no count is ever returned). */
async function activeModels() {
  const rows = await db().select({ m: schema.trailerModels }).from(schema.trailerModels)
    .innerJoin(schema.trailers, and(eq(schema.trailers.modelId, schema.trailerModels.id), eq(schema.trailers.archived, false), ne(schema.trailers.status, "out_of_service")))
    .orderBy(asc(schema.trailerModels.name));
  const seen = new Map<string, typeof schema.trailerModels.$inferSelect>();
  for (const r of rows) if (!seen.has(r.m.id)) seen.set(r.m.id, r.m);
  return [...seen.values()];
}

async function firstPhoto(modelId: string) {
  const [f] = await db().select().from(schema.files)
    .where(and(eq(schema.files.ownerType, "model"), eq(schema.files.ownerId, modelId)))
    .orderBy(asc(schema.files.sortOrder), asc(schema.files.createdAt)).limit(1);
  return f && f.mime.startsWith("image/") ? f : null;
}

publicRoutes.get("/models", async (c) => {
  const models = await activeModels();
  return c.json(await Promise.all(models.map(async (m) => ({
    id: m.id, name: m.name, description: m.description, lengthFt: m.lengthFt, widthFt: m.widthFt, tempMinC: m.tempMinC, tempMaxC: m.tempMaxC,
    photoUrl: (await firstPhoto(m.id)) ? `/api/public/models/${m.id}/photo` : null,
  }))));
});

publicRoutes.get("/models/:id/photo", async (c) => {
  const f = await firstPhoto(param(c));
  if (!f) throw new HttpError(404, "Introuvable", "not_found");
  const bytes = await fs.readFile(path.join(config.uploadsDir, path.basename(f.storagePath))).catch(() => null);
  if (!bytes) throw new HttpError(404, "Introuvable", "not_found");
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": f.mime, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
});

/**
 * Free-model map per Toronto day. Only models that can be rented that day are listed
 * ("available", or "few" when the setting public_show_few_left is on and exactly one trailer is left):
 * the response itself never says that something is unavailable.
 */
publicRoutes.get("/availability/daily", async (c) => {
  const q = readQuery(c, z.object({ start: DAY, end: DAY, modelId: z.string().regex(UUID_RE).optional() }));
  if (q.end < q.start) throw bad("La fin doit suivre le début");
  const keys: string[] = [];
  for (let k = q.start; k <= q.end; k = addDaysKey(k, 1)) {
    keys.push(k);
    if (keys.length > 100) throw bad("Plage trop longue (100 jours maximum)");
  }
  const settings = await readAllSettings();
  const showFew = settings.public_show_few_left === "true";
  const { cand, periods, globalTurn } = await loadAvailabilityData(torontoDayStart(q.start), torontoDayStart(addDaysKey(q.end, 1)), { modelId: q.modelId });
  const byTrailer = new Map<string, typeof periods>();
  for (const x of periods) byTrailer.set(x.p.trailerId, [...(byTrailer.get(x.p.trailerId) ?? []), x]);
  const days = keys.map((date) => {
    const s = torontoDayStart(date), e = torontoDayStart(addDaysKey(date, 1));
    const free = new Map<string, number>();
    for (const x of cand) {
      if (!x.t.modelId) continue;
      if (blocking(byTrailer.get(x.t.id) ?? [], globalTurn, s, e).length === 0) free.set(x.t.modelId, (free.get(x.t.modelId) ?? 0) + 1);
    }
    const models: Record<string, "available" | "few"> = {};
    for (const [id, n] of free) models[id] = showFew && n <= 1 ? "few" : "available";
    return { date, models };
  });
  return c.json({ days });
});

/** Is any trailer of `modelId` free for the whole window? */
async function modelFree(modelId: string, startAt: Date, endAt: Date) {
  const { cand, periods, globalTurn } = await loadAvailabilityData(startAt, endAt, { modelId });
  return cand.some((x) => blocking(periods.filter((y) => y.p.trailerId === x.t.id), globalTurn, startAt, endAt).length === 0);
}

async function estimate(modelId: string, startAt: Date, endAt: Date, proof: boolean) {
  const rules = await rulesForModel(db(), modelId);
  const withTaxes = computePrice({ startAt, endAt, rules, hasInsuranceProof: proof });
  const pre = computePrice({ startAt, endAt, rules: { ...rules, taxesEnabled: false }, hasInsuranceProof: proof });
  return { subtotal: pre.subtotal, total: withTaxes.total, days: pre.days };
}

publicRoutes.get("/availability", async (c) => {
  const q = readQuery(c, z.object({ start: DAY, end: DAY }));
  if (q.end < q.start) throw bad("La fin doit suivre le début");
  const { startAt, endAt } = requestWindow(q.start, q.end);
  const days = Math.max(1, Math.round((endAt.getTime() - startAt.getTime()) / 86400_000));
  if (days > 366) throw bad("Plage trop longue");
  const settings = await readAllSettings();
  const showPrices = settings.public_show_prices !== "false";
  const models = [];
  for (const m of await activeModels()) {
    const available = await modelFree(m.id, startAt, endAt);
    let priceFrom: number | null = null, priceWithOwnInsurance: number | null = null;
    if (available && showPrices) {
      priceFrom = (await estimate(m.id, startAt, endAt, false)).subtotal;
      priceWithOwnInsurance = (await estimate(m.id, startAt, endAt, true)).subtotal;
    }
    models.push({ modelId: m.id, available, priceFrom, priceWithOwnInsurance });
  }
  return c.json({ start: q.start, end: q.end, days, showPrices, models });
});

// ── Booking requests ─────────────────────────────────────────────────────────
const str = (max: number) => z.string().trim().max(max);
const bookingBody = z.object({
  modelId: z.string().regex(UUID_RE, "modèle invalide"),
  startDate: DAY,
  endDate: DAY,
  company: str(200).min(1, "requis"),
  contactName: str(200).min(1, "requis"),
  email: str(200).email("courriel invalide"),
  phone: str(40).min(7, "téléphone invalide"),
  billingAddress: str(500).min(1, "requis"),
  deliveryAddress: str(500).min(1, "requis"),
  deliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM attendu").default("10:00"),
  pickupAddress: str(500).default(""),
  hasOwnInsurance: z.enum(["yes", "no", "true", "false"]).default("no").transform((v) => v === "yes" || v === "true"),
  notes: str(2000).default(""),
  language: z.enum(["fr", "en"]).default("fr"),
  consent: z.enum(["true", "on", "yes", "1"], { error: "Le consentement est requis" }),
});

publicRoutes.post("/booking-requests", async (c) => {
  const key = `pub-book:${ip(c)}`;
  if (!rateLimit(key, 5, 3600_000)) throw new HttpError(429, "Trop de demandes. Réessayez plus tard ou appelez-nous au 514 416-4500.", "rate_limited");
  rateHit(key);

  const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
  const field = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : undefined);
  // Honeypot: pretend success, store nothing.
  if ((field("website") ?? "").trim()) return c.json({ ok: true, outcome: "callback", reference: crypto.randomBytes(4).toString("hex").toUpperCase() }, 201);

  const raw: Record<string, unknown> = {};
  for (const k of Object.keys(bookingBody.shape)) { const v = field(k); if (v !== undefined) raw[k] = v; }
  const b = bookingBody.parse(raw);
  if (b.startDate < torontoDateKey(new Date())) throw bad("La date de début est passée", "past_date");
  if (b.endDate < b.startDate) throw bad("La fin doit suivre le début");
  const { startAt, endAt } = requestWindow(b.startDate, b.endDate, b.deliveryTime);
  if ((endAt.getTime() - startAt.getTime()) / 86400_000 > 366) throw bad("Plage trop longue");
  const [model] = await db().select().from(schema.trailerModels).where(eq(schema.trailerModels.id, b.modelId));
  if (!model) throw bad("Modèle inconnu", "unknown_model");

  const requestId = crypto.randomUUID();
  const upload = form["insuranceFile"];
  let file: { id: string; filename: string; content: Buffer; contentType: string } | undefined;
  if (upload instanceof File && upload.size > 0) {
    if (upload.size > MAX_INSURANCE_FILE) throw new HttpError(413, "Fichier trop volumineux (10 Mo maximum)", "file_too_large");
    const bytes = Buffer.from(await upload.arrayBuffer());
    const mime = sniff(bytes);
    if (mime !== "application/pdf" && mime !== "image/jpeg" && mime !== "image/png") {
      throw bad("Le fichier doit être un PDF, un JPG ou un PNG", "file_type");
    }
    const row = await saveUpload(upload, "image_or_pdf", { type: "booking_request", id: requestId }, null);
    file = { id: row.id, filename: cleanName(upload.name), content: bytes, contentType: mime };
  }

  const settings = await readAllSettings();
  const est = await estimate(b.modelId, startAt, endAt, !!file || b.hasOwnInsurance);
  const values = {
    id: requestId, status: "new" as const, modelId: b.modelId, startDate: b.startDate, endDate: b.endDate,
    company: b.company, contactName: b.contactName, email: b.email.toLowerCase(), phone: b.phone,
    billingAddress: b.billingAddress, deliveryAddress: b.deliveryAddress, deliveryTime: b.deliveryTime,
    pickupAddress: b.pickupAddress || b.deliveryAddress, hasOwnInsurance: b.hasOwnInsurance || !!file,
    insuranceFileId: file?.id ?? null, notes: b.notes, language: b.language, priceEstimate: est,
    ip: ip(c), userAgent: (c.req.header("user-agent") ?? "").slice(0, 300),
  };
  let row: Awaited<ReturnType<typeof insertWithHold>>;
  let unit: string | null = null;
  try {
    row = await insertWithHold(values, holdHours(settings));
    if (!row) {
      // Nothing free (or taken in the meantime): silently becomes a callback request, no hold.
      [row] = await db().insert(schema.bookingRequests).values({ ...values, type: "callback" }).returning();
    }
    if (row.trailerId) {
      const [t] = await db().select({ u: schema.trailers.unitNumber }).from(schema.trailers).where(eq(schema.trailers.id, row.trailerId));
      unit = t?.u ?? null;
    }
  } catch (e) {
    if (file) await removeFileRow(file.id).catch(() => {});
    throw e;
  }

  try {
    await sendStaffEmail(row!, model.name, unit, est, file ? { filename: file.filename, content: file.content, contentType: file.contentType } : undefined);
    await sendCustomerEmail(row!, model.name);
  } catch (e) {
    console.error("[booking] courriel impossible :", e);
  }
  const r = row!;
  return c.json({
    ok: true,
    outcome: r.type === "booking" ? "held" : "callback",
    holdHours: r.type === "booking" ? holdHours(settings) : null,
    reference: r.id.slice(0, 8).toUpperCase(),
    request: { modelName: model.name, startDate: r.startDate, endDate: r.endDate, days: est.days, company: r.company, contactName: r.contactName, email: r.email },
  }, 201);
});
