import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let anon: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let modelA: string, trailer1: string;

const PDF = () => new File([Buffer.from("%PDF-1.4\n%test\n")], "preuve.pdf", { type: "application/pdf" });
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
let seq = 0;
let phoneSeq = 0;

function form(over: Record<string, string | File | undefined> = {}) {
  const base: Record<string, string | File | undefined> = {
    modelId: modelA, startDate: addDays(40), endDate: addDays(43), company: "Acme Inc.", firstName: "Jeanne", lastName: "Client",
    email: "jeanne@acme.example", phone: `514-555-${String(1000 + phoneSeq++)}`, deliveryStreet: "2 rue Livraison", deliveryCity: "Laval", deliveryPostalCode: "J7Y 2K1", deliveryProvince: "QC", deliveryCountry: "Canada",
    billingStreet: "1 rue Facture", billingCity: "Montréal", billingPostalCode: "H2X 1Y4", billingProvince: "QC", billingCountry: "Canada",
    deliveryTime: "10:00", pickupAddress: "999 Autre rue, Montréal", hasOwnInsurance: "no", notes: "Merci", language: "fr", consent: "true", website: "", ...over,
  };
  const f = new FormData();
  for (const [k, v] of Object.entries(base)) if (v !== undefined) f.append(k, v as string | Blob);
  return f;
}
const book = (over?: Record<string, string | File | undefined>) => anon.post("/public/booking-requests", form(over));
const emails = async () => (await t.db.select().from(t.schema.emailLog)).filter((e) => e.context.startsWith("booking_request"));
const nextRange = () => ({ startDate: addDays(100 + seq * 10), endDate: addDays(102 + seq++ * 10) });

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  anon = new t.Client();
  await t.db.insert(t.schema.settings).values({ key: "public_max_window_days", value: "3650" }).onConflictDoUpdate({ target: t.schema.settings.key, set: { value: "3650" } });
  await publishBigZone(admin);
  await t.db.delete(t.schema.trailerModels);
  const [a, b] = await t.db.insert(t.schema.trailerModels).values([
    { name: "Modèle A", description: "Public A", lengthFt: 20, widthFt: 8, tempMinC: -20, tempMaxC: 10 },
    { name: "Modèle B", description: "Public B", lengthFt: 10, widthFt: 7 },
  ]).returning();
  modelA = a.id;
  const trs = await t.db.insert(t.schema.trailers).values([
    { unitNumber: "SECRET-001", modelId: a.id, vin: "VINSECRET1", plate: "PLATESECRET" },
    { unitNumber: "SECRET-002", modelId: b.id, vin: "VINSECRET2", plate: "PLATESECRET2" },
  ]).returning();
  trailer1 = trs[0].id;
});
afterAll(async () => { await t.closeDb(); });
beforeEach(async () => {
  const { resetRateLimits } = await import("../server/lib/auth.ts");
  resetRateLimits();
  // Abuse caps (open holds per model / contact) must not leak between tests: close every open hold.
  const { eq, and } = await import("drizzle-orm");
  await t.db.delete(t.schema.trailerPeriods).where(eq(t.schema.trailerPeriods.kind, "hold"));
  await t.db.update(t.schema.bookingRequests).set({ status: "expired" }).where(and(eq(t.schema.bookingRequests.type, "booking"), eq(t.schema.bookingRequests.status, "new")));
});

describe("public availability never leaks", () => {
  it("models / daily / range responses have no internal identifiers", async () => {
    const a = await anon.get("/public/models");
    const b = await anon.get(`/public/availability/daily?start=${addDays(1)}&end=${addDays(10)}`);
    const c = await anon.get(`/public/availability?start=${addDays(1)}&end=${addDays(3)}`);
    for (const r of [a, b, c]) {
      expect(r.status).toBe(200);
      const json = JSON.stringify(r.body);
      expect(json).not.toMatch(/unitNumber|"vin"|plate|SECRET|customer|rental|trailerId/i);
    }
    expect(a.body.map((m: { name: string }) => m.name).sort()).toEqual(["Modèle A", "Modèle B"]);
    expect(Object.keys(a.body[0]).sort()).toEqual(["description", "id", "lengthFt", "photoUrl", "tempMaxC", "tempMinC", "widthFt", "name", "priceHidden"].sort());
    expect(c.body.models[0].available).toBe(true);
    expect(c.body.models[0].priceFrom).toBeNull(); // prices only come from /public/quote (postal code required)
  });

  it("daily lists only available models (never reports unavailability)", async () => {
    const r = await anon.get(`/public/availability/daily?start=${addDays(1)}&end=${addDays(2)}&modelId=${modelA}`);
    expect(r.body.days[0].models[modelA]).toBe("available");
    expect(await anon.get(`/public/availability/daily?start=${addDays(1)}&end=${addDays(400)}`)).toMatchObject({ status: 400 });
  });

  it("hides prices when public_show_prices is false", async () => {
    await admin.put("/settings", { public_show_prices: "false" });
    const r = await anon.get(`/public/availability?start=${addDays(1)}&end=${addDays(3)}`);
    expect(r.body.showPrices).toBe(false);
    expect(r.body.models[0].priceFrom).toBeNull();
    await admin.put("/settings", { public_show_prices: "true" });
  });

  it("refuses cross-origin browser requests", async () => {
    const res = await t.app.request("/api/public/models", { headers: { origin: "https://evil.example", host: "localhost" } });
    expect(res.status).toBe(403);
  });
});

describe("booking requests", () => {
  it("happy path: stores the request, holds a trailer, logs both emails", async () => {
    const before = (await emails()).length;
    const r = await book({ ...nextRange(), hasOwnInsurance: "yes", insuranceFile: PDF() });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, outcome: "held" });
    expect(JSON.stringify(r.body)).not.toMatch(/SECRET/);
    const [row] = await t.db.select().from(t.schema.bookingRequests);
    expect(row).toMatchObject({ type: "booking", status: "new", company: "Acme Inc.", pickupAddress: "2 rue Livraison, Laval, QC J7Y 2K1, Canada", hasOwnInsurance: true });
    expect(row.insuranceFileId).toBeTruthy();
    expect(row.trailerId).toBe(trailer1);
    const log = (await emails()).slice(before);
    expect(log).toHaveLength(2);
    expect(log.find((e) => e.to === "info@arctic-cargo.com")!.subject).toMatch(/remorque retenue 24 h/);
    expect(log.find((e) => e.to === "info@arctic-cargo.com")!.body).toMatch(/SECRET-001/);
    expect(log.find((e) => e.to === "jeanne@acme.example")!.body).toMatch(/PAS encore confirmée/);
  });

  it("structured address: missing city is refused (delivery)", async () => {
    const r = await book({ ...nextRange(), deliveryCity: "" });
    expect(r.status).toBe(400);
  });

  it("stores structured delivery fields and the composed one-line address", async () => {
    const r = await book({ ...nextRange(), notes: "composed", deliveryStreet: "581 rang du Camp Notre-Dame", deliveryCity: "Saint-Liguori", deliveryPostalCode: "j0k 2x0" });
    expect(r.status).toBe(201);
    const row = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.notes === "composed")!;
    expect(row).toMatchObject({
      deliveryStreet: "581 rang du Camp Notre-Dame", deliveryCity: "Saint-Liguori", deliveryProvince: "QC", deliveryCountry: "Canada",
      deliveryAddress: "581 rang du Camp Notre-Dame, Saint-Liguori, QC J0K 2X0, Canada",
      pickupAddress: "581 rang du Camp Notre-Dame, Saint-Liguori, QC J0K 2X0, Canada",
    });
  });

  it("billing: explicit billing is stored, empty billing defaults to the delivery address", async () => {
    await book({ ...nextRange(), notes: "bill-explicit" });
    const a = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.notes === "bill-explicit")!;
    expect(a).toMatchObject({
      billingStreet: "1 rue Facture", billingCity: "Montréal", billingPostalCode: "H2X 1Y4", billingProvince: "QC", billingCountry: "Canada",
      billingAddress: "1 rue Facture, Montréal, QC H2X 1Y4, Canada",
    });
    await book({ ...nextRange(), notes: "bill-default", billingStreet: "", billingCity: "", billingPostalCode: "" });
    const b = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.notes === "bill-default")!;
    expect(b).toMatchObject({ billingStreet: "2 rue Livraison", billingCity: "Laval", billingPostalCode: "J7Y 2K1", billingAddress: "2 rue Livraison, Laval, QC J7Y 2K1, Canada" });
  });

  it("the hold blocks availability; an expired hold frees it", async () => {
    const range = nextRange();
    const open = async () => (await anon.get(`/public/availability?start=${range.startDate}&end=${range.endDate}`)).body.models.find((m: { modelId: string }) => m.modelId === modelA).available;
    expect(await open()).toBe(true);
    expect((await book({ ...range, email: "hold@acme.example" })).body.outcome).toBe("held");
    expect(await open()).toBe(false);
    const daily = await anon.get(`/public/availability/daily?start=${range.startDate}&end=${range.startDate}&modelId=${modelA}`);
    expect(daily.body.days[0].models[modelA]).toBeUndefined();
    // internal conflict detection also sees it
    const cust = (await admin.post("/customers", { company: "X" })).body;
    const rental = await admin.post("/rentals", { customerId: cust.id, trailerId: trailer1, startAt: `${range.startDate}T15:00:00Z`, endAt: `${range.endDate}T15:00:00Z` });
    expect(rental.status).toBe(409);
    // expire it
    const { eq } = await import("drizzle-orm");
    await t.db.update(t.schema.trailerPeriods).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(t.schema.trailerPeriods.kind, "hold"));
    expect(await open()).toBe(true);
    const { expireHolds } = await import("../server/lib/booking.ts");
    await expireHolds();
    const reqs = await admin.get("/booking-requests?status=expired");
    expect(reqs.body.items.some((x: { email: string }) => x.email === "hold@acme.example")).toBe(true);
  });

  it("when the model is full the request silently becomes a callback (no 409, no hold)", async () => {
    const range = nextRange();
    expect((await book({ ...range, email: "first@acme.example" })).body.outcome).toBe("held");
    const second = await book({ ...range, email: "second@acme.example" });
    expect(second.status).toBe(201);
    expect(second.body.outcome).toBe("callback");
    const rows = await t.db.select().from(t.schema.bookingRequests);
    const cb = rows.find((x) => x.email === "second@acme.example")!;
    expect(cb).toMatchObject({ type: "callback", trailerId: null, status: "new" });
    const log = (await emails()).filter((e) => e.to.includes("info@arctic-cargo.com")).pop()!;
    expect(log.subject).toMatch(/à rappeler/);
    const custMail = (await emails()).filter((e) => e.to === "second@acme.example").pop()!;
    expect(custMail.body).not.toMatch(/indisponible|aucune remorque/i);
  });

  it("decline frees the trailer, accept converts the hold into the customer + prefill", async () => {
    const r1 = nextRange();
    await book({ ...r1, email: "decl@acme.example" });
    const list = await admin.get("/booking-requests?status=new");
    const decl = list.body.items.find((x: { email: string }) => x.email === "decl@acme.example");
    expect(decl.trailerUnitNumber).toBe("SECRET-001");
    const free = async (r: { startDate: string; endDate: string }) => (await anon.get(`/public/availability?start=${r.startDate}&end=${r.endDate}`)).body.models.find((m: { modelId: string }) => m.modelId === modelA).available;
    expect(await free(r1)).toBe(false);
    expect((await admin.post(`/booking-requests/${decl.id}/decline`, { message: "Désolé" })).status).toBe(200);
    expect(await free(r1)).toBe(true);
    expect((await emails()).some((e) => e.to === "decl@acme.example" && /Désolé/.test(e.body))).toBe(true);

    const r2 = nextRange();
    await book({ ...r2, email: "acc@acme.example" });
    const acc = (await admin.get("/booking-requests?status=new")).body.items.find((x: { email: string }) => x.email === "acc@acme.example");
    const ext = await admin.post(`/booking-requests/${acc.id}/extend`);
    expect(ext.status).toBe(200);
    expect(new Date(ext.body.request.holdExpiresAt).getTime()).toBeGreaterThan(Date.now() + 40 * 3600_000);
    const res = await admin.post(`/booking-requests/${acc.id}/accept`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ trailerId: trailer1, modelId: modelA });
    expect(res.body.customerId).toBeTruthy();
    expect(await free(r2)).toBe(true); // hold released, staff creates the rental
    const det = await admin.get(`/booking-requests/${acc.id}`);
    expect(det.body).toMatchObject({ status: "accepted", matchedCustomerId: res.body.customerId, hold: null });
    expect((await admin.post(`/booking-requests/${acc.id}/accept`)).status).toBe(409);
    // rental creation + link
    const rental = await admin.post("/rentals", { customerId: res.body.customerId, trailerId: trailer1, startAt: `${r2.startDate}T15:00:00Z`, endAt: `${r2.endDate}T15:00:00Z` });
    expect(rental.status).toBe(201);
    expect((await admin.patch(`/booking-requests/${acc.id}`, { rentalId: rental.body.id })).body.request.rentalId).toBe(rental.body.id);
  });

  it("honeypot: pretends success but stores nothing", async () => {
    const n = (await t.db.select().from(t.schema.bookingRequests)).length;
    const r = await book({ ...nextRange(), website: "http://spam.example" });
    expect(r.status).toBe(201);
    expect((await t.db.select().from(t.schema.bookingRequests)).length).toBe(n);
  });

  it("validates input and rejects a wrong file type", async () => {
    expect((await book({ email: "nope" })).status).toBe(400);
    expect((await book({ consent: undefined })).status).toBe(400);
    expect((await book({ startDate: "2001-01-01", endDate: "2001-01-02" })).status).toBe(400);
    const exe = new File([Buffer.from("MZ\x90\x00 not a pdf")], "evil.pdf", { type: "application/pdf" });
    const r = await book({ ...nextRange(), insuranceFile: exe });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("file_type");
    const gif = new File([Buffer.from("GIF89a....................")], "x.gif", { type: "image/gif" });
    expect((await book({ ...nextRange(), insuranceFile: gif })).body.code).toBe("file_type");
  });

  it("rate-limits POSTs per IP (5 / hour)", async () => {
    for (let i = 0; i < 5; i++) expect((await book({ ...nextRange(), website: "x" })).status).toBe(201);
    const r = await book({ ...nextRange() });
    expect(r.status).toBe(429);
    expect(r.body.code).toBe("rate_limited");
  });
});

describe("internal endpoints permissions", () => {
  it("requires auth and the booking_requests permission", async () => {
    expect((await anon.get("/booking-requests")).status).toBe(401);
    await t.makeUser("Mécanicien", "meca@test.local");
    const meca = await t.loggedIn("meca@test.local");
    const r = await meca.get("/booking-requests");
    expect(r.status).toBe(403);
    expect(r.body.permission).toBe("booking_requests.view");
    await t.makeUser("Répartiteur", "disp@test.local");
    const disp = await t.loggedIn("disp@test.local");
    expect((await disp.get("/booking-requests")).status).toBe(200);
    expect((await disp.get("/booking-requests/new-count")).body).toHaveProperty("count");
    await t.makeUser("Lecture seule", "ro@test.local");
    expect((await (await t.loggedIn("ro@test.local")).get("/booking-requests")).status).toBe(403);
  });

  it("the insurance file is served to staff only", async () => {
    const withFile = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.insuranceFileId)!;
    expect((await anon.get(`/files/${withFile.insuranceFileId}`)).status).toBe(401);
    expect((await admin.get(`/files/${withFile.insuranceFileId}`)).status).toBe(200);
  });

  it("calendar periods expose holds with the request summary", async () => {
    const r = nextRange();
    await book({ ...r, email: "cal@acme.example" });
    const p = await admin.get(`/periods?start=${r.startDate}T00:00:00Z&end=${r.endDate}T23:59:59Z`);
    const hold = p.body.find((x: { kind: string }) => x.kind === "hold");
    expect(hold.bookingRequest.company).toBe("Acme Inc.");
    expect(hold.expiresAt).toBeTruthy();
  });
  it("delete: removes request + hold, nulls quote link, refuses accepted+rental, blocks model delete", async () => {
    const r = nextRange();
    await book({ ...r, email: "del@acme.example" });
    const row = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.email === "del@acme.example")!;
    const [q] = await t.db.insert(t.schema.quotes).values({ number: "S-TEST-DEL", accessToken: "tok", source: "internal", bookingRequestId: row.id, inputs: {} } as never).returning();
    // model is referenced by a request -> clear 409 instead of a 500
    const m = await admin.del(`/trailer-models/${modelA}`);
    expect(m.status).toBe(409);
    expect(m.body.code ?? m.body.error).toBeTruthy();
    expect((await admin.del(`/booking-requests/${row.id}`)).status).toBe(200);
    expect((await t.db.select().from(t.schema.bookingRequests)).some((x) => x.id === row.id)).toBe(false);
    expect((await t.db.select().from(t.schema.trailerPeriods)).some((x) => x.bookingRequestId === row.id)).toBe(false);
    const [q2] = await t.db.select().from(t.schema.quotes).where((await import("drizzle-orm")).eq(t.schema.quotes.id, q.id));
    expect(q2.bookingRequestId).toBeNull();
    expect((await admin.del(`/booking-requests/${row.id}`)).status).toBe(404);
    // accepted + linked rental is kept
    await t.db.insert(t.schema.bookingRequests).values({ modelId: modelA, startDate: r.startDate, endDate: r.endDate, status: "accepted", rentalId: crypto.randomUUID() });
    const kept = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.rentalId)!;
    expect((await admin.del(`/booking-requests/${kept.id}`)).status).toBe(409);
  });
});
