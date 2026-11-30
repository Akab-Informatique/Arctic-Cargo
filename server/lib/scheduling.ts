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

/**
 * Periods of the trailer that collide with [startAt, endAt).
 * The turnaround buffer is applied on both sides of an existing rental period only when the new period is
 * itself a rental; maintenance and block periods never use a buffer.
 */
export async function findConflicts(
  q: Q,
  p: { trailerId: string; startAt: Date; endAt: Date; kind: "rental" | "maintenance" | "block"; excludePeriodId?: string; excludeRentalId?: string },
): Promise<Conflict[]> {
  const buf = (await turnaroundHours(q)) * 3600_000;
  const t = schema.trailerPeriods;
  const widen = p.kind === "rental" ? buf : 0;
  const rows = await q
    .select({ period: t, rentalStatus: schema.rentals.status })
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
  return rows
    .filter((r) => r.rentalStatus !== "cancelled")
    .filter((r) => {
      const b = r.period.kind === "rental" ? widen : 0;
      return r.period.startAt.getTime() - b < p.endAt.getTime() && r.period.endAt.getTime() + b > p.startAt.getTime();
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
