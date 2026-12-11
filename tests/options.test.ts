import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";
import { DEFAULT_RULES as DEFAULT_RULES_FEE, computePrice, type ResolvedOption } from "../server/lib/pricing.ts";
import { DEFAULT_PRICING_CONFIG } from "../shared/pricingConfig.ts";
import { resolveOptions } from "../server/lib/quotes.ts";
const DEFAULT_RULES = { ...DEFAULT_RULES_FEE, cardFeePct: 0 }; // old prices; markup tested in cardFee.test.ts

const start = new Date("2030-03-04T15:00:00Z");
const end = (days: number) => new Date(start.getTime() + days * 86_400_000);
const opt = (over: Partial<ResolvedOption> = {}): ResolvedOption => ({
  id: "o", name: { fr: "Opt", en: "Opt" }, unitPrice: 150, billing: "flat", quantity: 1, taxable: true, ...over,
});
const price = (days: number, options: ResolvedOption[], extra: Partial<Parameters<typeof computePrice>[0]> = {}) =>
  computePrice({ startAt: start, endAt: end(days), rules: DEFAULT_RULES, options, ...extra });

describe("pricing engine with options (pure)", () => {
  it("per-rental option x quantity is a separate line, taxed, deposit on new total", () => {
    const none = price(3, []);
    const p = price(3, [opt({ quantity: 2 })]);
    const line = p.lines.find((l) => l.kind === "option")!;
    expect(line).toMatchObject({ quantity: 2, unitAmount: 150, amount: 300, optionId: "o" });
    expect(p.optionsTotal).toBe(300);
    expect(p.subtotal).toBeCloseTo(none.subtotal + 300, 2);
    expect(p.tps).toBeCloseTo((none.subtotal + 300) * 0.05, 2);
    expect(p.total).toBeCloseTo(p.subtotal + p.tps + p.tvq, 2);
    expect(p.deposit).toBeCloseTo(p.total * 0.25, 2);
    expect(p.balance).toBeCloseTo(p.total - p.deposit, 2);
  });
  it("per-day option multiplies by billable days and quantity", () => {
    const p = price(4, [opt({ billing: "per_day", unitPrice: 10, quantity: 2 })]);
    expect(p.lines.find((l) => l.kind === "option")!.amount).toBe(80);
  });
  it("insurance applies to the rental only: not to options, delivery or cleaning", () => {
    const base = price(3, [], { deliveryFee: 200 });
    const withOpt = price(3, [opt({ unitPrice: 1000 })], { deliveryFee: 200 });
    const ins = (p: ReturnType<typeof price>) => p.lines.find((l) => l.kind === "insurance")!.amount;
    expect(ins(withOpt)).toBe(ins(base));
    expect(ins(base)).toBeCloseTo(base.rentalBase * 0.16, 2);
    expect(withOpt.total).toBeGreaterThan(base.total);
  });
  it("non-taxable option is not taxed", () => {
    const t = price(3, [opt({ taxable: true })]);
    const n = price(3, [opt({ taxable: false })]);
    expect(n.tps).toBeLessThan(t.tps);
    expect(n.total).toBeCloseTo(n.subtotal + n.tps + n.tvq, 2);
  });
});

describe("resolveOptions", () => {
  const base = DEFAULT_PRICING_CONFIG.options!;
  const cfg = { ...DEFAULT_PRICING_CONFIG, options: [...base, { ...base[0], id: "off", active: false }] };
  it("uses catalog prices, rejects unknown, inactive and over-max", () => {
    expect(resolveOptions(cfg, [{ id: "extra-cable", quantity: 2 }])[0]).toMatchObject({ unitPrice: 100, quantity: 2 });
    expect(() => resolveOptions(cfg, [{ id: "nope", quantity: 1 }])).toThrow();
    expect(() => resolveOptions(cfg, [{ id: "off", quantity: 1 }])).toThrow();
    expect(() => resolveOptions(cfg, [{ id: "extra-stair", quantity: 3 }])).toThrow();
    expect(resolveOptions(cfg, [{ id: "extra-stair", quantity: 0 }])).toEqual([]);
  });
});

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let anon: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let model: string, trailer: string;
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
  const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Opt Model" }).returning();
  model = m.id;
  const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "OPT-1", modelId: m.id }).returning();
  trailer = tr.id;
});
afterAll(async () => { await t.closeDb(); });
beforeEach(async () => {
  const { resetRateLimits } = await import("../server/lib/auth.ts");
  resetRateLimits();
});

const quoteBody = (options?: unknown) => ({
  firstName: "A", lastName: "B", phone: "514-555-1234", modelId: model, startDate: addDays(30), endDate: addDays(33),
  postalCode: "J7Y 2K1", street: "1 rue X", city: "Laval", province: "QC", country: "Canada", options,
});

describe("options through the API", () => {
  it("seeded in the published version and public list", async () => {
    const r = await anon.get("/public/options");
    expect(r.status).toBe(200);
    expect(r.body.map((o: { id: string }) => o.id)).toEqual(["extra-cable", "padlock"]);
    expect(r.body[0]).not.toHaveProperty("taxable");
  });
  it("public quote includes option lines; invalid option -> 400", async () => {
    const base = await anon.post("/public/quote", quoteBody());
    const withOpt = await anon.post("/public/quote", quoteBody([{ id: "extra-cable", quantity: 2 }]));
    expect(withOpt.status).toBe(200);
    const lines = withOpt.body.quote.lines.filter((l: { kind: string }) => l.kind === "option");
    expect(lines.map((l: { amount: number }) => l.amount)).toEqual([200]);
    expect(withOpt.body.quote.total).toBeCloseTo(base.body.quote.total + 200 * 1.14975, 1);
    expect((await anon.post("/public/quote", quoteBody([{ id: "ghost", quantity: 1 }]))).status).toBe(400);
    expect((await anon.post("/public/quote", quoteBody([{ id: "padlock", quantity: 2 }]))).status).toBe(400);
    expect((await anon.post("/public/quote", quoteBody([{ id: "extra-stair", quantity: 1 }]))).status).toBe(400);
  });
  it("booking request stores options; accept exposes them; rental prices them and staff can edit", async () => {
    const f = new FormData();
    const fields: Record<string, string> = {
      modelId: model, startDate: addDays(60), endDate: addDays(62), company: "Acme", firstName: "J", lastName: "C", email: "opt@acme.example",
      phone: "514-555-7777", deliveryStreet: "2 rue L", deliveryCity: "Laval", deliveryPostalCode: "J7Y 2K1", deliveryProvince: "QC", deliveryCountry: "Canada",
      deliveryTime: "10:00", hasOwnInsurance: "no", language: "fr", consent: "true", website: "", options: JSON.stringify([{ id: "extra-cable", quantity: 2 }]),
    };
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    const res = await anon.post("/public/booking-requests", f);
    expect(res.status).toBe(201);
    const list = await admin.get("/booking-requests?status=new");
    const req = list.body.items.find((x: { email: string }) => x.email === "opt@acme.example");
    expect(req.options).toEqual([{ id: "extra-cable", quantity: 2 }]);
    const acc = await admin.post(`/booking-requests/${req.id}/accept`);
    expect(acc.body.request.options).toEqual([{ id: "extra-cable", quantity: 2 }]);
    const rental = await admin.post("/rentals", {
      customerId: acc.body.customerId, trailerId: trailer, startAt: `${req.startDate}T15:00:00Z`, endAt: `${req.endDate}T15:00:00Z`, options: acc.body.request.options,
    });
    expect(rental.status).toBe(201);
    expect(rental.body.options).toEqual([{ id: "extra-cable", quantity: 2 }]);
    expect(rental.body.pricing.lines.find((l: { kind: string }) => l.kind === "option").amount).toBe(200);
    const before = rental.body.total;
    const upd = await admin.patch(`/rentals/${rental.body.id}`, { options: [] });
    expect(upd.status).toBe(200);
    expect(upd.body.total).toBeCloseTo(before - 200 * 1.14975, 1);
    expect((await admin.patch(`/rentals/${rental.body.id}`, { options: [{ id: "ghost", quantity: 1 }] })).status).toBe(400);
  });
});
