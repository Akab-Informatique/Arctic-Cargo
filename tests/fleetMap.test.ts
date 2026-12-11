import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot } from "./helpers.ts";
import { buildFleetUnits, unitStatusAt, type MapRental } from "../server/lib/fleetMap.ts";
import {
  addressFingerprint, cityFromAddress, DEFAULT_FLEET_DEPOT, depotFromSettings, geocodeRentalNow, needsGeocode, nominatimLookup, postalFromAddress,
  setNominatimEnabled, setNominatimInterval,
} from "../server/lib/fleetGeo.ts";
import { setGeoFetch } from "../server/lib/geo.ts";

const rent = (o: Partial<MapRental> & { start: string; end: string }): MapRental => ({
  id: o.id ?? "r1", trailerId: "t1", status: o.status ?? "confirmed", startAt: new Date(`${o.start}T14:00:00Z`), endAt: new Date(`${o.end}T14:00:00Z`),
  deliveryAt: o.deliveryAt ?? null, pickupAt: o.pickupAt ?? null, deliveryAddress: "1 rue A, Laval", company: "Client",
  geoLat: o.geoLat ?? 45.6, geoLng: o.geoLng ?? -73.7, geoSource: "adresse", geoCity: "Laval",
});

describe("unit position and status on a date", () => {
  const TODAY = "2026-12-11";
  const r = rent({ start: "2026-12-14", end: "2026-12-17" });
  it("delivery day, rented in between, pickup day", () => {
    expect(unitStatusAt([r], "2026-12-14", TODAY).status).toBe("delivery_today");
    expect(unitStatusAt([r], "2026-12-15", TODAY).status).toBe("rented");
    expect(unitStatusAt([r], "2026-12-17", TODAY).status).toBe("pickup_today");
  });
  it("at the depot before delivery, after pickup and with no rental", () => {
    expect(unitStatusAt([r], "2026-12-13", TODAY)).toMatchObject({ status: "depot", rental: null });
    expect(unitStatusAt([r], "2026-12-18", TODAY).status).toBe("depot");
    expect(unitStatusAt([], "2026-12-15", TODAY).status).toBe("depot");
  });
  it("provisional and cancelled rentals do not move the unit", () => {
    expect(unitStatusAt([rent({ start: "2026-12-14", end: "2026-12-17", status: "tentative" })], "2026-12-15", TODAY).status).toBe("depot");
    expect(unitStatusAt([rent({ start: "2026-12-14", end: "2026-12-17", status: "cancelled" })], "2026-12-15", TODAY).status).toBe("depot");
  });
  it("the planned delivery / pickup instants win over the rental window", () => {
    const x = rent({ start: "2026-12-14", end: "2026-12-17", deliveryAt: new Date("2026-12-15T15:00:00Z"), pickupAt: new Date("2026-12-16T15:00:00Z") });
    expect(unitStatusAt([x], "2026-12-14", TODAY).status).toBe("depot");
    expect(unitStatusAt([x], "2026-12-15", TODAY).status).toBe("delivery_today");
    expect(unitStatusAt([x], "2026-12-16", TODAY).status).toBe("pickup_today");
  });
  it("back-to-back rentals the same day: delivery of the next one wins", () => {
    const a = rent({ id: "a", start: "2026-12-10", end: "2026-12-14" }), b = rent({ id: "b", start: "2026-12-14", end: "2026-12-16" });
    expect(unitStatusAt([a, b], "2026-12-14", TODAY)).toMatchObject({ status: "delivery_today", rental: { id: "b" } });
  });
  it("a delivered rental past its end stays out (overdue) from today; a returned one is back at the depot", () => {
    const late = rent({ start: "2026-12-05", end: "2026-12-09", status: "delivered" });
    expect(unitStatusAt([late], "2026-12-11", TODAY)).toMatchObject({ status: "rented", overdue: true });
    expect(unitStatusAt([late], "2026-12-08", TODAY).overdue).toBe(false);
    const back = rent({ start: "2026-12-10", end: "2026-12-14", status: "picked_up" });
    expect(unitStatusAt([back], "2026-12-11", TODAY).status).toBe("depot"); // early return
    expect(unitStatusAt([back], "2026-12-10", "2026-12-20").status).toBe("delivery_today"); // history is kept
  });
  it("buildFleetUnits: depot position, address position and unlocated units", () => {
    const depot = { lat: 45.7768, lng: -74.044 };
    const tr = [{ id: "t1", unitNumber: "Céleste", kind: "trailer" as const, modelName: "7x10", status: "rented" }, { id: "t2", unitNumber: "B-1", kind: "box" as const, modelName: "7x10", status: "available" }];
    const units = buildFleetUnits(tr, [rent({ start: "2026-12-10", end: "2026-12-14" })], depot, "2026-12-11", TODAY);
    expect(units[0]).toMatchObject({ status: "rented", lat: 45.6, lng: -73.7, source: "adresse", located: true, rental: { company: "Client", city: "Laval" } });
    expect(units[1]).toMatchObject({ status: "depot", lat: depot.lat, lng: depot.lng, source: "depot", kind: "box", rental: null });
    const u2 = buildFleetUnits(tr, [{ ...rent({ start: "2026-12-10", end: "2026-12-14" }), geoLat: null, geoLng: null }], depot, "2026-12-11", TODAY);
    expect(u2[0]).toMatchObject({ located: false, lat: null, status: "rented" });
  });
});

describe("address helpers and depot setting", () => {
  it("fingerprint ignores case and spacing; postal code and city are read from the text", () => {
    expect(addressFingerprint("12  Rue A, Laval")).toBe(addressFingerprint(" 12 rue a, laval "));
    expect(addressFingerprint("12 rue A")).not.toBe(addressFingerprint("14 rue A"));
    expect(postalFromAddress("581 rang X, Saint-Liguori, QC j0k2x0, Canada")).toBe("J0K 2X0");
    expect(cityFromAddress("581 rang du Camp, Saint-Liguori, QC J0K 2X0, Canada")).toBe("Saint-Liguori");
    expect(cityFromAddress("12 rue A, Laval")).toBe("Laval");
  });
  it("depot: setting when valid, default otherwise", () => {
    expect(depotFromSettings({})).toMatchObject({ ...DEFAULT_FLEET_DEPOT, fromSetting: false });
    expect(depotFromSettings({ fleet_depot_lat: "46.1", fleet_depot_lng: "-72.5", fleet_depot_label: "Autre" })).toMatchObject({ lat: 46.1, lng: -72.5, label: "Autre", fromSetting: true });
    expect(depotFromSettings({ fleet_depot_lat: "abc", fleet_depot_lng: "-72.5" })).toMatchObject({ lat: DEFAULT_FLEET_DEPOT.lat });
    expect(depotFromSettings({ fleet_depot_lat: "95", fleet_depot_lng: "0" }).fromSetting).toBe(false);
  });
});

describe("fleet map API and geocoding", () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>, reader: typeof admin, anon: typeof admin;
  const calls: { url: string; ua: string | null }[] = [];
  beforeAll(async () => {
    t = await boot();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    await t.makeUser("Lecture seule", "ro-map@test.local");
    admin = await t.loggedIn(ADMIN.email, ADMIN.password);
    reader = await t.loggedIn("ro-map@test.local");
    anon = new t.Client();
    setNominatimEnabled(true);
    setNominatimInterval(0);
    setGeoFetch(async (url, init) => {
      calls.push({ url, ua: new Headers(init?.headers).get("user-agent") });
      return new Response(JSON.stringify([{ lat: "45.5", lon: "-73.6", address: { city: "Montréal" } }]), { status: 200 });
    });
  });
  afterAll(async () => { setGeoFetch(null); setNominatimEnabled(false); await t.closeDb(); });

  it("route is protected: anonymous 401, role without the permission 403, seeded read-only role 200", async () => {
    expect((await anon.get("/fleet-map")).status).toBe(401);
    const [role] = await t.db.insert(t.schema.roles).values({ name: "Sans carte", permissions: ["calendar.view"] }).returning();
    await t.db.insert(t.schema.users).values({ email: "nomap@test.local", name: "x", roleId: role.id, passwordHash: await (await import("../server/lib/crypto.ts")).hashPassword("CorrectHorse-9") });
    const c = await t.loggedIn("nomap@test.local");
    expect((await c.get("/fleet-map")).status).toBe(403);
    expect((await reader.get("/fleet-map")).status).toBe(200);
    expect((await anon.get("/fleet-map?date=2026-12-11")).status).toBe(401);
  });

  it("returns units, depot and current zones; rejects a bad date", async () => {
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "Céleste" }).returning();
    const r = await admin.get("/fleet-map?date=2026-12-11");
    expect(r.status).toBe(200);
    expect(r.body.depot).toMatchObject({ lat: DEFAULT_FLEET_DEPOT.lat, label: DEFAULT_FLEET_DEPOT.label });
    expect(r.body.units.find((u: { trailerId: string }) => u.trailerId === tr.id)).toMatchObject({ status: "depot", source: "depot" });
    expect(Array.isArray(r.body.zones.list)).toBe(true);
    expect((await admin.get("/fleet-map?date=nope")).status).toBe(400);
  });

  it("geocodes once per address (Nominatim, generic User-Agent), caches, re-geocodes on change and never overwrites GPS", async () => {
    const [c] = await t.db.insert(t.schema.customers).values({ company: "Geo Inc.", contactName: "G", phone: "514", email: "g@example.com" }).returning();
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "GEO-1" }).returning();
    const [r] = await t.db.insert(t.schema.rentals).values({ customerId: c.id, trailerId: tr.id, startAt: new Date("2026-12-14T14:00:00Z"), endAt: new Date("2026-12-17T14:00:00Z"), status: "confirmed", deliveryAddress: "10 rue Sainte-Catherine, Montréal, QC H2X 1K4" }).returning();
    const get = () => t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, r.id)).then((x) => x[0]);
    expect(needsGeocode(await get())).toBe(true);
    calls.length = 0;
    expect(await geocodeRentalNow(r.id)).toBe("nominatim");
    expect(calls).toHaveLength(1);
    expect(calls[0].ua).toBe("ArcticCargoFleetMap/1.0");
    expect(calls[0].url).toContain("nominatim");
    const g = await get();
    expect(g).toMatchObject({ geoLat: 45.5, geoLng: -73.6, geoSource: "adresse", geoProvider: "nominatim", geoCity: "Montréal" });
    expect(g.geocodedAt).toBeInstanceOf(Date);
    expect(g.geoFingerprint).toBe(addressFingerprint("10 rue Sainte-Catherine, Montréal, QC H2X 1K4"));
    expect(needsGeocode(g)).toBe(false);
    expect(await geocodeRentalNow(r.id)).toBe("cached");
    expect(calls).toHaveLength(1);
    // same address on another rental: copied, no call
    const [r2] = await t.db.insert(t.schema.rentals).values({ customerId: c.id, trailerId: tr.id, startAt: new Date("2027-02-14T14:00:00Z"), endAt: new Date("2027-02-17T14:00:00Z"), status: "confirmed", deliveryAddress: "10  rue sainte-catherine, montréal, qc h2x 1k4" }).returning();
    expect(await geocodeRentalNow(r2.id)).toBe("copied");
    expect(calls).toHaveLength(1);
    // address change: stale, geocoded again
    await t.db.update(t.schema.rentals).set({ deliveryAddress: "99 rue Autre, Laval, QC H7A 1A1" }).where(eq(t.schema.rentals.id, r.id));
    expect(needsGeocode(await get())).toBe(true);
    expect(await geocodeRentalNow(r.id)).toBe("nominatim");
    expect(calls).toHaveLength(2);
    // GPS position is kept
    await t.db.update(t.schema.rentals).set({ geoSource: "gps", geoLat: 1, geoLng: 2 }).where(eq(t.schema.rentals.id, r.id));
    expect(await geocodeRentalNow(r.id)).toBe("kept_gps");
    // map shows it at the address with the city
    await t.db.update(t.schema.rentals).set({ geoSource: "adresse", geoLat: 45.5, geoLng: -73.6 }).where(eq(t.schema.rentals.id, r2.id));
    const m = await admin.get("/fleet-map?date=2027-02-15");
    expect(m.body.units.find((u: { trailerId: string }) => u.trailerId === tr.id)).toMatchObject({ status: "rented", lat: 45.5, source: "adresse", rental: { city: "Montréal", company: "Geo Inc." } });
  });

  it("falls back to the postal-area centroid when Nominatim finds nothing, and marks a failed address for a later retry", async () => {
    const [c] = await t.db.insert(t.schema.customers).values({ company: "Fb Inc.", contactName: "G", phone: "514", email: "fb@example.com" }).returning();
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "GEO-2" }).returning();
    setGeoFetch(async () => new Response("[]", { status: 200 }));
    const mk = (addr: string) => t.db.insert(t.schema.rentals).values({ customerId: c.id, trailerId: tr.id, startAt: new Date("2027-03-14T14:00:00Z"), endAt: new Date("2027-03-17T14:00:00Z"), status: "confirmed", deliveryAddress: addr }).returning().then((x) => x[0]);
    const a = await mk("Chemin inconnu, Laval, QC H7A 1A1");
    expect(await geocodeRentalNow(a.id)).toBe("fsa");
    expect((await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, a.id)))[0]).toMatchObject({ geoProvider: "fsa", geoSource: "adresse" });
    const b = await mk("Quelque part sans code postal");
    expect(await geocodeRentalNow(b.id)).toBe("failed");
    const failed = (await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, b.id)))[0];
    expect(failed.geoLat).toBeNull();
    expect(needsGeocode(failed)).toBe(false);
    expect(needsGeocode(failed, Date.now() + 25 * 3600_000)).toBe(true);
    expect(await nominatimLookup("x")).toBeNull();
  });

  it("creating and changing a rental address geocodes in the background without delaying the answer", async () => {
    const { setAutoGeocode, geocodeQueueIdle } = await import("../server/lib/fleetGeo.ts");
    setAutoGeocode(true);
    setGeoFetch(async () => new Response(JSON.stringify([{ lat: "45.7", lon: "-73.9", address: { town: "Boisbriand" } }]), { status: 200 }));
    const [c] = await t.db.insert(t.schema.customers).values({ company: "Bg Inc.", contactName: "G", phone: "514", email: "bg@example.com" }).returning();
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "GEO-3" }).returning();
    const res = await admin.post("/rentals", { customerId: c.id, trailerId: tr.id, startAt: "2027-05-10T14:00:00Z", endAt: "2027-05-13T14:00:00Z", deliveryAddress: "5 boul. Test, Boisbriand, QC J7G 1A1", totalOverride: 100, totalOverrideReason: "t" });
    expect(res.status).toBe(201);
    await geocodeQueueIdle();
    const row = () => t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, res.body.id)).then((x) => x[0]);
    expect(await row()).toMatchObject({ geoLat: 45.7, geoCity: "Boisbriand" });
    const before = (await row()).geocodedAt!.getTime();
    await admin.patch(`/rentals/${res.body.id}`, { notes: "autre" });
    await geocodeQueueIdle();
    expect((await row()).geocodedAt!.getTime()).toBe(before); // address unchanged: untouched
    await admin.patch(`/rentals/${res.body.id}`, { deliveryAddress: "7 boul. Test, Boisbriand, QC J7G 1A1" });
    await geocodeQueueIdle();
    expect((await row()).geoFingerprint).toBe(addressFingerprint("7 boul. Test, Boisbriand, QC J7G 1A1"));
    setAutoGeocode(false);
  });
});
