// Postal code -> location. Order: cache table -> Google (if the google_maps integration is enabled) -> built-in FSA centroid table.
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import type { Depot, GeoPrecision, GeoResult } from "../../shared/pricingConfig.ts";
import { decryptSecret } from "./secrets.ts";
import { haversineKm, type Pt } from "./delivery.ts";

const POSTAL = /^([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[ -]?(\d[ABCEGHJ-NPRSTV-Z]\d)$/;

/** "j7y2k1" -> "J7Y 2K1"; null when it is not a Canadian postal code. */
export function normalizePostalCode(raw: string | null | undefined): string | null {
  const m = POSTAL.exec((raw ?? "").trim().toUpperCase().replace(/\s+/g, ""));
  return m ? `${m[1]} ${m[2]}` : null;
}

type FsaFile = { _source: string; fsa: Record<string, [number, number]> };
let fsaTable: FsaFile["fsa"] | null = null;
function fsa(): FsaFile["fsa"] {
  if (!fsaTable) {
    const file = path.resolve(import.meta.dirname, "../data/qc-fsa.json");
    fsaTable = (JSON.parse(fs.readFileSync(file, "utf8")) as FsaFile).fsa;
  }
  return fsaTable;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = (u, i) => globalThis.fetch(u, i);
/** Tests inject a fake fetch. */
export function setGeoFetch(f: FetchLike | null) { fetchImpl = f ?? ((u, i) => globalThis.fetch(u, i)); }
/** The (injectable) fetch used for every geocoding call, Nominatim included. */
export const geoFetch: FetchLike = (u, i) => fetchImpl(u, i);

export async function loadGoogleKey(): Promise<{ apiKey: string; enabled: boolean } | null> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "google_maps"));
  const apiKey = decryptSecret(row?.secrets.apiKey);
  return row && apiKey ? { apiKey, enabled: row.enabled } : null;
}
const googleKey = async () => {
  const k = await loadGoogleKey().catch(() => null);
  return k?.enabled ? k.apiKey : null;
};

type GGeocode = { status: string; results?: { formatted_address?: string; types?: string[]; geometry?: { location: { lat: number; lng: number }; location_type?: string } }[] };

async function googleGeocode(apiKey: string, query: string, hasAddress: boolean): Promise<{ lat: number; lng: number; precision: GeoPrecision; label: string } | null> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&components=country:CA&region=ca&key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetchImpl(url);
    if (!res.ok) return null;
    const data = (await res.json()) as GGeocode;
    const r = data.status === "OK" ? data.results?.[0] : undefined;
    if (!r?.geometry) return null;
    const t = r.geometry.location_type;
    const precise = t === "ROOFTOP" || t === "RANGE_INTERPOLATED";
    const precision: GeoPrecision = hasAddress && precise ? "address" : r.types?.includes("postal_code") || precise ? "postal" : "fsa";
    return { lat: r.geometry.location.lat, lng: r.geometry.location.lng, precision, label: r.formatted_address ?? "" };
  } catch {
    return null;
  }
}

/** Never throws: any failure (db, Google, data file) becomes a clean geocode_failed result (=> callback, not a 500). */
export async function geocode(input: { postalCode?: string | null; address?: string | null }, opts: { fsa?: boolean } = {}): Promise<GeoResult> {
  try {
    return await geocodeUnsafe(input, opts.fsa !== false);
  } catch {
    return { ok: false, postalCode: normalizePostalCode(input.postalCode), lat: null, lng: null, precision: null, source: null, reason: "geocode_failed" };
  }
}

async function geocodeUnsafe(input: { postalCode?: string | null; address?: string | null }, useFsa = true): Promise<GeoResult> {
  const postal = normalizePostalCode(input.postalCode);
  const address = (input.address ?? "").trim();
  if (!postal) return { ok: false, postalCode: null, lat: null, lng: null, precision: null, source: null, reason: "bad_postal_code" };
  const key = address ? `addr:${address.toLowerCase().replace(/\s+/g, " ")}|${postal}` : `pc:${postal}`;
  const [hit] = await db().select().from(schema.geocodeCache).where(eq(schema.geocodeCache.key, key)).catch(() => []);
  if (hit) return { ok: true, postalCode: postal, lat: hit.lat, lng: hit.lng, precision: hit.precision as GeoPrecision, source: "cache", label: hit.label };
  const apiKey = await googleKey();
  if (apiKey) {
    const g = await googleGeocode(apiKey, address ? `${address} ${postal}` : postal, !!address);
    if (g) {
      await db().insert(schema.geocodeCache).values({ key, lat: g.lat, lng: g.lng, precision: g.precision, source: "google", label: g.label }).onConflictDoNothing().catch(() => {});
      return { ok: true, postalCode: postal, lat: g.lat, lng: g.lng, precision: g.precision, source: "google", label: g.label };
    }
  }
  let c: [number, number] | undefined;
  if (!useFsa) return { ok: false, postalCode: postal, lat: null, lng: null, precision: null, source: null, reason: "geocode_failed" };
  try { c = fsa()[postal.slice(0, 3)]; } catch { c = undefined; }
  if (c) return { ok: true, postalCode: postal, lat: c[0], lng: c[1], precision: "fsa", source: "fsa", label: postal.slice(0, 3) };
  return { ok: false, postalCode: postal, lat: null, lng: null, precision: null, source: null, reason: "geocode_failed" };
}

/** Road km (one way) from the depot: Google Routes when available, else haversine x factor. */
export async function roadDistanceKm(depot: Depot, p: Pt, roadFactor: number): Promise<{ km: number; source: "google" | "estimate" }> {
  const apiKey = await googleKey();
  if (apiKey) {
    try {
      const res = await fetchImpl("https://routes.googleapis.com/directions/v2:computeRoutes", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "routes.distanceMeters" },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: depot.lat, longitude: depot.lng } } },
          destination: { location: { latLng: { latitude: p.lat, longitude: p.lng } } },
          travelMode: "DRIVE",
        }),
      });
      if (res.ok) {
        const m = ((await res.json()) as { routes?: { distanceMeters?: number }[] }).routes?.[0]?.distanceMeters;
        if (typeof m === "number" && m > 0) return { km: m / 1000, source: "google" };
      }
    } catch { /* fall back */ }
  }
  return { km: haversineKm(depot, p) * roadFactor, source: "estimate" };
}

/** Used by the integration "Test" button. */
export async function testGoogle(apiKey: string): Promise<{ ok: boolean; error: string }> {
  const g = await googleGeocode(apiKey, "J7Y 2K1", false);
  return g ? { ok: true, error: "" } : { ok: false, error: "Le géocodage Google a échoué (clé invalide, API non activée ou quota)" };
}
