import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN, PASSWORD, boot, publishBigZone } from "./helpers.ts";
import { computeDelivery, distanceToBoundaryKm, matchZone, pointInGeometry } from "../server/lib/delivery.ts";
import { DEFAULT_PRICING_CONFIG, type DeliveryConfig, type DeliveryZone, type PricingConfig } from "../shared/pricingConfig.ts";
import { computePrice, roundCents, seasonPctForRange } from "../server/lib/pricing.ts";
import { DEFAULT_RULES as DEFAULT_RULES_FEE } from "../server/lib/pricing.ts";
import { normalizePostalCode } from "../server/lib/geo.ts";
const DEFAULT_RULES = { ...DEFAULT_RULES_FEE, cardFeePct: 0 }; // old prices; markup tested in cardFee.test.ts

const sq = (w: number, s: number, e: number, n: number) => ({ type: "Polygon" as const, coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const zone = (id: string, fee: number, priority: number, geometry: DeliveryZone["geometry"], active = true): DeliveryZone =>
  ({ id, name: id, color: "#67B1E2", fee, priority, active, notes: "", geometry });
const baseDelivery = (zones: DeliveryZone[], over: Partial<DeliveryConfig> = {}): DeliveryConfig => ({ ...DEFAULT_PRICING_CONFIG.delivery, zones, ...over });

// Saint-Jérôme area: A = wide (fee 100, prio 1), B = inner box (fee 200, prio 5)
const A = zone("A", 100, 1, sq(-74.3, 45.55, -73.7, 46.0));
const B = zone("B", 200, 5, sq(-74.1, 45.75, -73.9, 45.86));
const IN_B = { lat: 45.8, lng: -74.0 };
const IN_A_ONLY = { lat: 45.62, lng: -74.2 };

describe("geometry and delivery modes (pure)", () => {
  it("point in polygon, holes and multipolygon", () => {
    expect(pointInGeometry(IN_B, B.geometry!)).toBe(true);
    expect(pointInGeometry({ lat: 40, lng: -74 }, B.geometry!)).toBe(false);
    const donut = { type: "Polygon" as const, coordinates: [sq(-75, 45, -73, 47).coordinates[0], sq(-74.2, 45.5, -73.8, 46.5).coordinates[0]] };
    expect(pointInGeometry({ lat: 46, lng: -74 }, donut)).toBe(false);
    expect(pointInGeometry({ lat: 45.2, lng: -74.8 }, donut)).toBe(true);
    const multi = { type: "MultiPolygon" as const, coordinates: [sq(0, 0, 1, 1).coordinates, sq(5, 5, 6, 6).coordinates] };
    expect(pointInGeometry({ lat: 5.5, lng: 5.5 }, multi)).toBe(true);
  });

  it("overlap: the higher priority wins; inactive and undrawn zones are ignored", () => {
    expect(matchZone([A, B], IN_B)?.id).toBe("B");
    expect(matchZone([A, B], IN_A_ONLY)?.id).toBe("A");
    expect(matchZone([A, { ...B, active: false }], IN_B)?.id).toBe("A");
    expect(matchZone([A, zone("C", 999, 99, null)], IN_B)?.id).toBe("A");
    expect(matchZone([A], { lat: 10, lng: 10 })).toBeNull();
  });

  it("distance to boundary is in km", () => {
    const d = distanceToBoundaryKm({ lat: 45.8, lng: -74.0 }, B.geometry!);
    expect(d).toBeGreaterThan(5);
    expect(d).toBeLessThan(10);
  });

  it("each delivery mode", () => {
    const road = { km: 30, source: "estimate" as const };
    const fee = (cfg: Partial<DeliveryConfig>, r: typeof road | null = road) => {
      const o = computeDelivery(baseDelivery([A], cfg), IN_A_ONLY, "postal", r);
      return o.outcome === "priced" ? o.fee : o;
    };
    expect(fee({ mode: "zone" })).toBe(100);
    expect(fee({ mode: "km", perKmRate: 2, roundTrip: true })).toBe(120);
    expect(fee({ mode: "km", perKmRate: 2, roundTrip: false })).toBe(60);
    expect(fee({ mode: "km", perKmRate: 2, roundTrip: false, minFee: 150 })).toBe(150);
    expect(fee({ mode: "zone_plus_km", perKmRate: 2, roundTrip: true })).toBe(220);
    expect(fee({ mode: "max_of_zone_and_km", perKmRate: 2, roundTrip: true })).toBe(120);
    expect(fee({ mode: "max_of_zone_and_km", perKmRate: 2, roundTrip: false })).toBe(100);
    const o = computeDelivery(baseDelivery([A], { mode: "zone" }), IN_A_ONLY, "postal", road);
    expect(o).toMatchObject({ outcome: "priced", zoneId: "A", depot: "Saint-Jérôme" });
  });

  it("callbacks: outside zones, no zones drawn, outside radius, FSA near a boundary, no geocode", () => {
    const cfg = baseDelivery([A], { mode: "zone" });
    expect(computeDelivery(cfg, { lat: 45.5, lng: -73.58 }, "postal", null)).toMatchObject({ outcome: "callback", reason: "outside_zones" });
    expect(computeDelivery(baseDelivery([zone("X", 50, 1, null)]), IN_B, "postal", null)).toMatchObject({ reason: "no_zones_drawn" });
    expect(computeDelivery(cfg, { lat: 48.0, lng: -71.0 }, "postal", null)).toMatchObject({ reason: "outside_radius" });
    expect(computeDelivery(cfg, null, null, null)).toMatchObject({ reason: "geocode_failed" });
    // inside B but ~6 km from its edge
    const two = baseDelivery([A, B], { fsaBoundaryKm: 5 });
    expect(computeDelivery(two, IN_B, "fsa", null).outcome).toBe("priced");
    expect(computeDelivery({ ...two, fsaBoundaryKm: 10 }, IN_B, "fsa", null)).toMatchObject({ outcome: "callback", reason: "near_boundary" });
    // a precise location is never refused for being near a boundary
    expect(computeDelivery({ ...two, fsaBoundaryKm: 10 }, IN_B, "postal", null).outcome).toBe("priced");
  });

  it("near a border: callback only when the fee could differ within the margin", () => {
    // Two adjacent zones with the same fee: crossing the shared border changes nothing => priced
    const L = zone("L", 150, 1, sq(-74.3, 45.55, -74.0, 46.0));
    const Rz = zone("R", 150, 1, sq(-74.0, 45.55, -73.7, 46.0));
    const nearShared = { lat: 45.8, lng: -74.001 };
    const same = baseDelivery([L, Rz], { fsaBoundaryKm: 5 });
    expect(computeDelivery(same, nearShared, "fsa", null)).toMatchObject({ outcome: "priced", fee: 150 });
    // Different fees across the border => callback
    const diff = baseDelivery([L, { ...Rz, fee: 250 }], { fsaBoundaryKm: 5 });
    expect(computeDelivery(diff, nearShared, "fsa", null)).toMatchObject({ outcome: "callback", reason: "near_boundary" });
    // Near the outer edge (margin could fall outside every zone) => callback
    expect(computeDelivery(same, { lat: 45.8, lng: -73.703 }, "fsa", null)).toMatchObject({ outcome: "callback", reason: "near_boundary" });
  });
});

describe("rental price: high season, rounding", () => {
  const start = new Date("2031-07-01T14:00:00Z");
  const end = new Date(start.getTime() + 7 * 86400_000);
  it("seasonPctForRange averages over the days, handles wrap-around and one-off ranges", () => {
    const cfg = { enabled: true, ranges: [{ recurring: true, start: "07-01", end: "07-03", pct: 20 }] };
    expect(seasonPctForRange("2031-07-01", 7, cfg)).toBeCloseTo((3 * 20) / 7, 6);
    expect(seasonPctForRange("2031-07-01", 7, { ...cfg, enabled: false })).toBe(0);
    const wrap = { enabled: true, ranges: [{ recurring: true, start: "12-20", end: "01-05", pct: 10 }] };
    expect(seasonPctForRange("2031-12-30", 2, wrap)).toBe(10);
    expect(seasonPctForRange("2031-06-01", 2, wrap)).toBe(0);
    expect(seasonPctForRange("2031-08-01", 1, { enabled: true, ranges: [{ recurring: false, start: "2031-08-01", end: "2031-08-31", pct: 50 }] })).toBe(50);
  });
  it("season adds a line and feeds insurance and totals", () => {
    const plain = computePrice({ startAt: start, endAt: end, rules: { ...DEFAULT_RULES, taxesEnabled: false } });
    const hi = computePrice({ startAt: start, endAt: end, rules: { ...DEFAULT_RULES, taxesEnabled: false }, seasonPct: 20 });
    expect(hi.lines.find((l) => l.kind === "season")?.amount).toBe(140);
    expect(hi.rentalBase).toBe(840);
    expect(plain.lines.some((l) => l.kind === "season")).toBe(false);
    expect(hi.lines.find((l) => l.kind === "insurance")?.amount).toBeCloseTo(840 * 0.16, 2);
  });
  it("rounding rule", () => {
    expect(roundCents(72100, "five")).toBe(72000);
    expect(roundCents(72600, "five")).toBe(72500);
    expect(roundCents(72149, "dollar")).toBe(72100);
    expect(roundCents(72149, "none")).toBe(72149);
    const r = computePrice({ startAt: start, endAt: end, rules: { ...DEFAULT_RULES, taxesEnabled: false }, seasonPct: 3, rounding: "five" });
    expect(r.rentalBase).toBe(720);
  });
});

describe("postal codes", () => {
  it("normalises Canadian postal codes", () => {
    expect(normalizePostalCode("j7y2k1")).toBe("J7Y 2K1");
    expect(normalizePostalCode(" J7Y-2K1 ")).toBe("J7Y 2K1");
    expect(normalizePostalCode("D7Y 2K1")).toBeNull();
    expect(normalizePostalCode("12345")).toBeNull();
    expect(normalizePostalCode(null)).toBeNull();
  });
});

describe("api: versions, quotes, geocoding", () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
  let anon: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
  let modelId: string, trailerId: string, customerId: string;
  const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

  async function publish(mutate: (c: PricingConfig) => void, notes = "") {
    const cfg = (await admin.get("/pricing/config")).body.published.data as PricingConfig;
    mutate(cfg);
    expect((await admin.put("/pricing/draft", { data: cfg, notes })).status).toBe(200);
    expect((await admin.post("/pricing/publish", { notes })).status).toBe(200);
  }
  const quote = (over: Record<string, unknown> = {}) =>
    admin.post("/pricing/quote", { modelId, startAt: "2031-05-01T14:00:00Z", endAt: "2031-05-08T14:00:00Z", postalCode: "J7Y 2K1", ...over });
  const pubQuote = (over: Record<string, unknown> = {}) =>
    anon.post("/public/quote", { modelId, startDate: addDays(30), endDate: addDays(33), postalCode: "J7Y 2K1", street: "100 rue Principale", city: "Saint-Jérôme", hasOwnInsurance: false, language: "fr", firstName: "Jeanne", lastName: "Tremblay", phone: "(514) 555-0123", ...over });

  beforeAll(async () => {
    t = await boot();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    await t.makeUser("Répartiteur", "disp@test.local");
    await t.makeUser("Mécanicien", "mech@test.local");
    admin = await t.loggedIn(ADMIN.email, ADMIN.password);
    anon = new t.Client();
    const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Modèle P", description: "x", lengthFt: 20, widthFt: 8 }).returning();
    modelId = m.id;
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "P-1", modelId }).returning();
    trailerId = tr.id;
    customerId = (await admin.post("/customers", { company: "Client P" })).body.id;
  });
  afterAll(async () => { await t.closeDb(); });
  beforeEach(async () => {
    const { resetRateLimits } = await import("../server/lib/auth.ts");
    resetRateLimits();
  });

  it("first version is migrated from legacy zones/settings; undrawn zones => callback, never a price", async () => {
    await t.db.insert(t.schema.deliveryZones).values({ name: "Legacy Z", depot: "Lanoraie", fee: "175.00" });
    // force first-version creation after the legacy zone exists
    const cfg = (await admin.get("/pricing/config")).body;
    expect(cfg.published.status).toBe("published");
    expect(cfg.published.data.rates.weeklyMin).toBe(700);
    expect(cfg.published.data.delivery.zones.some((z: { name: string; geometry: unknown }) => z.name.startsWith("Legacy Z") && z.geometry === null)).toBe(true);
    const q = await quote();
    expect(q.body.outcome).toBe("callback");
    expect(q.body.reason).toBe("no_zones_drawn");
    expect(q.body.total).toBeUndefined();
  });

  it("publishing switches the engine; the draft can be simulated without affecting the published version", async () => {
    await publishBigZone(admin, 150);
    const first = await quote();
    expect(first.body.outcome).toBe("priced");
    expect(first.body.lines.map((l: { kind: string }) => l.kind)).toEqual(["base", "cleaning", "insurance", "delivery", "tps", "tvq"]);
    expect(first.body.lines.find((l: { kind: string }) => l.kind === "delivery").amount).toBe(150);
    expect(first.body.subtotal).toBe(700 + 60 + 112 + 150);
    expect(first.body.geo).toMatchObject({ precision: "fsa", source: "fsa" });
    expect(first.body.quote.number).toMatch(/^S-\d{4}-\d{6}$/);

    // draft with a different fee: published unchanged until publish
    const cur = (await admin.get("/pricing/config")).body.published.data as PricingConfig;
    cur.delivery.zones[0].fee = 300;
    cur.rates.weeklyMin = 800;
    await admin.put("/pricing/draft", { data: cur });
    const draftQ = await quote({ version: "draft" });
    expect(draftQ.body.versionStatus).toBe("draft");
    expect(draftQ.body.quote).toBeNull(); // drafts are never saved
    expect(draftQ.body.rentalBase).toBe(800);
    expect((await quote()).body.rentalBase).toBe(700);
    const pub = await admin.post("/pricing/publish", { notes: "Hausse" });
    expect(pub.status).toBe(200);
    const after = await quote();
    expect(after.body.rentalBase).toBe(800);
    expect(after.body.lines.find((l: { kind: string }) => l.kind === "delivery").amount).toBe(300);
    const versions = (await admin.get("/pricing/versions")).body;
    expect(versions.filter((v: { status: string }) => v.status === "published")).toHaveLength(1);
    expect(versions.filter((v: { status: string }) => v.status === "archived").length).toBeGreaterThanOrEqual(2);
    expect(versions.find((v: { status: string }) => v.status === "published")).toMatchObject({ publishedByName: "Admin", notes: "Hausse" });
    expect((await admin.post("/pricing/publish", {})).status).toBe(409); // no draft left
    // restore an old version as draft
    const old = versions.find((v: { status: string }) => v.status === "archived");
    expect((await admin.post(`/pricing/versions/${old.id}/restore`)).status).toBe(200);
    expect((await admin.get("/pricing/config")).body.draft).not.toBeNull();
    await admin.del("/pricing/draft");
  });

  it("model overrides, high season and rounding come from the version", async () => {
    await publish((c) => {
      c.rates.weeklyMin = 700;
      c.modelOverrides[modelId] = { weeklyMin: 500 };
      c.highSeason = { enabled: true, ranges: [{ id: "s", name: "Été", recurring: false, start: "2031-05-01", end: "2031-05-31", pct: 10 }] };
      c.delivery.zones[0].fee = 150;
    });
    const q = await quote();
    expect(q.body.lines.find((l: { kind: string }) => l.kind === "base").amount).toBe(500);
    expect(q.body.lines.find((l: { kind: string }) => l.kind === "season").amount).toBe(50);
    expect(q.body.rentalBase).toBe(550);
    const other = await quote({ modelId: null });
    expect(other.body.lines.find((l: { kind: string }) => l.kind === "base").amount).toBe(700);
    await publish((c) => { c.modelOverrides = {}; c.highSeason.enabled = false; });
  });

  it("zone priority through the API with a precise (cached) location; outside zones => callback", async () => {
    await publish((c) => {
      c.delivery.zones = [
        { id: "a", name: "Large", color: "#67B1E2", fee: 100, priority: 1, active: true, notes: "", geometry: A.geometry },
        { id: "b", name: "Centre", color: "#E26767", fee: 200, priority: 5, active: true, notes: "", geometry: B.geometry },
      ];
    });
    await t.db.insert(t.schema.geocodeCache).values([
      { key: "pc:J7Y 1A1", lat: 45.8, lng: -74.0, precision: "postal", source: "google" },
      { key: "pc:H3A 1A1", lat: 45.5, lng: -73.58, precision: "postal", source: "google" },
    ]);
    const inside = await quote({ postalCode: "J7Y 1A1" });
    expect(inside.body.delivery).toMatchObject({ outcome: "priced", zoneId: "b", fee: 200 });
    expect(inside.body.geo.source).toBe("cache");
    const outside = await quote({ postalCode: "H3A 1A1" });
    expect(outside.body).toMatchObject({ outcome: "callback", reason: "outside_zones" });
    expect(outside.body.total).toBeUndefined();
    // FSA precision close to the boundary => callback
    await publish((c) => { c.delivery.fsaBoundaryKm = 10; });
    expect((await quote({ postalCode: "J7Y 2K1" })).body).toMatchObject({ outcome: "callback", reason: "near_boundary" });
    expect((await quote({ postalCode: "J7Y 1A1" })).body.outcome).toBe("priced"); // precise point
    await publish((c) => { c.delivery.fsaBoundaryKm = 5; });
    const bad = await quote({ postalCode: "nope" });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("bad_postal_code");
  });

  it("Google geocoding + routes are cached and used for km modes", async () => {
    const { setGeoFetch } = await import("../server/lib/geo.ts");
    const calls: string[] = [];
    setGeoFetch(async (url) => {
      calls.push(url);
      if (url.includes("geocode")) {
        return new Response(JSON.stringify({ status: "OK", results: [{ formatted_address: "J7Z 5T5", types: ["postal_code"], geometry: { location: { lat: 45.79, lng: -74.01 }, location_type: "GEOMETRIC_CENTER" } }] }));
      }
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 50_000 }] }));
    });
    try {
      expect((await admin.put("/integrations/google_maps", { enabled: true, secrets: { apiKey: "AIza-test-key-1234" } })).status).toBe(200);
      const list = (await admin.get("/integrations")).body;
      expect(list.find((i: { provider: string }) => i.provider === "google_maps").secrets.apiKey).toBe("••••1234");
      await publish((c) => { c.delivery.mode = "km"; c.delivery.perKmRate = 2; c.delivery.roundTrip = true; c.delivery.minFee = 0; });
      const first = await quote({ postalCode: "J7Z 5T5" });
      expect(first.body.geo).toMatchObject({ source: "google", precision: "postal" });
      expect(first.body.delivery).toMatchObject({ outcome: "priced", km: 50, kmSource: "google", fee: 200 });
      const geocodeCalls = calls.filter((u) => u.includes("geocode")).length;
      expect(geocodeCalls).toBe(1);
      const second = await quote({ postalCode: "j7z5t5" });
      expect(second.body.geo.source).toBe("cache");
      expect(calls.filter((u) => u.includes("geocode")).length).toBe(1);
      const test = await admin.post("/integrations/google_maps/test");
      expect(test.body.ok).toBe(true);
    } finally {
      setGeoFetch(null);
      await admin.put("/integrations/google_maps", { enabled: false, secrets: {} });
      await publish((c) => { c.delivery.mode = "zone"; });
    }
  });

  it("public quote: full breakdown + disclaimer, no internals, sequential numbers, PDF and email", async () => {
    await publishBigZone(admin, 150);
    const r = await pubQuote();
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe("priced");
    expect(r.body.disclaimer).toContain("Cette soumission est fournie à titre indicatif seulement");
    const q = r.body.quote;
    expect(q.number).toMatch(/^S-\d{4}-\d{6}$/);
    expect(q.total).toBeGreaterThan(0);
    expect(q.lines.map((l: { kind: string }) => l.kind)).toContain("delivery");
    expect(q.deposit + q.balance).toBeCloseTo(q.total, 2);
    expect(q.validDays).toBe(7);
    const json = JSON.stringify(r.body);
    expect(json).not.toMatch(/rules|versionId|pricingVersion|zoneId|zoneName|depot|"km"|"lat"|"lng"|precision|Saint-J/i);
    const en = await pubQuote({ language: "en" });
    expect(en.body.disclaimer).toContain("This quote is provided for information only");
    const n1 = Number(q.number.split("-")[2]), n2 = Number(en.body.quote.number.split("-")[2]);
    expect(n2).toBe(n1 + 1);

    // callback exposes nothing
    await publish((c) => { c.delivery.zones[0].geometry = sq(-74.3, 45.55, -73.7, 46.0); });
    await t.db.insert(t.schema.geocodeCache).values({ key: "pc:H3A 2B2", lat: 45.5, lng: -73.58, precision: "postal", source: "google" }).onConflictDoNothing();
    const cb = await pubQuote({ postalCode: "H3A 2B2", firstName: "Lead", lastName: "Rappel", phone: "438 555 0199" });
    expect(cb.body).toEqual({ outcome: "callback" });
    const lead = (await t.db.select().from(t.schema.quotes)).find((x) => x.firstName === "Lead")!;
    expect(lead).toMatchObject({ outcome: "callback", lastName: "Rappel", phone: "438 555 0199", source: "public", total: null });
    expect((await pubQuote({ postalCode: "oops" })).body.code).toBe("bad_postal_code");
    expect((await anon.post("/public/quote", { modelId, startDate: addDays(30), endDate: addDays(31) })).status).toBe(400);

    // contact is required before any price; stored on the quote; company optional; never echoed back
    const noNames = await anon.post("/public/quote", { modelId, startDate: addDays(30), endDate: addDays(33), postalCode: "J7Y 2K1", street: "100 rue Principale", city: "Saint-Jérôme" });
    expect(noNames.status).toBe(400);
    expect((await pubQuote({ firstName: undefined })).status).toBe(400);
    expect((await pubQuote({ lastName: "  " })).status).toBe(400);
    expect((await pubQuote({ city: "" })).status).toBe(400); // missing city
    expect((await pubQuote({ phone: "555-1234" })).status).toBe(400);
    await publishBigZone(admin, 150);
    const withCo = await pubQuote({ company: "Acme Inc." });
    expect(withCo.body.outcome).toBe("priced");
    expect(JSON.stringify(withCo.body)).not.toMatch(/Jeanne|Tremblay|555-0123|Acme/);
    const stored = (await t.db.select().from(t.schema.quotes)).find((x) => x.number === withCo.body.quote.number)!;
    expect(stored).toMatchObject({ firstName: "Jeanne", lastName: "Tremblay", phone: "(514) 555-0123", company: "Acme Inc." });
    const noCo = await pubQuote();
    const stored2 = (await t.db.select().from(t.schema.quotes)).find((x) => x.number === noCo.body.quote.number)!;
    expect(stored2.company).toBe("");
    const listed = (await admin.get("/pricing/quotes")).body.items.find((x: { number: string }) => x.number === stored.number);
    expect(listed).toMatchObject({ firstName: "Jeanne", phone: "(514) 555-0123", company: "Acme Inc." });
    await publish((c) => { c.delivery.zones[0].geometry = sq(-74.3, 45.55, -73.7, 46.0); });

    // email (token required)
    const sent = await anon.post(`/public/quote/${q.number}/email`, { token: q.token, email: "client@example.com", language: "fr" });
    expect(sent.status).toBe(200);
    const log = (await t.db.select().from(t.schema.emailLog)).filter((e) => e.context.startsWith("quote:"));
    expect(log).toHaveLength(1);
    expect(log[0].body).toContain("Cette soumission est fournie");
    expect(log[0].body).toContain(`${q.number}.pdf`);
    expect((await anon.post(`/public/quote/${q.number}/email`, { token: "wrong", email: "client@example.com" })).status).toBe(404);

    // PDF (staff)
    const row = (await t.db.select().from(t.schema.quotes)).find((x) => x.number === q.number)!;
    const pdf = await t.app.request(`/api/pricing/quotes/${row.id}/pdf`, { headers: { cookie: admin.cookie } });
    expect(pdf.status).toBe(200);
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const detail = await admin.get(`/pricing/quotes/${row.id}`);
    expect(detail.body.disclaimer.fr).toContain("indicatif");
    expect(detail.body.source).toBe("public");
    expect((await admin.get("/pricing/quotes")).body.items.length).toBeGreaterThan(2);
  });

  it("rental links a quote and reuses its delivery fee", async () => {
    await publishBigZone(admin, 150);
    const q = await quote({ startAt: "2031-09-01T14:00:00Z", endAt: "2031-09-08T14:00:00Z" });
    expect(q.body.quote.id).toBeTruthy();
    const r = await admin.post("/rentals", { customerId, trailerId, startAt: "2031-09-01T14:00:00Z", endAt: "2031-09-08T14:00:00Z", quoteId: q.body.quote.id });
    expect(r.status).toBe(201);
    expect(r.body.quoteId).toBe(q.body.quote.id);
    expect(r.body.pricing.lines.find((l: { kind: string }) => l.kind === "delivery").amount).toBe(150);
    expect((await admin.get(`/pricing/quotes/${q.body.quote.id}`)).body.rentalId).toBe(r.body.id);
  });

  it("permissions: pricing.view for Répartiteur, edit for admin only", async () => {
    const disp = await t.loggedIn("disp@test.local", PASSWORD);
    expect((await disp.get("/pricing/config")).status).toBe(200);
    expect((await disp.put("/pricing/draft", { data: DEFAULT_PRICING_CONFIG })).status).toBe(403);
    expect((await disp.post("/pricing/publish", {})).status).toBe(403);
    const mech = await t.loggedIn("mech@test.local", PASSWORD);
    expect((await mech.get("/pricing/config")).status).toBe(403);
    expect((await anon.get("/pricing/config")).status).toBe(401);
    expect((await admin.put("/pricing/draft", { data: { ...DEFAULT_PRICING_CONFIG, rates: { ...DEFAULT_PRICING_CONFIG.rates, weeklyMin: -5 } } })).status).toBe(400);
  });
});
