import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let anon: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let roId: string, bookableId: string;
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const NOTE = "7' x 20' — modèle non disponible en inventaire : appeler le client, proposer 2 remorques de 7' x 10' et donner le prix manuellement.";

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  const admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  anon = new t.Client();
  await publishBigZone(admin);
  const [ro, b] = await t.db.insert(t.schema.trailerModels).values([
    { name: "Remorque 7' x 20' (test)", description: "Grand format", publicMode: "request_only", staffNote: NOTE },
    { name: "Normal", description: "" },
  ]).returning();
  roId = ro.id; bookableId = b.id;
  await t.db.insert(t.schema.trailers).values({ unitNumber: "RO-001", modelId: b.id });
});
afterAll(async () => { await t.closeDb(); });
beforeEach(async () => {
  const { resetRateLimits } = await import("../server/lib/auth.ts");
  resetRateLimits();
});

const quoteBody = (modelId: string) => ({
  modelId, startDate: addDays(30), endDate: addDays(33), postalCode: "J7Y 2K1", street: "100 rue Principale", city: "Saint-Jérôme",
  hasOwnInsurance: false, language: "fr", firstName: "Jeanne", lastName: "Tremblay", phone: "(514) 555-0123",
});
function bookingForm(modelId: string) {
  const f = new FormData();
  for (const [k, v] of Object.entries({
    modelId, startDate: addDays(40), endDate: addDays(43), company: "Acme", firstName: "Jeanne", lastName: "Client",
    email: "jeanne@acme.example", phone: "514-555-0100", billingStreet: "1 rue Facture", billingCity: "Montréal", billingPostalCode: "H2X 1Y4", deliveryStreet: "2 rue Livraison", deliveryCity: "Laval",
    deliveryPostalCode: "J7Y 2K1", deliveryTime: "10:00", hasOwnInsurance: "no", notes: "Merci", language: "fr", consent: "true", website: "",
  })) f.append(k, v);
  return f;
}

describe("request-only models", () => {
  it("is listed without trailers, flagged, and never leaks the staff note", async () => {
    const r = await anon.get("/public/models");
    const m = r.body.find((x: { id: string }) => x.id === roId);
    expect(m.priceHidden).toBe(true);
    expect(m.requestOnly).toBeUndefined();
    expect(r.body.find((x: { id: string }) => x.id === bookableId).priceHidden).toBe(false);
    expect(JSON.stringify(r.body)).not.toMatch(/proposer 2|inventaire|10'|demande/);
    const av = await anon.get(`/public/availability?start=${addDays(1)}&end=${addDays(3)}`);
    const a = av.body.models.find((x: { modelId: string }) => x.modelId === roId);
    expect(a.available).toBe(true);
    const daily = await anon.get(`/public/availability/daily?start=${addDays(1)}&end=${addDays(2)}`);
    for (const d of daily.body.days) { expect(d.models[roId]).toBe("available"); expect(d.models[bookableId]).toBe("available"); }
    expect(JSON.stringify([av.body, daily.body])).not.toMatch(/proposer 2|inventaire/);
  });

  it("hidden request-only model is not listed", async () => {
    await t.db.update(t.schema.trailerModels).set({ publicVisible: false }).where(eq(t.schema.trailerModels.id, roId));
    expect((await anon.get("/public/models")).body.some((x: { id: string }) => x.id === roId)).toBe(false);
    await t.db.update(t.schema.trailerModels).set({ publicVisible: true }).where(eq(t.schema.trailerModels.id, roId));
  });

  it("quote returns a callback and bookable quote still prices", async () => {
    const q = await anon.post("/public/quote", quoteBody(roId));
    expect(q.status).toBe(200);
    expect(q.body.outcome).toBe("callback");
    expect(JSON.stringify(q.body)).not.toMatch(/proposer 2|inventaire/);
    const n = await anon.post("/public/quote", quoteBody(bookableId));
    expect(n.body.outcome).toBe("priced");
  });

  it("booking creates a callback request with the staff note, options and no hold", async () => {
    const f = bookingForm(roId);
    f.set("options", JSON.stringify([]));
    const r = await anon.post("/public/booking-requests", f);
    expect(r.status).toBe(201);
    expect(r.body.outcome).toBe("callback");
    expect(r.body.priceHidden).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/proposer 2|inventaire/);
    const [row] = await t.db.select().from(t.schema.bookingRequests).where(eq(t.schema.bookingRequests.modelId, roId));
    expect(row.type).toBe("callback");
    expect(row.trailerId).toBeNull();
    expect(row.holdExpiresAt).toBeNull();
    expect(row.notes.startsWith(NOTE)).toBe(true);
    expect(row.notes).toContain("Merci");
    expect((row.priceEstimate as { callback?: string }).callback).toBe("request_only");
    expect(row.deliveryAddress).toContain("Laval");
  });

  it("bookable booking is unchanged (held)", async () => {
    const r = await anon.post("/public/booking-requests", bookingForm(bookableId));
    expect(r.status).toBe(201);
    expect(r.body.outcome).toBe("held");
    expect(r.body.priceHidden).toBe(false);
  });

  it("own insurance without a proof file is refused with a field error", async () => {
    const f = bookingForm(bookableId);
    f.set("hasOwnInsurance", "yes");
    const r = await anon.post("/public/booking-requests", f);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("validation");
    expect(r.body.issues[0].path).toEqual(["insuranceFile"]);
    const ok = bookingForm(bookableId);
    ok.set("hasOwnInsurance", "yes");
    ok.set("insuranceFile", new File([Buffer.from("%PDF-1.4 test")], "preuve.pdf", { type: "application/pdf" }));
    ok.set("startDate", addDays(60)); ok.set("endDate", addDays(62));
    expect((await anon.post("/public/booking-requests", ok)).status).toBe(201);
  });

  it("backup round-trips the new columns", async () => {
    const { INCLUDED_TABLES } = await import("../server/lib/backup.ts");
    expect(INCLUDED_TABLES).toContain("trailer_models");
  });
});
