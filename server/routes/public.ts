import { asUnitKind } from "../../shared/unitKind.ts";
// PUBLIC endpoints (no authentication). Confidentiality: never expose unit numbers, VINs, plates, customers,
// rentals, periods, notes or fleet counts. Only per-model availability and public model info.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import { clientIp, rateHit, rateLimit } from "../lib/auth.ts";
import { HttpError, bad, invalidDataMessage, param, readJson, readQuery } from "../lib/http.ts";
import { readAllSettings } from "../lib/finance.ts";
import { normalizePostalCode } from "../lib/geo.ts";
import { PROVINCES, composeAddress, countryField, provinceField } from "../lib/address.ts";
import { computeQuote, emailQuote, publicQuote, saveCallbackLead, saveQuote } from "../lib/quotes.ts";
import { optionsOf, withCardFee } from "../../shared/pricingConfig.ts";
import { configFor, versionRow } from "../lib/pricingVersions.ts";
import { addDaysKey, torontoDateKey, torontoDayStart } from "../lib/scheduling.ts";
import { blocking, loadAvailabilityData } from "./schedule.ts";
import { cleanName, removeFileRow, saveUpload, sniff } from "../lib/files.ts";
import { contractBlocks } from "../lib/rentalDocs.ts";
import { holdCapReached, publicEmailAllowed } from "../lib/limits.ts";
import { loadTurnstile, requireTurnstile } from "../lib/turnstile.ts";
import { loadTransferSettings, sendTransferInstructions, transferAmounts, type TransferInfo } from "../lib/transfer.ts";
import { sendLoginLink } from "../lib/customerAuth.ts";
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

const tokenEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const ip = (c: Context) => clientIp(c) || "unknown";

// Body size limits: 64 KB JSON everywhere, 11 MB for the multipart booking route (10 MB insurance file + fields).
const tooBig = () => { throw new HttpError(413, "Requête trop volumineuse", "payload_too_large"); };
const smallBody = bodyLimit({ maxSize: 64 * 1024, onError: tooBig });
const bigBody = bodyLimit({ maxSize: 11 * 1024 * 1024, onError: tooBig });
publicRoutes.use("*", (c, next) => (c.req.method === "POST" && new URL(c.req.url).pathname.endsWith("/public/booking-requests") ? bigBody(c, next) : smallBody(c, next)));

/** Public front-end configuration (Turnstile site key only; the secret never leaves the server). */
publicRoutes.get("/config", async (c) => {
  const t = await loadTurnstile();
  return c.json({ turnstile: { enabled: !!t, siteKey: t?.siteKey ?? "" } });
});

// Generous limit on reads.
publicRoutes.use("*", async (c, next) => {
  if (c.req.method === "GET") {
    const key = `pub-get:${ip(c)}`;
    if (!rateLimit(key, 240, 60_000)) throw new HttpError(429, "Trop de requêtes, réessayez dans un instant", "rate_limited");
    rateHit(key);
  }
  await next();
});

/** Name (and mode) of a model visible on the public page; null for unknown or hidden models. */
async function lookupModel(modelId: string) {
  const [m] = await db().select({ n: schema.trailerModels.name, requestOnly: schema.trailerModels.publicMode }).from(schema.trailerModels)
    .where(and(eq(schema.trailerModels.id, modelId), eq(schema.trailerModels.publicVisible, true)));
  return m ? { name: m.n, requestOnly: m.requestOnly === "request_only" } : null;
}

/** Visible request-only models: listed even without any trailer; never priced nor checked for availability. */
async function requestOnlyModels() {
  return db().select().from(schema.trailerModels)
    .where(and(eq(schema.trailerModels.publicVisible, true), eq(schema.trailerModels.publicMode, "request_only")));
}

/** Visible bookable models that currently have at least one usable trailer (no count is ever returned). */
async function bookableModels() {
  const rows = await db().select({ m: schema.trailerModels }).from(schema.trailerModels)
    .innerJoin(schema.trailers, and(eq(schema.trailers.modelId, schema.trailerModels.id), eq(schema.trailers.archived, false), ne(schema.trailers.status, "out_of_service")))
    .where(and(eq(schema.trailerModels.publicVisible, true), eq(schema.trailerModels.publicMode, "bookable")))
    .orderBy(asc(schema.trailerModels.name));
  const seen = new Map<string, typeof schema.trailerModels.$inferSelect>();
  for (const r of rows) if (!seen.has(r.m.id)) seen.set(r.m.id, r.m);
  return [...seen.values()];
}

/** All models of the public page: bookable ones with trailers plus request-only ones. */
async function activeModels() {
  return [...await bookableModels(), ...await requestOnlyModels()].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "trailer" ? -1 : 1) || a.name.localeCompare(b.name, "fr")); // trailers first, then boxes
}

async function firstPhoto(modelId: string) {
  const [f] = await db().select().from(schema.files)
    .where(and(eq(schema.files.ownerType, "model"), eq(schema.files.ownerId, modelId)))
    .orderBy(asc(schema.files.sortOrder), asc(schema.files.createdAt)).limit(1);
  return f && f.mime.startsWith("image/") ? f : null;
}

publicRoutes.get("/options", async (c) => {
  const { config: cfg } = await configFor("published");
  return c.json(optionsOf(cfg).filter((o) => o.active).sort((a, b) => a.sortOrder - b.sortOrder)
    .map((o) => ({ id: o.id, name: o.name, description: o.description, price: withCardFee(o.price, cfg.rates.cardFeePct), billing: o.billing, maxQuantity: o.maxQuantity }))); // price = what is billed (markup included)
});

/** Rental conditions: the client's contract text, verbatim, read-only. Cached in memory (the files only change with a deploy). */
const conditionsCache = new Map<string, ReturnType<typeof contractBlocks>>();
publicRoutes.get("/conditions", (c) => {
  const lang = c.req.query("lang") === "en" ? "en" : "fr";
  let blocks = conditionsCache.get(lang);
  if (!blocks) {
    blocks = contractBlocks(lang);
    conditionsCache.set(lang, blocks);
  }
  c.header("Cache-Control", "public, max-age=3600");
  return c.json({ lang, blocks });
});

publicRoutes.get("/models", async (c) => {
  const models = await activeModels();
  return c.json(await Promise.all(models.map(async (m) => ({
    id: m.id, name: m.name, description: m.description, kind: m.kind, lengthFt: m.lengthFt, widthFt: m.widthFt,
    priceHidden: m.publicMode === "request_only",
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
  const hidden = new Set((await db().select({ id: schema.trailerModels.id }).from(schema.trailerModels).where(eq(schema.trailerModels.publicVisible, false))).map((r) => r.id));
  const requestOnlyIds = new Set((q.modelId ? (await requestOnlyModels()).filter((m) => m.id === q.modelId) : await requestOnlyModels()).map((m) => m.id));
  const byTrailer = new Map<string, typeof periods>();
  for (const x of periods) byTrailer.set(x.p.trailerId, [...(byTrailer.get(x.p.trailerId) ?? []), x]);
  const days = keys.map((date) => {
    const s = torontoDayStart(date), e = torontoDayStart(addDaysKey(date, 1));
    const free = new Map<string, number>();
    for (const x of cand) {
      if (!x.t.modelId || hidden.has(x.t.modelId)) continue;
      if (blocking(byTrailer.get(x.t.id) ?? [], globalTurn, s, e).length === 0) free.set(x.t.modelId, (free.get(x.t.modelId) ?? 0) + 1);
    }
    const models: Record<string, "available" | "few"> = {};
    for (const [id, n] of free) if (!requestOnlyIds.has(id)) models[id] = showFew && n <= 1 ? "few" : "available";
    // Request-only models always look available (no real check, nothing special shown).
    for (const id of requestOnlyIds) models[id] = "available";
    return { date, models };
  });
  return c.json({ days });
});

/** Is any trailer of `modelId` free for the whole window? */
async function modelFree(modelId: string, startAt: Date, endAt: Date) {
  const { cand, periods, globalTurn } = await loadAvailabilityData(startAt, endAt, { modelId });
  return cand.some((x) => blocking(periods.filter((y) => y.p.trailerId === x.t.id), globalTurn, startAt, endAt).length === 0);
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
  for (const m of await requestOnlyModels()) models.push({ modelId: m.id, available: true, priceFrom: null as number | null, priceWithOwnInsurance: null as number | null });
  for (const m of await bookableModels()) {
    const available = await modelFree(m.id, startAt, endAt);
    // Prices are only given by POST /quote, once the delivery postal code is known.
    models.push({ modelId: m.id, available, priceFrom: null as number | null, priceWithOwnInsurance: null as number | null });
  }
  return c.json({ start: q.start, end: q.end, days, showPrices, models });
});

// ── Quotes (postal code required) ────────────────────────────────────────────
const nameField = (label: string) => z.string().trim().min(1, "requis").max(100, label);
const phoneField = z.string().trim().max(40).refine((s) => s.replace(/\D/g, "").length >= 10, "téléphone invalide");
const optionsField = z.array(z.object({ id: z.string().min(1).max(64), quantity: z.number().int().min(0).max(100) })).max(50).default([]);
const quoteBody = z.object({
  firstName: nameField("prénom"),
  lastName: nameField("nom"),
  phone: phoneField,
  company: z.string().trim().max(200).default(""),
  modelId: z.string().regex(UUID_RE, "modèle invalide"),
  startDate: DAY,
  endDate: DAY,
  deliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("10:00"),
  postalCode: z.string().trim().min(1).max(20),
  street: z.string().trim().min(1, "requis").max(300),
  city: z.string().trim().min(1, "requis").max(150),
  province: provinceField,
  country: countryField,
  hasOwnInsurance: z.union([z.boolean(), z.enum(["yes", "no", "true", "false"]).transform((v) => v === "yes" || v === "true")]).default(false),
  options: optionsField,
  language: z.enum(["fr", "en"]).default("fr"),
});

publicRoutes.post("/quote", async (c) => {
  const key = `pub-quote:${ip(c)}`;
  if (!rateLimit(key, 60, 3600_000)) throw new HttpError(429, "Trop de demandes, réessayez plus tard", "rate_limited");
  rateHit(key);
  await requireTurnstile(c, { allowPassCookie: true, issuePassCookie: true });
  const b = await readJson(c, quoteBody);
  if (!normalizePostalCode(b.postalCode)) throw new HttpError(400, "Code postal invalide", "bad_postal_code");
  if (b.startDate < torontoDateKey(new Date())) throw bad("La date de début est passée", "past_date");
  if (b.endDate < b.startDate) throw bad("La fin doit suivre le début");
  const { startAt, endAt } = requestWindow(b.startDate, b.endDate, b.deliveryTime);
  if ((endAt.getTime() - startAt.getTime()) / 86400_000 > 366) throw bad("Plage trop longue");
  const found = await lookupModel(b.modelId);
  if (!found) throw bad("Modèle inconnu", "unknown_model");
  const name = found.name;
  const settings = await readAllSettings();
  const contact = { firstName: b.firstName, lastName: b.lastName, phone: b.phone, company: b.company };
  const postal = normalizePostalCode(b.postalCode)!;
  const address = composeAddress({ street: b.street, city: b.city, postalCode: postal, province: b.province, country: b.country });
  const req = { modelId: b.modelId, startAt, endAt, postalCode: b.postalCode, address, street: b.street, city: b.city, province: b.province, country: b.country, hasInsuranceProof: b.hasOwnInsurance, options: b.options };
  if (found.requestOnly) {
    // Request-only model: no availability, no price; the lead becomes a callback.
    await saveCallbackLead(req, null, { source: "public", language: b.language, modelName: name, contact }, "request_only");
    return c.json({ outcome: "callback" });
  }
  if (settings.public_show_prices === "false") {
    await saveCallbackLead(req, null, { source: "public", language: b.language, modelName: name, contact });
    return c.json({ outcome: "callback" });
  }
  const r = await computeQuote(req);
  if (r.outcome === "callback") {
    await saveCallbackLead(req, r, { source: "public", language: b.language, modelName: name, contact });
    return c.json({ outcome: "callback" });
  }
  const row = await saveQuote(req, r, { source: "public", language: b.language, modelName: name, contact });
  const { disclaimer, ...quote } = publicQuote(row, name, b.startDate, b.endDate, r.config);
  return c.json({ outcome: "priced", quote, disclaimer });
});

publicRoutes.post("/quote/:number/email", async (c) => {
  const key = `pub-quote-mail:${ip(c)}`;
  if (!rateLimit(key, 5, 3600_000)) throw new HttpError(429, "Trop de demandes, réessayez plus tard", "rate_limited");
  rateHit(key);
  await requireTurnstile(c);
  const b = await readJson(c, z.object({ token: z.string().min(1).max(100), email: z.string().trim().email().max(200), language: z.enum(["fr", "en"]).default("fr") }));
  const [q] = await db().select().from(schema.quotes).where(eq(schema.quotes.number, (c.req.param("number") ?? "").slice(0, 20).toUpperCase()));
  const a = Buffer.from(q?.accessToken ?? ""), t = Buffer.from(b.token);
  if (!q || q.source !== "public" || a.length !== t.length || !crypto.timingSafeEqual(a, t)) throw new HttpError(404, "Introuvable", "not_found");
  if (q.emailSends >= 5) throw new HttpError(429, "Limite d'envois atteinte pour cette soumission", "rate_limited");
  const cfg = q.pricingVersionId ? (await versionRow(q.pricingVersionId)).data : (await configFor("published")).config;
  await db().update(schema.quotes).set({ emailSends: q.emailSends + 1 }).where(eq(schema.quotes.id, q.id));
  // Over the daily caps: silently skip the send (the visitor sees the usual confirmation).
  if (await publicEmailAllowed(b.email.toLowerCase())) await emailQuote(q, b.email.toLowerCase(), b.language, cfg);
  return c.json({ ok: true });
});

// ── Booking requests ─────────────────────────────────────────────────────────
const str = (max: number) => z.string().trim().max(max);
const bookingBody = z.object({
  modelId: z.string().regex(UUID_RE, "modèle invalide"),
  startDate: DAY,
  endDate: DAY,
  company: str(200).default(""),
  firstName: str(100).min(1, "requis"),
  lastName: str(100).min(1, "requis"),
  email: str(200).email("courriel invalide"),
  phone: phoneField,
  deliveryStreet: str(300).min(1, "requis"),
  deliveryCity: str(150).min(1, "requis"),
  deliveryPostalCode: str(20).min(1, "requis"),
  deliveryProvince: provinceField,
  deliveryCountry: countryField,
  // Billing is optional: when the street is empty it defaults to the delivery address.
  billingStreet: str(300).default(""),
  billingCity: str(150).default(""),
  billingPostalCode: str(20).default(""),
  billingProvince: z.enum(PROVINCES).optional(),
  billingCountry: str(100).default(""),
  quoteNumber: str(40).default(""),
  quoteToken: str(100).default(""),
  /** JSON array [{ id, quantity }] (the form is multipart). */
  options: z.string().max(4000).default("[]").transform((s, ctx) => {
    try { return optionsField.parse(JSON.parse(s || "[]")); } catch { ctx.addIssue({ code: "custom", message: "options invalides" }); return z.NEVER; }
  }),
  deliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM attendu").default("10:00"),
  hasOwnInsurance: z.enum(["yes", "no", "true", "false"]).default("no").transform((v) => v === "yes" || v === "true"),
  notes: str(2000).default(""),
  language: z.enum(["fr", "en"]).default("fr"),
  consent: z.enum(["true", "on", "yes", "1"], { error: "Le consentement est requis" }),
  /** Optional "Créer mon compte": a sign-in link is emailed (the account exists once the email is confirmed by clicking it). */
  /** How the deposit will be paid: card (Stripe link sent after validation) or bank transfer. */
  paymentMethod: z.enum(["card", "transfer"]).default("card"),
  createAccount: z.enum(["true", "on", "yes", "1", "false", "no", "0", ""]).default("false").transform((v) => ["true", "on", "yes", "1"].includes(v)),
  /** Optional marketing consent (CASL): unchecked by default. */
  marketingConsent: z.enum(["true", "on", "yes", "1", "false", "no", "0", ""]).default("false").transform((v) => ["true", "on", "yes", "1"].includes(v)),
});

publicRoutes.post("/booking-requests", async (c) => {
  const key = `pub-book:${ip(c)}`;
  if (!rateLimit(key, 5, 3600_000)) throw new HttpError(429, "Trop de demandes. Réessayez plus tard ou appelez-nous au 514 416-4500.", "rate_limited");
  rateHit(key);
  await requireTurnstile(c);

  const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
  const field = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : undefined);
  // Honeypot: pretend success, store nothing.
  if ((field("website") ?? "").trim()) return c.json({ ok: true, outcome: "callback", reference: crypto.randomBytes(4).toString("hex").toUpperCase() }, 201);

  const raw: Record<string, unknown> = {};
  for (const k of Object.keys(bookingBody.shape)) { const v = field(k); if (v !== undefined) raw[k] = v; }
  const b = bookingBody.parse(raw);
  const delivery = { street: b.deliveryStreet, city: b.deliveryCity, postalCode: normalizePostalCode(b.deliveryPostalCode) ?? b.deliveryPostalCode, province: b.deliveryProvince, country: b.deliveryCountry };
  const billing = b.billingStreet
    ? { street: b.billingStreet, city: b.billingCity, postalCode: b.billingPostalCode, province: b.billingProvince ?? "QC", country: b.billingCountry || "Canada" }
    : delivery;
  if (!billing.city.trim() || !billing.postalCode.trim()) throw bad("Ville et code postal de facturation requis", "validation");
  const deliveryAddress = composeAddress(delivery), billingAddress = composeAddress(billing);
  if (b.startDate < torontoDateKey(new Date())) throw bad("La date de début est passée", "past_date");
  if (b.endDate < b.startDate) throw bad("La fin doit suivre le début");
  const { startAt, endAt } = requestWindow(b.startDate, b.endDate, b.deliveryTime);
  if ((endAt.getTime() - startAt.getTime()) / 86400_000 > 366) throw bad("Plage trop longue");
  const [model] = await db().select().from(schema.trailerModels).where(eq(schema.trailerModels.id, b.modelId));
  if (!model || !model.publicVisible) throw bad("Modèle inconnu", "unknown_model");

  const requestId = crypto.randomUUID();
  const upload = form["insuranceFile"];
  // Own insurance declared: the proof is mandatory (otherwise the customer must untick the box and the 16 % waiver does not apply).
  if (b.hasOwnInsurance && !(upload instanceof File && upload.size > 0)) {
    throw new HttpError(400, invalidDataMessage(b.language), "validation", { issues: [{ code: "custom", path: ["insuranceFile"], message: "insuranceRequired" }] });
  }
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
  if (!normalizePostalCode(b.deliveryPostalCode)) {
    if (file) await removeFileRow(file.id).catch(() => {});
    throw new HttpError(400, "Code postal invalide", "bad_postal_code");
  }
  const proof = !!file || b.hasOwnInsurance;
  const qreq = { modelId: b.modelId, startAt, endAt, postalCode: b.deliveryPostalCode, address: deliveryAddress, street: delivery.street, city: delivery.city, province: delivery.province, country: delivery.country, hasInsuranceProof: proof, options: b.options };
  const requestOnly = model.publicMode === "request_only";
  // Request-only model: never priced nor held; it always becomes a callback request.
  const qres = requestOnly
    ? { outcome: "callback" as const, reason: "request_only", config: (await configFor("published")).config }
    : await computeQuote(qreq);
  // Reuse the quote the visitor saw when it still matches; otherwise price again.
  let quoteRow: Awaited<ReturnType<typeof saveQuote>> | null = null;
  if (qres.outcome === "priced") {
    const [seen] = b.quoteNumber ? await db().select().from(schema.quotes).where(eq(schema.quotes.number, b.quoteNumber.toUpperCase())) : [];
    const i = (seen?.inputs ?? {}) as { modelId?: string; startAt?: string; endAt?: string; postalCode?: string; hasInsuranceProof?: boolean; options?: { id: string; quantity: number }[] };
    const optKey = (a?: { id: string; quantity: number }[]) => JSON.stringify((a ?? []).filter((o) => o.quantity > 0).map((o) => [o.id, o.quantity]).sort());
    const same = !!seen && seen.source === "public" && tokenEq(seen.accessToken, b.quoteToken) && i.modelId === b.modelId && i.startAt === startAt.toISOString()
      && i.endAt === endAt.toISOString() && normalizePostalCode(i.postalCode) === normalizePostalCode(b.deliveryPostalCode) && !!i.hasInsuranceProof === proof && optKey(i.options) === optKey(b.options)
      && Number(seen.total) === qres.breakdown.total;
    quoteRow = same ? seen : await saveQuote(qreq, qres, { source: "public", language: b.language, modelName: model.name, contact: { firstName: b.firstName, lastName: b.lastName, phone: b.phone, company: b.company } });
  }
  const est = qres.outcome === "priced"
    ? { subtotal: qres.breakdown.subtotal, total: qres.breakdown.total, days: qres.breakdown.days }
    : null;
  const values = {
    quoteId: quoteRow?.id ?? null, options: b.options.filter((o) => o.quantity > 0), deliveryPostalCode: normalizePostalCode(b.deliveryPostalCode)!,

    id: requestId, status: "new" as const, modelId: b.modelId, startDate: b.startDate, endDate: b.endDate,
    company: b.company, firstName: b.firstName, lastName: b.lastName, contactName: `${b.firstName} ${b.lastName}`.trim(), email: b.email.toLowerCase(), phone: b.phone,
    billingAddress, deliveryAddress, deliveryTime: b.deliveryTime,
    deliveryStreet: delivery.street, deliveryCity: delivery.city, deliveryProvince: delivery.province, deliveryCountry: delivery.country,
    billingStreet: billing.street, billingCity: billing.city, billingPostalCode: normalizePostalCode(billing.postalCode) ?? billing.postalCode, billingProvince: billing.province, billingCountry: billing.country,
    pickupAddress: deliveryAddress, hasOwnInsurance: b.hasOwnInsurance || !!file,
    insuranceFileId: file?.id ?? null,
    notes: requestOnly && model.staffNote.trim() ? `${model.staffNote.trim()}${b.notes ? `\n\n${b.notes}` : ""}` : b.notes, language: b.language,
    priceEstimate: est ? { ...est, quoteNumber: quoteRow?.number } : { callback: qres.outcome === "callback" ? qres.reason : null },
    ip: ip(c), userAgent: (c.req.header("user-agent") ?? "").slice(0, 300), marketingConsent: b.marketingConsent,
  };
  let row: Awaited<ReturnType<typeof insertWithHold>>;
  let unit: string | null = null;
  try {
    // Outside zones / uncertain location: never hold a trailer on a price we cannot give, staff calls back.
    // Abuse caps (window, per email / phone, per model) fall back to the callback outcome, never an "unavailable" message.
    const capped = qres.outcome === "priced" && await holdCapReached({ email: values.email, phone: values.phone, modelId: b.modelId, startDate: b.startDate }, settings);
    row = qres.outcome === "priced" && !capped ? await insertWithHold(values, holdHours(settings)) : null;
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

  // Bank transfer: only for a held, priced booking. Amounts = card price, or the price without the card markup when that setting is on.
  let transfer: (TransferInfo & { bankConfigured: boolean; bankDetails: string }) | null = null;
  if (b.paymentMethod === "transfer" && row!.type === "booking" && qres.outcome === "priced") {
    try {
      const ts = await loadTransferSettings();
      const info = await transferAmounts(qreq, qres.breakdown, ts, row!.holdExpiresAt);
      await db().update(schema.bookingRequests).set({ paymentMethod: "transfer", transferInfo: info }).where(eq(schema.bookingRequests.id, row!.id));
      row = { ...row!, paymentMethod: "transfer", transferInfo: info as unknown as Record<string, unknown> };
      transfer = { ...info, bankConfigured: !!ts.bankDetails, bankDetails: ts.bankDetails };
      await sendTransferInstructions(row, info, ts.bankDetails);
    } catch (e) {
      console.error("[booking] instructions de virement impossibles :", e);
    }
  }
  try {
    if (quoteRow) await db().update(schema.quotes).set({ bookingRequestId: row!.id }).where(eq(schema.quotes.id, quoteRow.id));
    await sendStaffEmail(row!, model.name, unit, est, file ? { filename: file.filename, content: file.content, contentType: file.contentType } : undefined,
      { quote: quoteRow, cfg: qres.config, callbackReason: qres.outcome === "callback" ? qres.reason : null }, asUnitKind(model.kind));
    if (await publicEmailAllowed(row!.email)) await sendCustomerEmail(row!, model.name);
  } catch (e) {
    console.error("[booking] courriel impossible :", e);
  }
  const r = row!;
  let accountLinkSent = false;
  if (b.createAccount && rateLimit(`acct-link-email:${r.email}`, 3, 3600_000)) {
    rateHit(`acct-link-email:${r.email}`);
    accountLinkSent = await sendLoginLink(r.email, b.language, ip(c)).catch((e) => { console.error("[account] lien de connexion impossible :", e instanceof Error ? e.message : e); return false; });
  }
  return c.json({
    ok: true,
    accountLinkSent,
    payment: { method: transfer ? "transfer" : "card", transfer },
    outcome: r.type === "booking" ? "held" : "callback",
    priceHidden: requestOnly,
    holdHours: r.type === "booking" ? holdHours(settings) : null,
    reference: r.id.slice(0, 8).toUpperCase(),
    quote: quoteRow ? { number: quoteRow.number } : null,
    request: { modelName: model.name, startDate: r.startDate, endDate: r.endDate, days: est?.days ?? Math.max(1, Math.round((endAt.getTime() - startAt.getTime()) / 86400_000)), company: r.company, contactName: r.contactName, email: r.email },
  }, 201);
});
