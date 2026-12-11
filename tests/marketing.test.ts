import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot } from "./helpers.ts";

type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client, anon: Client, reader: Client;
let mk: typeof import("../server/lib/marketing.ts");
let modelId: string;
let seq = 0;
const setSetting = (key: string, value: string) => t.db.insert(t.schema.settings).values({ key, value }).onConflictDoUpdate({ target: t.schema.settings.key, set: { value } });

type Mail = import("../server/lib/mailProviders.ts").Mail;
const sent: Mail[] = [];
const deliver = async (m: Mail) => { sent.push(m); return { status: "sent" as const, error: "" }; };
const run = (now: string) => mk.runMarketing({ now: new Date(now), deliver });

/** A confirmed rental that started on `startDay` (14:00 UTC) for a new customer; returns ids. */
async function rental(startDay: string, o: { email?: string; status?: "confirmed" | "tentative" | "cancelled"; language?: "fr" | "en"; consent?: boolean } = {}) {
  const n = seq++;
  const email = o.email ?? `client${n}@example.com`;
  const [c] = await t.db.insert(t.schema.customers).values({ company: `Client ${n} Inc.`, contactName: `Prénom${n} Nom`, phone: "514-555-0100", email }).returning();
  const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: `MK-${n}`, modelId }).returning();
  const start = new Date(`${startDay}T14:00:00Z`);
  const [r] = await t.db.insert(t.schema.rentals).values({
    customerId: c.id, trailerId: tr.id, startAt: start, endAt: new Date(start.getTime() + 3 * 86400_000), status: o.status ?? "confirmed",
    deliveryAddress: `${n} rue Test, Laval`, options: [{ id: "extra-cable", quantity: 2 }], totalOverride: "500.00", totalOverrideReason: "t",
  }).returning();
  await t.db.insert(t.schema.bookingRequests).values({
    startDate: startDay, endDate: new Date(start.getTime() + 3 * 86400_000).toISOString().slice(0, 10), company: c.company, firstName: `Prénom${n}`, lastName: "Nom", contactName: `Prénom${n} Nom`,
    email, phone: "514-555-0100", deliveryStreet: `${n} rue Test`, deliveryCity: "Laval", deliveryPostalCode: "H7A 1A1", deliveryProvince: "QC", deliveryCountry: "Canada",
    deliveryAddress: `${n} rue Test, Laval`, language: o.language ?? "fr", rentalId: r.id, marketingConsent: o.consent ?? false, modelId,
  });
  return { rentalId: r.id, email, customerId: c.id };
}
const tokenIn = (m: Mail, param: string) => decodeURIComponent(new RegExp(`[?&]${param}=([A-Za-z0-9_.%-]+)`).exec(m.text)![1]);
/** Test windows are relative to today and 60 days apart, so a rental of one test is never "due" in another test's run. */
let slotNo = 0;
const slot = () => ++slotNo * 60;
const todayKey = async () => (await import("../server/lib/scheduling.ts")).torontoDateKey(new Date());
const addDays = (key: string, n: number) => new Date(new Date(`${key}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);
/** Start date D whose send date (D + 1 year - 3 months) is exactly `send`. */
function startFor(send: string): string {
  for (let d = 0; d < 6; d++) for (const sign of [0, -1, 1]) {
    const c = mk.addYearsClamped(mk.addMonthsClamped(send, 3), -1);
    const cand = addDays(c, sign * d);
    if (mk.sendDateFor(cand) === send) return cand;
  }
  throw new Error("no start for " + send);
}
/** Window of a test: { D: start key, S: send key, at(n): run instant n days after the send date }. */
async function win(k: number) {
  const base = addDays(await todayKey(), k);
  let S = base;
  let D = "";
  for (let i = 0; i < 5 && !D; i++) { try { D = startFor(S); } catch { S = addDays(S, 1); } }
  return { D, S, at: (n = 0) => `${addDays(S, n)}T15:00:00Z` };
}
const sendsOf = (rentalId: string) => t.db.select().from(t.schema.marketingSends).where(eq(t.schema.marketingSends.rentalId, rentalId));

beforeAll(async () => {
  t = await boot();
  mk = await import("../server/lib/marketing.ts");
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  await t.makeUser("Lecture seule", "ro-marketing@test.local");
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  reader = await t.loggedIn("ro-marketing@test.local");
  anon = new t.Client();
  const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Modèle M", description: "x", lengthFt: 10, widthFt: 7 }).returning();
  modelId = m.id;
});
beforeEach(async () => {
  sent.length = 0;
  (await import("../server/lib/auth.ts")).resetRateLimits();
  // Complete company identity + not paused: the happy path by default.
  await setSetting("company_name", "Arctic Cargo");
  await setSetting("company_street", "202-770 rue De Martigny O");
  await setSetting("company_city", "Saint-Jérôme");
  await setSetting("company_province", "QC");
  await setSetting("company_postal", "J7Y 4Z1");
  await setSetting("company_phone", "514-416-4500");
  await setSetting("company_email", "info@arctic-cargo.com");
  await mk.setPaused(false);
});
afterAll(async () => { await t.closeDb(); });

describe("dates", () => {
  it("sends at D + 1 year - 3 months, clamping the end of the month", () => {
    expect(mk.anniversaryOf("2025-12-20")).toBe("2026-12-20");
    expect(mk.sendDateFor("2025-12-20")).toBe("2026-09-20");
    expect(mk.sendDateFor("2024-02-29")).toBe("2024-11-28"); // 2025-02-28 - 3 months
    expect(mk.sendDateFor("2025-05-31")).toBe("2026-02-28");
  });
  it("window: before, inside, caught up, then late", () => {
    const D = "2026-09-20"; // send date 2027-06-20, anniversary 2027-09-20
    expect(mk.timingOf(D, "2027-06-19")).toBe("before");
    expect(mk.timingOf(D, "2027-06-20")).toBe("due");
    expect(mk.timingOf(D, "2027-06-27")).toBe("due");
    expect(mk.timingOf(D, "2027-07-20")).toBe("due"); // 30 days of catch-up
    expect(mk.timingOf(D, "2027-07-21")).toBe("late");
  });
});

describe("staff page: planned sends", () => {
  it("lists what is planned in the next days and shows the pause", async () => {
    const w = await win(slot()); // first slot (60 days): inside the 120 days asked below
    await rental(w.D, { email: "planned@example.com" });
    const up = (await admin.get("/marketing/upcoming?days=120")).body as { email: string; state: string; sendDate: string }[];
    const item = up.find((x) => x.email === "planned@example.com")!;
    expect(item).toMatchObject({ state: "ready", sendDate: w.S });
    expect((await admin.put("/marketing/pause", { paused: true })).body.paused).toBe(true);
    expect((await admin.get("/marketing/status")).body.paused).toBe(true);
    await admin.put("/marketing/pause", { paused: false });
    expect(Array.isArray((await admin.get("/marketing/sent")).body)).toBe(true);
  });
});

describe("daily task: window and single send", () => {
  it("does nothing before the window, sends inside it, never twice", async () => {
    const w = await win(slot());
    const r = await rental(w.D);
    expect((await run(w.at(-1))).sent).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await sendsOf(r.rentalId)).toHaveLength(0);

    const first = await run(w.at(0));
    expect(first.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([r.email]);
    expect((await sendsOf(r.rentalId))[0]).toMatchObject({ status: "sent", anniversary: mk.anniversaryOf(w.D), basis: "implied" });

    // same day again, next day, 3 weeks later (still in the catch-up window): nothing more
    expect((await run(w.at(0).replace("15:00", "18:00"))).sent).toBe(0);
    expect((await run(w.at(1))).sent).toBe(0);
    expect((await run(w.at(21))).sent).toBe(0);
    expect(sent).toHaveLength(1);
    expect(await sendsOf(r.rentalId)).toHaveLength(1);
  });

  it("catches up a missed day, but not after the catch-up window", async () => {
    const w = await win(slot());
    const missed = await rental(w.D); // the task did not run on its send date
    const wayLate = await rental(startFor(addDays(w.S, -40))); // 40 days after its send date: too late
    const r = await run(w.at(7));
    expect(r.sent).toBe(1);
    expect(sent[0].to).toEqual([missed.email]);
    expect(await sendsOf(wayLate.rentalId)).toHaveLength(0);
  });

  it("the unique (rental, year) key makes a concurrent double claim impossible", async () => {
    const w = await win(slot());
    const r = await rental(w.D);
    const row = { rentalId: r.rentalId, year: Number(mk.anniversaryOf(w.D).slice(0, 4)), anniversary: mk.anniversaryOf(w.D), email: r.email };
    await t.db.insert(t.schema.marketingSends).values(row);
    await expect(t.db.insert(t.schema.marketingSends).values(row)).rejects.toThrow();
    // the daily task sees the claimed row and sends nothing for this rental
    expect((await run(w.at(0))).sent).toBe(0);
    expect(sent.filter((m) => m.to[0] === r.email)).toHaveLength(0);
  });

  it("a failed send is retried on the next runs, up to 3 attempts", async () => {
    const w = await win(slot());
    const r = await rental(w.D);
    const fail = (now: string) => mk.runMarketing({ now: new Date(now), deliver: async () => ({ status: "failed", error: "boom" }) });
    expect((await fail(w.at(0))).failed).toBe(1);
    expect((await fail(w.at(1))).failed).toBe(1);
    expect((await run(w.at(2))).sent).toBe(1); // third attempt works
    expect((await sendsOf(r.rentalId))[0]).toMatchObject({ status: "sent", attempts: 3 });
    expect((await run(w.at(3))).sent).toBe(0);
  });

  it("ignores holds and cancelled rentals", async () => {
    const w = await win(slot());
    await rental(w.D, { status: "tentative" });
    await rental(w.D, { status: "cancelled" });
    expect((await run(w.at(0))).sent).toBe(0);
  });

  it("one email per person even with two rentals (the second is recorded as skipped, never sent later)", async () => {
    const w = await win(slot());
    const a = await rental(w.D, { email: "double@example.com" });
    const b = await rental(w.D, { email: "double@example.com" });
    expect((await run(w.at(0))).sent).toBe(1);
    expect((await run(w.at(2))).sent).toBe(0);
    const rows = [...(await sendsOf(a.rentalId)), ...(await sendsOf(b.rentalId))];
    expect(rows.map((r) => r.status).sort()).toEqual(["sent", "skipped"]);
  });

  it("does not bother someone who already booked again", async () => {
    const w = await win(slot());
    const r = await rental(w.D);
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: `MK-future-${seq++}`, modelId }).returning();
    await t.db.insert(t.schema.rentals).values({ customerId: r.customerId, trailerId: tr.id, startAt: new Date(`${addDays(w.S, 20)}T14:00:00Z`), endAt: new Date(`${addDays(w.S, 22)}T14:00:00Z`), status: "tentative", totalOverride: "1.00", totalOverrideReason: "t" });
    expect((await run(w.at(0))).sent).toBe(0);
  });
});

describe("pause and company identity", () => {
  it("sends nothing while paused, then catches up when resumed", async () => {
    const w = await win(slot());
    const r = await rental(w.D);
    await mk.setPaused(true);
    expect(await run(w.at(0))).toMatchObject({ sent: 0, blocked: "paused" });
    expect(sent).toHaveLength(0);
    await mk.setPaused(false);
    expect((await run(w.at(1))).sent).toBe(1);
    expect(sent[0].to).toEqual([r.email]);
  });

  it("sends nothing without the company's postal address, and the portal says so", async () => {
    const w = await win(slot());
    await rental(w.D);
    await setSetting("company_street", "");
    expect(await run(w.at(0))).toMatchObject({ sent: 0, blocked: "company_incomplete" });
    expect(sent).toHaveLength(0);
    const st = await admin.get("/marketing/status");
    expect(st.status).toBe(200);
    expect(st.body.company).toContain("address");
  });
});

describe("consent", () => {
  it("implied consent lasts 2 years from the rental, express consent does not expire", async () => {
    expect(await mk.consentBasis("old@example.com", "2025-01-10", "2027-01-09")).toBe("implied");
    expect(await mk.consentBasis("old@example.com", "2025-01-10", "2027-01-10")).toBeNull();
    await rental("2024-01-01", { email: "express@example.com", consent: true });
    expect(await mk.consentBasis("express@example.com", "2024-01-01", "2027-06-01")).toBe("express");
  });

  it("withdrawing in the customer space suppresses at once; opting back in lifts it", async () => {
    await t.db.insert(t.schema.customerAccounts).values({ email: "acct@example.com", marketingConsent: true, marketingConsentAt: new Date() });
    expect(await mk.expressConsentOf("acct@example.com")).toBe(true);
    await mk.setAccountConsent("acct@example.com", false);
    expect(await mk.expressConsentOf("acct@example.com")).toBe(false);
    expect(await mk.isSuppressed("ACCT@example.com")).toBe(true);
    expect(await mk.consentBasis("acct@example.com", "2027-01-01", "2027-06-01")).toBeNull();
    await mk.setAccountConsent("acct@example.com", true);
    expect(await mk.expressConsentOf("acct@example.com")).toBe(true);
  });
});

describe("the email", () => {
  it("carries the company name, postal address, a way to contact, a personal unsubscribe link and the List-Unsubscribe headers", async () => {
    const w = await win(slot());
    const r = await rental(w.D);
    await run(w.at(0));
    const m = sent[0];
    for (const body of [m.text, m.html!]) {
      expect(body).toContain("Arctic Cargo");
      expect(body).toContain("202-770 rue De Martigny O");
      expect(body).toContain("Saint-Jérôme");
      expect(body).toContain("J7Y 4Z1");
      expect(body).toContain("514-416-4500");
      expect(body).toContain("/desabonnement?t=");
    }
    expect(m.headers!["List-Unsubscribe"]).toMatch(/^<https?:\/\/.+\/api\/public\/marketing\/unsubscribe\?t=.+>$/);
    expect(m.headers!["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // no personal data in either link
    for (const link of [tokenIn(m, "renew"), tokenIn(m, "t")]) {
      expect(link).not.toContain(r.email);
      expect(Buffer.from(link.split(".")[0], "base64url").toString()).not.toMatch(/@|rue|Prénom/);
    }
    expect(m.subject).toBe("Besoin d'une remorque pour votre événement?");
  });

  it("follows the customer's language and uses the editable template", async () => {
    const w = await win(slot());
    await rental(w.D, { language: "en" });
    const saved = await admin.put("/marketing/template", { language: "en", subject: "Trailer for {{date}}?", body: "Hi {{firstName}},\n\nBook again: {{link}}\n\n{{companyName}}" });
    expect(saved.status).toBe(200);
    await run(w.at(0));
    expect(sent[0].subject).toMatch(/^Trailer for /);
    expect(sent[0].text).toContain("/book?renew=");
    expect(sent[0].text).toContain("Unsubscribe");
    expect((await admin.put("/marketing/template", { language: "en", subject: "x", body: "no link here" })).status).toBe(400);
    expect((await admin.put("/marketing/template", { language: "en", subject: "x", body: "{{link}} {{nope}}" })).status).toBe(400);
  });

  it("the preview never sends and shows the mandatory block", async () => {
    const p = await admin.post("/marketing/preview", { language: "fr" });
    expect(p.status).toBe(200);
    expect(p.body.text).toContain("De Martigny");
    expect(p.body.html).toContain("Me désabonner");
    expect(sent).toHaveLength(0);
  });
});

describe("unsubscribe", () => {
  it("works without signing in, is immediate, and the person is never targeted again", async () => {
    const w = await win(slot());
    await rental(w.D, { email: "leaver@example.com" });
    await run(w.at(0));
    const tok = tokenIn(sent[0], "t");
    const res = await anon.post(`/public/marketing/unsubscribe?t=${encodeURIComponent(tok)}`);
    expect(res.status).toBe(200);
    const [row] = await t.db.select().from(t.schema.marketingSuppressions).where(eq(t.schema.marketingSuppressions.email, "leaver@example.com"));
    expect(row).toBeTruthy();

    // another rental of the same person, in its own window: suppressed, not sent
    const w2 = await win(slot());
    const again = await rental(w2.D, { email: "Leaver@Example.com" });
    const items = await mk.plan(new Date(w2.at(0)));
    expect(items.find((i) => i.rentalId === again.rentalId)!.state).toBe("suppressed");
    sent.length = 0;
    expect((await run(w2.at(0))).sent).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await sendsOf(again.rentalId)).toHaveLength(0);
  });

  it("also works from the page (token in the body) and refuses altered tokens", async () => {
    const w = await win(slot());
    await rental(w.D, { email: "page@example.com" });
    await run(w.at(0));
    const tok = tokenIn(sent[sent.length - 1], "t");
    expect((await anon.post("/public/marketing/unsubscribe", { token: `${tok}x` })).status).toBe(400);
    expect((await anon.post("/public/marketing/unsubscribe", { token: "garbage-token-123" })).status).toBe(400);
    expect((await anon.post("/public/marketing/unsubscribe", { token: tok })).status).toBe(200);
    expect(await mk.isSuppressed("page@example.com")).toBe(true);
  });

  it("staff can add an address to the list; the portal has no way to remove one", async () => {
    expect((await admin.post("/marketing/suppressions", { email: "Phone@Example.com" })).status).toBe(201);
    const list = (await admin.get("/marketing/suppressions")).body as { email: string }[];
    expect(list.map((x) => x.email)).toContain("phone@example.com");
    expect((await admin.del("/marketing/suppressions/phone@example.com")).status).toBe(404);
  });
});

describe("book-again link", () => {
  async function linkFor() {
    const w = await win(slot());
    const r = await rental(w.D);
    await run(w.at(0));
    const m = sent.find((x) => x.to[0] === r.email)!;
    return { w, r, m, token: tokenIn(m, "renew") };
  }

  it("is valid: same model, address and options, last year's dates + 1 year, resolved on the server", async () => {
    const { w, r, token } = await linkFor();
    const res = await anon.get(`/public/marketing/renew?t=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    expect(res.body.modelId).toBe(modelId);
    expect(res.body.startDate).toBe(mk.addYearsClamped(w.D, 1));
    expect(res.body.endDate).toBe(mk.addYearsClamped(addDays(w.D, 3), 1));
    expect(res.body.options).toEqual([{ id: "extra-cable", quantity: 2 }]);
    expect(res.body.prefill.street).toContain("rue Test");
    expect(res.body.prefill.email).toBe(r.email);
    expect(res.body.language).toBe("fr");
  });

  it("refuses an altered token", async () => {
    const { m, token } = await linkFor();
    const [p, sig] = token.split(".");
    expect((await anon.get(`/public/marketing/renew?t=${encodeURIComponent(`${p}.${sig.slice(0, -2)}AA`)}`)).status).toBe(404);
    const other = Buffer.from(JSON.stringify({ k: "r", s: "11111111-1111-4111-8111-111111111111" })).toString("base64url");
    expect((await anon.get(`/public/marketing/renew?t=${other}.${sig}`)).status).toBe(404);
    expect((await anon.get("/public/marketing/renew?t=nope")).status).toBe(404);
    // the unsubscribe token is not a renew token
    expect((await anon.get(`/public/marketing/renew?t=${encodeURIComponent(tokenIn(m, "t"))}`)).status).toBe(404);
  });

  it("expires, and is limited in uses", async () => {
    const { r, token } = await linkFor();
    expect(await mk.resolveRenew(token, new Date(Date.now() + 3650 * 86400_000))).toEqual({ ok: false, reason: "expired" });
    const [row] = await sendsOf(r.rentalId);
    const fresh = mk.signToken("r", row.id, new Date(Date.now() + 3600_000));
    for (let i = 0; i < mk.RENEW_MAX_USES; i++) expect((await mk.resolveRenew(fresh)).ok).toBe(true);
    expect(await mk.resolveRenew(fresh)).toEqual({ ok: false, reason: "used_up" });
    expect((await anon.get(`/public/marketing/renew?t=${encodeURIComponent(fresh)}`)).status).toBe(410);
  });
});

describe("marketing module access", () => {
  it("every marketing route requires a session and the module permission", async () => {
    for (const [m, u] of [["GET", "/marketing/status"], ["GET", "/marketing/upcoming"], ["GET", "/marketing/sent"], ["PUT", "/marketing/pause"], ["GET", "/marketing/template"], ["PUT", "/marketing/template"], ["POST", "/marketing/preview"], ["GET", "/marketing/suppressions"], ["POST", "/marketing/suppressions"]] as const) {
      expect((await anon.call(m, u, m === "GET" ? undefined : {})).status).toBe(401);
    }
    // "Lecture seule" has no marketing permission
    expect((await reader.get("/marketing/status")).status).toBe(403);
    expect((await reader.put("/marketing/pause", { paused: true })).status).toBe(403);
    expect((await admin.get("/marketing/status")).status).toBe(200);
  });
});

describe("consent checkbox: booking form and customer space", () => {
  const form = (over: Record<string, string> = {}) => {
    const base: Record<string, string> = {
      modelId, startDate: "2099-05-01", endDate: "2099-05-03", company: "Case Inc.", firstName: "Cas", lastName: "Ek", email: "case@example.com", phone: "514-555-0199",
      deliveryStreet: "1 rue Case", deliveryCity: "Laval", deliveryPostalCode: "J7Y 2K1", deliveryProvince: "QC", deliveryCountry: "Canada",
      deliveryTime: "10:00", hasOwnInsurance: "no", language: "fr", consent: "true", website: "", ...over,
    };
    const f = new FormData();
    for (const [k, v] of Object.entries(base)) f.append(k, v);
    return f;
  };

  it("is unchecked by default and stored only when ticked", async () => {
    const a = await anon.post("/public/booking-requests", form({ email: "nocheck@example.com" }));
    expect(a.status).toBe(201);
    const b = await anon.post("/public/booking-requests", form({ email: "checked@example.com", marketingConsent: "true" }));
    expect(b.status).toBe(201);
    const rows = await t.db.select().from(t.schema.bookingRequests);
    expect(rows.find((r) => r.email === "nocheck@example.com")!.marketingConsent).toBe(false);
    expect(rows.find((r) => r.email === "checked@example.com")!.marketingConsent).toBe(true);
  });

  async function acct(method: string, url: string, o: { cookie?: string; body?: unknown } = {}): Promise<{ status: number; body: any; cookie: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const headers: Record<string, string> = { "sec-fetch-site": "same-origin" };
    if (o.cookie) headers.cookie = o.cookie;
    if (o.body !== undefined) headers["content-type"] = "application/json";
    const res = await t.app.request(`/api/account${url}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const m = /arctic_client=([^;]*)/.exec(res.headers.get("set-cookie") ?? "");
    return { status: res.status, body: (await res.json().catch(() => null)) as any, cookie: m && m[1] ? `arctic_client=${m[1]}` : "" };
  }
  async function signIn(email: string) {
    await acct("POST", "/login-link", { body: { email, language: "fr" } });
    const rows = await t.db.select().from(t.schema.emailLog).where(eq(t.schema.emailLog.to, email));
    const token = decodeURIComponent(/[?&]t=([A-Za-z0-9_-]+)/.exec(rows.find((r) => r.context.startsWith("account_link:"))!.body)![1]);
    return (await acct("POST", "/verify", { body: { token } })).cookie;
  }

  it("the customer space shows the box, lets the customer tick it, and withdraw (immediate suppression)", async () => {
    expect((await acct("PUT", "/marketing", { body: { consent: true } })).status).toBe(401);
    const cookie = await signIn("checked@example.com"); // ticked in the booking form above
    expect((await acct("GET", "/me", { cookie })).body.marketingConsent).toBe(true);
    const off = await acct("PUT", "/marketing", { cookie, body: { consent: false } });
    expect(off.body.marketingConsent).toBe(false);
    expect(await mk.isSuppressed("checked@example.com")).toBe(true);
    expect((await acct("GET", "/me", { cookie })).body.marketingConsent).toBe(false);
    const on = await acct("PUT", "/marketing", { cookie, body: { consent: true } });
    expect(on.body.marketingConsent).toBe(true);
    expect(await mk.isSuppressed("checked@example.com")).toBe(false);
  });
});
