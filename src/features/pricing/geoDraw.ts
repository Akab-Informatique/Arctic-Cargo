// Pure geometry helpers for the delivery zone editor (no DOM, unit-tested).
import type { ZoneGeometry } from "../../../shared/pricingConfig";

type Pt = [number, number]; // [x, y] in whatever unit the caller uses
const M_PER_DEG = 111_320;

/** Local equirectangular projection (metres) around a reference latitude. */
function project(lat: number, lng: number, lat0: number): Pt {
  return [lng * M_PER_DEG * Math.cos((lat0 * Math.PI) / 180), lat * M_PER_DEG];
}

function perpDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Douglas-Peucker on [lat,lng] points; tolerance in metres (equirectangular projection).
 * Endpoints are always kept.
 */
export function simplifyDouglasPeucker(points: [number, number][], toleranceMeters: number): [number, number][] {
  if (points.length < 3) return points.slice();
  const lat0 = points.reduce((s, p) => s + p[0], 0) / points.length;
  const proj = points.map((p) => project(p[0], p[1], lat0));
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(proj[i], proj[s], proj[e]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx !== -1 && maxD > toleranceMeters) {
      keep[idx] = true;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];

/** Closes a sampled freehand path into a GeoJSON Polygon ([lng,lat] ring). null when < 3 distinct points remain. */
export function freehandToPolygon(points: { lat: number; lng: number }[], toleranceMeters: number): ZoneGeometry | null {
  const pts: Pt[] = points.map((p) => [p.lat, p.lng]);
  // Close the loop before simplifying so the closing segment is simplified too.
  if (pts.length >= 2 && !same(pts[0], pts[pts.length - 1])) pts.push(pts[0]);
  const simp = simplifyDouglasPeucker(pts, toleranceMeters);
  const ring = simp.slice();
  if (ring.length && same(ring[0], ring[ring.length - 1])) ring.pop();
  const distinct: Pt[] = [];
  for (const p of ring) if (!distinct.some((q) => same(p, q))) distinct.push(p);
  if (distinct.length < 3) return null;
  const coords = distinct.map(([lat, lng]) => [lng, lat] as [number, number]);
  coords.push(coords[0]);
  return { type: "Polygon", coordinates: [coords] };
}

/** Converts Leaflet-style rings (arrays of {lat,lng}, outer ring per polygon) to a GeoJSON geometry. */
export function ringsToGeometry(polygons: { lat: number; lng: number }[][][]): ZoneGeometry | null {
  const polys: number[][][][] = [];
  for (const rings of polygons) {
    const out: number[][][] = [];
    for (const ring of rings) {
      const c = ring.map((p) => [p.lng, p.lat]);
      if (c.length < 3) continue;
      const f = c[0], l = c[c.length - 1];
      if (f[0] !== l[0] || f[1] !== l[1]) c.push([f[0], f[1]]);
      out.push(c);
    }
    if (out.length) polys.push(out);
  }
  if (!polys.length) return null;
  if (polys.length === 1) return { type: "Polygon", coordinates: polys[0] };
  return { type: "MultiPolygon", coordinates: polys };
}

function outerRings(g: ZoneGeometry): number[][][] {
  return g.type === "Polygon" ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
}

/** Area-weighted centroid of the outer rings (falls back to the vertex mean). */
export function geometryCentroid(g: ZoneGeometry): { lat: number; lng: number } {
  let A = 0, cx = 0, cy = 0, sx = 0, sy = 0, n = 0;
  for (const ring of outerRings(g)) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
      const cr = x0 * y1 - x1 * y0;
      A += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
      sx += x0; sy += y0; n++;
    }
  }
  if (Math.abs(A) < 1e-12) return n ? { lat: sy / n, lng: sx / n } : { lat: 0, lng: 0 };
  return { lat: cy / (3 * A), lng: cx / (3 * A) };
}

/** Bounds as [[south, west], [north, east]]. */
export function geometryBounds(g: ZoneGeometry): [[number, number], [number, number]] {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const ring of outerRings(g)) for (const [x, y] of ring) {
    if (y < s) s = y; if (y > n) n = y; if (x < w) w = x; if (x > e) e = x;
  }
  return [[s, w], [n, e]];
}
