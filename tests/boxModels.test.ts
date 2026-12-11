import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";
import { asUnitKind, unitWord, withUnitWording } from "../shared/unitKind.ts";
import { computeQuote, pricingModelId } from "../server/lib/quotes.ts";
import { contractSnapshotData } from "../server/lib/rentalDocs.ts";

type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client;
let trailerModel: string, boxModel: string, boxUnit: string, trailerUnit: string, customerId: string;
const start = new Date("2034-03-06T15:00:00Z");
const end = (d: number) => new Date(start.getTime() + d * 86_400_000);

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  await publishBigZone(admin);
  const [tm] = await t.db.insert(t.schema.trailerModels).values({ name: "Remorque 7' x 10' (test)", lengthFt: 10, widthFt: 7 }).returning();
  const [bm] = await t.db.insert(t.schema.trailerModels).values({ name: "Boîte 7' x 10' (test)", lengthFt: 10, widthFt: 7, kind: "box" }).returning();
  trailerModel = tm.id; boxModel = bm.id;
  boxUnit = (await t.db.insert(t.schema.trailers).values({ unitNumber: "BX-1", modelId: bm.id }).returning())[0].id;
  trailerUnit = (await t.db.insert(t.schema.trailers).values({ unitNumber: "TR-1", modelId: tm.id }).returning())[0].id;
  customerId = (await admin.post("/customers", { company: "Client Boîte", contactName: "Bob", phone: "514-555-1111", email: "box@example.com" })).body.id;
});
afterAll(async () => { /* in-memory */ });

describe("unit wording", () => {
  it("says boîte / box for boxes and leaves trailers alone", () => {
    expect(asUnitKind("box")).toBe("box");
    expect(asUnitKind(null)).toBe("trailer");
    expect(unitWord("box", "fr")).toBe("boîte");
    expect(unitWord("box", "en", { plural: true })).toBe("boxes");
    expect(withUnitWording("La remorque et les remorques. Remorque 1", "box", "fr")).toBe("La boîte et les boîtes. Boîte 1");
    expect(withUnitWording("The trailer. Trailers", "box", "en")).toBe("The box. Boxes");
    expect(withUnitWording("La remorque", "trailer", "fr")).toBe("La remorque");
  });
});

describe("box models share the trailer pricing", () => {
  it("resolves the trailer model of the same format", async () => {
    expect(await pricingModelId(boxModel)).toBe(trailerModel);
    expect(await pricingModelId(trailerModel)).toBe(trailerModel);
  });
  it("box price = trailer price, including a per-model override of the trailer", async () => {
    const req = (modelId: string) => ({ modelId, startAt: start, endAt: end(3), postalCode: null as string | null });
    const a = await computeQuote(req(trailerModel));
    const b = await computeQuote(req(boxModel));
    expect(a.outcome).toBe("priced");
    expect(b.outcome === "priced" && b.breakdown.total).toBe(a.outcome === "priced" ? a.breakdown.total : -1);
    // an override set on the trailer model (versioned pricing) applies to the box as well
    const { publishedRow } = await import("../server/lib/pricingVersions.ts");
    const row = await publishedRow();
    await t.db.update(t.schema.pricingVersions).set({ data: { ...row.data, modelOverrides: { [trailerModel]: { weeklyMin: 1234 } } } }).where(eq(t.schema.pricingVersions.id, row.id));
    const a2 = await computeQuote(req(trailerModel));
    const b2 = await computeQuote(req(boxModel));
    if (a2.outcome !== "priced" || b2.outcome !== "priced" || a.outcome !== "priced") throw new Error("not priced");
    expect(a2.breakdown.total).toBeGreaterThan(a.breakdown.total);
    expect(b2.breakdown.total).toBe(a2.breakdown.total);
    expect(b2.breakdown.lines.find((l) => l.kind === "base")?.unitAmount).toBe(a2.breakdown.lines.find((l) => l.kind === "base")?.unitAmount);
  });
});

describe("box documents", () => {
  async function snapshot(trailerId: string, _lang: "fr", day: string) {
    const r = await admin.post("/rentals", { customerId, trailerId, startAt: `${day}T10:00:00Z`, endAt: `${day.slice(0, 8)}${String(+day.slice(8) + 4).padStart(2, "0")}T10:00:00Z`, deliveryAddress: "1 rue Test, Laval" });
    expect(r.status).toBe(201);
    return contractSnapshotData(r.body.id);
  }
  it("contract says boîte for a box and remorque for a trailer", async () => {
    const box = await snapshot(boxUnit, "fr", "2034-05-02");
    expect(box.sections[1].title).toBe("Boîte et période");
    expect(box.sections[1].rows[0].k).toBe("Boîte");
    expect(box.blocks.some((b) => /\bremorque/i.test(b.text))).toBe(false);
    expect(box.blocks.some((b) => /boîte/i.test(b.text))).toBe(true);
    const tr = await snapshot(trailerUnit, "fr", "2034-06-02");
    expect(tr.sections[1].title).toBe("Remorque et période");
    expect(tr.blocks.some((b) => /\bremorque/i.test(b.text))).toBe(true);
  });
});

describe("public models and the migration seed", () => {
  it("exposes the kind and never a temperature range", async () => {
    const r = await new t.Client().call("GET", "/public/models");
    expect(r.status).toBe(200);
    const models = r.body as Record<string, unknown>[];
    expect(models.every((m) => !("tempMinC" in m) && !("tempMaxC" in m))).toBe(true);
    const seeded = await t.db.select().from(t.schema.trailerModels).where(eq(t.schema.trailerModels.kind, "box"));
    expect(seeded.map((m) => m.name)).toEqual(expect.arrayContaining(["Boîte 7' x 10'", "Boîte 7' x 20'"]));
    const b20 = seeded.find((m) => m.name === "Boîte 7' x 20'")!;
    expect(b20.publicMode).toBe("request_only");
  });
  it("migration 0021 removed the degree ranges from the model descriptions", async () => {
    const all = await t.db.select().from(t.schema.trailerModels);
    expect(all.every((m) => !/°\s*C/.test(m.description))).toBe(true);
    const d = all.find((m) => m.name === "Remorque 7' x 20'")?.description ?? "";
    expect(d).toContain("Modes congelé, réfrigéré et chauffage");
  });
});
