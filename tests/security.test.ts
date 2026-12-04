import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let anon: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let modelId: string;
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
let seq = 0;

function form(over: Record<string, string> = {}) {
  const base: Record<string, string> = {
    modelId, startDate: addDays(20 + seq), endDate: addDays(22 + seq), company: "Acme", firstName: "Jeanne", lastName: "Client",
    email: `u${seq}@acme.example`, phone: `514-555-${String(2000 + seq)}`, deliveryStreet: "2 rue Livraison", deliveryCity: "Laval", deliveryPostalCode: "J7Y 2K1",
    deliveryProvince: "QC", deliveryCountry: "Canada", deliveryTime: "10:00", hasOwnInsurance: "no", language: "fr", consent: "true", website: "", ...over,
  };
  seq++;
  const f = new FormData();
  for (const [k, v] of Object.entries(base)) f.append(k, v);
  return f;
}
const book = (over?: Record<string, string>) => anon.post("/public/booking-requests", form(over));
const quoteBody = () => ({
  firstName: "A", lastName: "B", phone: "514-555-0199", modelId, startDate: addDays(30), endDate: addDays(33), postalCode: "J7Y 2K1",
  street: "2 rue", city: "Laval", province: "QC", country: "Canada", hasOwnInsurance: false, language: "fr",
});

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  anon = new t.Client();
  await publishBigZone(admin);
  const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Gros modèle", description: "x", lengthFt: 20, widthFt: 8 }).returning();
  modelId = m.id;
  await t.db.insert(t.schema.trailers).values(Array.from({ length: 8 }, (_, i) => ({ unitNumber: `SEC-${i}`, modelId: m.id })));
});
afterAll(async () => { await t.closeDb(); });
beforeEach(async () => {
  const { resetRateLimits } = await import("../server/lib/auth.ts");
  resetRateLimits();
  const { eq, and } = await import("drizzle-orm");
  await t.db.delete(t.schema.trailerPeriods).where(eq(t.schema.trailerPeriods.kind, "hold"));
  await t.db.update(t.schema.bookingRequests).set({ status: "expired" }).where(and(eq(t.schema.bookingRequests.type, "booking"), eq(t.schema.bookingRequests.status, "new")));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("client IP (TRUST_PROXY)", () => {
  it("resolves per mode", async () => {
    const { resolveClientIp } = await import("../server/lib/auth.ts");
    const h = (m: Record<string, string>) => (n: string) => m[n];
    const hdr = { "x-forwarded-for": "6.6.6.6, 1.1.1.1, 2.2.2.2", "cf-connecting-ip": "9.9.9.9" };
    expect(resolveClientIp("false", h(hdr), () => "10.0.0.1")).toBe("10.0.0.1");
    expect(resolveClientIp("cloudflare", h(hdr), () => "10.0.0.1")).toBe("9.9.9.9");
    expect(resolveClientIp("cloudflare", h({}), () => "10.0.0.1")).toBe("10.0.0.1");
    expect(resolveClientIp("1", h(hdr), () => "10.0.0.1")).toBe("2.2.2.2");
    expect(resolveClientIp("2", h(hdr), () => "10.0.0.1")).toBe("1.1.1.1");
    expect(resolveClientIp("5", h(hdr), () => "10.0.0.1")).toBe("10.0.0.1");
  });
});

describe("hold caps fall back to a callback request", () => {
  it("per email: the third open hold becomes a callback (still 201, never 'unavailable')", async () => {
    const email = "same@acme.example";
    expect((await book({ email })).body.outcome).toBe("held");
    expect((await book({ email })).body.outcome).toBe("held");
    const third = await book({ email });
    expect(third.status).toBe(201);
    expect(third.body.outcome).toBe("callback");
  });

  it("per phone", async () => {
    const phone = "514-555-7777";
    await book({ phone });
    await book({ phone });
    expect((await book({ phone })).body.outcome).toBe("callback");
  });

  it("per model: at most 50% of the active trailers", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < 5; i++) outcomes.push((await book()).body.outcome);
    expect(outcomes.filter((o) => o === "held")).toHaveLength(4);
    expect(outcomes[4]).toBe("callback"); // the public booking route is limited to 5 per hour per IP
  });

  it("start date beyond the booking window", async () => {
    const r = await book({ startDate: addDays(200), endDate: addDays(203) });
    expect(r.status).toBe(201);
    expect(r.body.outcome).toBe("callback");
  });
});

describe("Cloudflare Turnstile", () => {
  async function enable(on: boolean) {
    const { encryptSecret } = await import("../server/lib/secrets.ts");
    const values = { provider: "turnstile", config: { siteKey: "0xSITE" }, secrets: { secretKey: encryptSecret("0xSECRET") }, enabled: on, updatedAt: new Date() };
    await t.db.insert(t.schema.integrations).values(values).onConflictDoUpdate({ target: t.schema.integrations.provider, set: values });
  }
  const mockCf = (success: boolean) => {
    const f = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify({ success, "error-codes": success ? [] : ["invalid-input-response"] })));
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("is skipped when disabled / not configured", async () => {
    await enable(false);
    const f = mockCf(false);
    expect((await anon.post("/public/quote", quoteBody())).status).toBe(200);
    expect(f).not.toHaveBeenCalled();
    expect((await anon.get("/public/config")).body).toEqual({ turnstile: { enabled: false, siteKey: "" } });
  });

  it("requires a valid token when enabled; a good quote sets a short-lived pass cookie", async () => {
    await enable(true);
    expect((await anon.get("/public/config")).body).toEqual({ turnstile: { enabled: true, siteKey: "0xSITE" } });
    const none = await anon.post("/public/quote", quoteBody());
    expect(none.status).toBe(403);
    expect(none.body.code).toBe("captcha_required");

    mockCf(false);
    anon.extraHeaders = { "x-turnstile-token": "bad" };
    const bad = await anon.post("/public/quote", quoteBody());
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe("captcha_failed");

    const f = mockCf(true);
    anon.extraHeaders = { "x-turnstile-token": "good" };
    const ok = await anon.post("/public/quote", quoteBody());
    expect(ok.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
    const sent = (f.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body;
    expect(sent.get("secret")).toBe("0xSECRET");
    expect(sent.get("response")).toBe("good");
    const pass = /ac_ts=([^;]+)/.exec(ok.headers.get("set-cookie") ?? "")?.[1];
    expect(pass).toBeTruthy();

    // No token, but the pass cookie: allowed on /quote, still refused on the booking.
    anon.extraHeaders = { cookie: `ac_ts=${pass}` };
    anon.cookie = "";
    expect((await anon.post("/public/quote", quoteBody())).status).toBe(200);
    expect((await anon.post("/public/booking-requests", form())).status).toBe(403);
    anon.extraHeaders = {};
    await enable(false);
  });

  it("protects the booking submit and the quote email too", async () => {
    await enable(true);
    mockCf(true);
    anon.extraHeaders = { "x-turnstile-token": "good" };
    expect((await anon.post("/public/booking-requests", form())).status).toBe(201);
    anon.extraHeaders = {};
    expect((await anon.post("/public/booking-requests", form())).body.code).toBe("captcha_required");
    expect((await anon.post("/public/quote/Q-1/email", { token: "x", email: "a@b.co" })).body.code).toBe("captcha_required");
    await enable(false);
  });
});

describe("security headers", () => {
  it("denies framing everywhere except the public booking pages", async () => {
    const api = await t.app.request("/api/health");
    expect(api.headers.get("x-frame-options")).toBe("DENY");
    const csp = api.headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("tile.openstreetmap.org");
    expect(api.headers.get("x-content-type-options")).toBe("nosniff");
    expect(api.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect((await t.app.request("/login")).headers.get("x-frame-options")).toBe("DENY");
    for (const p of ["/reserver", "/book", "/paiement/merci", "/payment/thanks"]) {
      const r = await t.app.request(p);
      expect(r.headers.get("x-frame-options"), p).toBeNull();
      expect(r.headers.get("content-security-policy"), p).toContain("frame-ancestors https://arctic-cargo.com https://www.arctic-cargo.com");
    }
  });
});

describe("security headers: /anatomie", () => {
  it("lets the booking page iframe /anatomie/* from 'self', frameable by self and embed origins only", async () => {
    const r = await t.app.request("/anatomie/remorque.html");
    const csp = r.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors 'self' https://arctic-cargo.com https://www.arctic-cargo.com");
    expect(csp).toContain("frame-src 'self' https://challenges.cloudflare.com");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(r.headers.get("x-frame-options")).toBeNull();
    const page = (await t.app.request("/reserver")).headers.get("content-security-policy")!;
    expect(page).toContain("frame-src 'self' ");
    const api = (await t.app.request("/api/health")).headers.get("content-security-policy")!;
    expect(api).toContain("frame-ancestors 'none'");
    expect((await t.app.request("/anatomie")).headers.get("x-frame-options")).toBe("DENY");
  });
});

describe("CSRF", () => {
  const login = (headers: Record<string, string>, body = JSON.stringify({ email: "x@y.co", password: "whatever-1" })) =>
    t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

  it("rejects cross-site state-changing requests, accepts same-origin and non-browser clients", async () => {
    expect((await login({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await login({ "sec-fetch-site": "same-site" })).status).toBe(403);
    expect((await login({ origin: "https://evil.example" })).status).toBe(403);
    expect((await login({ "sec-fetch-site": "same-origin" })).status).toBe(401);
    expect((await login({ origin: "http://localhost:5173" })).status).toBe(401);
    expect((await login({})).status).toBe(401);
    expect((await t.app.request("/api/health", { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(200);
  });

  it("lets API-key bearer requests and the Stripe webhook through the CSRF check", async () => {
    const r = await t.app.request("/api/rentals", { method: "POST", headers: { "sec-fetch-site": "cross-site", authorization: "Bearer ac_live_nope", "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(401); // reaches API-key auth, not the CSRF 403
    const w = await t.app.request("/api/stripe/webhook", { method: "POST", headers: { "sec-fetch-site": "cross-site" }, body: "{}" });
    expect(w.status).not.toBe(403);
  });

  it("requires a JSON content type for JSON bodies", async () => {
    const r = await login({ "content-type": "text/plain" });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { code: string }).code).toBe("bad_content_type");
  });
});

describe("customer email caps", () => {
  it("skips the customer email over the per-recipient cap but still notifies staff", async () => {
    const email = "capped@acme.example";
    await t.db.insert(t.schema.emailLog).values([1, 2, 3].map((i) => ({ to: email, subject: "old", body: "", status: "logged" as const, context: `booking_request_customer:old${i}` })));
    const r = await book({ email });
    expect(r.status).toBe(201);
    const logs = await t.db.select().from(t.schema.emailLog);
    const id = (await t.db.select().from(t.schema.bookingRequests)).find((x) => x.email === email)!.id;
    expect(logs.some((l) => l.context === `booking_request:${id}`)).toBe(true);
    expect(logs.some((l) => l.context === `booking_request_customer:${id}`)).toBe(false);
  });

  it("applies the global daily cap", async () => {
    const { publicEmailAllowed, MAX_CUSTOMER_EMAILS_PER_DAY } = await import("../server/lib/limits.ts");
    const have = (await t.db.select().from(t.schema.emailLog)).filter((l) => l.context.startsWith("booking_request_customer:") || l.context.startsWith("quote:")).length;
    await t.db.insert(t.schema.emailLog).values(Array.from({ length: MAX_CUSTOMER_EMAILS_PER_DAY - have }, (_, i) => ({ to: `bulk${i}@x.example`, subject: "s", body: "", status: "logged" as const, context: "quote:bulk" })));
    expect(await publicEmailAllowed("fresh@x.example")).toBe(false);
  });
});

describe("OAuth / MCP hardening", () => {
  it("caps registered clients and prunes unused ones", async () => {
    const { MAX_CLIENTS } = await import("../server/lib/oauth.ts");
    const old = new Date(Date.now() - 40 * 86400_000);
    await t.db.insert(t.schema.oauthClients).values(Array.from({ length: MAX_CLIENTS }, (_, i) => ({ id: `old-${i}`, name: "x", redirectUris: ["https://a.example/cb"], createdAt: old })));
    const post = () => t.app.request("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "n", redirect_uris: ["https://a.example/cb"] }) });
    // Full of stale, unused clients: registration prunes them and succeeds.
    expect((await post()).status).toBe(201);
    // Now full of fresh clients: refused.
    await t.db.insert(t.schema.oauthClients).values(Array.from({ length: MAX_CLIENTS }, (_, i) => ({ id: `new-${i}`, name: "x", redirectUris: ["https://a.example/cb"] })));
    expect((await post()).status).toBe(429);
  });

  it("validates the resource parameter", async () => {
    const { checkAuthorize, mcpUrl } = await import("../server/lib/oauth.ts");
    const [c] = await t.db.insert(t.schema.oauthClients).values({ id: "res-client", name: "r", redirectUris: ["https://a.example/cb"] }).returning();
    const p = { client_id: c.id, redirect_uri: "https://a.example/cb", response_type: "code", code_challenge: "A".repeat(43), code_challenge_method: "S256", state: "s" };
    expect(await checkAuthorize({ ...p, resource: "https://evil.example/mcp" })).toMatchObject({ ok: false, error: "invalid_target" });
    expect((await checkAuthorize({ ...p, resource: mcpUrl() })).ok).toBe(true);
    expect((await checkAuthorize({ ...p, resource: `${mcpUrl()}/` })).ok).toBe(true);
    expect((await checkAuthorize(p)).ok).toBe(true);
  });
});

describe("misc hardening", () => {
  it("phone validation counts digits (regex \\D)", async () => {
    expect((await anon.post("/public/quote", { ...quoteBody(), phone: "(514) 555-01" })).status).toBe(400);
    expect((await anon.post("/public/quote", { ...quoteBody(), phone: "dddddddddd" })).status).toBe(400);
    expect((await anon.post("/public/quote", { ...quoteBody(), phone: "514 555 0199" })).status).toBe(200);
  });

  it("limits public JSON bodies to 64 KB", async () => {
    const r = await anon.post("/public/quote", { ...quoteBody(), company: "x".repeat(70_000) });
    expect(r.status).toBe(413);
  });

  it("prunes expired rate-limit buckets", async () => {
    const a = await import("../server/lib/auth.ts");
    a.resetRateLimits();
    for (let i = 0; i < 20; i++) a.rateHit(`k${i}`);
    expect(a.bucketCount()).toBe(20);
    a.pruneBuckets(Date.now() + 25 * 3600_000, true);
    expect(a.bucketCount()).toBe(0);
  });

  it("the Administrateur role requires 2FA", async () => {
    const admins = (await t.db.select().from(t.schema.roles)).filter((x) => x.name === "Administrateur");
    expect(admins[0].requireTotp).toBe(true);
  });
});
