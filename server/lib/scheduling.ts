import { and, eq, gt, lt, ne, sql } from "drizzle-orm";
import type { Context } from "hono";
import { db, schema, type DB } from "../db/index.ts";
import { audit, hasPermission, type Env } from "./auth.ts";
import { HttpError } from "./http.ts";

export type Q = Pick<DB, "select" | "insert" | "update" | "delete" | "execute">;

export async function turnaroundHours(q: Q = db()): Promise<number> {
  const [row] = await q.select().from(schema.settings).where(eq(schema.settings.key, "turnaround_hours"));
  const n = row ? Number(row.value) : 24;
  return Number.isFinite(n) && n >= 0 ? n : 24;
}

export type Conflict = { id: string; kind: string; startAt: Date; endAt: Date; title: string; rentalId: string | null };

const MAX_BUFFER_MS = 720 * 3600_000;

/** Rentals and holds carry a turnaround buffer; maintenance/blocks do not. */
export const isRentalLike = (kind: string) => kind === "rental" || kind === "hold";
/** A hold (24 h booking-request reservation) past its expiry no longer occupies the trailer. */
export const holdExpired = (p: { kind: string; expiresAt?: Date | null }, nowMs = Date.now()) =>
  p.kind === "hold" && !!p.expiresAt && p.expiresAt.getTime() <= nowMs;

/**
 * Turnaround (ms) required after a rental: its own override, else the global setting.
 */
export const bufferMs = (own: number | null | undefined, globalHours: number) => (own ?? globalHours) * 3600_000;

/**
 * Periods of the trailer that collide with [startAt, endAt).
 * Between two rentals the gap must be at least the turnaround of the EARLIER one (its per-rental override,
 * else the global setting; `turnaroundHours` is the override of the rental being checked).
 * Maintenance and block periods never use a buffer.
 */
export async function findConflicts(
  q: Q,
  p: { trailerId: string; startAt: Date; endAt: Date; kind: "rental" | "maintenance" | "block" | "hold"; excludePeriodId?: string; excludeRentalId?: string; turnaroundHours?: number | null },
): Promise<Conflict[]> {
  const globalHours = await turnaroundHours(q);
  const ownBuf = bufferMs(p.turnaroundHours, globalHours);
  const t = schema.trailerPeriods;
  const widen = isRentalLike(p.kind) ? MAX_BUFFER_MS : 0;
  const nowMs = Date.now();
  const rows = await q
    .select({ period: t, rentalStatus: schema.rentals.status, rentalTurn: schema.rentals.turnaroundHours })
    .from(t)
    .leftJoin(schema.rentals, eq(schema.rentals.id, t.rentalId))
    .where(and(
      eq(t.trailerId, p.trailerId),
      // look wide enough for the largest buffer, refine below
      lt(t.startAt, new Date(p.endAt.getTime() + widen)),
      gt(t.endAt, new Date(p.startAt.getTime() - widen)),
      p.excludePeriodId ? ne(t.id, p.excludePeriodId) : undefined,
      p.excludeRentalId ? sql`${t.rentalId} is distinct from ${p.excludeRentalId}` : undefined,
    ));
  const ps = p.startAt.getTime(), pe = p.endAt.getTime();
  return rows
    .filter((r) => r.rentalStatus !== "cancelled")
    .filter((r) => !holdExpired(r.period, nowMs))
    .filter((r) => {
      const s = r.period.startAt.getTime(), e = r.period.endAt.getTime();
      if (!isRentalLike(p.kind) || !isRentalLike(r.period.kind)) return s < pe && e > ps;
      // existing rental first -> its turnaround; new rental first -> its own turnaround
      const gap = e <= ps ? bufferMs(r.rentalTurn, globalHours) : pe <= s ? ownBuf : 0;
      if (e <= ps) return ps - e < gap;
      if (pe <= s) return s - pe < gap;
      return true;
    })
    .map(({ period: x }) => ({ id: x.id, kind: x.kind, startAt: x.startAt, endAt: x.endAt, title: x.title, rentalId: x.rentalId }))
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * Throws 409 `conflict` when there are conflicts and force is not requested,
 * 403 when force is requested without `rentals.force_conflict`.
 * Returns true when conflicts were forced through (the caller audits it AFTER its transaction).
 */
export function checkConflicts(c: Context<Env>, conflicts: Conflict[], force: boolean | undefined): boolean {
  if (!conflicts.length) return false;
  if (!force) throw new HttpError(409, "Conflit avec une autre période de la remorque", "conflict", { conflicts });
  if (!hasPermission(c.get("auth"), "rentals.force_conflict")) {
    throw new HttpError(403, "Permission refusée : forcer un conflit", "forbidden", { permission: "rentals.force_conflict" });
  }
  return true;
}

export const auditForced = (c: Context<Env>, entity: string, entityId: string, conflicts: Conflict[]) =>
  audit(c, "force_conflict", entity, entityId, { conflicts: conflicts.map((x) => x.id) });

/** Serialises writes per trailer so two requests cannot both pass the conflict check. */
export async function withTrailerLock<T>(trailerIds: string[], fn: (tx: Q) => Promise<T>): Promise<T> {
  const ids = [...new Set(trailerIds)].sort();
  return db().transaction(async (tx) => {
    for (const id of ids) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
    return fn(tx as unknown as Q);
  });
}

export async function usableTrailer(q: Q, trailerId: string) {
  const [tr] = await q.select().from(schema.trailers).where(eq(schema.trailers.id, trailerId));
  if (!tr) throw new HttpError(400, "Remorque inconnue", "unknown_trailer");
  if (tr.archived || tr.status === "out_of_service") {
    throw new HttpError(409, "Cette remorque n'est pas disponible (archivée ou hors service)", "trailer_unavailable");
  }
  return tr;
}

/**
 * Does an existing period make a trailer unavailable for a new rental over [s, e)?
 * Cancelled rentals never block; rental periods carry a turnaround buffer (the existing rental's own
 * override when it leaves first, else the global setting); maintenance/block have none.
 */
export function periodBlocks(
  p: { kind: string; startAt: Date; endAt: Date; expiresAt?: Date | null },
  rental: { status: string | null; turnaroundHours: number | null },
  s: Date,
  e: Date,
  globalHours: number,
): boolean {
  if (rental.status === "cancelled") return false;
  if (holdExpired(p)) return false;
  const b = isRentalLike(p.kind) ? bufferMs(p.endAt <= s ? rental.turnaroundHours : null, globalHours) : 0;
  return p.startAt.getTime() - b < e.getTime() && p.endAt.getTime() + b > s.getTime();
}

const TZ = "America/Toronto";
const tzFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const asUtcMs = (t: number) => {
  const p = Object.fromEntries(tzFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
};

/** Instant of 00:00 (America/Toronto) on a YYYY-MM-DD day (DST safe). */
export function torontoDayStart(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - (asUtcMs(guess) - guess);
  const off = asUtcMs(t) - guess; // non-zero when the offset differs at the corrected instant (DST switch)
  if (off !== 0) t -= off;
  return new Date(t);
}

/** YYYY-MM-DD of an instant in America/Toronto. */
export function torontoDateKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function addDaysKey(key: string, n: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
