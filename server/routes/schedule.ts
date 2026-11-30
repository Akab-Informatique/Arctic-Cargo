import { Hono } from "hono";
import { and, asc, eq, gt, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, requireAuth, requireModule, requirePermission, type Env } from "../lib/auth.ts";
import { addDays, bad, isoDate, notFound, param, readJson, readQuery, today, uuidSchema } from "../lib/http.ts";
import { auditForced, bufferMs, checkConflicts, findConflicts, turnaroundHours, usableTrailer, withTrailerLock, type Conflict } from "../lib/scheduling.ts";
import { dueRows, documentsWithFiles } from "./fleet.ts";
import { buildQuote, customerProofValid, effectiveTotal, financeFor, type Finance } from "../lib/finance.ts";
import { notifyNewRental } from "../lib/mailer.ts";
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
    .select({ p: P, unit: T.unitNumber, rId: R.id, company: C.company, rStatus: R.status, rental: R })
    .from(P)
    .innerJoin(T, eq(T.id, P.trailerId))
    .leftJoin(R, eq(R.id, P.rentalId))
    .leftJoin(C, eq(C.id, R.customerId))
    .where(and(lt(P.startAt, q.end), gt(P.endAt, q.start), q.trailerId ? eq(P.trailerId, q.trailerId) : undefined))
    .orderBy(asc(P.startAt));
  const fin = await financeFor(rows.filter((r) => r.rId).map((r) => r.rental!));
  const globalTurn = await turnaroundHours();
  return c.json(rows.map((r) => ({
    ...r.p,
    trailerUnitNumber: r.unit,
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
  pickupAddress: z.string().max(500).default(""),
  pickupAt: nDate,
  deliveryAssignedTo: z.string().max(200).default(""),
  pickupAssignedTo: z.string().max(200).default(""),
  priceNotes: z.string().max(5000).default(""),
  notes: z.string().max(5000).default(""),
  zoneId: uuidSchema.nullable().optional(),
  hasInsuranceProof: z.boolean().optional(),
  totalOverride: z.number().min(0).max(10_000_000).nullable().optional(),
  totalOverrideReason: z.string().max(500).optional(),
  turnaroundHours: z.number().int().min(0).max(720).nullable().optional(),
  force: z.boolean().optional(),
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
async function pricingColumns(tx: Q, i: { trailerId: string; startAt: Date; endAt: Date; zoneId?: string | null; hasInsuranceProof: boolean }) {
  return { pricing: (await buildQuote(tx, i)) as unknown as Record<string, unknown> };
}

function overrideColumns(b: { totalOverride?: number | null; totalOverrideReason?: string }) {
  const out: { totalOverride?: string | null; totalOverrideReason?: string } = {};
  if (b.totalOverride !== undefined) {
    out.totalOverride = b.totalOverride === null ? null : b.totalOverride.toFixed(2);
    out.totalOverrideReason = b.totalOverride === null ? "" : (b.totalOverrideReason ?? "").trim();
    if (b.totalOverride !== null && !out.totalOverrideReason) throw bad("Une raison est requise pour modifier le total manuellement", "override_reason");
  } else if (b.totalOverrideReason !== undefined) {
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
  const { force, totalOverride, totalOverrideReason, hasInsuranceProof, ...vals } = b;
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
      ...vals, ...ovr, hasInsuranceProof: proof,
      ...(await pricingColumns(tx, { ...b, hasInsuranceProof: proof })), createdBy: c.get("auth").user.id,
    }).returning();
    await tx.insert(P).values({
      trailerId: r.trailerId, kind: "rental", startAt: r.startAt, endAt: r.endAt, title: cust.company, rentalId: r.id, createdBy: c.get("auth").user.id,
    });
    return r;
  });
  await audit(c, "create", "rental", row.id, { trailerId: row.trailerId, customerId: row.customerId, status: row.status });
  if (forced.length) await auditForced(c, "rental", row.id, forced);
  const created = await loadRental(row.id);
  await notifyNewRental(row, created.customerCompany, created.trailerUnitNumber, created.total);
  return c.json(created, 201);
});

rentalsRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, rentalFields.partial());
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
  const { force, totalOverride, totalOverrideReason, hasInsuranceProof, ...vals } = b;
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
    const repriced = !cur.pricing || trailerChanged || timingChanged || zoneId !== cur.zoneId || proof !== cur.hasInsuranceProof;
    const frozen = cur.status === "cancelled" || cur.status === "closed";
    await tx.update(R).set({
      ...vals, ...ovr, hasInsuranceProof: proof,
      ...(repriced && !frozen ? await pricingColumns(tx, { ...next, zoneId, hasInsuranceProof: proof }) : {}),
      updatedAt: new Date(),
    }).where(eq(R.id, id));
    if (cur.status !== "cancelled") {
      const upd = await tx.update(P).set({ trailerId: next.trailerId, startAt: next.startAt, endAt: next.endAt, title: cust.company, updatedAt: new Date() })
        .where(eq(P.rentalId, id)).returning({ id: P.id });
      if (!upd.length) await tx.insert(P).values({ trailerId: next.trailerId, kind: "rental", startAt: next.startAt, endAt: next.endAt, title: cust.company, rentalId: id });
    }
  });
  await audit(c, "update", "rental", id, { fields: Object.keys(vals) });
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
  await audit(c, "status", "rental", id, { from: cur.status, to: b.status });
  if (forced.length) await auditForced(c, "rental", id, forced);
  return c.json(await loadRental(id));
});

// ── Payments (no online processing: staff record what was received) ─────────
const PAY = schema.rentalPayments;
const paymentBody = z.object({
  kind: z.enum(["deposit", "balance", "refund", "other"]),
  amount: z.number().positive().max(10_000_000).transform((n) => Math.round(n * 100) / 100),
  method: z.enum(["cash", "cheque", "transfer", "card", "other"]).default("other"),
  paidAt: isoDate.optional(),
  reference: z.string().max(200).default(""),
  notes: z.string().max(2000).default(""),
});

async function paymentsPayload(rentalId: string) {
  const [x] = await view().where(eq(R.id, rentalId));
  if (!x) throw notFound();
  const payments = await db().select().from(PAY).where(eq(PAY.rentalId, rentalId)).orderBy(asc(PAY.paidAt), asc(PAY.createdAt));
  const fin = await financeFor([x.r]);
  return { payments: payments.map((p) => ({ ...p, amount: Number(p.amount) })), finance: fin.get(rentalId)! };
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
  return c.json(await paymentsPayload(id), 201);
});

rentalsRoutes.delete("/:id/payments/:paymentId", async (c) => {
  const id = param(c);
  const paymentId = param(c, "paymentId");
  const [row] = await db().delete(PAY).where(and(eq(PAY.id, paymentId), eq(PAY.rentalId, id))).returning();
  if (!row) throw notFound();
  await audit(c, "payment_delete", "rental", id, { paymentId, kind: row.kind, amount: Number(row.amount) });
  return c.json(await paymentsPayload(id));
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
    const pricing = frozen ? {} : await pricingColumns(db(), { trailerId: cur.trailerId, startAt: cur.startAt, endAt: cur.endAt, zoneId: cur.zoneId, hasInsuranceProof: true });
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
  const pricing = frozen ? {} : await pricingColumns(db(), { trailerId: cur.trailerId, startAt: cur.startAt, endAt: cur.endAt, zoneId: cur.zoneId, hasInsuranceProof: proof });
  await db().update(R).set({ insuranceFileId: null, hasInsuranceProof: proof, ...pricing, updatedAt: new Date() }).where(eq(R.id, id));
  await removeFileRow(cur.insuranceFileId);
  await audit(c, "insurance_proof_remove", "rental", id, {});
  return c.json(await loadRental(id));
});

rentalsRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [cur] = await db().select().from(R).where(eq(R.id, id));
  if (!cur) throw notFound();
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

availabilityRoutes.get("/", requirePermission("calendar", "view"), async (c) => {
  const raw = c.req.query();
  const q = z.object({ start: isoDate, end: isoDate, modelId: uuidSchema.optional() }).parse({ ...raw, modelId: raw.modelId ?? raw.model_id });
  if (q.end <= q.start) throw bad("La fin doit suivre le début");
  const globalTurn = await turnaroundHours();
  const MAXB = 720 * 3600_000;
  const cand = await db()
    .select({ t: T, modelName: schema.trailerModels.name })
    .from(T)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, T.modelId))
    .where(and(eq(T.archived, false), ne(T.status, "out_of_service"), q.modelId ? eq(T.modelId, q.modelId) : undefined))
    .orderBy(T.unitNumber);
  const periods = await db()
    .select({ p: P, rStatus: R.status, rTurn: R.turnaroundHours })
    .from(P)
    .leftJoin(R, eq(R.id, P.rentalId))
    .where(and(lt(P.startAt, new Date(q.end.getTime() + MAXB)), gt(P.endAt, new Date(q.start.getTime() - MAXB))));
  const busy = new Set<string>();
  for (const { p, rStatus, rTurn } of periods) {
    if (rStatus === "cancelled") continue;
    // the new rental uses the global turnaround; an existing rental leaving first uses its own
    const b = p.kind === "rental" ? bufferMs(p.endAt <= q.start ? rTurn : null, globalTurn) : 0;
    if (p.startAt.getTime() - b < q.end.getTime() && p.endAt.getTime() + b > q.start.getTime()) busy.add(p.trailerId);
  }
  return c.json(cand.filter((x) => !busy.has(x.t.id)).map((x) => ({ ...x.t, modelName: x.modelName })));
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
  });
});

// Non-sensitive settings readable by any authenticated user.
export const publicSettingsRoutes = new Hono<Env>();
publicSettingsRoutes.get("/", requireAuth, async (c) => c.json({ turnaroundHours: await turnaroundHours() }));
