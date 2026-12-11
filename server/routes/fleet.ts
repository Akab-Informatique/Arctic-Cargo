import { Hono } from "hono";
import { and, asc, desc, eq, ilike, inArray, ne, or, sql, count } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, requireAuth, requireModule, requirePermission, type Env } from "../lib/auth.ts";
import { HttpError, bad, dateStr, notFound, param, readJson, readQuery, uuidSchema, addDays, today } from "../lib/http.ts";
import { financeFor, customerProofValid } from "../lib/finance.ts";
import { MODEL_OVERRIDABLE } from "../lib/pricing.ts";
import { fileMeta, readFileBytes, removeFileRow, saveUpload } from "../lib/files.ts";

const dbq = () => db();
const f = schema.files;

async function photosOf(type: "trailer" | "model", ids: string[]) {
  if (!ids.length) return new Map<string, (typeof f.$inferSelect)[]>();
  const rows = await dbq().select().from(f).where(and(eq(f.ownerType, type), inArray(f.ownerId, ids))).orderBy(asc(f.sortOrder), asc(f.createdAt));
  const m = new Map<string, (typeof f.$inferSelect)[]>();
  for (const r of rows) m.set(r.ownerId, [...(m.get(r.ownerId) ?? []), r]);
  return m;
}

async function addPhoto(c: import("hono").Context<Env>, type: "trailer" | "model", ownerId: string) {
  const body = await c.req.parseBody();
  const [{ max }] = await dbq().select({ max: sql<number>`coalesce(max(${f.sortOrder}), -1)::int` }).from(f).where(and(eq(f.ownerType, type), eq(f.ownerId, ownerId)));
  const row = await saveUpload(body["file"], "image", { type, id: ownerId }, c.get("auth").user.id, max + 1);
  await audit(c, "photo_add", type, ownerId, { fileId: row.id });
  return c.json(fileMeta(row), 201);
}

async function removePhoto(c: import("hono").Context<Env>, type: "trailer" | "model", ownerId: string) {
  const fileId = param(c, "fileId");
  const [row] = await dbq().select().from(f).where(and(eq(f.id, fileId), eq(f.ownerType, type), eq(f.ownerId, ownerId)));
  if (!row) throw notFound();
  await removeFileRow(fileId);
  await audit(c, "photo_delete", type, ownerId, { fileId });
  return c.json({ ok: true });
}

const nullableNum = z.number().nullable().optional();

// ── Trailer models ───────────────────────────────────────────────────────────
export const modelsRoutes = new Hono<Env>();

const modelBody = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(""),
  lengthFt: nullableNum, widthFt: nullableNum, tempMinC: nullableNum, tempMaxC: nullableNum,
  capacityNotes: z.string().max(2000).default(""),
  publicVisible: z.boolean().default(true),
  kind: z.enum(["trailer", "box"]).default("trailer"),
  publicMode: z.enum(["bookable", "request_only"]).default("bookable"),
  staffNote: z.string().max(2000).default(""),
  /** Per-model pricing overrides in dollars; omit a key (or send null) to use the global setting. */
  pricing: z.object(Object.fromEntries(MODEL_OVERRIDABLE.map((k) => [k, z.number().min(0).max(1_000_000).nullish()]))).partial().optional()
    .transform((p) => Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => typeof v === "number")) as Record<string, number>),
});

modelsRoutes.get("/", requirePermission("models", "view"), async (c) => {
  const rows = await dbq().select().from(schema.trailerModels).orderBy(schema.trailerModels.name);
  const photos = await photosOf("model", rows.map((r) => r.id));
  const counts = await dbq().select({ modelId: schema.trailers.modelId, n: count() }).from(schema.trailers).groupBy(schema.trailers.modelId);
  return c.json(rows.map((r) => ({
    ...r, photoCount: photos.get(r.id)?.length ?? 0, firstPhotoId: photos.get(r.id)?.[0]?.id ?? null,
    trailerCount: Number(counts.find((x) => x.modelId === r.id)?.n ?? 0),
  })));
});

modelsRoutes.get("/:id", requirePermission("models", "view"), async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(schema.trailerModels).where(eq(schema.trailerModels.id, id));
  if (!row) throw notFound();
  return c.json({ ...row, photos: (await photosOf("model", [id])).get(id)?.map(fileMeta) ?? [] });
});

modelsRoutes.post("/", requirePermission("models", "edit"), async (c) => {
  const b = await readJson(c, modelBody);
  const [row] = await dbq().insert(schema.trailerModels).values(b).returning();
  await audit(c, "create", "model", row.id, { name: row.name });
  return c.json(row, 201);
});

modelsRoutes.patch("/:id", requirePermission("models", "edit"), async (c) => {
  const id = param(c);
  const b = await readJson(c, modelBody.partial());
  const [row] = await dbq().update(schema.trailerModels).set({ ...b, updatedAt: new Date() }).where(eq(schema.trailerModels.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "update", "model", id, { fields: Object.keys(b) });
  return c.json(row);
});

modelsRoutes.delete("/:id", requirePermission("models", "delete"), async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(schema.trailerModels).where(eq(schema.trailerModels.id, id));
  if (!row) throw notFound();
  const [{ n }] = await dbq().select({ n: count() }).from(schema.trailers).where(eq(schema.trailers.modelId, id));
  const [{ n: nReq }] = await dbq().select({ n: count() }).from(schema.bookingRequests).where(eq(schema.bookingRequests.modelId, id));
  if (Number(n) > 0 || Number(nReq) > 0) throw new HttpError(409, "Ce modèle est utilisé par des remorques ou des demandes de réservation", "model_in_use");
  for (const p of (await photosOf("model", [id])).get(id) ?? []) await removeFileRow(p.id);
  await dbq().delete(schema.trailerModels).where(eq(schema.trailerModels.id, id));
  await audit(c, "delete", "model", id, { name: row.name });
  return c.json({ ok: true });
});

modelsRoutes.post("/:id/photos", requirePermission("models", "edit"), async (c) => {
  const id = param(c);
  const [row] = await dbq().select({ id: schema.trailerModels.id }).from(schema.trailerModels).where(eq(schema.trailerModels.id, id));
  if (!row) throw notFound();
  return addPhoto(c, "model", id);
});
modelsRoutes.delete("/:id/photos/:fileId", requirePermission("models", "edit"), (c) => removePhoto(c, "model", param(c)));

// ── Trailers ─────────────────────────────────────────────────────────────────
export const trailersRoutes = new Hono<Env>();
const T = schema.trailers;

const trailerBody = z.object({
  unitNumber: z.string().trim().min(1).max(50),
  modelId: uuidSchema.nullable().optional(),
  vin: z.string().max(50).default(""),
  plate: z.string().max(30).default(""),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
  reeferBrand: z.string().max(100).default(""),
  reeferModel: z.string().max(100).default(""),
  reeferSerial: z.string().max(100).default(""),
  reeferEngineHours: z.number().int().min(0).nullable().optional(),
  status: z.enum(["available", "rented", "maintenance", "out_of_service"]).default("available"),
  homeLocation: z.string().max(200).default(""),
  depot: z.enum(["saint-jerome", "lanoraie"]).nullable().optional(),
  notes: z.string().max(5000).default(""),
});

async function checkModel(modelId: string | null | undefined) {
  if (!modelId) return;
  const [m] = await dbq().select({ id: schema.trailerModels.id }).from(schema.trailerModels).where(eq(schema.trailerModels.id, modelId));
  if (!m) throw bad("Modèle inconnu");
}
async function checkUnique(unit: string, exceptId?: string) {
  const [d] = await dbq().select({ id: T.id }).from(T).where(and(eq(T.unitNumber, unit), exceptId ? ne(T.id, exceptId) : undefined));
  if (d) throw new HttpError(409, "Ce numéro d'unité existe déjà", "unit_taken");
}

trailersRoutes.get("/", requirePermission("trailers", "view"), async (c) => {
  const q = readQuery(c, z.object({
    status: z.enum(["available", "rented", "maintenance", "out_of_service"]).optional(),
    modelId: uuidSchema.optional(),
    search: z.string().max(100).optional(),
    archived: z.enum(["true", "false", "all"]).default("false"),
  }));
  const s = q.search?.trim();
  const rows = await dbq()
    .select({ trailer: T, modelName: schema.trailerModels.name })
    .from(T)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, T.modelId))
    .where(and(
      q.status ? eq(T.status, q.status) : undefined,
      q.modelId ? eq(T.modelId, q.modelId) : undefined,
      q.archived === "all" ? undefined : eq(T.archived, q.archived === "true"),
      s ? or(ilike(T.unitNumber, `%${s}%`), ilike(T.vin, `%${s}%`), ilike(T.plate, `%${s}%`), ilike(schema.trailerModels.name, `%${s}%`)) : undefined,
    ))
    .orderBy(T.unitNumber);
  const photos = await photosOf("trailer", rows.map((r) => r.trailer.id));
  return c.json(rows.map((r) => ({
    ...r.trailer, modelName: r.modelName,
    photoCount: photos.get(r.trailer.id)?.length ?? 0, firstPhotoId: photos.get(r.trailer.id)?.[0]?.id ?? null,
  })));
});

async function rentalSummary(trailerId: string) {
  const R = schema.rentals;
  const rows = await dbq()
    .select({ r: R, company: schema.customers.company })
    .from(R)
    .innerJoin(schema.customers, eq(schema.customers.id, R.customerId))
    .where(and(eq(R.trailerId, trailerId), inArray(R.status, ["tentative", "confirmed", "delivered"])))
    .orderBy(asc(R.startAt));
  const sum = (x: (typeof rows)[number]) => ({ id: x.r.id, customerId: x.r.customerId, customerCompany: x.company, status: x.r.status, startAt: x.r.startAt, endAt: x.r.endAt });
  const now = Date.now();
  const current = rows.find((x) => x.r.status === "delivered") ?? rows.find((x) => x.r.status === "confirmed" && x.r.startAt.getTime() <= now && x.r.endAt.getTime() >= now);
  const next = rows.find((x) => x !== current && x.r.status !== "delivered" && x.r.startAt.getTime() > now);
  return { currentRental: current ? sum(current) : null, nextRental: next ? sum(next) : null };
}

export async function documentsWithFiles(where?: ReturnType<typeof and>) {
  const D = schema.documents;
  const rows = await dbq()
    .select({ d: D, unit: T.unitNumber, file: f })
    .from(D)
    .innerJoin(T, eq(T.id, D.trailerId))
    .leftJoin(f, eq(f.id, D.fileId))
    .where(where)
    .orderBy(asc(D.expiresAt), desc(D.createdAt));
  return rows.map((r) => ({ ...r.d, trailerUnitNumber: r.unit, file: r.file ? fileMeta(r.file) : null }));
}

trailersRoutes.get("/:id", requirePermission("trailers", "view"), async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(T).where(eq(T.id, id));
  if (!row) throw notFound();
  const [model] = row.modelId ? await dbq().select().from(schema.trailerModels).where(eq(schema.trailerModels.id, row.modelId)) : [null];
  const photos = (await photosOf("trailer", [id])).get(id) ?? [];
  const documents = await documentsWithFiles(eq(schema.documents.trailerId, id));
  return c.json({ ...row, model, modelName: model?.name ?? null, photos: photos.map(fileMeta), documents, ...(await rentalSummary(id)) });
});

trailersRoutes.post("/", requirePermission("trailers", "edit"), async (c) => {
  const b = await readJson(c, trailerBody);
  await checkModel(b.modelId);
  await checkUnique(b.unitNumber);
  const [row] = await dbq().insert(T).values(b).returning();
  await audit(c, "create", "trailer", row.id, { unitNumber: row.unitNumber });
  return c.json(row, 201);
});

trailersRoutes.patch("/:id", requirePermission("trailers", "edit"), async (c) => {
  const id = param(c);
  const b = await readJson(c, trailerBody.partial());
  const [cur] = await dbq().select().from(T).where(eq(T.id, id));
  if (!cur) throw notFound();
  await checkModel(b.modelId);
  if (b.unitNumber && b.unitNumber !== cur.unitNumber) await checkUnique(b.unitNumber, id);
  const [row] = await dbq().update(T).set({ ...b, updatedAt: new Date() }).where(eq(T.id, id)).returning();
  await audit(c, "update", "trailer", id, { fields: Object.keys(b) });
  return c.json(row);
});

trailersRoutes.delete("/:id", requirePermission("trailers", "delete"), async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(T).where(eq(T.id, id));
  if (!row) throw notFound();
  const [{ n }] = await dbq().select({ n: count() }).from(schema.rentals).where(eq(schema.rentals.trailerId, id));
  if (Number(n) > 0) throw new HttpError(409, "Cette remorque a des locations : archivez-la plutôt que de la supprimer", "has_rentals");
  const BR = schema.bookingRequests;
  const [{ open }] = await dbq().select({ open: count() }).from(BR).where(and(eq(BR.trailerId, id), eq(BR.status, "new")));
  if (Number(open) > 0) throw new HttpError(409, "Cette remorque est retenue par une demande de réservation en attente : traitez la demande d'abord", "has_open_request");
  // Closed requests keep their history but no longer point to the deleted trailer.
  await dbq().update(BR).set({ trailerId: null }).where(eq(BR.trailerId, id));
  const docs = await dbq().select().from(schema.documents).where(eq(schema.documents.trailerId, id));
  for (const d of docs) await removeFileRow(d.fileId);
  for (const p of (await photosOf("trailer", [id])).get(id) ?? []) await removeFileRow(p.id);
  await dbq().delete(T).where(eq(T.id, id));
  await audit(c, "delete", "trailer", id, { unitNumber: row.unitNumber });
  return c.json({ ok: true });
});

for (const [path, archived] of [["archive", true], ["unarchive", false]] as const) {
  trailersRoutes.post(`/:id/${path}`, requirePermission("trailers", "edit"), async (c) => {
    const id = param(c);
    const [row] = await dbq().update(T).set({ archived, updatedAt: new Date() }).where(eq(T.id, id)).returning();
    if (!row) throw notFound();
    await audit(c, path, "trailer", id, { unitNumber: row.unitNumber });
    return c.json(row);
  });
}

trailersRoutes.post("/:id/photos", requirePermission("trailers", "edit"), async (c) => {
  const id = param(c);
  const [row] = await dbq().select({ id: T.id }).from(T).where(eq(T.id, id));
  if (!row) throw notFound();
  return addPhoto(c, "trailer", id);
});
trailersRoutes.delete("/:id/photos/:fileId", requirePermission("trailers", "edit"), (c) => removePhoto(c, "trailer", param(c)));

trailersRoutes.get("/:id/documents", requirePermission("documents", "view"), async (c) => {
  const id = param(c);
  return c.json(await documentsWithFiles(eq(schema.documents.trailerId, id)));
});

const DOC_TYPES = ["registration", "insurance", "inspection_certificate", "other"] as const;
const emptyToUndef = (v: unknown) => (v === "" || v === null ? undefined : v);
const docMeta = z.object({
  type: z.enum(DOC_TYPES).default("other"),
  title: z.string().trim().min(1).max(200),
  issuedAt: z.preprocess(emptyToUndef, dateStr.optional()),
  expiresAt: z.preprocess(emptyToUndef, dateStr.optional()),
});

trailersRoutes.post("/:id/documents", requirePermission("documents", "edit"), async (c) => {
  const id = param(c);
  const [tr] = await dbq().select({ id: T.id }).from(T).where(eq(T.id, id));
  if (!tr) throw notFound();
  const body = await c.req.parseBody();
  const meta = docMeta.parse(Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === "string")));
  const docId = crypto.randomUUID();
  const file = await saveUpload(body["file"], "image_or_pdf", { type: "document", id: docId }, c.get("auth").user.id);
  try {
    const [row] = await dbq().insert(schema.documents).values({ id: docId, trailerId: id, ...meta, issuedAt: meta.issuedAt ?? null, expiresAt: meta.expiresAt ?? null, fileId: file.id }).returning();
    await audit(c, "create", "document", row.id, { trailerId: id, title: row.title });
    return c.json({ ...row, file: fileMeta(file) }, 201);
  } catch (e) {
    await removeFileRow(file.id);
    throw e;
  }
});

// ── Documents ────────────────────────────────────────────────────────────────
export const documentsRoutes = new Hono<Env>();
documentsRoutes.use("*", requireModule("documents"));

documentsRoutes.get("/", async (c) => {
  const q = readQuery(c, z.object({
    trailerId: uuidSchema.optional(),
    type: z.enum(DOC_TYPES).optional(),
    expiringWithinDays: z.coerce.number().int().min(0).max(3650).optional(),
  }));
  const D = schema.documents;
  const limit = q.expiringWithinDays !== undefined ? addDays(today(), q.expiringWithinDays) : undefined;
  return c.json(await documentsWithFiles(and(
    q.trailerId ? eq(D.trailerId, q.trailerId) : undefined,
    q.type ? eq(D.type, q.type) : undefined,
    limit ? and(sql`${D.expiresAt} is not null`, sql`${D.expiresAt} <= ${limit}`) : undefined,
  )));
});

documentsRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, z.object({
    type: z.enum(DOC_TYPES).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    issuedAt: dateStr.nullable().optional(),
    expiresAt: dateStr.nullable().optional(),
  }));
  const [row] = await dbq().update(schema.documents).set(b).where(eq(schema.documents.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "update", "document", id, { fields: Object.keys(b) });
  return c.json(row);
});

documentsRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(schema.documents).where(eq(schema.documents.id, id));
  if (!row) throw notFound();
  await dbq().delete(schema.documents).where(eq(schema.documents.id, id));
  await removeFileRow(row.fileId);
  await audit(c, "delete", "document", id, { title: row.title });
  return c.json({ ok: true });
});

// ── Files (bytes) ────────────────────────────────────────────────────────────
export const filesRoutes = new Hono<Env>();
filesRoutes.get("/:id", requireAuth, async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(f).where(eq(f.id, id));
  if (!row) throw notFound();
  const mod = row.ownerType === "trailer" ? "trailers" : row.ownerType === "model" ? "models" : row.ownerType === "customer" ? "customers" : row.ownerType === "rental" ? "rentals" : row.ownerType === "booking_request" ? "booking_requests" : "documents";
  if (!c.get("auth").permissions.includes(`${mod}.view`)) throw new HttpError(403, "Permission refusée", "forbidden", { permission: `${mod}.view` });
  const bytes = await readFileBytes(row.storagePath).catch(() => null);
  if (!bytes) throw notFound();
  const ascii = row.originalName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": row.mime,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(row.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    },
  });
});

// ── Maintenance ──────────────────────────────────────────────────────────────
export const maintenanceRecordsRoutes = new Hono<Env>();
maintenanceRecordsRoutes.use("*", requireModule("maintenance"));

const cost = z.union([z.number(), z.string()]).transform((v) => String(v)).refine((v) => /^\d+(\.\d{1,2})?$/.test(v), "montant invalide").nullable().optional();
const recordBody = z.object({
  trailerId: uuidSchema,
  performedAt: dateStr,
  type: z.string().max(100).default(""),
  description: z.string().max(5000).default(""),
  cost,
  engineHours: z.number().int().min(0).nullable().optional(),
  performedBy: z.string().max(200).default(""),
});

async function bumpEngineHours(trailerId: string, hours: number | null | undefined) {
  if (hours == null) return;
  await dbq().update(T).set({ reeferEngineHours: hours, updatedAt: new Date() })
    .where(and(eq(T.id, trailerId), or(sql`${T.reeferEngineHours} is null`, sql`${T.reeferEngineHours} < ${hours}`)));
}
async function requireTrailer(id: string) {
  const [t] = await dbq().select({ id: T.id }).from(T).where(eq(T.id, id));
  if (!t) throw bad("Remorque inconnue");
}

maintenanceRecordsRoutes.get("/", async (c) => {
  const q = readQuery(c, z.object({ trailerId: uuidSchema.optional() }));
  const M = schema.maintenanceRecords;
  const rows = await dbq().select({ m: M, unit: T.unitNumber }).from(M).innerJoin(T, eq(T.id, M.trailerId))
    .where(q.trailerId ? eq(M.trailerId, q.trailerId) : undefined).orderBy(desc(M.performedAt), desc(M.createdAt));
  return c.json(rows.map((r) => ({ ...r.m, trailerUnitNumber: r.unit })));
});

maintenanceRecordsRoutes.post("/", async (c) => {
  const b = await readJson(c, recordBody);
  await requireTrailer(b.trailerId);
  const [row] = await dbq().insert(schema.maintenanceRecords).values({ ...b, cost: b.cost ?? null }).returning();
  await bumpEngineHours(b.trailerId, b.engineHours);
  await audit(c, "create", "maintenance", row.id, { trailerId: b.trailerId, type: b.type });
  return c.json(row, 201);
});

maintenanceRecordsRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, recordBody.partial());
  if (b.trailerId) await requireTrailer(b.trailerId);
  const { cost: costVal, ...rest } = b;
  const [row] = await dbq().update(schema.maintenanceRecords).set({ ...rest, ...(costVal !== undefined ? { cost: costVal } : {}) }).where(eq(schema.maintenanceRecords.id, id)).returning();
  if (!row) throw notFound();
  await bumpEngineHours(row.trailerId, b.engineHours);
  await audit(c, "update", "maintenance", id, { fields: Object.keys(b) });
  return c.json(row);
});

maintenanceRecordsRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [row] = await dbq().delete(schema.maintenanceRecords).where(eq(schema.maintenanceRecords.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "delete", "maintenance", id, { trailerId: row.trailerId });
  return c.json({ ok: true });
});

export const maintenanceDueRoutes = new Hono<Env>();
maintenanceDueRoutes.use("*", requireModule("maintenance"));
const MD = schema.maintenanceDue;

export type DueRow = typeof MD.$inferSelect & { trailerUnitNumber: string; overdue: boolean };
export async function dueRows(where?: ReturnType<typeof and>): Promise<DueRow[]> {
  const rows = await dbq().select({ d: MD, unit: T.unitNumber, hours: T.reeferEngineHours }).from(MD).innerJoin(T, eq(T.id, MD.trailerId)).where(where).orderBy(asc(MD.dueDate), desc(MD.createdAt));
  const now = today();
  return rows.map((r) => ({
    ...r.d,
    trailerUnitNumber: r.unit,
    overdue: !r.d.completedAt && ((r.d.dueDate != null && r.d.dueDate < now) || (r.d.dueEngineHours != null && r.hours != null && r.hours >= r.d.dueEngineHours)),
  }));
}

maintenanceDueRoutes.get("/", async (c) => {
  const q = readQuery(c, z.object({ trailerId: uuidSchema.optional(), status: z.enum(["open", "completed", "overdue"]).optional() }));
  let rows = await dueRows(q.trailerId ? eq(MD.trailerId, q.trailerId) : undefined);
  if (q.status === "open") rows = rows.filter((r) => !r.completedAt);
  if (q.status === "completed") rows = rows.filter((r) => r.completedAt);
  if (q.status === "overdue") rows = rows.filter((r) => r.overdue);
  return c.json(rows);
});

const dueBody = z.object({
  trailerId: uuidSchema,
  type: z.enum(["annual_inspection_saaq", "reefer_service", "tires_brakes", "other"]).default("other"),
  title: z.string().max(200).default(""),
  dueDate: dateStr.nullable().optional(),
  dueEngineHours: z.number().int().min(0).nullable().optional(),
});

maintenanceDueRoutes.post("/", async (c) => {
  const b = await readJson(c, dueBody);
  await requireTrailer(b.trailerId);
  const [row] = await dbq().insert(MD).values(b).returning();
  await audit(c, "create", "maintenance_due", row.id, { trailerId: b.trailerId, type: b.type });
  return c.json(row, 201);
});

maintenanceDueRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, dueBody.partial());
  if (b.trailerId) await requireTrailer(b.trailerId);
  const [row] = await dbq().update(MD).set(b).where(eq(MD.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "update", "maintenance_due", id, { fields: Object.keys(b) });
  return c.json(row);
});

maintenanceDueRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [row] = await dbq().delete(MD).where(eq(MD.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "delete", "maintenance_due", id, { trailerId: row.trailerId });
  return c.json({ ok: true });
});

maintenanceDueRoutes.post("/:id/complete", async (c) => {
  const id = param(c);
  const b = await readJson(c, z.object({
    completedAt: z.string().refine((s) => !isNaN(Date.parse(s)), "date invalide").optional(),
    createRecord: z.boolean().optional(),
    type: z.string().max(100).optional(),
    description: z.string().max(5000).optional(),
    cost,
    engineHours: z.number().int().min(0).nullable().optional(),
    performedBy: z.string().max(200).optional(),
  }));
  const [cur] = await dbq().select().from(MD).where(eq(MD.id, id));
  if (!cur) throw notFound();
  if (cur.completedAt) throw new HttpError(409, "Déjà complété", "already_completed");
  const at = b.completedAt ? new Date(b.completedAt) : new Date();
  const [row] = await dbq().update(MD).set({ completedAt: at }).where(eq(MD.id, id)).returning();
  let record = null;
  if (b.createRecord) {
    [record] = await dbq().insert(schema.maintenanceRecords).values({
      trailerId: cur.trailerId, performedAt: at.toISOString().slice(0, 10), type: b.type ?? cur.type,
      description: b.description ?? cur.title, cost: b.cost ?? null, engineHours: b.engineHours ?? null, performedBy: b.performedBy ?? "",
    }).returning();
    await bumpEngineHours(cur.trailerId, b.engineHours);
    await audit(c, "create", "maintenance", record.id, { trailerId: cur.trailerId, fromDue: id });
  }
  await audit(c, "complete", "maintenance_due", id, { trailerId: cur.trailerId });
  return c.json({ ...row, record });
});

// ── Customers ────────────────────────────────────────────────────────────────
export const customersRoutes = new Hono<Env>();
customersRoutes.use("*", requireModule("customers"));
const C = schema.customers;

const customerBody = z.object({
  company: z.string().trim().min(1).max(200),
  contactName: z.string().max(200).default(""),
  phone: z.string().max(50).default(""),
  email: z.string().max(320).default(""),
  address: z.string().max(500).default(""),
  notes: z.string().max(5000).default(""),
  insuranceExpiresAt: dateStr.nullable().optional(),
});

async function customerShape(row: typeof C.$inferSelect) {
  const [file] = row.insuranceFileId ? await dbq().select().from(f).where(eq(f.id, row.insuranceFileId)) : [];
  const farFuture = new Date("9999-12-31T00:00:00Z");
  return {
    ...row, insuranceFile: file ? fileMeta(file) : null,
    insuranceValid: customerProofValid(row, new Date()), insuranceValidForever: customerProofValid(row, farFuture),
  };
}

customersRoutes.get("/", async (c) => {
  const { search } = readQuery(c, z.object({ search: z.string().max(100).optional() }));
  const s = search?.trim();
  return c.json(await dbq().select().from(C)
    .where(s ? or(ilike(C.company, `%${s}%`), ilike(C.contactName, `%${s}%`), ilike(C.email, `%${s}%`), ilike(C.phone, `%${s}%`)) : undefined)
    .orderBy(C.company).then((rows) => Promise.all(rows.map(customerShape))));
});

customersRoutes.get("/:id", async (c) => {
  const [row] = await dbq().select().from(C).where(eq(C.id, param(c)));
  if (!row) throw notFound();
  return c.json(await customerShape(row));
});

customersRoutes.get("/:id/history", async (c) => {
  const id = param(c);
  const [cust] = await dbq().select({ id: C.id }).from(C).where(eq(C.id, id));
  if (!cust) throw notFound();
  const R = schema.rentals;
  const rows = await dbq().select({ r: R, unit: schema.trailers.unitNumber }).from(R)
    .innerJoin(schema.trailers, eq(schema.trailers.id, R.trailerId)).where(eq(R.customerId, id)).orderBy(desc(R.startAt));
  const fin = await financeFor(rows.map((x) => x.r));
  const rentals = rows.map(({ r, unit }) => ({
    id: r.id, trailerId: r.trailerId, trailerUnitNumber: unit, startAt: r.startAt, endAt: r.endAt, status: r.status,
    ...fin.get(r.id)!,
  }));
  const live = rentals.filter((r) => r.status !== "cancelled");
  const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b * 100, 0)) / 100;
  return c.json({
    rentals,
    totals: {
      count: live.length, revenue: sum(live.map((r) => r.total)), paid: sum(live.map((r) => r.amountPaid)),
      outstanding: sum(live.map((r) => r.balanceDue)), cancelled: rentals.length - live.length,
    },
  });
});

customersRoutes.post("/:id/insurance", async (c) => {
  const id = param(c);
  const [cur] = await dbq().select().from(C).where(eq(C.id, id));
  if (!cur) throw notFound();
  const body = await c.req.parseBody();
  const exp = typeof body["expiresAt"] === "string" && body["expiresAt"] ? dateStr.parse(body["expiresAt"]) : null;
  const file = await saveUpload(body["file"], "image_or_pdf", { type: "customer", id }, c.get("auth").user.id);
  const [row] = await dbq().update(C).set({ insuranceFileId: file.id, insuranceExpiresAt: exp, updatedAt: new Date() }).where(eq(C.id, id)).returning();
  await removeFileRow(cur.insuranceFileId);
  await audit(c, "insurance_add", "customer", id, { fileId: file.id, expiresAt: exp });
  return c.json(await customerShape(row), 201);
});

customersRoutes.delete("/:id/insurance", async (c) => {
  const id = param(c);
  const [cur] = await dbq().select().from(C).where(eq(C.id, id));
  if (!cur) throw notFound();
  const [row] = await dbq().update(C).set({ insuranceFileId: null, insuranceExpiresAt: null, updatedAt: new Date() }).where(eq(C.id, id)).returning();
  await removeFileRow(cur.insuranceFileId);
  await audit(c, "insurance_remove", "customer", id, {});
  return c.json(await customerShape(row));
});

customersRoutes.post("/", async (c) => {
  const b = await readJson(c, customerBody);
  const [row] = await dbq().insert(C).values(b).returning();
  await audit(c, "create", "customer", row.id, { company: row.company });
  return c.json(await customerShape(row), 201);
});

customersRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, customerBody.partial());
  const [row] = await dbq().update(C).set({ ...b, updatedAt: new Date() }).where(eq(C.id, id)).returning();
  if (!row) throw notFound();
  if (b.company) await dbq().update(schema.trailerPeriods).set({ title: b.company }).where(inArray(schema.trailerPeriods.rentalId, dbq().select({ id: schema.rentals.id }).from(schema.rentals).where(eq(schema.rentals.customerId, id))));
  await audit(c, "update", "customer", id, { fields: Object.keys(b) });
  return c.json(await customerShape(row));
});

customersRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [row] = await dbq().select().from(C).where(eq(C.id, id));
  if (!row) throw notFound();
  const [{ n }] = await dbq().select({ n: count() }).from(schema.rentals).where(eq(schema.rentals.customerId, id));
  if (Number(n) > 0) throw new HttpError(409, "Ce client a des locations", "has_rentals");
  await dbq().delete(C).where(eq(C.id, id));
  await audit(c, "delete", "customer", id, { company: row.company });
  return c.json({ ok: true });
});
