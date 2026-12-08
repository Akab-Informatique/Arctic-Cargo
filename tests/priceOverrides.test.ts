import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { ADMIN, boot } from "./helpers.ts";
import { DEFAULT_RULES as DEFAULT_RULES_FEE, applyOverrides, computePrice, emptyBreakdown } from "../server/lib/pricing.ts";
const DEFAULT_RULES = { ...DEFAULT_RULES_FEE, cardFeePct: 0 }; // old prices; markup tested in cardFee.test.ts

const start = new Date("2031-03-01T10:00:00Z");
const bd = (rules = DEFAULT_RULES) => computePrice({ startAt: start, endAt: new Date(start.getTime() + 7 * 86400_000), rules, deliveryFee: 150, hasInsuranceProof: false });

describe("applyOverrides (pure)", () => {
  it("replaces a line and recomputes taxes, deposit and balance", () => {
    const raw = bd(); // 700 + 60 + 112 + 150 = 1022
    expect(raw.subtotal).toBe(1022);
    const o = applyOverrides(raw, { lines: { delivery: 0, base: 600 }, reason: "Ami" });
    expect(o.subtotal).toBe(600 + 60 + 112);
    expect(o.tps).toBe(38.6);
    const base = o.lines.find((l) => l.kind === "base")!;
    expect(base).toMatchObject({ overridden: true, computedAmount: 700, amount: 600 });
    expect(o.computedTotal).toBe(raw.total);
    expect(o.deposit).toBeCloseTo(o.total * 0.25, 1);
    expect(o.balance).toBeCloseTo(o.total - o.deposit, 2);
  });

  it("subtotal override adds an adjustment line taxed like the rest; no taxes when disabled", () => {
    const o = applyOverrides(bd(), { subtotalOverride: 1000 });
    expect(o.subtotal).toBe(1000);
    expect(o.lines.find((l) => l.kind === "manual")!.amount).toBe(-22);
    expect(o.tps).toBe(50);
    const nt = applyOverrides(bd({ ...DEFAULT_RULES, taxesEnabled: false }), { subtotalOverride: 1000 });
    expect(nt.total).toBe(1000);
    expect(nt.tps).toBe(0);
  });

  it("free adjustment line, reset, and empty breakdown", () => {
    const o = applyOverrides(bd(), { adjustment: -100 });
    expect(o.lines.find((l) => l.kind === "adjustment")!.amount).toBe(-100);
    expect(o.subtotal).toBe(922);
    const reset = applyOverrides(o, null);
    expect(reset.total).toBe(bd().total);
    expect(reset.overrides).toBeUndefined();
    const e = applyOverrides(emptyBreakdown(DEFAULT_RULES, start, new Date(start.getTime() + 86400_000)), { lines: { base: 1400 } });
    expect(e.manual).toBe(true);
    expect(e.subtotal).toBe(1400);
    expect(e.tps).toBe(70);
  });
});

describe("rental price overrides (api)", () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>, reader: typeof admin;
  let customerId: string, trailerId: string;
  const at = (s: string) => `${s}Z`;
  const create = async (extra: Record<string, unknown> = {}, from = "2033-03-01T10:00:00", to = "2033-03-08T10:00:00") =>
    admin.post("/rentals", { customerId, trailerId, startAt: at(from), endAt: at(to), hasInsuranceProof: true, ...extra });

  beforeAll(async () => {
    t = await boot();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    await t.makeUser("Lecture seule", "ro-ovr@test.local");
    admin = await t.loggedIn(ADMIN.email, ADMIN.password);
    reader = await t.loggedIn("ro-ovr@test.local");
    customerId = (await admin.post("/customers", { company: "Client Ovr", email: "ovr@example.com" })).body.id;
    trailerId = (await admin.post("/trailers", { unitNumber: "OVR-1" })).body.id;
  });
  afterAll(async () => {
    const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
    setStripeClientForTests(null);
    await t.closeDb();
  });

  it("override a line: totals, taxes, deposit and balance follow; reset restores", async () => {
    const plain = await create({}, "2033-04-01T10:00:00", "2033-04-08T10:00:00");
    expect(plain.status).toBe(201);
    expect(plain.body.pricing.subtotal).toBe(760);
    const r = await admin.patch(`/rentals/${plain.body.id}`, { priceOverrides: { lines: { cleaning: 0, base: 500 }, reason: "Entente" } });
    expect(r.status).toBe(200);
    const p = r.body.pricing;
    expect(p.subtotal).toBe(500);
    expect(p.tps).toBe(25);
    expect(p.total).toBe(p.subtotal + p.tps + p.tvq);
    expect(p.deposit).toBeCloseTo(p.total * 0.25, 1);
    expect(r.body.total).toBe(p.total);
    expect(r.body.priceOverrides).toEqual({ lines: { cleaning: 0, base: 500 }, reason: "Entente" });
    expect(r.body.depositAmount).toBeCloseTo(p.total * 0.25, 1);
    expect(p.lines.find((l: { kind: string }) => l.kind === "base")).toMatchObject({ overridden: true, computedAmount: 700 });
    const back = await admin.patch(`/rentals/${plain.body.id}`, { priceOverrides: null });
    expect(back.body.pricing.subtotal).toBe(760);
    expect(back.body.priceOverrides).toBeNull();
    expect(back.body.pricing.overrides).toBeUndefined();
  });

  it("total override (adjustment line) and free adjustment", async () => {
    const c = await create({ priceOverrides: { subtotalOverride: 1000, adjustment: -50, reason: "Forfait" } }, "2033-05-01T10:00:00", "2033-05-08T10:00:00");
    expect(c.status).toBe(201);
    expect(c.body.pricing.subtotal).toBe(1000);
    const kinds = c.body.pricing.lines.map((l: { kind: string }) => l.kind);
    expect(kinds).toContain("adjustment");
    expect(kinds).toContain("manual");
  });

  it("keeps overrides when dates change and warns that computed values moved", async () => {
    const c = await create({ priceOverrides: { lines: { base: 650 } } }, "2033-06-01T10:00:00", "2033-06-08T10:00:00");
    const r = await admin.patch(`/rentals/${c.body.id}`, { endAt: at("2033-06-11T10:00:00") });
    expect(r.status).toBe(200);
    const p = r.body.pricing;
    expect(p.lines.find((l: { kind: string }) => l.kind === "base").amount).toBe(650);
    expect(p.lines.find((l: { kind: string }) => l.kind === "extra_days").amount).toBe(300);
    expect(p.overrideWarning ?? []).toEqual([]); // base computed amount (700) did not change
    const m = await admin.patch(`/rentals/${c.body.id}`, { endAt: at("2033-06-25T10:00:00") });
    expect(m.body.pricing.lines.find((l: { kind: string }) => l.kind === "base")).toMatchObject({ amount: 650, overridden: true });
    const w = await admin.patch(`/rentals/${c.body.id}`, { priceOverrides: { lines: { extra_days: 250 } }, endAt: at("2033-06-12T10:00:00") });
    expect(w.status).toBe(200);
    const w2 = await admin.patch(`/rentals/${c.body.id}`, { endAt: at("2033-06-14T10:00:00") });
    expect(w2.body.pricing.overrideWarning).toContain("extra_days");
  });

  it("needs rentals.edit", async () => {
    const c = await create({}, "2033-07-01T10:00:00", "2033-07-08T10:00:00");
    expect((await reader.patch(`/rentals/${c.body.id}`, { priceOverrides: { lines: { base: 1 } } })).status).toBe(403);
    expect((await reader.post("/rentals", { customerId, trailerId, startAt: at("2033-08-01T10:00:00"), endAt: at("2033-08-02T10:00:00"), priceOverrides: { lines: { base: 1 } } })).status).toBe(403);
  });

  it("audits every override change with before/after", async () => {
    const c = await create({}, "2033-09-01T10:00:00", "2033-09-08T10:00:00");
    await admin.patch(`/rentals/${c.body.id}`, { priceOverrides: { lines: { base: 400 }, reason: "x" } });
    await admin.patch(`/rentals/${c.body.id}`, { priceOverrides: { lines: { base: 300 } } });
    const rows = (await t.db.select().from(t.schema.auditLog)).filter((a) => a.action === "price_override" && a.entityId === c.body.id);
    expect(rows.length).toBe(2);
    const d = rows[1].detail as { before: { overrides: { lines: { base: number } }; total: number }; after: { overrides: { lines: { base: number } }; total: number } };
    expect(d.before.overrides.lines.base).toBe(400);
    expect(d.after.overrides.lines.base).toBe(300);
    expect(d.after.total).toBeLessThan(d.before.total);
  });

  it("quote preview applies overrides and a manual breakdown exists when requested", async () => {
    const q = await admin.post("/pricing/quote", { trailerId, startAt: at("2033-10-01T10:00:00"), endAt: at("2033-10-08T10:00:00"), hasInsuranceProof: true, priceOverrides: { lines: { base: 100 } } });
    expect(q.body.outcome).toBe("priced");
    expect(q.body.subtotal).toBe(160);
    expect(q.body.computedSubtotal).toBe(760);
  });

  it("Stripe deposit/balance links use the overridden total", async () => {
    const SK = "sk_test_ovr123DEF456";
    const stripe = new Stripe(SK);
    const createSession = vi.fn(async (p: Stripe.Checkout.SessionCreateParams) => ({ id: "cs_test_ovr", url: "https://checkout.stripe.test/c/1", expires_at: p.expires_at }));
    (stripe.checkout.sessions as unknown as Record<string, unknown>).create = createSession;
    (stripe.balance as unknown as Record<string, unknown>).retrieve = vi.fn(async () => ({ object: "balance" }));
    const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
    setStripeClientForTests(stripe);
    process.env.APP_URL = "https://app.test";
    await admin.put("/integrations/stripe", { enabled: true, secrets: { secretKey: SK, webhookSecret: "whsec_ovr" } });
    const future = new Date(Date.now() + 30 * 86400_000), end = new Date(future.getTime() + 7 * 86400_000);
    const c = await admin.post("/rentals", { customerId, trailerId, startAt: future.toISOString(), endAt: end.toISOString(), hasInsuranceProof: true, priceOverrides: { lines: { base: 1000, cleaning: 0 } } });
    expect(c.status).toBe(201);
    const total = c.body.pricing.total as number;
    expect(c.body.pricing.subtotal).toBe(1000);
    const [row] = await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, c.body.id));
    expect(Number((row.pricing as { total: number }).total)).toBe(total);
    const r = await admin.post(`/stripe/rentals/${c.body.id}/links`, { kind: "deposit" });
    expect(r.status).toBe(201);
    const params = createSession.mock.calls.at(-1)![0] as Stripe.Checkout.SessionCreateParams;
    expect(params.line_items![0].price_data!.unit_amount).toBe(Math.round(total * 25));
  });
});
