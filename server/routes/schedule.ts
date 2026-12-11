import { depositSendStatus, rentalContractPdf, rentalQuotePdf, sendDepositLink } from "../lib/rentalDocs.ts";
import { Hono } from "hono";
import { and, asc, eq, gt, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, clientIp, hasPermission, requireAuth, requireModule, requirePermission, type Env } from "../lib/auth.ts";
import { HttpError, addDays, bad, isoDate, notFound, param, readJson, readQuery, today, uuidSchema } from "../lib/http.ts";
import { addDaysKey, auditForced, checkConflicts, findConflicts, periodBlocks, torontoDateKey, torontoDayStart, turnaroundHours, usableTrailer, withTrailerLock, type Conflict } from "../lib/scheduling.ts";
import { dueRows, documentsWithFiles } from "./fleet.ts";
import { loadQuote } from "../lib/quotes.ts";
import { buildQuote, customerProofValid, effectiveTotal, financeFor, rulesForModel, type Finance } from "../lib/finance.ts";
import { applyOverrides, cleanOverrides, emptyBreakdown, overrideDrift, priceOverridesSchema, type PriceBreakdown, type PriceOverrides } from "../lib/pricing.ts";
import { loadTransferSettings } from "../lib/transfer.ts";
import { notifyNewRental } from "../lib/mailer.ts";
import { requestRentalGeocode } from "../lib/fleetGeo.ts";
import { requestCalendarSync } from "../lib/calendarSync.ts";
import { cancelPendingSignatures, heldRentalAlerts, syncDepositPaid } from "../lib/contracts.ts";
import { fileMeta, removeFileRow, saveUpload } from "../lib/files.ts";
import type { Q } from "../lib/scheduling.ts";

const P = schema.trailerPeriods;
const R = schema.rentals;
const T = schema.trailers;
const C = schema.customers;

// ── Periods ──────────────────────────────────────────────────────────────────
export const periodsRoutes = new Hono<Env>();

periodsRoutes.get("/", requirePermission("calendar", "view"), async (c) => {
  const q = readQuery(c, z.object({ start: isoDate, end: isoDate, trailerId: uuidSchema.optional() }));
  const rows = await db()
    .select({ p: P, unit: T.unitNumber, rId: R.id, company: C.company, rStatus: R.status, rental: R, br: schema.bookingRequests })
    .from(P)
    .innerJoin(T, eq(T.id, P.trailerId))
    .leftJoin(R, eq(R.id, P.rentalId))
    .leftJoin(C, eq(C.id, R.customerId))
    .leftJoin(schema.bookingRequests, eq(schema.bookingRequests.id, P.bookingRequestId))
    .where(and(lt(P.startAt, q.end), gt(P.endAt, q.start), q.trailerId ? eq(P.trailerId, q.trailerId) : undefined, sql`(${P.kind} <> 'hold' or ${P.expiresAt} > now())`))
    .orderBy(asc(P.startAt));
  const fin = await financeFor(rows.filter((r) => r.rId).map((r) => r.rental!));
  const globalTurn = await turnaroundHours();
  return c.json(rows.map((r) => ({
    ...r.p,
    trailerUnitNumber: r.unit,
    bookingRequest: r.p.kind === "hold" && r.br ? { id: r.br.id, company: r.br.company, contactName: r.br.contactName, status: r.br.status, expiresAt: r.p.expiresAt } : null,
    rental: r.rId ? {
      id: r.rId, customerCompany: r.company, status: r.rStatus,
      turnaroundHours: r.rental!.turnaroundHours ?? globalTurn, paymentStatus: fin.get(r.rId)?.paymentStatus ?? null,
    } : null,
  })));
});

const periodBase = z.object({
  trailerId: uuidSchema,
  kind: z.enum(["maintenance", "block"]),
  startAt: isoDate,
  endAt: isoDate,
  title: z.string().max(200).default(""),
  notes: z.string().max(5000).default(""),
  force: z.boolean().optional(),
});

periodsRoutes.post("/", requirePermission("calendar", "edit"), async (c) => {
  const b = await readJson(c, periodBase);
  if (b.endAt <= b.startAt) throw bad("La fin doit suivre le début");
  const { force, ...vals } = b;
  let forced: Conflict[] = [];
  const row = await withTrailerLock([b.trailerId], async (tx) => {
    const [tr] = await tx.select({ id: T.id }).from(T).where(eq(T.id, b.trailerId));
    if (!tr) throw bad("Remorque inconnue");
    const conflicts = await findConflicts(tx, { trailerId: b.trailerId, startAt: b.startAt, endAt: b.endAt, kind: b.kind });
    if (checkConflicts(c, conflicts, force)) forced = conflicts;
    const [r] = await tx.insert(P).values({ ...vals, createdBy: c.get("auth").user.id }).returning();
    return r;
  });
  await audit(c, "create", "period", row.id, { trailerId: row.trailerId, kind: row.kind });
  if (forced.length) await auditForced(c, "period", row.id, forced);
  return c.json(row, 201);
});

periodsRoutes.patch("/:id", requirePermission("calendar", "edit"), async (c) => {
  const id = param(c);
  const b = await readJson(c, periodBase.partial());
  const [cur] = await db().select().from(P).where(eq(P.id, id));
  if (!cur) throw notFound();
  if (cur.kind === "rental") throw bad("Les périodes de location se modifient via la location", "rental_period");
  if (cur.kind === "hold") throw bad("Une retenue se gère depuis la demande de réservation", "hold_period");
  const next = { trailerId: b.trailerId ?? cur.trailerId, kind: b.kind ?? cur.kind, startAt: b.startAt ?? cur.startAt, endAt: b.endAt ?? cur.endAt };
  if (next.endAt <= next.startAt) throw bad("La fin doit suivre le début");
  const { force, ...vals } = b;
  let forced: Conflict[] = [];
  const row = await withTrailerLock([cur.trailerId, next.trailerId], async (tx) => {
    const [tr] = await tx.select({ id: T.id }).from(T).where(eq(T.id, next.trailerId));
    if (!tr) throw bad("Remorque inconnue");
    const conflicts = await findConflicts(tx, { ...next, kind: next.kind as "maintenance" | "block", excludePeriodId: id });
    if (checkConflicts(c, conflicts, force)) forced = conflicts;
    const [r] = await tx.update(P).set({ ...vals, updatedAt: new Date() }).where(eq(P.id, id)).returning();
    return r;
  });
  await audit(c, "update", "period", id, { fields: Object.keys(vals) });
  if (forced.length) await auditForced(c, "period", id, forced);
  return c.json(row);
});

periodsRoutes.delete("/:id", requirePermission("calendar", "edit"), async (c) => {
  const id = param(c);
  const [cur] = await db().select().from(P).where(eq(P.id, id));
  if (!cur) throw notFound();
  if (cur.kind === "rental") throw bad("Les périodes de location se suppriment via la location", "rental_period");
  if (cur.kind === "hold") throw bad("Une retenue se gère depuis la demande de réservation", "hold_period");
  await db().delete(P).where(eq(P.id, id));
  await audit(c, "delete", "period", id, { trailerId: cur.trailerId, kind: cur.kind });
  return c.json({ ok: true });
});

// ── Rentals ──────────────────────────────────────────────────────────────────
export const rentalsRoutes = new Hono<Env>();
rentalsRoutes.use("*", requireModule("rentals"));

const nDate = isoDate.nullable().optional();
const rentalFields = z.object({
  customerId: uuidSchema,
  trailerId: uuidSchema,
  startAt: isoDate,
  endAt: isoDate,
  deliveryAddress: z.string().max(500).default(""),
  deliveryAt: nDate,
  pickupAt: nDate,
  deliveryAssignedTo: z.string().max(200).default(""),
  pickupAssignedTo: z.string().max(200).default(""),
  priceNotes: z.string().max(5000).default(""),
  notes: z.string().max(5000).default(""),
  zoneId: uuidSchema.nullable().optional(),
  quoteId: uuidSchema.nullable().optional(),
  hasInsuranceProof: z.boolean().optional(),
  options: z.array(z.object({ id: z.string().min(1).max(64), quantity: z.number().int().min(0).max(100) })).max(50).optional(),
  totalOverride: z.preprocess((v) => (v === "" ? null : v), z.number().min(0).max(10_000_000).nullable().optional()),
  totalOverrideReason: z.string().max(500).nullish(),
  priceOverrides: priceOverridesSchema.nullable().optional(),
  turnaroundHours: z.number().int().min(0).max(720).nullable().optional(),
  force: z.boolean().optional(),
});
// Patch must not apply the create-time defaults (they would blank untouched fields).
const patchBody = rentalFields.partial().extend({
  deliveryAddress: z.string().max(500).optional(), deliveryAssignedTo: z.string().max(200).optional(), pickupAssignedTo: z.string().max(200).optional(),
  priceNotes: z.string().max(5000).optional(), notes: z.string().max(5000).optional(),
});
const createBody = rentalFields.extend({ status: z.enum(["tentative", "confirmed"]).default("tentative") });

const view = () =>
  db().select({ r: R, company: C.company, contactName: C.contactName, phone: C.phone, unit: T.unitNumber }).from(R).innerJoin(C, eq(C.id, R.customerId)).innerJoin(T, eq(T.id, R.trailerId));
type ViewRow = { r: typeof R.$inferSelect; company: string; contactName: string; phone: string; unit: string };
const shape = (x: ViewRow, fin: Map<string, Finance>) => ({
  ...x.r, totalOverride: x.r.totalOverride == null ? null : Number(x.r.totalOverride),
  customerCompany: x.company, trailerUnitNumber: x.unit,
  total: effectiveTotal(x.r), ...(fin.get(x.r.id) ?? {}),
});
const shapeAll = async (rows: ViewRow[]) => {
  const fin = await financeFor(rows.map((x) => x.r));
  return rows.map((x) => shape(x, fin));
};

async function loadRental(id: string) {
  const [x] = await view().where(eq(R.id, id));
  if (!x) throw notFound();
  return (await shapeAll([x]))[0];
}

/** Pricing snapshot to store for a rental whose pricing inputs are `i`. */
async function pricingColumns(tx: Q, i: { trailerId: string; startAt: Date; endAt: Date; zoneId?: string | null; quoteId?: string | null; hasInsuranceProof: boolean; options?: { id: string; quantity: number }[]; allowInactiveOptions?: string[]; priceOverrides?: PriceOverrides | null; prevPricing?: Record<string, unknown> | null; noCardFee?: boolean }) {
  let fixedDeliveryFee: number | null = null;
  if (i.quoteId) {
    const q = await loadQuote(i.quoteId, tx);
    if (!q) throw bad("Soumission inconnue", "unknown_quote");
    const d = q.delivery as { outcome?: string; fee?: number } | null;
    if (d?.outcome === "priced" && typeof d.fee === "number") fixedDeliveryFee = d.fee;
    else if (q.breakdown) fixedDeliveryFee = (q.breakdown as { lines?: { kind: string; amount: number }[] }).lines?.find((l) => l.kind === "delivery")?.amount ?? 0;
  }
  let raw: PriceBreakdown;
  try {
    raw = await buildQuote(tx, { ...i, fixedDeliveryFee: i.zoneId ? null : fixedDeliveryFee, options: i.options ?? [] });
  } catch (e) {
    // No computed price (e.g. 7 x 20 request): zero lines the staff overrides by hand.
    if (!(e instanceof HttpError) || e.code !== "no_price") throw e;
    const [t] = await tx.select({ modelId: T.modelId }).from(T).where(eq(T.id, i.trailerId));
    raw = emptyBreakdown(await rulesForModel(tx, t?.modelId), i.startAt, i.endAt);
  }
  const ov = cleanOverrides(i.priceOverrides);
  const pricing = applyOverrides(raw, ov);
  if (i.noCardFee) (pricing as unknown as Record<string, unknown>).transferNoFee = true; // marker: priced without the card markup (bank transfer)
  const drift = overrideDrift(i.prevPricing as PriceBreakdown | null | undefined, raw);
  if (drift.length) pricing.overrideWarning = drift;
  return { pricing: pricing as unknown as Record<string, unknown>, priceOverrides: ov };
}

/**
 * Bank transfer + setting "Retirer la majoration carte pour les virements" on: prices the rental again without the card markup, so the
 * transfer amount equals the deposit due and "contract signed + deposit paid" confirms the rental as for a card. Manual prices are left alone.
 */
export async function applyTransferPricing(rentalId: string): Promise<boolean> {
  if (!(await loadTransferSettings()).removeCardFee) return false;
  const [r] = await db().select().from(R).where(eq(R.id, rentalId));
  if (!r || r.totalOverride != null || cleanOverrides(r.priceOverrides) || (r.pricing as { transferNoFee?: boolean } | null)?.transferNoFee) return false;
  const cols = await pricingColumns(db(), { trailerId: r.trailerId, startAt: r.startAt, endAt: r.endAt, zoneId: r.zoneId, quoteId: r.quoteId, hasInsuranceProof: r.hasInsuranceProof, options: r.options, allowInactiveOptions: r.options.map((o) => o.id), priceOverrides: null, noCardFee: true });
  await db().update(R).set({ pricing: cols.pricing, updatedAt: new Date() }).where(eq(R.id, rentalId));
  return true;
}

async function linkQuote(quoteId: string | null | undefined, rentalId: string) {
  if (quoteId) await db().update(schema.quotes).set({ rentalId }).where(eq(schema.quotes.id, quoteId));
}

function overrideColumns(b: { totalOverride?: number | null; totalOverrideReason?: string | null }) {
  const out: { totalOverride?: string | null; totalOverrideReason?: string } = {};
  if (b.totalOverride !== undefined) {
    out.totalOverride = b.totalOverride === null ? null : b.totalOverride.toFixed(2);
    out.totalOverrideReason = b.totalOverride === null ? "" : (b.totalOverrideReason ?? "").trim();
    if (b.totalOverride !== null && !out.totalOverrideReason) throw bad("Une raison est requise pour modifier le total manuellement", "override_reason");
  } else if (b.totalOverrideReason != null) {
    out.totalOverrideReason = b.totalOverrideReason.trim();
  }
  return out;
}

rentalsRoutes.get("/", async (c) => {
  const q = readQuery(c, z.object({
    status: z.enum(["tentative", "confirmed", "delivered", "picked_up", "closed", "cancelled"]).optional(),
    customerId: uuidSchema.optional(), trailerId: uuidSchema.optional(), start: isoDate.optional(), end: isoDate.optional(),
  }));
  const rows = await view().where(and(
    q.status ? eq(R.status, q.status) : undefined,
    q.customerId ? eq(R.customerId, q.customerId) : undefined,
    q.trailerId ? eq(R.trailerId, q.trailerId) : undefined,
    q.start ? gt(R.endAt, q.start) : undefined,
    q.end ? lt(R.startAt, q.end) : undefined,
  )).orderBy(asc(R.startAt));
  return c.json(await shapeAll(rows));
});

rentalsRoutes.get("/:id", async (c) => c.json(await loadRental(param(c))));

rentalsRoutes.post("/", async (c) => {
  const b = await readJson(c, createBody);
  if (b.endAt <= b.startAt) throw bad("La fin doit suivre le début");
  const { force, totalOverride, totalOverrideReason, hasInsuranceProof, options: optsIn, priceOverrides, ...vals } = b;
  const options = (optsIn ?? []).filter((o) => o.quantity > 0);
  const ovr = overrideColumns({ totalOverride, totalOverrideReason });
  let forced: Conflict[] = [];
  const row = await withTrailerLock([b.trailerId], async (tx) => {
    const [cust] = await tx.select().from(C).where(eq(C.id, b.customerId));
    if (!cust) throw bad("Client inconnu");
    await usableTrailer(tx, b.trailerId);
    const conflicts = await findConflicts(tx, { trailerId: b.trailerId, startAt: b.startAt, endAt: b.endAt, kind: "rental", turnaroundHours: b.turnaroundHours });
    if (checkConflicts(c, conflicts, force)) forced = conflicts;
    const proof = hasInsuranceProof ?? customerProofValid(cust, b.endAt);
    const [r] = await tx.insert(R).values({
      ...vals, pickupAddress: vals.deliveryAddress, ...ovr, hasInsuranceProof: proof, options,
      ...(await pricingColumns(tx, { ...b, hasInsuranceProof: proof, options, priceOverrides })), createdBy: c.get("auth").user.id,
    }).returning();
    await tx.insert(P).values({
      trailerId: r.trailerId, kind: "rental", startAt: r.startAt, endAt: r.endAt, title: cust.company, rentalId: r.id, createdBy: c.get("auth").user.id,
    });
    return r;
  });
  await linkQuote(row.quoteId, row.id);
  await audit(c, "create", "rental", row.id, { trailerId: row.trailerId, customerId: row.customerId, status: row.status });
  if (row.priceOverrides) await audit(c, "price_override", "rental", row.id, { before: null, after: { overrides: row.priceOverrides, total: (row.pricing as { total?: number } | null)?.total ?? null } });
  if (forced.length) await auditForced(c, "rental", row.id, forced);
  const created = await loadRental(row.id);
  await notifyNewRental(row, created.customerCompany, created.trailerUnitNumber, created.total);
  requestRentalGeocode(row.id); // background, never blocks the answer
  if (row.status === "confirmed") void requestCalendarSync(row.id);
  return c.json(created, 201);
});

rentalsRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, patchBody);
  const [cur] = await db().select().from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  const next = { customerId: b.customerId ?? cur.customerId, trailerId: b.trailerId ?? cur.trailerId, startAt: b.startAt ?? cur.startAt, endAt: b.endAt ?? cur.endAt };
  if (next.endAt <= next.startAt) throw bad("La fin doit suivre le début");
  const trailerChanged = next.trailerId !== cur.trailerId;
  const timingChanged = trailerChanged || next.startAt.getTime() !== cur.startAt.getTime() || next.endAt.getTime() !== cur.endAt.getTime();
  const customerChanged = next.customerId !== cur.customerId;
  if ((cur.status === "cancelled" || cur.status === "closed") && (timingChanged || customerChanged)) {
    throw bad("Une location annulée ou fermée ne peut plus changer de client, de remorque ou de dates", "rental_locked");
  }
  const { force, totalOverride, totalOverrideReason, hasInsuranceProof, options: optsIn, priceOverrides, ...vals } = b;
  const prevOv = cleanOverrides(cur.priceOverrides);
  const nextOv = priceOverrides === undefined ? prevOv : cleanOverrides(priceOverrides);
  const ovChanged = JSON.stringify(nextOv) !== JSON.stringify(prevOv);
  if (ovChanged && (cur.status === "cancelled" || cur.status === "closed")) throw bad("Une location annulée ou fermée ne peut plus changer de prix", "rental_locked");
  const nextOptions = optsIn ? optsIn.filter((o) => o.quantity > 0) : cur.options;
  const optionsChanged = !!optsIn && JSON.stringify([...nextOptions].sort((a, b) => a.id.localeCompare(b.id))) !== JSON.stringify([...cur.options].sort((a, b) => a.id.localeCompare(b.id)));
  const turnChanged = b.turnaroundHours !== undefined && b.turnaroundHours !== cur.turnaroundHours;
  const ovr = overrideColumns({ totalOverride, totalOverrideReason });
  if (totalOverride === undefined && ovr.totalOverrideReason !== undefined) {
    if (cur.totalOverride == null) delete ovr.totalOverrideReason;
    else if (!ovr.totalOverrideReason) throw bad("Une raison est requise pour modifier le total manuellement", "override_reason");
  }
  let forced: Conflict[] = [];
  await withTrailerLock([cur.trailerId, next.trailerId], async (tx) => {
    const [cust] = await tx.select().from(C).where(eq(C.id, next.customerId));
    if (!cust) throw bad("Client inconnu");
    if (trailerChanged) await usableTrailer(tx, next.trailerId);
    if ((timingChanged || turnChanged) && cur.status !== "cancelled") {
      const conflicts = await findConflicts(tx, { ...next, kind: "rental", excludeRentalId: id, turnaroundHours: b.turnaroundHours !== undefined ? b.turnaroundHours : cur.turnaroundHours });
      if (checkConflicts(c, conflicts, force)) forced = conflicts;
    }
    const proof = hasInsuranceProof ?? (customerChanged && !cur.insuranceFileId ? customerProofValid(cust, next.endAt) : cur.hasInsuranceProof);
    const zoneId = b.zoneId !== undefined ? b.zoneId : cur.zoneId;
    const quoteId = b.quoteId !== undefined ? b.quoteId : cur.quoteId;
    const repriced = !cur.pricing || trailerChanged || timingChanged || zoneId !== cur.zoneId || quoteId !== cur.quoteId || proof !== cur.hasInsuranceProof || optionsChanged;
    const frozen = cur.status === "cancelled" || cur.status === "closed";
    await tx.update(R).set({
      ...vals, pickupAddress: vals.deliveryAddress ?? cur.deliveryAddress, ...ovr, hasInsuranceProof: proof,
      ...(optionsChanged && !frozen ? { options: nextOptions } : {}),
      ...(repriced && !frozen ? await pricingColumns(tx, { ...next, zoneId, quoteId, hasInsuranceProof: proof, options: nextOptions, allowInactiveOptions: cur.options.map((o) => o.id), priceOverrides: nextOv, prevPricing: ovChanged ? null : cur.pricing, noCardFee: !!(cur.pricing as { transferNoFee?: boolean } | null)?.transferNoFee }) : {}),
      ...(!repriced && ovChanged ? { priceOverrides: nextOv, pricing: { ...applyOverrides(cur.pricing as unknown as PriceBreakdown, nextOv), overrideWarning: undefined } as unknown as Record<string, unknown> } : {}),
      updatedAt: new Date(),
    }).where(eq(R.id, id));
    if (cur.status !== "cancelled") {
      const upd = await tx.update(P).set({ trailerId: next.trailerId, startAt: next.startAt, endAt: next.endAt, title: cust.company, updatedAt: new Date() })
        .where(eq(P.rentalId, id)).returning({ id: P.id });
      if (!upd.length) await tx.insert(P).values({ trailerId: next.trailerId, kind: "rental", startAt: next.startAt, endAt: next.endAt, title: cust.company, rentalId: id });
    }
  });
  if (b.quoteId) await linkQuote(b.quoteId, id);
  await audit(c, "update", "rental", id, { fields: Object.keys(vals) });
  if (vals.deliveryAddress !== undefined) requestRentalGeocode(id); // no-op when the address fingerprint is unchanged
  void requestCalendarSync(id); // no-op unless the dates / address / unit / options changed on a confirmed rental
  if (ovChanged) {
    const after = await db().select().from(R).where(eq(R.id, id)).then((x) => x[0]);
    await audit(c, "price_override", "rental", id, {
      before: { overrides: prevOv, total: (cur.pricing as { total?: number } | null)?.total ?? null },
      after: { overrides: nextOv, total: (after?.pricing as { total?: number } | null)?.total ?? null },
    });
  }
  if (forced.length) await auditForced(c, "rental", id, forced);
  return c.json(await loadRental(id));
});

const TRANSITIONS: Record<string, string[]> = {
  tentative: ["confirmed", "cancelled"],
  confirmed: ["delivered", "cancelled"],
  delivered: ["picked_up"],
  picked_up: ["closed"],
};

rentalsRoutes.post("/:id/status", async (c) => {
  const id = param(c);
  const b = await readJson(c, z.object({
    status: z.enum(["tentative", "confirmed", "delivered", "picked_up", "closed", "cancelled"]),
    force: z.boolean().optional(),
  }));
  const [cur] = await db().select().from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  if (!TRANSITIONS[cur.status]?.includes(b.status)) {
    throw bad(`Transition interdite : ${cur.status} -> ${b.status}`, "invalid_transition");
  }
  let forced: Conflict[] = [];
  await withTrailerLock([cur.trailerId], async (tx) => {
    if (cur.status === "tentative" && b.status === "confirmed") {
      const conflicts = await findConflicts(tx, { trailerId: cur.trailerId, startAt: cur.startAt, endAt: cur.endAt, kind: "rental", excludeRentalId: id });
      if (checkConflicts(c, conflicts, b.force)) forced = conflicts;
    }
    await tx.update(R).set({ status: b.status, updatedAt: new Date() }).where(eq(R.id, id));
    if (b.status === "cancelled") await tx.delete(P).where(eq(P.rentalId, id));
    if (b.status === "delivered") await tx.update(T).set({ status: "rented", updatedAt: new Date() }).where(eq(T.id, cur.trailerId));
    if (b.status === "picked_up" || b.status === "closed") {
      await tx.update(T).set({ status: "available", updatedAt: new Date() }).where(and(eq(T.id, cur.trailerId), eq(T.status, "rented")));
    }
  });
  if (b.status === "cancelled") await cancelPendingSignatures(id, { ip: clientIp(c), ua: (c.req.header("user-agent") ?? "").slice(0, 300) }, "rental_cancelled");
  await audit(c, "status", "rental", id, { from: cur.status, to: b.status });
  void requestCalendarSync(id); // confirmed: create the events; cancelled: delete them
  if (forced.length) await auditForced(c, "rental", id, forced);
  return c.json(await loadRental(id));
});

// ── Payments (no online processing: staff record what was received) ─────────
const PAY = schema.rentalPayments;
const paymentBody = z.object({
  kind: z.enum(["deposit", "balance", "refund", "other"]),
  amount: z.number().positive().max(10_000_000).transform((n) => Math.round(n * 100) / 100),
  method: z.enum(["cash", "cheque", "transfer", "card", "stripe", "other"]).default("other"),
  paidAt: isoDate.optional(),
  reference: z.string().max(200).default(""),
  notes: z.string().max(2000).default(""),
});

async function paymentsPayload(rentalId: string) {
  const [x] = await view().where(eq(R.id, rentalId));
  if (!x) throw notFound();
  const payments = await db().select().from(PAY).where(eq(PAY.rentalId, rentalId)).orderBy(asc(PAY.paidAt), asc(PAY.createdAt));
  const fin = await financeFor([x.r]);
  const [req] = await db().select({ m: schema.bookingRequests.paymentMethod, info: schema.bookingRequests.transferInfo }).from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, rentalId)).limit(1);
  const ts = await loadTransferSettings();
  // `requested`: the customer announced a bank transfer; `expected`: deposit still due, as the transfer amount.
  const transfer = { requested: req?.m === "transfer", bankConfigured: !!ts.bankDetails, removeCardFee: ts.removeCardFee, info: req?.m === "transfer" ? req.info : null };
  return { payments: payments.map((p) => ({ ...p, amount: Number(p.amount) })), finance: fin.get(rentalId)!, transfer };
}

rentalsRoutes.get("/:id/payments", async (c) => c.json(await paymentsPayload(param(c))));

rentalsRoutes.post("/:id/payments", async (c) => {
  const id = param(c);
  const b = await readJson(c, paymentBody);
  const [cur] = await db().select({ id: R.id }).from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  const [row] = await db().insert(PAY).values({
    rentalId: id, kind: b.kind, amount: b.amount.toFixed(2), method: b.method, paidAt: b.paidAt ?? new Date(),
    reference: b.reference, notes: b.notes, recordedBy: c.get("auth").user.id,
  }).returning();
  await audit(c, "payment_add", "rental", id, { paymentId: row.id, kind: b.kind, amount: b.amount, method: b.method });
  await syncDepositPaid(id);
  return c.json(await paymentsPayload(id), 201);
});

/** "Virement reçu": recorded like any payment (method transfer) so deposit / confirmation work as for Stripe; audited as transfer_received. */
const transferBody = z.object({
  amount: z.number().positive().max(10_000_000).transform((n) => Math.round(n * 100) / 100),
  paidAt: isoDate.optional(),
  note: z.string().trim().max(2000).default(""),
  kind: z.enum(["deposit", "balance", "other"]).default("deposit"),
  reference: z.string().trim().max(200).default(""),
});
rentalsRoutes.post("/:id/transfer-received", async (c) => {
  const id = param(c);
  const b = await readJson(c, transferBody);
  const [cur] = await db().select({ id: R.id, status: R.status }).from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  if (cur.status === "cancelled") throw new HttpError(409, "Location annulée", "rental_cancelled");
  const paidAt = b.paidAt ?? new Date();
  const [row] = await db().insert(PAY).values({
    rentalId: id, kind: b.kind, amount: b.amount.toFixed(2), method: "transfer", paidAt, reference: b.reference, notes: b.note || "Virement reçu", recordedBy: c.get("auth").user.id,
  }).returning();
  await audit(c, "transfer_received", "rental", id, { paymentId: row.id, kind: b.kind, amount: b.amount, paidAt: paidAt.toISOString(), note: b.note });
  await syncDepositPaid(id, paidAt);
  return c.json(await paymentsPayload(id), 201);
});

rentalsRoutes.delete("/:id/payments/:paymentId", async (c) => {
  const id = param(c);
  const paymentId = param(c, "paymentId");
  const [row] = await db().delete(PAY).where(and(eq(PAY.id, paymentId), eq(PAY.rentalId, id))).returning();
  if (!row) throw notFound();
  await audit(c, "payment_delete", "rental", id, { paymentId, kind: row.kind, amount: Number(row.amount) });
  await syncDepositPaid(id);
  return c.json(await paymentsPayload(id));
});

// ── Staff documents (quote / contract PDFs) and deposit link email ──────────
const pdfResponse = (c: import("hono").Context, f: { pdf: Buffer; filename: string }) =>
  c.body(new Uint8Array(f.pdf), 200, { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${f.filename}"`, "Cache-Control": "no-store" });
rentalsRoutes.get("/:id/quote-pdf", async (c) => pdfResponse(c, await rentalQuotePdf(param(c))));
rentalsRoutes.get("/:id/contract-pdf", async (c) => pdfResponse(c, await rentalContractPdf(param(c))));
rentalsRoutes.get("/:id/deposit-link", async (c) => c.json(await depositSendStatus(param(c))));
rentalsRoutes.post("/:id/deposit-link", async (c) => {
  const id = param(c);
  const r = await sendDepositLink(id, c.get("auth").user.id);
  await audit(c, "deposit_link_send", "rental", id, { to: r.sentTo, amount: r.amount, sessionId: r.sessionId, reusedLink: r.reused, attachments: 2, mail: r.mail });
  return c.json({ sentAt: r.sentAt, sentTo: r.sentTo, amount: r.amount, reused: r.reused, mail: r.mail });
});

// ── Per-rental insurance proof upload ────────────────────────────────────────
rentalsRoutes.post("/:id/insurance-proof", async (c) => {
  const id = param(c);
  const [cur] = await db().select().from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  const body = await c.req.parseBody();
  const file = await saveUpload(body["file"], "image_or_pdf", { type: "rental", id }, c.get("auth").user.id);
  try {
    const frozen = cur.status === "cancelled" || cur.status === "closed";
    const pricing = frozen ? {} : await pricingColumns(db(), { trailerId: cur.trailerId, startAt: cur.startAt, endAt: cur.endAt, zoneId: cur.zoneId, quoteId: cur.quoteId, hasInsuranceProof: true });
    await db().update(R).set({ insuranceFileId: file.id, hasInsuranceProof: true, ...pricing, updatedAt: new Date() }).where(eq(R.id, id));
  } catch (e) {
    await removeFileRow(file.id);
    throw e;
  }
  await removeFileRow(cur.insuranceFileId);
  await audit(c, "insurance_proof_add", "rental", id, { fileId: file.id });
  return c.json({ ...(await loadRental(id)), insuranceFile: fileMeta(file) }, 201);
});

rentalsRoutes.delete("/:id/insurance-proof", async (c) => {
  const id = param(c);
  const [cur] = await db().select().from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  const [cust] = await db().select().from(C).where(eq(C.id, cur.customerId));
  const proof = !!cust && customerProofValid(cust, cur.endAt);
  const frozen = cur.status === "cancelled" || cur.status === "closed";
  const pricing = frozen ? {} : await pricingColumns(db(), { trailerId: cur.trailerId, startAt: cur.startAt, endAt: cur.endAt, zoneId: cur.zoneId, quoteId: cur.quoteId, hasInsuranceProof: proof });
  await db().update(R).set({ insuranceFileId: null, hasInsuranceProof: proof, ...pricing, updatedAt: new Date() }).where(eq(R.id, id));
  await removeFileRow(cur.insuranceFileId);
  await audit(c, "insurance_proof_remove", "rental", id, {});
  return c.json(await loadRental(id));
});

rentalsRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [cur] = await db().select().from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
  // A signed contract is legal evidence: deleting the rental would cascade-delete it. Cancel the rental instead.
  const [signed] = await db().select({ id: schema.contractSignatures.id }).from(schema.contractSignatures)
    .where(and(eq(schema.contractSignatures.rentalId, id), eq(schema.contractSignatures.status, "signed"))).limit(1);
  if (signed) throw new HttpError(409, "Cette location a un contrat signé : annulez-la plutôt que de la supprimer", "contract_signed");
  await db().transaction(async (tx) => {
    await tx.delete(P).where(eq(P.rentalId, id));
    await tx.delete(R).where(eq(R.id, id));
    if (cur.status === "delivered") await tx.update(T).set({ status: "available", updatedAt: new Date() }).where(and(eq(T.id, cur.trailerId), eq(T.status, "rented")));
  });
  await audit(c, "delete", "rental", id, { trailerId: cur.trailerId, customerId: cur.customerId });
  return c.json({ ok: true });
});

// ── Availability ─────────────────────────────────────────────────────────────
export const availabilityRoutes = new Hono<Env>();

const depotSchema = z.enum(["saint-jerome", "lanoraie"]);
const MAXB = 720 * 3600_000;

/** Candidate trailers (not archived / out of service) plus their periods around [from, to). */
export async function loadAvailabilityData(from: Date, to: Date, f: { modelId?: string; depot?: "saint-jerome" | "lanoraie" }) {
  const cand = await db()
    .select({ t: T, modelName: schema.trailerModels.name })
    .from(T)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, T.modelId))
    .where(and(eq(T.archived, false), ne(T.status, "out_of_service"), f.modelId ? eq(T.modelId, f.modelId) : undefined, f.depot ? eq(T.depot, f.depot) : undefined))
    .orderBy(T.unitNumber);
  const periods = await db()
    .select({ p: P, rStatus: R.status, rTurn: R.turnaroundHours })
    .from(P)
    .leftJoin(R, eq(R.id, P.rentalId))
    .where(and(lt(P.startAt, new Date(to.getTime() + MAXB)), gt(P.endAt, new Date(from.getTime() - MAXB))));
  const globalTurn = await turnaroundHours();
  return { cand, periods, globalTurn };
}
type AvPeriods = Awaited<ReturnType<typeof loadAvailabilityData>>["periods"];
export const blocking = (periods: AvPeriods, globalTurn: number, s: Date, e: Date) =>
  periods.filter(({ p, rStatus, rTurn }) => periodBlocks(p, { status: rStatus, turnaroundHours: rTurn }, s, e, globalTurn));

availabilityRoutes.get("/", requirePermission("calendar", "view"), async (c) => {
  const raw = c.req.query();
  const q = z.object({ start: isoDate, end: isoDate, modelId: uuidSchema.optional(), depot: depotSchema.optional() }).parse({ ...raw, modelId: raw.modelId ?? raw.model_id });
  if (q.end <= q.start) throw bad("La fin doit suivre le début");
  const { cand, periods, globalTurn } = await loadAvailabilityData(q.start, q.end, q);
  const busy = new Set(blocking(periods, globalTurn, q.start, q.end).map((x) => x.p.trailerId));
  return c.json(cand.filter((x) => !busy.has(x.t.id)).map((x) => ({ ...x.t, modelName: x.modelName })));
});

/** Trailers free for only part of [start, end): they have conflicts but at least one free Toronto day in the window. */
availabilityRoutes.get("/partial", requirePermission("calendar", "view"), async (c) => {
  const q = readQuery(c, z.object({ start: isoDate, end: isoDate, modelId: uuidSchema.optional(), depot: depotSchema.optional() }));
  if (q.end <= q.start) throw bad("La fin doit suivre le début");
  const { cand, periods, globalTurn } = await loadAvailabilityData(q.start, q.end, q);
  const firstKey = torontoDateKey(q.start);
  const lastKey = torontoDateKey(new Date(q.end.getTime() - 1));
  const days: { s: Date; e: Date }[] = [];
  for (let k = firstKey, i = 0; k <= lastKey && i < 400; k = addDaysKey(k, 1), i++) {
    days.push({ s: torontoDayStart(k), e: torontoDayStart(addDaysKey(k, 1)) });
  }
  const out = [];
  for (const x of cand) {
    const mine = periods.filter((y) => y.p.trailerId === x.t.id);
    const conflicts = blocking(mine, globalTurn, q.start, q.end);
    if (!conflicts.length) continue;
    const freeDays = days.filter((d) => blocking(mine, globalTurn, d.s, d.e).length === 0).length;
    if (freeDays === 0) continue;
    out.push({
      ...x.t, modelName: x.modelName, freeDays, totalDays: days.length,
      conflicts: conflicts
        .map(({ p }) => ({ id: p.id, kind: p.kind, startAt: p.startAt, endAt: p.endAt, title: p.title }))
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime()),
    });
  }
  return c.json(out);
});

/** Free trailers per Toronto day (start/end are YYYY-MM-DD, both inclusive). */
availabilityRoutes.get("/daily", requirePermission("calendar", "view"), async (c) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date invalide").refine((s) => !isNaN(Date.parse(`${s}T00:00:00Z`)), "date invalide");
  const q = readQuery(c, z.object({ start: day, end: day, modelId: uuidSchema.optional(), depot: depotSchema.optional() }));
  if (q.end < q.start) throw bad("La fin doit suivre le début");
  const keys: string[] = [];
  for (let k = q.start; k <= q.end; k = addDaysKey(k, 1)) {
    keys.push(k);
    if (keys.length > 100) throw bad("Plage trop longue (100 jours maximum)");
  }
  const { cand, periods, globalTurn } = await loadAvailabilityData(torontoDayStart(q.start), torontoDayStart(addDaysKey(q.end, 1)), q);
  const byTrailer = new Map<string, AvPeriods>();
  for (const x of periods) byTrailer.set(x.p.trailerId, [...(byTrailer.get(x.p.trailerId) ?? []), x]);
  return c.json(keys.map((date) => {
    const s = torontoDayStart(date), e = torontoDayStart(addDaysKey(date, 1));
    const available = cand.filter((x) => blocking(byTrailer.get(x.t.id) ?? [], globalTurn, s, e).length === 0).length;
    return { date, available, total: cand.length };
  }));
});

// ── Agenda & dashboard ───────────────────────────────────────────────────────
export type AgendaEvent = {
  paymentStatus: string | null; type: "delivery" | "pickup"; at: Date; rentalId: string; rentalStatus: string; customerId: string; customerCompany: string; customerContactName: string; customerPhone: string;
  trailerId: string; trailerUnitNumber: string; address: string; assignedTo: string;
};

export async function agendaEvents(start: Date, end: Date): Promise<AgendaEvent[]> {
  const rows = await view().where(and(
    ne(R.status, "cancelled"),
    sql`(${R.deliveryAt} >= ${start} and ${R.deliveryAt} < ${end}) or (${R.pickupAt} >= ${start} and ${R.pickupAt} < ${end})`,
  ));
  const out: AgendaEvent[] = [];
  const fin = await financeFor(rows.map((x) => x.r));
  const inRange = (d: Date | null) => !!d && d >= start && d < end;
  for (const { r, company, contactName, phone, unit } of rows) {
    const base = { paymentStatus: fin.get(r.id)?.paymentStatus ?? null, rentalId: r.id, rentalStatus: r.status, customerId: r.customerId, customerCompany: company, customerContactName: contactName, customerPhone: phone, trailerId: r.trailerId, trailerUnitNumber: unit };
    if (inRange(r.deliveryAt)) out.push({ ...base, type: "delivery", at: r.deliveryAt!, address: r.deliveryAddress, assignedTo: r.deliveryAssignedTo });
    if (inRange(r.pickupAt)) out.push({ ...base, type: "pickup", at: r.pickupAt!, address: r.pickupAddress, assignedTo: r.pickupAssignedTo });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export const agendaRoutes = new Hono<Env>();
agendaRoutes.get("/", requirePermission("agenda", "view"), async (c) => {
  const q = readQuery(c, z.object({ start: isoDate, end: isoDate }));
  return c.json(await agendaEvents(q.start, q.end));
});

export const dashboardRoutes = new Hono<Env>();
dashboardRoutes.get("/", requirePermission("dashboard", "view"), async (c) => {
  const rows = await db().select({ status: T.status, n: sql<number>`count(*)::int` }).from(T).where(eq(T.archived, false)).groupBy(T.status);
  const trailersByStatus = { available: 0, rented: 0, maintenance: 0, out_of_service: 0 };
  for (const r of rows) trailersByStatus[r.status] = r.n;

  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime()); dayEnd.setDate(dayEnd.getDate() + 1);
  const weekStart = new Date(dayStart.getTime()); weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekEnd = new Date(weekStart.getTime()); weekEnd.setDate(weekEnd.getDate() + 7);
  const active = ["tentative", "confirmed", "delivered"] as const;
  const countIn = async (s: Date, e: Date) =>
    (await db().select({ n: sql<number>`count(*)::int` }).from(R).where(and(inArray(R.status, [...active]), lt(R.startAt, e), gt(R.endAt, s))))[0].n;

  const upcoming = await agendaEvents(now, new Date(now.getTime() + 7 * 86400_000));
  const horizon = addDays(today(), 30);
  const due = (await dueRows())
    .filter((d) => !d.completedAt && (d.overdue || (d.dueDate != null && d.dueDate <= horizon)));
  const docHorizon = addDays(today(), 60);
  const docs = (await documentsWithFiles(and(sql`${schema.documents.expiresAt} is not null`, lte(schema.documents.expiresAt, docHorizon), eq(T.archived, false))))
    .map((d) => ({ ...d, expired: d.expiresAt! < today() }));
  return c.json({
    trailersByStatus, rentalsToday: await countIn(dayStart, dayEnd), rentalsThisWeek: await countIn(weekStart, weekEnd),
    upcoming, maintenanceDue: due, documentsExpiring: docs,
    heldAlerts: hasPermission(c.get("auth"), "rentals.view") ? await heldRentalAlerts() : [],
  });
});

// Non-sensitive settings readable by any authenticated user.
export const publicSettingsRoutes = new Hono<Env>();
publicSettingsRoutes.get("/", requireAuth, async (c) => c.json({ turnaroundHours: await turnaroundHours() }));
