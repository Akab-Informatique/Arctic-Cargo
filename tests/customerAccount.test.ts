import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { desc, eq } from "drizzle-orm";
import Stripe from "stripe";
import { ADMIN, boot } from "./helpers.ts";

type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client;
const resetLimits = async () => (await import("../server/lib/auth.ts")).resetRateLimits();
let aliceRental: string, bobRental: string, aliceRequest: string;

/** Customer-side request: its own cookie (arctic_client), never the staff cookie. */
async function acct(method: string, url: string, o: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { "sec-fetch-site": "same-origin", ...(o.headers ?? {}) };
  if (o.cookie) headers.cookie = o.cookie;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const res = await t.app.request(`/api/account${url}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const set = res.headers.get("set-cookie") ?? "";
  const m = /arctic_client=([^;]*)/.exec(set);
  const bytes = Buffer.from(await res.arrayBuffer());
  let body: any = bytes.toString("utf8"); // eslint-disable-line @typescript-eslint/no-explicit-any
  try { body = JSON.parse(body); } catch { /* binary */ }
  return { status: res.status, body, type: res.headers.get("content-type"), cookie: m && m[1] ? `arctic_client=${m[1]}` : "", set };
}

/** The last magic link emailed to `to` (the dev / test mailer keeps the body in email_log). */
async function lastToken(to: string) {
  const rows = await t.db.select().from(t.schema.emailLog).where(eq(t.schema.emailLog.to, to)).orderBy(desc(t.schema.emailLog.at));
  const row = rows.find((r) => r.context.startsWith("account_link:"));
  const m = row && /[?&]t=([A-Za-z0-9_-]+)/.exec(row.body);
  return m ? decodeURIComponent(m[1]) : null;
}
async function signIn(email: string) {
  await t.db.delete(t.schema.emailLog).where(eq(t.schema.emailLog.to, email)); // the per-day cap has its own test
  expect((await acct("POST", "/login-link", { body: { email, language: "fr" } })).status).toBe(200);
  const token = await lastToken(email);
  expect(token).toBeTruthy();
  const v = await acct("POST", "/verify", { body: { token } });
  expect(v.status).toBe(200);
  return v.cookie;
}

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  const [a, b] = await t.db.insert(t.schema.customers).values([
    { company: "Alice Inc.", contactName: "Alice Martin", phone: "514-555-0101", email: "alice@example.com" },
    { company: "Bob Ltée", contactName: "Bob Tremblay", phone: "514-555-0102", email: "Bob@Example.com" },
  ]).returning();
  const tr = await t.db.insert(t.schema.trailers).values([{ unitNumber: "ACC-1" }, { unitNumber: "ACC-2" }]).returning();
  const ra = await t.db.insert(t.schema.rentals).values({ customerId: a.id, trailerId: tr[0].id, startAt: new Date("2033-06-01T14:00:00Z"), endAt: new Date("2033-06-04T14:00:00Z"), deliveryAddress: "1 rue Alice, Laval", totalOverride: "1000.00", totalOverrideReason: "t" }).returning();
  const rb = await t.db.insert(t.schema.rentals).values({ customerId: b.id, trailerId: tr[1].id, startAt: new Date("2033-07-01T14:00:00Z"), endAt: new Date("2033-07-04T14:00:00Z"), deliveryAddress: "2 rue Bob, Laval", totalOverride: "2000.00", totalOverrideReason: "t" }).returning();
  aliceRental = ra[0].id; bobRental = rb[0].id;
  // A pending request (no rental yet) made with Alice's email in another case.
  const [rq] = await t.db.insert(t.schema.bookingRequests).values({ startDate: "2033-09-01", endDate: "2033-09-03", company: "Alice Inc.", firstName: "Alice", lastName: "Martin", contactName: "Alice Martin", email: "ALICE@example.com", phone: "514-555-0101", deliveryStreet: "1 rue Alice", deliveryCity: "Laval", deliveryPostalCode: "H7A 1A1", deliveryProvince: "QC", deliveryCountry: "Canada", deliveryAddress: "1 rue Alice, Laval" }).returning();
  aliceRequest = rq.id;
});
afterAll(async () => { vi.unstubAllGlobals(); await t.closeDb(); });

describe("customer account: magic link", () => {
  it("never answers whether an address is known and stores only a hash of the token", async () => {
    const known = await acct("POST", "/login-link", { body: { email: "alice@example.com" } });
    const unknown = await acct("POST", "/login-link", { body: { email: "nobody@example.com" } });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    const token = (await lastToken("alice@example.com"))!;
    const rows = await t.db.select().from(t.schema.customerLoginTokens);
    expect(rows.some((r) => r.tokenHash === token)).toBe(false);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.tokenHash))).toBe(true);
  });

  it("a token works once, then is refused", async () => {
    await acct("POST", "/login-link", { body: { email: "once@example.com" } });
    const token = (await lastToken("once@example.com"))!;
    const first = await acct("POST", "/verify", { body: { token } });
    expect(first.status).toBe(200);
    expect(first.cookie).toMatch(/^arctic_client=/);
    expect(first.set).toMatch(/HttpOnly/i);
    const again = await acct("POST", "/verify", { body: { token } });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe("invalid_token");
  });

  it("an expired token is refused", async () => {
    await acct("POST", "/login-link", { body: { email: "late@example.com" } });
    const token = (await lastToken("late@example.com"))!;
    await t.db.update(t.schema.customerLoginTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(t.schema.customerLoginTokens.email, "late@example.com"));
    expect((await acct("POST", "/verify", { body: { token } })).status).toBe(400);
  });

  it("an unknown token is refused", async () => {
    expect((await acct("POST", "/verify", { body: { token: "x".repeat(43) } })).status).toBe(400);
  });

  it("limits the links per recipient and per IP", async () => {
    await resetLimits();
    let last = 0;
    for (let i = 0; i < 4; i++) last = (await acct("POST", "/login-link", { body: { email: "spam@example.com" } })).status;
    expect(last).toBe(429); // 3 per hour per address
    await resetLimits();
    let ipBlocked = 0;
    for (let i = 0; i < 12; i++) if ((await acct("POST", "/login-link", { body: { email: `n${i}@example.com` } })).status === 429) ipBlocked++;
    expect(ipBlocked).toBeGreaterThan(0);
    await resetLimits();
  });

  it("caps the links per recipient per day (email_log), without telling the visitor", async () => {
    await resetLimits();
    const to = "capped@example.com";
    await t.db.insert(t.schema.emailLog).values(Array.from({ length: 5 }, () => ({ to, subject: "x", body: "x", status: "logged" as const, context: "account_link:abc" })));
    const r = await acct("POST", "/login-link", { body: { email: to } });
    expect(r.status).toBe(200);
    expect((await t.db.select().from(t.schema.emailLog).where(eq(t.schema.emailLog.to, to))).length).toBe(5);
  });

  it("refuses a cross-site request (CSRF)", async () => {
    const r = await acct("POST", "/login-link", { body: { email: "alice@example.com" }, headers: { "sec-fetch-site": "cross-site" } });
    expect(r.status).toBe(403);
  });

  it("logout destroys the session", async () => {
    await resetLimits();
    const cookie = await signIn("alice@example.com");
    expect((await acct("GET", "/me", { cookie })).status).toBe(200);
    await acct("POST", "/logout", { cookie });
    expect((await acct("GET", "/me", { cookie })).status).toBe(401);
  });
});

describe("customer account: authorization", () => {
  it("a customer only sees their own rentals and requests (confirmed email, case-insensitive)", async () => {
    await resetLimits();
    const alice = await signIn("alice@example.com");
    const list = await acct("GET", "/rentals", { cookie: alice });
    expect(list.status).toBe(200);
    expect(list.body.rentals.map((r: { id: string }) => r.id)).toEqual([aliceRental]);
    expect(list.body.rentals[0]).toMatchObject({ unit: "ACC-1", phase: "upcoming", total: 1000, balanceDue: 1000 });
    expect(list.body.requests.map((r: { id: string }) => r.id)).toEqual([aliceRequest]);
    expect(JSON.stringify(list.body)).not.toMatch(/Bob|ACC-2|2 rue Bob/);
    const bob = await signIn("bob@example.com"); // customers.email is "Bob@Example.com"
    const bl = await acct("GET", "/rentals", { cookie: bob });
    expect(bl.body.rentals.map((r: { id: string }) => r.id)).toEqual([bobRental]);
    expect(JSON.stringify(bl.body)).not.toMatch(/Alice|ACC-1|1 rue Alice/);
  });

  it("an unconfirmed email sees nothing, even when asked for another customer's data", async () => {
    await resetLimits();
    const carol = await signIn("carol@example.com");
    expect((await acct("GET", "/rentals", { cookie: carol })).body).toEqual({ rentals: [], requests: [] });
  });

  it("a customer cannot read another customer's documents, reorder data or payment link (404, no oracle)", async () => {
    await resetLimits();
    const alice = await signIn("alice@example.com");
    for (const [m, u, body] of [
      ["GET", `/rentals/${bobRental}/quote-pdf`], ["GET", `/rentals/${bobRental}/contract-pdf`], ["GET", `/rentals/${bobRental}/reorder`],
      ["POST", `/rentals/${bobRental}/pay`, { type: "deposit" }], ["GET", `/requests/${aliceRequest}/quote-pdf`],
    ] as [string, string, unknown?][]) {
      const r = await acct(m, u, { cookie: alice, body });
      expect([404, 400]).toContain(r.status);
      expect(r.status).not.toBe(200);
    }
    const unknown = await acct("GET", `/rentals/11111111-1111-4111-8111-111111111111/quote-pdf`, { cookie: alice });
    const other = await acct("GET", `/rentals/${bobRental}/quote-pdf`, { cookie: alice });
    expect(other.status).toBe(unknown.status);
    // Own documents work.
    const own = await acct("GET", `/rentals/${aliceRental}/quote-pdf`, { cookie: alice });
    expect(own.status).toBe(200);
    expect(own.type).toBe("application/pdf");
    expect((await acct("GET", `/rentals/${aliceRental}/contract-pdf`, { cookie: alice })).status).toBe(200);
  });

  it("anonymous callers and staff sessions are refused on the customer routes", async () => {
    expect((await acct("GET", "/rentals")).status).toBe(401);
    expect((await acct("GET", "/me")).status).toBe(401);
    expect((await acct("GET", "/rentals", { cookie: admin.cookie })).status).toBe(401); // the staff cookie is a different cookie
    expect((await acct("GET", "/rentals", { cookie: admin.cookie.replace("arctic_session", "arctic_client") })).status).toBe(401); // and a staff token is no customer token
  });

  it("a customer session never opens a portal (staff) route", async () => {
    await resetLimits();
    const alice = await signIn("alice@example.com");
    const asStaff = alice.replace("arctic_client", "arctic_session");
    const UUID = "11111111-1111-4111-8111-111111111111";
    const bad: string[] = [];
    let n = 0;
    for (const r of t.app.routes) {
      if (r.method === "ALL" || !r.path.startsWith("/api/") || r.path.startsWith("/api/account/")) continue;
      if (/^\/api\/(public|sign)\//.test(r.path) || /^\/api\/(health|auth\/(login|totp|logout)|stripe\/webhook)$/.test(r.path)) continue;
      const path = r.path.replace(/:[A-Za-z]+(\{[^}]*\})?\??/g, UUID).replace(/\*/g, "x");
      for (const cookie of [alice, asStaff]) {
        const res = await t.app.request(path, { method: r.method, headers: { cookie, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: r.method === "GET" ? undefined : "{}" });
        n++;
        if (res.status !== 401) bad.push(`${r.method} ${path} -> ${res.status}`);
      }
    }
    expect(n).toBeGreaterThan(160);
    expect(bad).toEqual([]);
  });

  it("a staff user of kind client could never use the staff session either", async () => {
    const { hashPassword } = await import("../server/lib/crypto.ts");
    const [u] = await t.db.insert(t.schema.users).values({ email: "client-kind@test.local", name: "C", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword("CorrectHorse-9"), kind: "client" }).returning();
    const c = new t.Client();
    await c.login(u.email, "CorrectHorse-9");
    expect((await c.get("/rentals")).status).toBe(401);
  });
});

describe("customer account: payment link and reorder", () => {
  it("creates a Stripe link for the own rental only, reusing the staff link logic", async () => {
    await resetLimits();
    const alice = await signIn("alice@example.com");
    expect((await acct("POST", `/rentals/${aliceRental}/pay`, { cookie: alice, body: { type: "deposit" } })).status).toBe(409); // Stripe not set up yet
    const create = vi.fn(async (p: Stripe.Checkout.SessionCreateParams) => ({ id: `cs_test_acct_${create.mock.calls.length}`, url: `https://checkout.stripe.test/c/${create.mock.calls.length}`, expires_at: p.expires_at }));
    const stripe = new Stripe("sk_test_abc123DEF456");
    (stripe.checkout.sessions as unknown as Record<string, unknown>).create = create;
    (stripe.checkout.sessions as unknown as Record<string, unknown>).expire = vi.fn(async () => ({}));
    const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
    setStripeClientForTests(stripe);
    expect((await admin.put("/integrations/stripe", { enabled: true, secrets: { secretKey: "sk_test_abc123DEF456", webhookSecret: "whsec_testsecret123" } })).status).toBe(200);
    const ok = await acct("POST", `/rentals/${aliceRental}/pay`, { cookie: alice, body: { type: "deposit" } });
    expect(ok.status).toBe(200);
    expect(ok.body.url).toMatch(/^https:\/\/checkout\.stripe\.test/);
    expect(ok.body.amount).toBe(250); // 25 % of 1000
    expect(create.mock.calls[0][0].customer_email).toBe("alice@example.com");
    expect((await acct("POST", `/rentals/${bobRental}/pay`, { cookie: alice, body: { type: "deposit" } })).status).toBe(404);
    expect(create).toHaveBeenCalledTimes(1);
    setStripeClientForTests(null);
  });

  it("reorder returns the model, the address and the options of the own rental", async () => {
    await resetLimits();
    const alice = await signIn("alice@example.com");
    const r = await acct("GET", `/rentals/${aliceRental}/reorder`, { cookie: alice });
    expect(r.status).toBe(200);
    expect(r.body.days).toBe(3);
    expect(r.body.prefill.street).toBe("1 rue Alice"); // structured address of the request made with that email
    const me = await acct("GET", "/me", { cookie: alice });
    expect(me.body.email).toBe("alice@example.com");
    expect(me.body.prefill).toMatchObject({ firstName: "Alice", lastName: "Martin", city: "Laval", postalCode: "H7A 1A1" });
  });
});
