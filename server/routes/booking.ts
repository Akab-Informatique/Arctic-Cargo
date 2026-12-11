// Internal (staff) side of booking requests. Permission module: booking_requests.
import { Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, requireModule, type Env } from "../lib/auth.ts";
import { HttpError, notFound, param, readJson, readQuery } from "../lib/http.ts";
import { readAllSettings } from "../lib/finance.ts";
import { expireHolds, extendHold, holdHours, removeHold, sendDeclineEmail } from "../lib/booking.ts";
import { loadQuote, quoteJson } from "../lib/quotes.ts";
import { createPaymentLink, loadStripeConfig } from "../lib/stripe.ts";
import { fileMeta } from "../lib/files.ts";
import { applyTransferPricing } from "./schedule.ts";
import { markHeld } from "../lib/contracts.ts";

const BR = schema.bookingRequests;
const STATUSES = ["new", "accepted", "declined", "cancelled", "expired"] as const;

export const bookingRoutes = new Hono<Env>();
bookingRoutes.use("*", requireModule("booking_requests"));

async function load(id: string) {
  const [r] = await db().select().from(BR).where(eq(BR.id, id));
  if (!r) throw notFound();
  return r;
}

async function detail(id: string) {
  const r = await load(id);
  const [model] = r.modelId ? await db().select({ name: schema.trailerModels.name }).from(schema.trailerModels).where(eq(schema.trailerModels.id, r.modelId)) : [];
  const [trailer] = r.trailerId ? await db().select({ u: schema.trailers.unitNumber }).from(schema.trailers).where(eq(schema.trailers.id, r.trailerId)) : [];
  const [file] = r.insuranceFileId ? await db().select().from(schema.files).where(eq(schema.files.id, r.insuranceFileId)) : [];
  const [match] = r.email
    ? await db().select({ id: schema.customers.id }).from(schema.customers).where(sql`lower(${schema.customers.email}) = ${r.email.toLowerCase()}`).limit(1)
    : [];
  const [hold] = await db().select().from(schema.trailerPeriods).where(and(eq(schema.trailerPeriods.bookingRequestId, id), eq(schema.trailerPeriods.kind, "hold")));
  const quote = r.quoteId ? await loadQuote(r.quoteId) : null;
  return {
    ...r, quote: quote ? await quoteJson(quote) : null, modelName: model?.name ?? null, trailerUnitNumber: trailer?.u ?? null,
    insuranceFile: file ? fileMeta(file) : null, matchedCustomerId: match?.id ?? null,
    hold: hold ? { periodId: hold.id, expiresAt: hold.expiresAt, active: !!hold.expiresAt && hold.expiresAt.getTime() > Date.now() } : null,
  };
}

bookingRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const r = await load(id);
  if (r.status === "accepted" && r.rentalId) throw new HttpError(409, "Cette demande acceptée est liée à une location et ne peut pas être supprimée", "linked_to_rental");
  await removeHold(id);
  await db().update(schema.quotes).set({ bookingRequestId: null }).where(eq(schema.quotes.bookingRequestId, id));
  await db().delete(BR).where(eq(BR.id, id));
  await audit(c, "delete", "booking_request", id, { company: r.company, email: r.email });
  return c.json({ ok: true });
});

bookingRoutes.get("/new-count", async (c) => {
  await expireHolds();
  const rows = await db().select({ type: BR.type, n: sql<number>`count(*)::int` }).from(BR).where(eq(BR.status, "new")).groupBy(BR.type);
  const n = (t: string) => rows.find((x) => x.type === t)?.n ?? 0;
  return c.json({ count: n("booking") + n("callback"), bookingCount: n("booking"), callbackCount: n("callback") });
});

bookingRoutes.get("/", async (c) => {
  await expireHolds();
  const q = readQuery(c, z.object({
    status: z.enum(STATUSES).optional(), type: z.enum(["booking", "callback"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
  }));
  const where = and(q.status ? eq(BR.status, q.status) : undefined, q.type ? eq(BR.type, q.type) : undefined);
  const items = await db().select({ r: BR, modelName: schema.trailerModels.name, unit: schema.trailers.unitNumber, quoteNumber: schema.quotes.number }).from(BR)
    .leftJoin(schema.quotes, eq(schema.quotes.id, BR.quoteId))
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, BR.modelId))
    .leftJoin(schema.trailers, eq(schema.trailers.id, BR.trailerId))
    .where(where).orderBy(desc(BR.createdAt)).limit(q.limit).offset(q.offset);
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(BR).where(where);
  return c.json({ items: items.map((x) => ({ ...x.r, modelName: x.modelName, trailerUnitNumber: x.unit, quote: x.quoteNumber ? { number: x.quoteNumber } : null })), total });
});

bookingRoutes.get("/:id", async (c) => {
  await expireHolds();
  return c.json(await detail(param(c)));
});

const handled = (c: { get: (k: "auth") => { user: { id: string } } }) => ({ handledBy: c.get("auth").user.id, handledAt: new Date() });

/** Accept: matches/creates the customer, releases the hold (the rental takes the trailer over) and returns what to prefill. */
bookingRoutes.post("/:id/accept", async (c) => {
  const id = param(c);
  const r = await load(id);
  if (r.status !== "new" && r.status !== "expired") throw new HttpError(409, "Cette demande a déjà été traitée", "already_handled");
  const [existing] = r.email
    ? await db().select().from(schema.customers).where(sql`lower(${schema.customers.email}) = ${r.email.toLowerCase()}`).limit(1)
    : [];
  const customer = existing ?? (await db().insert(schema.customers).values({
    company: r.company, contactName: r.contactName, phone: r.phone, email: r.email, address: r.billingAddress,
  }).returning())[0];
  await removeHold(id);
  const [row] = await db().update(BR).set({ status: "accepted", ...handled(c) }).where(eq(BR.id, id)).returning();
  await audit(c, "accept", "booking_request", id, { customerId: customer.id });
  return c.json({ request: row, customerId: customer.id, trailerId: r.type === "booking" ? r.trailerId : null, modelId: r.modelId });
});

bookingRoutes.post("/:id/decline", async (c) => {
  const id = param(c);
  const { message } = await readJson(c, z.object({ message: z.string().trim().max(2000).default("") }));
  const r = await load(id);
  if (r.status === "accepted" || r.status === "declined") throw new HttpError(409, "Cette demande a déjà été traitée", "already_handled");
  await removeHold(id);
  const [row] = await db().update(BR).set({ status: "declined", ...handled(c) }).where(eq(BR.id, id)).returning();
  await sendDeclineEmail(row, message);
  await audit(c, "decline", "booking_request", id, {});
  return c.json({ request: row });
});

/** Extend the hold (+ booking_hold_hours, 24 h by default). */
bookingRoutes.post("/:id/extend", async (c) => {
  const id = param(c);
  const r = await load(id);
  const hours = holdHours(await readAllSettings());
  try {
    const row = await extendHold(r, hours);
    await audit(c, "extend_hold", "booking_request", id, { hours });
    return c.json({ request: row });
  } catch (e) {
    const code = e instanceof Error ? e.message : "";
    if (code === "taken") throw new HttpError(409, "La remorque n'est plus libre pour ces dates", "trailer_taken");
    if (code === "no_hold" || code === "not_open") throw new HttpError(409, "Aucune retenue à prolonger pour cette demande", "no_hold");
    throw e;
  }
});

const patchBody = z.object({
  status: z.enum(STATUSES).optional(),
  rentalId: z.string().uuid().nullable().optional(),
});

bookingRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, patchBody);
  const r = await load(id);
  const set: Partial<typeof BR.$inferInsert> = {};
  if (b.status && b.status !== r.status) {
    set.status = b.status;
    Object.assign(set, handled(c));
    if (b.status !== "new") await removeHold(id);
  }
  if (b.rentalId !== undefined) {
    set.rentalId = b.rentalId;
    if (b.rentalId) { await removeHold(id); if (!set.status && (r.status === "new" || r.status === "expired")) { set.status = "accepted"; Object.assign(set, handled(c)); } }
  }
  if (Object.keys(set).length) await db().update(BR).set(set).where(eq(BR.id, id));
  await audit(c, "update", "booking_request", id, { ...b });
  if (b.rentalId && b.rentalId !== r.rentalId) await markHeld(b.rentalId);
  // Staff validated the request and created the rental: email the deposit payment link (Stripe), never failing the update.
  if (b.rentalId && b.rentalId !== r.rentalId && r.paymentMethod === "transfer") {
    // Bank transfer chosen: no card link; the price follows the "remove card markup" setting.
    await applyTransferPricing(b.rentalId).catch((e) => console.error("[virement] prix du virement non appliqué :", e instanceof Error ? e.message : e));
  } else if (b.rentalId && b.rentalId !== r.rentalId && r.type === "booking" && (await loadStripeConfig().catch(() => null))?.enabled) {
    await createPaymentLink({ rentalId: b.rentalId, kind: "deposit", source: "accept", userId: c.get("auth").user.id })
      .catch((e) => console.error("[stripe] lien de dépôt non envoyé :", e instanceof Error ? e.message : e));
  }
  return c.json({ request: await load(id) });
});
