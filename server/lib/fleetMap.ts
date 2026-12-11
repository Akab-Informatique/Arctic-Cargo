// Fleet map: where each unit is on a given day, deduced from the delivery address of its rental (no GPS tracker yet).
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { addDaysKey, torontoDateKey, torontoDayStart } from "./scheduling.ts";
import { asUnitKind, type UnitKind } from "../../shared/unitKind.ts";
import { needsGeocode, requestRentalGeocode, loadDepot, type FleetDepot } from "./fleetGeo.ts";
import { publishedConfig } from "./pricingVersions.ts";

export type UnitStatus = "rented" | "delivery_today" | "pickup_today" | "depot";

export type MapRental = {
  id: string; trailerId: string; status: string; startAt: Date; endAt: Date; deliveryAt: Date | null; pickupAt: Date | null;
  deliveryAddress: string; company: string;
  geoLat: number | null; geoLng: number | null; geoSource: string | null; geoCity: string | null;
};

/** Rentals that put a unit on the road. Provisional (tentative) holds and cancelled rentals do not move the unit. */
export const MAP_STATUSES = ["confirmed", "delivered", "picked_up", "closed"] as const;

const dayOf = (d: Date) => torontoDateKey(d);
export const outStart = (r: MapRental) => r.deliveryAt ?? r.startAt;
export const outEnd = (r: MapRental) => r.pickupAt ?? r.endAt;

/**
 * Status of one unit on `day` (YYYY-MM-DD, Toronto), given all its rentals. `today` is the real current day: a returned rental
 * (picked up / closed) frees the unit from today on, while a delivered rental that is overdue keeps it out.
 * Priority on a busy day: delivery today > pickup today > rented. No rental: at the depot.
 */
export function unitStatusAt(rentals: MapRental[], day: string, today: string): { status: UnitStatus; rental: MapRental | null; overdue: boolean } {
  let best: { status: UnitStatus; rental: MapRental; overdue: boolean } | null = null;
  const rank: Record<UnitStatus, number> = { delivery_today: 3, pickup_today: 2, rented: 1, depot: 0 };
  for (const r of rentals) {
    if (!(MAP_STATUSES as readonly string[]).includes(r.status)) continue;
    const s = dayOf(outStart(r)), e = dayOf(outEnd(r));
    const returned = r.status === "picked_up" || r.status === "closed";
    if (returned && day >= today && e !== day) continue;
    let status: UnitStatus | null = null;
    let overdue = false;
    if (day >= s && day <= e) status = day === s ? "delivery_today" : day === e ? "pickup_today" : "rented";
    else if (r.status === "delivered" && day >= today && day > e && day >= s) { status = "rented"; overdue = true; }
    if (!status) continue;
    if (!best || rank[status] > rank[best.status]) best = { status, rental: r, overdue };
  }
  return best ?? { status: "depot", rental: null, overdue: false };
}

export type FleetUnit = {
  trailerId: string; unitNumber: string; kind: UnitKind; modelName: string; unitStatus: string; status: UnitStatus;
  located: boolean; lat: number | null; lng: number | null; source: "adresse" | "gps" | "depot" | null; overdue: boolean;
  rental: { id: string; company: string; city: string; address: string; startAt: string; endAt: string; deliveryAt: string | null; pickupAt: string | null } | null;
};

/** Pure: builds the unit list. Units out without coordinates yet are returned with located=false (listed beside the map). */
export function buildFleetUnits(
  trailers: { id: string; unitNumber: string; kind: UnitKind; modelName: string; status: string }[],
  rentals: MapRental[], depot: Pick<FleetDepot, "lat" | "lng">, day: string, today: string,
): FleetUnit[] {
  const byUnit = new Map<string, MapRental[]>();
  for (const r of rentals) { const l = byUnit.get(r.trailerId) ?? []; l.push(r); byUnit.set(r.trailerId, l); }
  return trailers.map((t) => {
    const { status, rental, overdue } = unitStatusAt(byUnit.get(t.id) ?? [], day, today);
    const base = { trailerId: t.id, unitNumber: t.unitNumber, kind: t.kind, modelName: t.modelName, unitStatus: t.status, status, overdue };
    if (!rental) return { ...base, located: true, lat: depot.lat, lng: depot.lng, source: "depot" as const, rental: null };
    const located = rental.geoLat !== null && rental.geoLng !== null;
    return {
      ...base, located, lat: rental.geoLat, lng: rental.geoLng, source: located ? ((rental.geoSource as "adresse" | "gps" | null) ?? "adresse") : null,
      rental: {
        id: rental.id, company: rental.company, city: rental.geoCity ?? "", address: rental.deliveryAddress, startAt: rental.startAt.toISOString(), endAt: rental.endAt.toISOString(),
        deliveryAt: rental.deliveryAt?.toISOString() ?? null, pickupAt: rental.pickupAt?.toISOString() ?? null,
      },
    };
  });
}

export async function fleetMapData(day: string) {
  const today = torontoDateKey(new Date());
  const R = schema.rentals, T = schema.trailers;
  const from = torontoDayStart(addDaysKey(day, -60)), to = torontoDayStart(addDaysKey(day, 2));
  // Wide window (an overdue delivered rental has an old end date); the pure function decides.
  const rows = await db().select({ r: R, company: schema.customers.company }).from(R)
    .innerJoin(schema.customers, eq(schema.customers.id, R.customerId))
    .where(and(inArray(R.status, [...MAP_STATUSES]), lte(R.startAt, to), gte(R.endAt, from)));
  const rentals = rows.map(({ r, company }) => ({
    id: r.id, trailerId: r.trailerId, status: r.status, startAt: r.startAt, endAt: r.endAt, deliveryAt: r.deliveryAt, pickupAt: r.pickupAt, deliveryAddress: r.deliveryAddress, company,
    geoLat: r.geoLat, geoLng: r.geoLng, geoSource: r.geoSource, geoCity: r.geoCity,
  }));
  let pendingGeocode = 0;
  for (const { r } of rows) if (needsGeocode(r)) { pendingGeocode++; requestRentalGeocode(r.id); }
  const trailers = await db().select({ id: T.id, unitNumber: T.unitNumber, status: T.status, kind: schema.trailerModels.kind, modelName: schema.trailerModels.name }).from(T)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, T.modelId)).where(eq(T.archived, false));
  const depot = await loadDepot();
  const units = buildFleetUnits(trailers.map((t) => ({ id: t.id, unitNumber: t.unitNumber, kind: asUnitKind(t.kind), modelName: t.modelName ?? "", status: t.status })), rentals, depot, day, today);
  const { config } = await publishedConfig();
  const d = config.delivery;
  return {
    date: day, today, depot: { lat: depot.lat, lng: depot.lng, label: depot.label },
    units: units.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, "fr", { numeric: true })),
    pendingGeocode,
    zones: {
      mode: d.mode, radiusKm: d.maxRadiusKm, depots: d.depots,
      list: d.zones.filter((z) => z.active && z.geometry).map((z) => ({ id: z.id, name: z.name, color: z.color, geometry: z.geometry })),
    },
  };
}
