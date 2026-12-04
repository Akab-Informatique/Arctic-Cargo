import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import zlib from "node:zlib";
import Stripe from "stripe";
import { ADMIN, boot } from "./helpers.ts";

const SK = "sk_test_abc123DEF456";
type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client, reader: Client;
let create: ReturnType<typeof vi.fn>;
let customerId: string, trailerId: string, rentalId: string, zeroId: string, noMailId: string;
const mailjetCalls: { Attachments?: { ContentType: string; Filename: string; Base64Content: string }[]; To: { Email: string }[]; TextPart: string; Subject: string }[] = [];

/** Raw PDF bytes of a staff GET (Client.call decodes as text). */
async function pdf(client: Client, url: string) {
  const res = await t.app.request(`/api${url}`, { headers: { cookie: client.cookie, "sec-fetch-site": "same-origin" } });
  return { status: res.status, type: res.headers.get("content-type"), bytes: Buffer.from(await res.arrayBuffer()) };
}
/** All text shown by a pdfkit document (inflates streams, decodes the hex strings of the standard fonts). */
function pdfText(bytes: Buffer): string {
  const raw = bytes.toString("latin1");
  const out: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let s: string;
    try { s = zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { continue; }
    for (const line of s.split("\n")) {
      if (!/TJ|Tj/.test(line)) continue;
      out.push([...line.matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join(""));
    }
  }
  return out.join("\n");
}

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  await t.makeUser("Lecture seule", "ro-docs@test.local");
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  reader = await t.loggedIn("ro-docs@test.local");
  customerId = (await admin.post("/customers", { company: "Client Docs", contactName: "Jeanne Docs", phone: "514-555-0000", email: "docs@example.com" })).body.id;
  trailerId = (await admin.post("/trailers", { unitNumber: "DOC-1" })).body.id;
  const r = await admin.post("/rentals", {
    customerId, trailerId, startAt: "2033-06-01T10:00:00Z", endAt: "2033-06-08T10:00:00Z", deliveryAddress: "123 rue du Test, Laval",
    hasInsuranceProof: false, priceOverrides: { lines: { base: 500 }, reason: "Entente" },
  });
  expect(r.status).toBe(201);
  rentalId = r.body.id;
  const base = { customerId, trailerId, status: "tentative" as const };
  [zeroId] = (await t.db.insert(t.schema.rentals).values({ ...base, startAt: new Date("2033-07-01T10:00:00Z"), endAt: new Date("2033-07-05T10:00:00Z") }).returning()).map((x) => x.id);
  const noMailCustomer = (await admin.post("/customers", { company: "Sans courriel" })).body.id;
  [noMailId] = (await t.db.insert(t.schema.rentals).values({ ...base, customerId: noMailCustomer, startAt: new Date("2033-08-01T10:00:00Z"), endAt: new Date("2033-08-05T10:00:00Z"), totalOverride: "1000.00" }).returning()).map((x) => x.id);

  const stripe = new Stripe(SK);
  create = vi.fn(async (p: Stripe.Checkout.SessionCreateParams) => ({ id: `cs_test_docs_${create.mock.calls.length}`, url: `https://checkout.stripe.test/c/${create.mock.calls.length}`, expires_at: p.expires_at }));
  (stripe.checkout.sessions as unknown as Record<string, unknown>).create = create;
  (stripe.checkout.sessions as unknown as Record<string, unknown>).expire = vi.fn(async () => ({}));
  const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
  setStripeClientForTests(stripe);
  vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
    const msg = JSON.parse(String(init.body)).Messages[0];
    mailjetCalls.push(msg);
    return new Response(JSON.stringify({ Messages: [{ Status: "success", To: [{ Email: "a@b.c", MessageID: 1 }] }] }), { status: 200 });
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  const { setStripeClientForTests } = await import("../server/lib/stripe.ts");
  setStripeClientForTests(null);
  await t.closeDb();
});

const enableStripe = () => admin.put("/integrations/stripe", { enabled: true, secrets: { secretKey: SK, webhookSecret: "whsec_testsecret123" } });
const enableMail = () => admin.put("/integrations/mailjet", {
  enabled: true, config: { senderEmail: "no-reply@arctic.test", senderName: "Arctic Cargo", replyTo: "info@arctic.test" }, secrets: { apiKey: "key-abcdef1234", secretKey: "secret-wxyz9876" },
});

describe("PDF endpoints", () => {
  it("quote PDF: application/pdf with the overridden totals", async () => {
    const r = await pdf(admin, `/rentals/${rentalId}/quote-pdf`);
    expect(r.status).toBe(200);
    expect(r.type).toBe("application/pdf");
    expect(r.bytes.subarray(0, 4).toString()).toBe("%PDF");
    const rental = (await admin.get(`/rentals/${rentalId}`)).body;
    const txt = pdfText(r.bytes);
    expect(rental.pricing.lines.find((l: { kind: string }) => l.kind === "base")).toMatchObject({ overridden: true, amount: 500 });
    const money = (n: number) => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(n).replace(/[  ]/g, " ");
    expect(txt).toContain(money(500));
    expect(txt).toContain(money(rental.pricing.total));
    expect(txt).toContain(money(rental.depositAmount));
    expect(txt).toContain("Client Docs");
    expect(txt).toContain("123 rue du Test, Laval");
    expect(txt).toContain("TPS");
  });

  it("contract PDF: application/pdf, details page and verbatim contract text", async () => {
    const r = await pdf(reader, `/rentals/${rentalId}/contract-pdf`);
    expect(r.status).toBe(200);
    expect(r.type).toBe("application/pdf");
    const txt = pdfText(r.bytes);
    expect(txt).toContain("tails de la location");
    expect(txt).toContain("CONDITIONS G");
    expect(txt).toContain("Signature");
    const { contractBlocks } = await import("../server/lib/rentalDocs.ts");
    for (const lang of ["fr", "en"]) {
      const blocks = contractBlocks(lang);
      expect(blocks.some((b) => b.kind === "h2" && b.text.startsWith("1."))).toBe(true);
      expect(blocks.map((b) => b.text).join("\n")).not.toMatch(/\[(Logo|Photo)/);
    }
  });

  it("needs rentals.view", async () => {
    expect((await new t.Client().get(`/rentals/${rentalId}/quote-pdf`)).status).toBe(401);
    expect((await new t.Client().get(`/rentals/${rentalId}/contract-pdf`)).status).toBe(401);
  });
});

describe("send the deposit link", () => {
  it("is blocked until Stripe and Mailjet are configured", async () => {
    let s = (await admin.get(`/rentals/${rentalId}/deposit-link`)).body;
    expect(s).toMatchObject({ canSend: false, reason: "stripe_not_configured" });
    expect((await admin.post(`/rentals/${rentalId}/deposit-link`)).status).toBe(409);
    expect((await enableStripe()).status).toBe(200);
    s = (await admin.get(`/rentals/${rentalId}/deposit-link`)).body;
    expect(s).toMatchObject({ canSend: false, reason: "mail_not_configured" });
    expect((await enableMail()).status).toBe(200);
    s = (await admin.get(`/rentals/${rentalId}/deposit-link`)).body;
    expect(s.canSend).toBe(true);
    expect(s.email).toBe("docs@example.com");
  });

  it("blocks a total of 0 and a customer without email", async () => {
    const z = await admin.post(`/rentals/${zeroId}/deposit-link`);
    expect(z.status).toBe(409);
    expect(z.body.code).toBe("zero_total");
    expect((await admin.get(`/rentals/${zeroId}/deposit-link`)).body).toMatchObject({ canSend: false, reason: "zero_total" });
    const n = await admin.post(`/rentals/${noMailId}/deposit-link`);
    expect(n.status).toBe(409);
    expect(n.body.code).toBe("no_email");
    expect(create).not.toHaveBeenCalled();
    expect(mailjetCalls).toHaveLength(0);
  });

  it("needs rentals.edit", async () => {
    expect((await reader.post(`/rentals/${rentalId}/deposit-link`)).status).toBe(403);
    expect(mailjetCalls).toHaveLength(0);
  });

  it("creates the link, emails it with 2 PDFs, audits and records the send; a second send reuses the link", async () => {
    const st = (await admin.get(`/rentals/${rentalId}/deposit-link`)).body;
    const r = await admin.post(`/rentals/${rentalId}/deposit-link`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sentTo: "docs@example.com", reused: false });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(Math.round(st.amount * 100));
    expect(mailjetCalls).toHaveLength(1);
    const m = mailjetCalls[0];
    expect(m.To[0].Email).toBe("docs@example.com");
    expect(m.TextPart).toContain("https://checkout.stripe.test/c/");
    expect(m.Attachments).toHaveLength(2);
    expect(m.Attachments!.every((a) => a.ContentType === "application/pdf" && Buffer.from(a.Base64Content, "base64").subarray(0, 4).toString() === "%PDF")).toBe(true);
    const row = (await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, rentalId)))[0];
    expect(row.depositLinkSentAt).toBeInstanceOf(Date);
    expect(row.depositLinkSentTo).toBe("docs@example.com");
    const audit = (await t.db.select().from(t.schema.auditLog)).filter((a) => a.action === "deposit_link_send" && a.entityId === rentalId);
    expect(audit).toHaveLength(1);
    expect((await admin.get(`/rentals/${rentalId}`)).body.depositLinkSentAt).toBeTruthy();

    const again = await admin.post(`/rentals/${rentalId}/deposit-link`);
    expect(again.body.reused).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(mailjetCalls).toHaveLength(2);
  });
});
