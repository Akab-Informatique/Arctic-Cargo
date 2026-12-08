import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, boot } from "./helpers.ts";
import { DEFAULT_RULES as DEFAULT_RULES_FEE, computePrice, paymentSummary } from "../server/lib/pricing.ts";
const DEFAULT_RULES = { ...DEFAULT_RULES_FEE, cardFeePct: 0 }; // old prices; markup tested in cardFee.test.ts

const R = DEFAULT_RULES;
const start = new Date("2031-03-01T10:00:00Z");
const quote = (days: number, o: { proof?: boolean; delivery?: number; rules?: Partial<typeof R> } = {}) =>
  computePrice({ startAt: start, endAt: new Date(start.getTime() + days * 86400_000), rules: { ...R, taxesEnabled: false, ...o.rules }, deliveryFee: o.delivery, hasInsuranceProof: o.proof });
const base = (days: number) => quote(days, { proof: true }).rentalBase;

describe("pricing engine", () => {
  it.each([[1, 700], [7, 700], [8, 800], [17, 1700], [18, 1700], [30, 1700], [45, 3200], [60, 3200]])("%i days -> base %i $", (d, v) => {
    expect(base(d)).toBe(v);
  });

  it("adds cleaning, 16 % insurance on the rental base only, and delivery", () => {
    const q = quote(7, { delivery: 150 });
    expect(q.lines.map((l) => l.kind)).toEqual(["base", "cleaning", "insurance", "delivery"]);
    expect(q.lines.find((l) => l.kind === "insurance")!.amount).toBe(112);
    expect(q.subtotal).toBe(700 + 60 + 112 + 150);
  });

  it("waives insurance with a proof", () => {
    const q = quote(7, { proof: true });
    expect(q.insuranceWaived).toBe(true);
    expect(q.lines.some((l) => l.kind === "insurance")).toBe(false);
    expect(q.subtotal).toBe(760);
  });

  it("computes TPS/TVQ, deposit and balance due date", () => {
    const q = computePrice({ startAt: start, endAt: new Date(start.getTime() + 7 * 86400_000), rules: R, hasInsuranceProof: true });
    expect(q.subtotal).toBe(760);
    expect(q.tps).toBe(38);
    expect(q.tvq).toBe(75.81);
    expect(q.total).toBe(873.81);
    expect(q.deposit).toBe(218.45);
    expect(q.balance).toBeCloseTo(655.36, 2);
    expect(q.balanceDueAt).toBe(new Date(start.getTime() - 48 * 3600_000).toISOString());
  });

  it("uses model overrides through rules", () => {
    expect(quote(7, { proof: true, rules: { weeklyMin: 500 } }).rentalBase).toBe(500);
  });
});

describe("payment status", () => {
  const mk = (payments: { kind: string; amount: number }[], now: string) =>
    paymentSummary({ total: 1000, depositPct: 25, startAt: start, balanceHoursBeforeStart: 48, payments, now: new Date(now) });
  it("transitions unpaid, deposit_paid, paid, and overdue", () => {
    const early = "2031-02-01T00:00:00Z";
    expect(mk([], early).paymentStatus).toBe("unpaid");
    expect(mk([{ kind: "deposit", amount: 250 }], early).paymentStatus).toBe("deposit_paid");
    expect(mk([{ kind: "deposit", amount: 250 }, { kind: "balance", amount: 750 }], early).paymentStatus).toBe("paid");
    expect(mk([{ kind: "deposit", amount: 250 }], "2031-02-27T09:59:00Z").paymentStatus).toBe("deposit_paid");
    const late = "2031-02-27T10:00:00Z";
    expect(mk([{ kind: "deposit", amount: 250 }], late).paymentStatus).toBe("overdue");
    expect(mk([{ kind: "deposit", amount: 1000 }, { kind: "refund", amount: 100 }], late).paymentStatus).toBe("overdue");
    expect(mk([{ kind: "deposit", amount: 1000 }], late).paymentStatus).toBe("paid");
    expect(mk([{ kind: "deposit", amount: 250 }], late).balanceDue).toBe(750);
  });
});

describe("api", () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
  let customerId: string, trailerA: string, zoneId: string;
  const at = (s: string) => `${s}Z`;

  beforeAll(async () => {
    t = await boot();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    admin = await t.loggedIn(ADMIN.email, ADMIN.password);
    customerId = (await admin.post("/customers", { company: "Client Test" })).body.id;
    trailerA = (await admin.post("/trailers", { unitNumber: "F-1" })).body.id;
    zoneId = (await admin.post("/delivery-zones", { name: "Zone 1", depot: "Saint-Jérôme", fee: 120, travelMinutes: 45 })).body.id;
  });
  afterAll(async () => { await t.closeDb(); });

  it("quote endpoint returns the breakdown and respects permissions", async () => {
    const q = await admin.post("/pricing/quote", { trailerId: trailerA, startAt: at("2031-05-01T10:00:00"), endAt: at("2031-05-08T10:00:00"), zoneId, hasInsuranceProof: false });
    expect(q.status).toBe(200);
    expect(q.body.rentalBase).toBe(700);
    expect(q.body.lines.map((l: { kind: string }) => l.kind)).toEqual(["base", "cleaning", "insurance", "delivery", "tps", "tvq"]);
    expect(q.body.subtotal).toBe(992);
    expect(q.body.total).toBeCloseTo(992 * 1.14975, 2);
    expect((await new t.Client().post("/pricing/quote", {})).status).toBe(401);
  });

  it("stores snapshot, records payments, and logs the notification without SMTP", async () => {
    await admin.put("/settings", { notify_new_rental_emails: "marie@example.com, raphael@example.com" });
    const r = await admin.post("/rentals", { customerId, trailerId: trailerA, startAt: at("2031-07-01T10:00:00"), endAt: at("2031-07-08T10:00:00"), zoneId });
    expect(r.status).toBe(201);
    expect(r.body.pricing.total).toBeGreaterThan(0);
    expect(r.body.paymentStatus).toBe("unpaid");
    const total = r.body.total;
    const log = await t.db.select().from(t.schema.emailLog);
    expect(log.length).toBe(1);
    expect(log[0].status).toBe("logged");
    expect(log[0].to).toContain("raphael@example.com");

    const dep = await admin.post(`/rentals/${r.body.id}/payments`, { kind: "deposit", amount: Math.round(total * 25) / 100, method: "cash" });
    expect(dep.status).toBe(201);
    expect(dep.body.finance.paymentStatus).toBe("deposit_paid");
    const rest = await admin.post(`/rentals/${r.body.id}/payments`, { kind: "balance", amount: Math.round((total - dep.body.finance.amountPaid) * 100) / 100, method: "transfer" });
    expect(rest.body.finance.paymentStatus).toBe("paid");
    expect(rest.body.finance.balanceDue).toBe(0);
  });

  it("flags a past-due rental as overdue and supports manual override with a reason", async () => {
    const r = await admin.post("/rentals", { customerId, trailerId: trailerA, startAt: at("2020-01-10T10:00:00"), endAt: at("2020-01-12T10:00:00") });
    expect(r.body.paymentStatus).toBe("overdue");
    const noReason = await admin.patch(`/rentals/${r.body.id}`, { totalOverride: 500 });
    expect(noReason.status).toBe(400);
    const ok = await admin.patch(`/rentals/${r.body.id}`, { totalOverride: 500, totalOverrideReason: "Entente" });
    expect(ok.body.total).toBe(500);
  });

  it("accepts null override fields on create and update", async () => {
    const nulls = { zoneId: null, quoteId: null, turnaroundHours: null, priceOverrides: null, totalOverride: null, totalOverrideReason: null, deliveryAt: null, pickupAt: null };
    const r = await admin.post("/rentals", { customerId, trailerId: trailerA, startAt: at("2034-03-01T10:00:00"), endAt: at("2034-03-03T10:00:00"), ...nulls });
    expect(r.status).toBe(201);
    expect(r.body.totalOverride).toBeNull();
    const u = await admin.patch(`/rentals/${r.body.id}`, { ...nulls, notes: "x" });
    expect(u.status).toBe(200);
    const e = await admin.post("/rentals", { customerId, trailerId: trailerA, startAt: at("2034-04-01T10:00:00"), endAt: at("2034-04-03T10:00:00"), totalOverride: null, totalOverrideReason: "" });
    expect(e.status).toBe(201);
    const set = await admin.patch(`/rentals/${r.body.id}`, { totalOverride: 400, totalOverrideReason: "Entente" });
    expect(set.body.total).toBe(400);
    const clear = await admin.patch(`/rentals/${r.body.id}`, { totalOverride: null, totalOverrideReason: null });
    expect(clear.status).toBe(200);
    expect(clear.body.totalOverride).toBeNull();
  });

  it("uses the per-rental turnaround in conflict detection", async () => {
    const tr = (await admin.post("/trailers", { unitNumber: "F-2" })).body.id;
    const a = await admin.post("/rentals", { customerId, trailerId: tr, startAt: at("2032-01-01T10:00:00"), endAt: at("2032-01-02T10:00:00"), turnaroundHours: 2 });
    expect(a.status).toBe(201);
    // 6 h after A ends: fine with A's 2 h turnaround (global is 24 h)
    const b = await admin.post("/rentals", { customerId, trailerId: tr, startAt: at("2032-01-02T16:00:00"), endAt: at("2032-01-03T10:00:00") });
    expect(b.status).toBe(201);
    // ends 6 h before A starts: a 12 h override conflicts, a 2 h one does not
    const c1 = await admin.post("/rentals", { customerId, trailerId: tr, startAt: at("2031-12-30T10:00:00"), endAt: at("2032-01-01T04:00:00"), turnaroundHours: 12 });
    expect(c1.status).toBe(409);
    const c2 = await admin.post("/rentals", { customerId, trailerId: tr, startAt: at("2031-12-30T10:00:00"), endAt: at("2032-01-01T04:00:00"), turnaroundHours: 2 });
    expect(c2.status).toBe(201);
    const periods = await admin.get(`/periods?start=2031-12-01T00:00:00Z&end=2032-02-01T00:00:00Z&trailerId=${tr}`);
    expect(periods.body.some((p: { rental?: { turnaroundHours: number } }) => p.rental?.turnaroundHours === 2)).toBe(true);
    expect(periods.body.some((p: { rental?: { turnaroundHours: number } }) => p.rental?.turnaroundHours === 24)).toBe(true);
  });

  it("customer history totals and insurance-proof default", async () => {
    const h = await admin.get(`/customers/${customerId}/history`);
    expect(h.status).toBe(200);
    expect(h.body.totals.count).toBeGreaterThan(2);
    expect(h.body.totals.outstanding).toBeGreaterThan(0);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const fd = new FormData();
    fd.append("file", new File([png], "preuve.png", { type: "image/png" }));
    fd.append("expiresAt", "2040-01-01");
    expect((await admin.call("POST", `/customers/${customerId}/insurance`, fd)).status).toBe(201);
    const r = await admin.post("/rentals", { customerId, trailerId: trailerA, startAt: at("2033-01-01T10:00:00"), endAt: at("2033-01-08T10:00:00") });
    expect(r.body.hasInsuranceProof).toBe(true);
    expect(r.body.pricing.insuranceWaived).toBe(true);
  });
});
