// Fleet map: geocoding of rental delivery addresses, cached on the rental row.
// Order: same address already geocoded -> Google (only when the integration is enabled) -> OpenStreetMap Nominatim -> postal-area centroid (approximate).
// Never blocks a user request: callers use requestRentalGeocode (queued, one Nominatim request per second at most).
import { createHash } from "node:crypto";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { geocode, geoFetch, normalizePostalCode } from "./geo.ts";

/** Generic app identification required by the Nominatim usage policy (no personal data). */
export const NOMINATIM_USER_AGENT = "ArcticCargoFleetMap/1.0";
const NOMINATIM_URL = () => (process.env.NOMINATIM_URL ?? "https://nominatim.openstreetmap.org/search").trim();
let minIntervalMs = 1100; // policy: 1 request per second at most
export function setNominatimInterval(ms: number) { minIntervalMs = ms; }
let nominatimOn = process.env.NODE_ENV !== "test";
/** Tests turn it on with a fake fetch (setGeoFetch); in test mode nothing reaches the network otherwise. */
export function setNominatimEnabled(on: boolean) { nominatimOn = on; }
let autoOn = process.env.NODE_ENV !== "test";
/** Tests turn the background geocoding of create/update on explicitly. */
export function setAutoGeocode(on: boolean) { autoOn = on; }

/** Default depot: 202-770 rue De Martigny O, Saint-Jérôme. Geocoded once with Nominatim (2026-12-11) and kept here as the fallback of the editable setting. */
export const DEFAULT_FLEET_DEPOT = { lat: 45.7768, lng: -74.044, label: "202-770 rue De Martigny O, Saint-Jérôme" };
export type FleetDepot = typeof DEFAULT_FLEET_DEPOT & { fromSetting: boolean };

const num = (v: string | undefined) => (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
/** Depot from the settings fleet_depot_lat / fleet_depot_lng / fleet_depot_label; each missing or invalid value falls back to the default. */
export function depotFromSettings(s: Record<string, string | undefined>): FleetDepot {
  const lat = num(s.fleet_depot_lat), lng = num(s.fleet_depot_lng);
  const ok = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return {
    lat: ok ? lat : DEFAULT_FLEET_DEPOT.lat, lng: ok ? lng : DEFAULT_FLEET_DEPOT.lng,
    label: (s.fleet_depot_label ?? "").trim() || DEFAULT_FLEET_DEPOT.label, fromSetting: ok,
  };
}
export async function loadDepot(): Promise<FleetDepot> {
  const rows = await db().select().from(schema.settings);
  return depotFromSettings(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

/** Lower-case, single spaces: two spellings of the same text give the same fingerprint. */
export function normalizeAddress(a: string): string { return a.trim().toLowerCase().replace(/\s+/g, " "); }
export function addressFingerprint(a: string): string { return createHash("sha1").update(normalizeAddress(a)).digest("hex").slice(0, 16); }

const POSTAL_IN_TEXT = /\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[ -]?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/i;
export function postalFromAddress(a: string): string | null {
  const m = POSTAL_IN_TEXT.exec(a);
  return m ? normalizePostalCode(`${m[1]}${m[2]}`) : null;
}

/** City of a composed address "street, city, QC J0K 2X0, Canada" (fallback when the geocoder gives none). */
export function cityFromAddress(a: string): string {
  const parts = a.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return "";
  const i = parts.findIndex((p, k) => k > 0 && (POSTAL_IN_TEXT.test(p) || /^(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/i.test(p)));
  const city = i > 0 ? parts[i - 1] : parts[1];
  return POSTAL_IN_TEXT.test(city) ? "" : city;
}

// ── Nominatim ────────────────────────────────────────────────────────────────────────────────────────────────────
export type NominatimHit = { lat: number; lng: number; city: string };
let lastCallAt = 0;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One request, spaced from the previous one (callers are serialised by the queue). Never throws; null = not found or error. */
export async function nominatimLookup(address: string): Promise<NominatimHit | null> {
  const wait = lastCallAt + minIntervalMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastCallAt = Date.now();
  try {
    const url = `${NOMINATIM_URL()}?format=jsonv2&addressdetails=1&limit=1&countrycodes=ca&q=${encodeURIComponent(address)}`;
    const res = await geoFetch(url, { headers: { "User-Agent": NOMINATIM_USER_AGENT, "Accept-Language": "fr-CA,fr;q=0.9,en;q=0.5" } });
    if (!res.ok) return null;
    const hit = ((await res.json()) as { lat?: string; lon?: string; address?: Record<string, string> }[])[0];
    const lat = Number(hit?.lat), lng = Number(hit?.lon);
    if (!hit || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const a = hit.address ?? {};
    return { lat, lng, city: a.city || a.town || a.village || a.municipality || a.hamlet || "" };
  } catch {
    return null;
  }
}

// ── Per-rental geocoding ─────────────────────────────────────────────────────────────────────────────────────────
const R = schema.rentals;
export type GeoOutcome = "cached" | "copied" | "google" | "nominatim" | "fsa" | "failed" | "cleared" | "kept_gps";

/** Retries of a failed address (no coordinates) wait this long. */
export const RETRY_FAILED_MS = 24 * 3600_000;

export async function geocodeRentalNow(rentalId: string): Promise<GeoOutcome> {
  const [r] = await db().select().from(R).where(eq(R.id, rentalId));
  if (!r) return "failed";
  if (r.geoSource === "gps" && r.geoLat !== null) return "kept_gps"; // a real tracker position is never overwritten by an address
  const address = r.deliveryAddress.trim();
  const now = new Date();
  if (!address) {
    await db().update(R).set({ geoLat: null, geoLng: null, geoSource: null, geoProvider: null, geoCity: null, geocodedAt: null, geoFingerprint: null }).where(eq(R.id, rentalId));
    return "cleared";
  }
  const fp = addressFingerprint(address);
  if (r.geoFingerprint === fp && r.geoLat !== null) return "cached";
  const save = async (v: { lat: number; lng: number; provider: string; city: string }, out: GeoOutcome): Promise<GeoOutcome> => {
    await db().update(R).set({ geoLat: v.lat, geoLng: v.lng, geoSource: "adresse", geoProvider: v.provider, geoCity: v.city || cityFromAddress(address), geocodedAt: now, geoFingerprint: fp }).where(eq(R.id, rentalId));
    return out;
  };
  // Same address already geocoded on another rental: no network call at all (customers book the same place again).
  const [same] = await db().select().from(R).where(and(eq(R.geoFingerprint, fp), isNotNull(R.geoLat), ne(R.id, rentalId), eq(R.geoSource, "adresse"))).limit(1);
  if (same && same.geoProvider !== "fsa") return save({ lat: same.geoLat!, lng: same.geoLng!, provider: same.geoProvider ?? "nominatim", city: same.geoCity ?? "" }, "copied");
  const postal = postalFromAddress(address);
  if (postal) {
    const g = await geocode({ postalCode: postal, address }, { fsa: false });
    if (g.ok && g.lat !== null && g.lng !== null) return save({ lat: g.lat, lng: g.lng, provider: "google", city: "" }, "google");
  }
  if (nominatimOn) {
    const n = await nominatimLookup(address);
    if (n) return save({ ...n, provider: "nominatim" }, "nominatim");
  }
  if (postal) {
    const f = await geocode({ postalCode: postal, address });
    if (f.ok && f.lat !== null && f.lng !== null) return save({ lat: f.lat, lng: f.lng, provider: f.source === "fsa" ? "fsa" : "google", city: "" }, "fsa");
  }
  await db().update(R).set({ geoLat: null, geoLng: null, geoSource: null, geoProvider: null, geoCity: cityFromAddress(address) || null, geocodedAt: now, geoFingerprint: fp }).where(eq(R.id, rentalId));
  return "failed";
}

/** True when the rental needs a (new) geocoding: address changed, never geocoded, or a failure old enough to retry. */
export function needsGeocode(r: { deliveryAddress: string; geoFingerprint: string | null; geoLat: number | null; geocodedAt: Date | null; geoSource: string | null }, nowMs = Date.now()): boolean {
  const address = r.deliveryAddress.trim();
  if (r.geoSource === "gps" && r.geoLat !== null) return false;
  if (!address) return r.geoFingerprint !== null || r.geoLat !== null;
  if (r.geoFingerprint !== addressFingerprint(address)) return true;
  if (r.geoLat === null) return !r.geocodedAt || nowMs - r.geocodedAt.getTime() >= RETRY_FAILED_MS;
  return false;
}

// Single worker: requests leave one after the other, so the Nominatim 1 req/s limit holds for the whole app.
let chain: Promise<unknown> = Promise.resolve();
const pending = new Set<string>();
/** Fire and forget: geocodes in the background after the response, never throws, never blocks. */
export function requestRentalGeocode(rentalId: string): void {
  if (!autoOn || pending.has(rentalId)) return;
  pending.add(rentalId);
  chain = chain.then(async () => {
    pending.delete(rentalId);
    try { await geocodeRentalNow(rentalId); } catch (e) { console.error("[fleet] géocodage impossible :", e instanceof Error ? e.message : e); }
  });
}
/** Test helper: resolves when everything queued so far is done. */
export const geocodeQueueIdle = () => chain.then(() => undefined);
