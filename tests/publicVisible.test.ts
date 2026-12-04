import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let anon: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let shown: string, hidden: string;
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  anon = new t.Client();
  await publishBigZone(admin);
  // The migration seeds a request-only 7' x 20' model; this file only deals with its own models.
  await t.db.delete(t.schema.trailerModels);
  const [a, b] = await t.db.insert(t.schema.trailerModels).values([
    { name: "Visible", description: "" },
    { name: "Caché", description: "", publicVisible: false },
  ]).returning();
  shown = a.id; hidden = b.id;
  await t.db.insert(t.schema.trailers).values([
    { unitNumber: "PV-001", modelId: a.id }, { unitNumber: "PV-002", modelId: b.id },
  ]);
});
afterAll(async () => { await t.closeDb(); });
beforeEach(async () => {
  const { resetRateLimits } = await import("../server/lib/auth.ts");
  resetRateLimits();
});

describe("model public_visible flag", () => {
  it("defaults to true and hidden model is absent from public models and availability", async () => {
    const [row] = await t.db.insert(t.schema.trailerModels).values({ name: "Défaut" }).returning();
    expect(row.publicVisible).toBe(true);
    await t.db.delete(t.schema.trailerModels).where((await import("drizzle-orm")).eq(t.schema.trailerModels.id, row.id));

    const models = await anon.get("/public/models");
    expect(models.body.map((m: { name: string }) => m.name)).toEqual(["Visible"]);
    const av = await anon.get(`/public/availability?start=${addDays(1)}&end=${addDays(3)}`);
    expect(av.body.models.map((m: { modelId: string }) => m.modelId)).toEqual([shown]);
    const daily = await anon.get(`/public/availability/daily?start=${addDays(1)}&end=${addDays(3)}`);
    for (const d of daily.body.days) expect(Object.keys(d.models)).toEqual([shown]);
  });

  it("quote and booking for a hidden model are refused like an unknown model", async () => {
    const quote = await anon.post("/public/quote", {
      modelId: hidden, startDate: addDays(30), endDate: addDays(33), postalCode: "J7Y 2K1", street: "100 rue Principale", city: "Saint-Jérôme",
      hasOwnInsurance: false, language: "fr", firstName: "Jeanne", lastName: "Tremblay", phone: "(514) 555-0123",
    });
    expect(quote.status).toBe(400);
    expect(quote.body.code).toBe("unknown_model");

    const f = new FormData();
    for (const [k, v] of Object.entries({
      modelId: hidden, startDate: addDays(40), endDate: addDays(43), company: "Acme", firstName: "Jeanne", lastName: "Client",
      email: "jeanne@acme.example", phone: "514-555-0100", billingStreet: "1 rue Facture", billingCity: "Montréal", billingPostalCode: "H2X 1Y4", deliveryStreet: "2 rue Livraison", deliveryCity: "Laval",
      deliveryPostalCode: "J7Y 2K1", deliveryTime: "10:00", hasOwnInsurance: "no", notes: "", language: "fr", consent: "true", website: "",
    })) f.append(k, v);
    const book = await anon.post("/public/booking-requests", f);
    expect(book.status).toBe(400);
    expect(book.body.code).toBe("unknown_model");
  });

  it("staff still list the hidden model and can toggle the flag", async () => {
    const list = await admin.get("/trailer-models");
    const m = list.body.find((x: { id: string }) => x.id === hidden);
    expect(m.publicVisible).toBe(false);
    const up = await admin.patch(`/trailer-models/${hidden}`, { publicVisible: true });
    expect(up.status).toBe(200);
    expect(up.body.publicVisible).toBe(true);
    expect((await anon.get("/public/models")).body).toHaveLength(2);
    await admin.patch(`/trailer-models/${hidden}`, { publicVisible: false });
    expect((await anon.get("/public/models")).body).toHaveLength(1);
  });
});
