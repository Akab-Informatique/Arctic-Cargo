import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { ADMIN, boot } from "./helpers.ts";

const SK = "sk_test_abc123DEF456";
const WH = "whsec_testsecret123";
const APP = "https://app.test";

type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client, dispatcher: Client, reader: Client;
let stripe: Stripe;
let create: ReturnType<typeof vi.fn>;
let expire: ReturnType<typeof vi.fn>;
let customerId: string, trailerId: string, rentalId: string, seq = 0;
const day = (n: number) => new Date(Date.now() + n * 86400_000);

async function makeRental(startInDays: number) {
  const [r] = await t.db.insert(t.schema.rentals).values({
    customerId, trailerId, startAt: day(startInDays), endAt: day(startInDays + 3), status: "tentative", totalOverride: "1149.75",
  }).returning();
  return r.id;
}
const payments = async (id: string) => (await t.db.select().from(t.schema.rentalPayments)).filter((p) => p.rentalId === id);
const sessions = async () => t.db.select().from(t.schema.stripeCheckoutSessions);

async function webhook(event: unknown, secret = WH, signed = true) {
  const payload = JSON.stringify(event);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signed) headers["stripe-signature"] = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const res = await t.app.request("/api/stripe/webhook", { method: "POST", headers, body: payload });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const evt = (id: string, type: string, object: Record<string, unknown>) => ({ id, object: "event", type, created: Math.floor(Date.now() / 1000), data: { object } });
const completed = (eid: string, sid: string, pi: string, rid: string, kind: string, cents: number, status = "paid") =>
  evt(eid, "checkout.session.completed", { id: sid, object: "checkout.session", payment_status: status, payment_intent: pi, amount_total: cents, currency: "cad", metadata: { rental_id: rid, kind } });
const lastParams = () => create.mock.calls.at(-1)![0] as Stripe.Checkout.SessionCreateParams;

beforeAll(async () => {
  process.env.APP_URL = APP;
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  await t.makeUser("Répartiteur", "disp@test.local");
  await t.makeUser("Lecture seule", "ro@test.local");
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  dispatcher = await t.loggedIn("disp@test.local");
  reader = await t.loggedIn("ro@test.local");

  stripe = new Stripe(SK);
  create = vi.fn(async (p: Stripe.Checkout.SessionCreateParams) => ({ id: `cs_test_${++seq}`, url: `https://checkout.stripe.test/c/${seq}`, expires_at: p.expires_at }));
  expire = vi.fn(async () => ({}));
  (stripe.checkout.sessions as unknown as Record<string, unknown>).create = create;
  (stripe.checkout.sessions as unknown as Record<string, unknown>).expire = expire;
  (stripe.balance as unknown as Record<string, unknown>).retrieve = vi.fn(async () => ({ object: "balance" }));
  const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
  setStripeClientForTests(stripe);

  const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Modèle S" }).returning();
  const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: "ST-001", modelId: m.id }).returning();
  trailerId = tr.id;
  const [c] = await t.db.insert(t.schema.customers).values({ company: "Acme", contactName: "Jeanne", phone: "514", email: "jeanne@acme.example" }).returning();
  customerId = c.id;
  rentalId = await makeRental(30);
});
afterAll(async () => {
  const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
  setStripeClientForTests(null);
  await t.closeDb();
});

describe("integration settings", () => {
  it("is admin only, masks secrets and shows the mode", async () => {
    const body = { enabled: true, secrets: { secretKey: SK, webhookSecret: WH } };
    expect((await dispatcher.put("/integrations/stripe", body)).status).toBe(403);
    expect((await reader.put("/integrations/stripe", body)).status).toBe(403);
    const r = await admin.put("/integrations/stripe", body);
    expect(r.status).toBe(200);
    expect(r.body.config.mode).toBe("test");
    expect(r.body.secrets.secretKey).toBe("••••F456");
    expect(JSON.stringify(r.body)).not.toContain(SK);
    expect(JSON.stringify(r.body)).not.toContain(WH);
    const row = (await t.db.select().from(t.schema.integrations)).find((i) => i.provider === "stripe")!;
    expect(JSON.stringify(row.secrets)).not.toContain(SK);
    expect((await admin.put("/integrations/stripe", { enabled: true, secrets: { secretKey: "bogus" } })).status).toBe(400);
    expect((await admin.post("/integrations/stripe/test")).body.ok).toBe(true);
    expect((await dispatcher.post("/integrations/stripe/test")).status).toBe(403);
  });
});

describe("payment links", () => {
  it("needs rentals.edit", async () => {
    expect((await reader.post(`/stripe/rentals/${rentalId}/links`, { kind: "deposit" })).status).toBe(403);
    expect((await reader.get(`/stripe/rentals/${rentalId}/links`)).status).toBe(200);
    expect((await new t.Client().post(`/stripe/rentals/${rentalId}/links`, { kind: "deposit" })).status).toBe(401);
  });

  it("deposit = 25% incl. taxes, CAD, metadata, emailed and stored", async () => {
    const fin = (await admin.get(`/rentals/${rentalId}/payments`)).body.finance;
    expect(fin.depositDue).toBeCloseTo(287.44, 2);
    const r = await dispatcher.post(`/stripe/rentals/${rentalId}/links`, { kind: "deposit" });
    expect(r.status).toBe(201);
    const p = lastParams();
    expect(p.mode).toBe("payment");
    expect(p.line_items![0].price_data!.currency).toBe("cad");
    expect(p.line_items![0].price_data!.unit_amount).toBe(Math.round(fin.depositDue * 100));
    expect(p.customer_email).toBe("jeanne@acme.example");
    expect(p.metadata).toMatchObject({ rental_id: rentalId, kind: "deposit" });
    expect(p.payment_intent_data!.metadata).toMatchObject({ rental_id: rentalId });
    expect(p.success_url).toBe(`${APP}/paiement/merci?lang=fr`);
    expect(p.cancel_url).toBe(`${APP}/paiement/annule?lang=fr`);
    expect(r.body.session).toMatchObject({ kind: "deposit", status: "open", amount: fin.depositDue });
    expect(r.body.email).toBe("logged");
    const mails = (await t.db.select().from(t.schema.emailLog)).filter((e) => e.context === `stripe_link:${rentalId}`);
    expect(mails).toHaveLength(1);
    expect(mails[0].body).toContain(r.body.session.url);
    expect((await admin.get(`/stripe/rentals/${rentalId}/links`)).body).toHaveLength(1);
  });

  it("balance = what remains; a new link of the same kind expires the previous one", async () => {
    await admin.post(`/stripe/rentals/${rentalId}/links`, { kind: "balance" });
    expect(lastParams().line_items![0].price_data!.unit_amount).toBe(114975);
    await admin.post(`/stripe/rentals/${rentalId}/links`, { kind: "balance" });
    expect(expire).toHaveBeenCalledTimes(1);
    const open = (await admin.get(`/stripe/rentals/${rentalId}/links`)).body.filter((l: { kind: string; status: string }) => l.kind === "balance" && l.status === "open");
    expect(open).toHaveLength(1);
  });

  it("custom amount needs an amount", async () => {
    expect((await admin.post(`/stripe/rentals/${rentalId}/links`, { kind: "other" })).status).toBe(400);
    const r = await admin.post(`/stripe/rentals/${rentalId}/links`, { kind: "other", amount: 50.5 });
    expect(r.status).toBe(201);
    expect(lastParams().line_items![0].price_data!.unit_amount).toBe(5050);
  });
});

describe("webhook", () => {
  it("rejects bad or missing signatures and records nothing", async () => {
    const e = completed("evt_bad", "cs_x", "pi_bad", rentalId, "deposit", 28744);
    expect((await webhook(e, "whsec_wrong", true)).status).toBe(400);
    expect((await webhook(e, WH, false)).status).toBe(400);
    expect(await payments(rentalId)).toHaveLength(0);
    expect(await t.db.select().from(t.schema.stripeEvents)).toHaveLength(0);
  });

  it("records the payment once even if the event (or the paired payment_intent event) is replayed", async () => {
    const row = (await sessions()).find((s) => s.rentalId === rentalId && s.kind === "deposit")!;
    const e = completed("evt_1", row.stripeSessionId, "pi_1", rentalId, "deposit", 28744);
    expect((await webhook(e)).status).toBe(200);
    expect((await webhook(e)).body.duplicate).toBe(true);
    const pi = await webhook(evt("evt_2", "payment_intent.succeeded", { id: "pi_1", amount_received: 28744, currency: "cad", metadata: { rental_id: rentalId, kind: "deposit" } }));
    expect(pi.status).toBe(200);
    const pays = await payments(rentalId);
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ method: "stripe", reference: "pi_1", kind: "deposit", amount: "287.44" });
    expect((await sessions()).find((x) => x.id === row.id)).toMatchObject({ status: "completed", paymentIntentId: "pi_1" });
    const audits = (await t.db.select().from(t.schema.auditLog)).filter((a) => a.action === "payment_add" && a.entityId === rentalId);
    expect(audits).toHaveLength(1);
    expect(audits[0].detail).toMatchObject({ source: "stripe" });
  });

  it("deposit covered records depositPaidAt; confirmation also needs the signed contract (see contractSignature tests)", async () => {
    const [r] = await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, rentalId));
    expect(r.depositPaidAt).toBeTruthy();
    expect(r.status).toBe("tentative");
  });

  it("ignores unpaid sessions and marks expired sessions", async () => {
    const id2 = await makeRental(60);
    await admin.post(`/stripe/rentals/${id2}/links`, { kind: "deposit" });
    const row = (await sessions()).find((s) => s.rentalId === id2)!;
    expect((await webhook(completed("evt_u", row.stripeSessionId, "pi_u", id2, "deposit", 28744, "unpaid"))).status).toBe(200);
    expect(await payments(id2)).toHaveLength(0);
    await webhook(evt("evt_exp", "checkout.session.expired", { id: row.stripeSessionId, object: "checkout.session" }));
    expect((await sessions()).find((s) => s.id === row.id)!.status).toBe("expired");
    expect(await payments(id2)).toHaveLength(0);
  });
});

describe("balance reminders", () => {
  it("emails one balance link 3 days before start and is safe to run twice", async () => {
    const id = await makeRental(2);
    const far = await makeRental(20); // outside the window
    const { sendBalanceReminders } = await import("../server/lib/stripe.ts");
    const r1 = await sendBalanceReminders();
    expect(r1.sent).toBeGreaterThanOrEqual(1);
    const mine = async () => (await sessions()).filter((s) => s.rentalId === id);
    expect(await mine()).toHaveLength(1);
    expect((await mine())[0]).toMatchObject({ kind: "balance", source: "auto", amount: "1149.75" });
    const r2 = await sendBalanceReminders();
    expect(r2.sent).toBe(0);
    expect(await mine()).toHaveLength(1);
    expect((await sessions()).filter((s) => s.rentalId === far)).toHaveLength(0);
    expect((await reader.post("/stripe/balance-reminders")).status).toBe(403);
    expect((await dispatcher.post("/stripe/balance-reminders")).status).toBe(200);
  });
});

describe("staff payment link (deposit / full invoice, chosen email)", () => {
  it("deposit link goes to the typed email with amount in cents and metadata; webhook records it", async () => {
    const rid = await makeRental(40);
    const fin = (await admin.get(`/rentals/${rid}/payments`)).body.finance;
    const r = await dispatcher.post(`/stripe/rentals/${rid}/payment-link`, { type: "deposit", email: "compta@autre.example" });
    expect(r.status).toBe(201);
    const p = lastParams();
    expect(p.line_items![0].price_data!.unit_amount).toBe(Math.round(fin.depositDue * 100));
    expect(p.customer_email).toBe("compta@autre.example");
    expect(p.metadata).toMatchObject({ rental_id: rid, kind: "deposit", payment_type: "deposit" });
    expect(p.success_url).toContain(APP);
    expect(r.body.url).toMatch(/^https:\/\/checkout\.stripe\.test/);
    expect(r.body.to).toBe("compta@autre.example");
    const sid = r.body.session.stripeSessionId;
    const w = await webhook(completed("evt_pl_dep", sid, "pi_pl_dep", rid, "deposit", Math.round(fin.depositDue * 100)));
    expect(w.body.received).toBe(true);
    expect((await payments(rid)).map((x) => x.kind)).toEqual(["deposit"]);
    const audits = (await t.db.select().from(t.schema.auditLog)).filter((a) => a.action === "payment_link_send" && a.entityId === rid);
    expect(audits).toHaveLength(1);
  });

  it("full invoice link = remaining balance; webhook brings the balance to 0", async () => {
    const rid = await makeRental(41);
    await admin.post(`/rentals/${rid}/payments`, { kind: "deposit", amount: 100, method: "cash" });
    const fin = (await admin.get(`/rentals/${rid}/payments`)).body.finance;
    expect(fin.balanceDue).toBeCloseTo(1049.75, 2);
    const r = await dispatcher.post(`/stripe/rentals/${rid}/payment-link`, { type: "full", email: "jeanne@acme.example" });
    expect(r.status).toBe(201);
    const p = lastParams();
    expect(p.line_items![0].price_data!.unit_amount).toBe(104975);
    expect(p.metadata).toMatchObject({ rental_id: rid, kind: "balance", payment_type: "full" });
    await webhook(completed("evt_pl_full", r.body.session.stripeSessionId, "pi_pl_full", rid, "balance", 104975));
    const after = (await admin.get(`/rentals/${rid}/payments`)).body.finance;
    expect(after.balanceDue).toBe(0);
  });

  it("validates the email, needs rentals.edit and says when Stripe is not configured", async () => {
    const rid = await makeRental(42);
    expect((await dispatcher.post(`/stripe/rentals/${rid}/payment-link`, { type: "deposit", email: "nope" })).status).toBe(400);
    expect((await reader.post(`/stripe/rentals/${rid}/payment-link`, { type: "deposit", email: "a@b.co" })).status).toBe(403);
    await admin.put("/integrations/stripe", { enabled: false });
    const r = await dispatcher.post(`/stripe/rentals/${rid}/payment-link`, { type: "deposit", email: "a@b.co" });
    expect(r.status).toBe(409);
    expect(r.body.error?.code ?? r.body.code).toBe("stripe_not_configured");
    await admin.put("/integrations/stripe", { enabled: true });
  });
});
