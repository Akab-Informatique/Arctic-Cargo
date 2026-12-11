process.env.TEST_CARD_FEE = "1"; // keep the real 3 % card markup (the other suites run with it at 0)
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";

type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client, anon: Client, reader: Client;
let modelId: string;
let seq = 0;
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const setSetting = (key: string, value: string) => t.db.insert(t.schema.settings).values({ key, value }).onConflictDoUpdate({ target: t.schema.settings.key, set: { value } });

function form(over: Record<string, string> = {}) {
  const n = seq++;
  const base: Record<string, string> = {
    modelId, startDate: addDays(200 + n * 10), endDate: addDays(202 + n * 10), company: "Virement Inc.", firstName: "Vic", lastName: "Virement", email: `vic${n}@example.com`,
    phone: `514-555-${2000 + n}`, deliveryStreet: "2 rue Livraison", deliveryCity: "Laval", deliveryPostalCode: "J7Y 2K1", deliveryProvince: "QC", deliveryCountry: "Canada",
    deliveryTime: "10:00", hasOwnInsurance: "no", language: "fr", consent: "true", website: "", ...over,
  };
  const f = new FormData();
  for (const [k, v] of Object.entries(base)) f.append(k, v);
  return f;
}
const book = (over?: Record<string, string>) => anon.post("/public/booking-requests", form(over));
const mailOf = async (context: string) => (await t.db.select().from(t.schema.emailLog)).filter((e) => e.context === context);

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  await t.makeUser("Lecture seule", "ro-transfer@test.local");
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  reader = await t.loggedIn("ro-transfer@test.local");
  anon = new t.Client();
  await setSetting("public_max_window_days", "3650");
  await publishBigZone(admin);
  await t.db.delete(t.schema.trailerModels);
  const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Modèle V", description: "x", lengthFt: 10, widthFt: 7 }).returning();
  modelId = m.id;
  const trs = await t.db.insert(t.schema.trailers).values(Array.from({ length: 16 }, (_, i) => ({ unitNumber: `VIR-${i + 1}`, modelId: m.id }))).returning();
  expect(trs).toHaveLength(16); // 16 units: the per-model hold cap (50 %) never blocks these tests
});
beforeEach(async () => { (await import("../server/lib/auth.ts")).resetRateLimits(); });
afterAll(async () => { vi.unstubAllGlobals(); const { setStripeClientForTests } = await import("../server/lib/stripe.ts"); setStripeClientForTests(null); await t.closeDb(); });

describe("bank transfer at the end of the booking", () => {
  it("card stays the default: no instructions, no transfer", async () => {
    const r = await book();
    expect(r.status).toBe(201);
    expect(r.body.payment).toEqual({ method: "card", transfer: null });
  });

  it("transfer, bank details empty: same price as card, 'coming soon' message, instructions emailed", async () => {
    const card = (await book()).body;
    const r = await book({ paymentMethod: "transfer" });
    expect(r.body.outcome).toBe("held");
    const tr = r.body.payment.transfer;
    expect(r.body.payment.method).toBe("transfer");
    expect(tr.bankConfigured).toBe(false);
    expect(tr.bankDetails).toBe("");
    expect(tr.feeRemoved).toBe(false);
    // same price as the card booking of the same shape (3 days, same address): 1032.66 total, 258.17 deposit at 3 days
    const [cardRow] = await t.db.select().from(t.schema.quotes).where(eq(t.schema.quotes.number, card.quote.number));
    expect(tr.total).toBe(Number(cardRow.total));
    expect(tr.deposit).toBe(Number((cardRow.breakdown as { deposit: number }).deposit));
    expect(tr.dueAt).toBeTruthy();
    const ref = r.body.reference;
    const [req] = await t.db.select().from(t.schema.bookingRequests).where(eq(t.schema.bookingRequests.paymentMethod, "transfer"));
    const mails = await mailOf(`transfer_instructions:${req.id}`);
    expect(mails).toHaveLength(1);
    expect(mails[0].body).toMatch(/à venir/);
    expect(mails[0].body).toContain(ref);
    expect(mails[0].body).toMatch(/302,57/); // 25 % of 1 210,29 (card price, delivery included)
  });

  it("bank details from the company setting are shown and emailed (nothing hard-coded)", async () => {
    await setSetting("company_bank_details", "Banque Test\nTransit 12345\nCompte 9876543");
    const r = await book({ paymentMethod: "transfer" });
    expect(r.body.payment.transfer.bankConfigured).toBe(true);
    expect(r.body.payment.transfer.bankDetails).toContain("Transit 12345");
    const [req] = await t.db.select().from(t.schema.bookingRequests).where(eq(t.schema.bookingRequests.email, r.body.request.email));
    expect((await mailOf(`transfer_instructions:${req.id}`))[0].body).toContain("Compte 9876543");
    await setSetting("company_bank_details", "");
  });

  it("setting 'Retirer la majoration carte' ON: the transfer amount is recalculated without the 3 %; OFF by default", async () => {
    expect((await admin.get("/settings")).body.transfer_remove_card_fee).toBeUndefined(); // default: off
    const fixed = { startDate: addDays(900), endDate: addDays(902) };
    const off = (await book({ paymentMethod: "transfer", ...fixed })).body.payment.transfer;
    await setSetting("transfer_remove_card_fee", "true");
    const on = (await book({ paymentMethod: "transfer", ...fixed })).body.payment.transfer;
    expect(on.feeRemoved).toBe(true);
    expect(off.total).toBe(1210.29);
    // no markup: 700 + 60 + 112 (insurance) + 150 (delivery) = 1 022 $ before tax -> + TPS 51.10 + TVQ 101.94
    expect(on.total).toBe(1175.04);
    expect(on.deposit).toBe(293.76);
    expect(on.balance).toBe(881.28);
    expect(on.deposit + on.balance).toBeCloseTo(on.total, 2);
    expect(off.deposit).toBe(302.57);
    await setSetting("transfer_remove_card_fee", "false");
  });
});

describe("'Virement reçu' in the portal", () => {
  async function heldRental(over: Record<string, string> = {}) {
    await t.db.update(t.schema.bookingRequests).set({ status: "expired" }).where(eq(t.schema.bookingRequests.status, "new")); // keep the per-model hold cap out of the way
    const b = (await book({ paymentMethod: "transfer", ...over })).body;
    const [req] = await t.db.select().from(t.schema.bookingRequests).where(eq(t.schema.bookingRequests.email, b.request.email));
    expect((await admin.post(`/booking-requests/${req.id}/accept`)).status).toBe(200); // staff validate: the hold goes, the rental takes the unit
    const cust = (await admin.post("/customers", { company: "Virement Inc.", contactName: "Vic", email: b.request.email })).body;
    const rental = await admin.post("/rentals", {
      customerId: cust.id, trailerId: req.trailerId, startAt: new Date(`${req.startDate}T14:00:00Z`).toISOString(), endAt: new Date(`${req.endDate}T14:00:00Z`).toISOString(),
      deliveryAddress: req.deliveryAddress, quoteId: req.quoteId, hasInsuranceProof: false,
    });
    expect(rental.status).toBe(201);
    return { req, rentalId: rental.body.id as string, total: rental.body.total as number };
  }

  it("card price kept when the setting is off; no Stripe link for a transfer booking", async () => {
    const create = vi.fn(async (p: Stripe.Checkout.SessionCreateParams) => ({ id: `cs_test_tr_${create.mock.calls.length}`, url: "https://checkout.stripe.test/c/1", expires_at: p.expires_at }));
    const stripe = new Stripe("sk_test_abc123DEF456");
    (stripe.checkout.sessions as unknown as Record<string, unknown>).create = create;
    (stripe.checkout.sessions as unknown as Record<string, unknown>).expire = vi.fn(async () => ({}));
    const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
    setStripeClientForTests(stripe);
    await admin.put("/integrations/stripe", { enabled: true, secrets: { secretKey: "sk_test_abc123DEF456", webhookSecret: "whsec_testsecret123" } });
    const h = await heldRental();
    expect((await admin.patch(`/booking-requests/${h.req.id}`, { rentalId: h.rentalId })).status).toBe(200);
    expect(create).not.toHaveBeenCalled(); // card link only for card bookings
    expect(h.total).toBe(1210.29); // the 3 % is NOT removed by default
    await t.db.update(t.schema.bookingRequests).set({ status: "expired" }).where(eq(t.schema.bookingRequests.status, "new"));
    const card = await book();
    const [creq] = await t.db.select().from(t.schema.bookingRequests).where(eq(t.schema.bookingRequests.email, card.body.request.email));
    await admin.post(`/booking-requests/${creq.id}/accept`);
    const cc = (await admin.post("/customers", { company: "Carte", email: card.body.request.email })).body;
    const cr = await admin.post("/rentals", { customerId: cc.id, trailerId: creq.trailerId, startAt: new Date(`${creq.startDate}T14:00:00Z`).toISOString(), endAt: new Date(`${creq.endDate}T14:00:00Z`).toISOString(), quoteId: creq.quoteId });
    await admin.patch(`/booking-requests/${creq.id}`, { rentalId: cr.body.id });
    expect(create).toHaveBeenCalledTimes(1); // and a card booking still gets its Stripe link
  });

  it("records the transfer, audits it, and confirms once the contract is signed too (either order)", async () => {
    const h = await heldRental();
    await admin.patch(`/booking-requests/${h.req.id}`, { rentalId: h.rentalId });
    const pay = await admin.get(`/rentals/${h.rentalId}/payments`);
    expect(pay.body.transfer.requested).toBe(true);
    expect(pay.body.finance.depositDue).toBe(302.57);
    // contract signed first
    await t.db.update(t.schema.rentals).set({ contractSignedAt: new Date() }).where(eq(t.schema.rentals.id, h.rentalId));
    let [r] = await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, h.rentalId));
    expect(r.status).toBe("tentative"); // still waiting for the payment
    const rec = await admin.post(`/rentals/${h.rentalId}/transfer-received`, { amount: 302.57, paidAt: "2026-12-12T15:00:00Z", note: "Desjardins, réf. 123" });
    expect(rec.status).toBe(201);
    expect(rec.body.payments[0]).toMatchObject({ method: "transfer", kind: "deposit", amount: 302.57, notes: "Desjardins, réf. 123" });
    expect(rec.body.finance.paymentStatus).toBe("deposit_paid");
    [r] = await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, h.rentalId));
    expect(r.depositPaidAt).toBeTruthy();
    expect(r.status).toBe("confirmed");
    const log = (await admin.get(`/audit?entity=rental&action=transfer_received`)).body.items;
    expect(log).toHaveLength(1);
    expect(log[0].detail).toMatchObject({ amount: 302.57, note: "Desjardins, réf. 123", kind: "deposit" });
    expect(log[0].userEmail).toBe(ADMIN.email);
  });

  it("leaves the rental pending until the deposit is covered; needs the edit permission", async () => {
    const h = await heldRental();
    await admin.patch(`/booking-requests/${h.req.id}`, { rentalId: h.rentalId });
    expect((await reader.post(`/rentals/${h.rentalId}/transfer-received`, { amount: 100 })).status).toBe(403);
    await admin.post(`/rentals/${h.rentalId}/transfer-received`, { amount: 100, note: "partiel" });
    const [r] = await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, h.rentalId));
    expect(r.depositPaidAt).toBeNull();
    expect(r.status).toBe("tentative");
    expect((await admin.post(`/rentals/${h.rentalId}/transfer-received`, { amount: -5 })).status).toBe(400);
  });

  it("setting ON: the rental is priced without the markup, so the transfer of the announced amount covers the deposit", async () => {
    await setSetting("transfer_remove_card_fee", "true");
    const h = await heldRental();
    await admin.patch(`/booking-requests/${h.req.id}`, { rentalId: h.rentalId });
    const pay = (await admin.get(`/rentals/${h.rentalId}/payments`)).body;
    expect(pay.finance.total).toBe(1175.04);
    expect(pay.finance.depositDue).toBe(293.76);
    expect(h.req.transferInfo).toMatchObject({ deposit: 293.76, feeRemoved: true });
    const rec = await admin.post(`/rentals/${h.rentalId}/transfer-received`, { amount: 293.76 });
    expect(rec.body.finance.paymentStatus).toBe("deposit_paid");
    // a card booking is never touched by the setting
    const card = await book();
    expect(card.body.payment.method).toBe("card");
    await setSetting("transfer_remove_card_fee", "false");
  });
});
