// Pure geometry + delivery pricing (no I/O). Coordinates: GeoJSON [lng, lat]; points as {lat, lng}.
import type { DeliveryConfig, DeliveryOutcome, DeliveryZone, Depot, GeoPrecision, ZoneGeometry } from "../../shared/pricingConfig.ts";

export type Pt = { lat: number; lng: number };
const R_EARTH = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: Pt, b: Pt): number {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

const polygons = (g: ZoneGeometry): number[][][][] => (g.type === "Polygon" ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]));

function inRing(p: Pt, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in Polygon / MultiPolygon (first ring = outer, others = holes). */
export function pointInGeometry(p: Pt, g: ZoneGeometry): boolean {
  return polygons(g).some((poly) => poly.length > 0 && inRing(p, poly[0]) && !poly.slice(1).some((h) => inRing(p, h)));
}

/** Highest-priority active zone containing the point (ties: higher fee wins, then first). Zones without geometry are ignored. */
export function matchZone(zones: DeliveryZone[], p: Pt): DeliveryZone | null {
  let best: DeliveryZone | null = null;
  for (const z of zones) {
    if (!z.active || !z.geometry || !pointInGeometry(p, z.geometry)) continue;
    if (!best || z.priority > best.priority || (z.priority === best.priority && z.fee > best.fee)) best = z;
  }
  return best;
}

function segDistKm(p: Pt, a: number[], b: number[]): number {
  // local equirectangular projection around p, in km
  const kx = Math.cos(rad(p.lat)) * 111.32, ky = 110.574;
  const ax = (a[0] - p.lng) * kx, ay = (a[1] - p.lat) * ky, bx = (b[0] - p.lng) * kx, by = (b[1] - p.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Distance (km) from the point to the nearest boundary of the geometry. */
export function distanceToBoundaryKm(p: Pt, g: ZoneGeometry): number {
  let min = Infinity;
  for (const poly of polygons(g)) for (const ring of poly) for (let i = 0; i < ring.length - 1; i++) min = Math.min(min, segDistKm(p, ring[i], ring[i + 1]));
  return min;
}

export function nearestDepot(depots: Depot[], p: Pt): { depot: Depot; km: number } | null {
  let best: { depot: Depot; km: number } | null = null;
  for (const d of depots) {
    const km = haversineKm(d, p);
    if (!best || km < best.km) best = { depot: d, km };
  }
  return best;
}

/** True when every point within `radiusKm` of `p` falls in a zone with the same fee (sampled on 3 rings of 16 points). */
export function sameFeeAround(zones: DeliveryZone[], p: Pt, radiusKm: number, fee: number): boolean {
  const kLat = 110.574, kLng = Math.cos(rad(p.lat)) * 111.32;
  for (const f of [1 / 3, 2 / 3, 1]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * Math.PI;
      const q = { lat: p.lat + (Math.sin(a) * radiusKm * f) / kLat, lng: p.lng + (Math.cos(a) * radiusKm * f) / kLng };
      const z = matchZone(zones, q);
      if (!z || z.fee !== fee) return false;
    }
  }
  return true;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Delivery price for a located point. `road` (one way, from the nearest depot) comes from Google when available,
 * otherwise the caller passes haversine x road factor with source "estimate". Callback = no price can be given safely.
 */
export function computeDelivery(
  cfg: DeliveryConfig, point: Pt | null, precision: GeoPrecision | null,
  road: { km: number; source: "google" | "estimate" } | null,
): DeliveryOutcome {
  if (!point) return { outcome: "callback", reason: "geocode_failed" };
  const usesZones = cfg.mode !== "km";
  const usesKm = cfg.mode !== "zone";
  const drawn = cfg.zones.filter((z) => z.active && z.geometry);
  const near = nearestDepot(cfg.depots, point);
  if (!near) return { outcome: "callback", reason: "geocode_failed" };
  if (near.km > cfg.maxRadiusKm) return { outcome: "callback", reason: "outside_radius", km: round2(near.km) };
  let zone: DeliveryZone | null = null;
  if (usesZones) {
    if (!drawn.length) return { outcome: "callback", reason: "no_zones_drawn" };
    zone = matchZone(cfg.zones, point);
    if (!zone) return { outcome: "callback", reason: "outside_zones" };
    if (precision === "fsa" && cfg.fsaBoundaryKm > 0) {
      const margin = Math.min(...drawn.map((z) => distanceToBoundaryKm(point, z.geometry!)));
      // Near a border only matters when the zone fee could actually differ somewhere within the margin.
      if (margin <= cfg.fsaBoundaryKm && !sameFeeAround(cfg.zones, point, cfg.fsaBoundaryKm, zone.fee)) return { outcome: "callback", reason: "near_boundary" };
    }
  }
  if (usesKm && !road) return { outcome: "callback", reason: "geocode_failed" };
  const km = road ? road.km : null;
  const kmFee = km == null ? 0 : Math.max(cfg.minFee, km * cfg.perKmRate * (cfg.roundTrip ? 2 : 1));
  let fee = 0;
  if (cfg.mode === "zone") fee = zone!.fee;
  else if (cfg.mode === "km") fee = kmFee;
  else if (cfg.mode === "zone_plus_km") fee = zone!.fee + kmFee;
  else fee = Math.max(zone!.fee, kmFee);
  return {
    outcome: "priced", fee: round2(fee), mode: cfg.mode, zoneId: zone?.id ?? null, zoneName: zone?.name ?? null,
    km: km == null ? null : round2(km), kmSource: road?.source ?? null, depot: near.depot.name, precision,
  };
}
