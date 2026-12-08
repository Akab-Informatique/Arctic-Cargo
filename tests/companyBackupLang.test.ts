import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import zlib from "node:zlib";
import { ADMIN, boot } from "./helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let rentalId: string;
let customerId: string;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const COMPANY = {
  company_name: "Arctic Cargo inc.", company_street: "10 rue du Froid", company_city: "Lanoraie", company_province: "QC", company_postal: "J0K 1E0",
  company_phone: "514-416-4500", company_email: "facturation@arctic.test", company_neq: "1234567890", company_gst: "123456789 RT0001", company_qst: "1234567890 TQ0001", company_website: "arctic-cargo.com",
};
const importJson = (backup: unknown) => admin.post("/admin/backup/import", { confirm: "REMPLACER", backup });
const pub = (path: string, init: RequestInit = {}) =>
  t.app.request(`/api/public${path}`, { ...init, headers: { "sec-fetch-site": "same-origin", "content-type": "application/json", ...(init.headers as Record<string, string>) } });

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  customerId = (await admin.post("/customers", { company: "Client Co", contactName: "Jeanne", phone: "514-555-0000", email: "c@example.com" })).body.id;
  const trailer = (await admin.post("/trailers", { unitNumber: "CB-1" })).body.id;
  const r = await admin.post("/rentals", { customerId, trailerId: trailer, startAt: "2034-03-01T10:00:00Z", endAt: "2034-03-08T10:00:00Z", deliveryAddress: "1 rue Test, Laval", hasInsuranceProof: false, priceOverrides: { lines: { base: 500 }, reason: "Entente" } });
  expect(r.status).toBe(201);
  rentalId = r.body.id;
});
afterAll(async () => { await t.closeDb(); });

describe("company info on documents", () => {
  it("defaults to name + phone only: no blank lines in the lessor block", async () => {
    const { contractSnapshotData } = await import("../server/lib/rentalDocs.ts");
    const parties = (await contractSnapshotData(rentalId)).sections[0].rows;
    expect(parties[0]).toEqual({ k: "Locateur", v: "Arctic Cargo" });
    expect(parties.find((r) => r.k === "Téléphone du locateur")?.v).toBe("514-416-4500");
    expect(parties.some((r) => /NEQ|TPS|TVQ|Site Web|Adresse du locateur/.test(r.k))).toBe(false);
  });

  it("settings are validated and the lessor block shows every set field", async () => {
    expect((await admin.put("/settings", { company_email: "pas-un-courriel" })).status).toBe(400);
    expect((await admin.put("/settings", { company_name: "  " })).status).toBe(400);
    expect((await admin.put("/settings", COMPANY)).status).toBe(200);
    const { contractSnapshotData, lessorRows } = await import("../server/lib/rentalDocs.ts");
    const fr = (await contractSnapshotData(rentalId)).sections[0].rows;
    const get = (k: string) => fr.find((r) => r.k === k)?.v;
    expect(get("Locateur")).toBe("Arctic Cargo inc.");
    expect(get("Adresse du locateur")).toBe("10 rue du Froid, Lanoraie, QC J0K 1E0");
    expect(get("Courriel du locateur")).toBe("facturation@arctic.test");
    expect(get("NEQ")).toBe("1234567890");
    expect(get("TPS")).toBe("123456789 RT0001");
    expect(get("TVQ")).toBe("1234567890 TQ0001");
    expect(get("Site Web")).toBe("arctic-cargo.com");
    const { loadCompany } = await import("../server/lib/company.ts");
    expect(lessorRows(await loadCompany(), "en").map(([k]) => k)).toEqual(expect.arrayContaining(["Lessor", "Lessor address", "GST", "QST", "Website"]));
  });

  it("quote PDF and email footer carry the company details", async () => {
    const res = await t.app.request(`/api/rentals/${rentalId}/quote-pdf`, { headers: { cookie: admin.cookie, "sec-fetch-site": "same-origin" } });
    expect(res.status).toBe(200);
    const raw = Buffer.from(await res.arrayBuffer()).toString("latin1");
    const text = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((m) => { try { return zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { return ""; } })
      .join("\n").split("\n").filter((l) => /TJ|Tj/.test(l)).map((l) => [...l.matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join("")).join("\n");
    expect(text).toContain("Arctic Cargo inc.");
    expect(text).toContain("TPS : 123456789 RT0001");
    expect(text).toContain("TVQ : 1234567890 TQ0001");
    const { footerText, footerHtml, loadCompany } = await import("../server/lib/company.ts");
    const co = await loadCompany();
    expect(footerText(co, "fr")).toContain("10 rue du Froid, Lanoraie, QC J0K 1E0");
    expect(footerHtml(co, "en")).toContain("GST : 123456789 RT0001");
  });
});

describe("backup keeps signed contracts", () => {
  let sigId: string;
  beforeAll(async () => {
    const [s] = await t.db.insert(t.schema.contractSignatures).values({
      rentalId, tokenHash: "h".repeat(64), status: "signed", lang: "fr", recipientEmail: "c@example.com", expiresAt: new Date("2035-01-01T00:00:00Z"),
      snapshot: { v: 1 }, snapshotPdf: Buffer.from("%PDF-snap"), snapshotSha256: "a".repeat(64), signatureId: "SIG-1", signedAt: new Date("2034-01-01T00:00:00Z"),
      signerName: "Jeanne", signatureKind: "drawn", signaturePng: PNG, signedPdf: Buffer.from("%PDF-signed"), signedPdfSha256: "b".repeat(64),
    }).returning();
    sigId = s.id;
    await t.db.insert(t.schema.contractSignatureEvents).values({ signatureId: sigId, event: "signed", ip: "127.0.0.1", detail: { a: 1 } });
  });

  it("exports the e-signature tables (bytea as base64)", async () => {
    const b = (await admin.get("/admin/backup/export")).body;
    expect(b.tables.contract_signatures).toHaveLength(1);
    expect(b.tables.contract_signature_events).toHaveLength(1);
    expect(Buffer.from(b.tables.contract_signatures[0].signedPdf, "base64").toString()).toBe("%PDF-signed");
  });

  it("round trip restores signed contracts and events byte for byte", async () => {
    const b = (await admin.get("/admin/backup/export")).body;
    expect((await importJson(b)).status).toBe(200);
    const [s] = await t.db.select().from(t.schema.contractSignatures);
    expect(s.id).toBe(sigId);
    expect(s.status).toBe("signed");
    expect(s.signedPdf?.toString()).toBe("%PDF-signed");
    expect(Buffer.compare(s.signaturePng!, PNG)).toBe(0);
    expect(s.signedAt?.toISOString()).toBe("2034-01-01T00:00:00.000Z");
    const ev = await t.db.select().from(t.schema.contractSignatureEvents);
    expect(ev).toHaveLength(1);
    expect(ev[0].detail).toEqual({ a: 1 });
  });

  it("refuses a backup without the signature tables when signed contracts exist (nothing deleted)", async () => {
    const b = (await admin.get("/admin/backup/export")).body;
    const old = { ...b, tables: { ...b.tables } };
    delete old.tables.contract_signatures;
    delete old.tables.contract_signature_events;
    const r = await importJson(old);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("signed_contracts_missing");
    const empty = await importJson({ ...b, tables: { ...b.tables, contract_signatures: [], contract_signature_events: [] } });
    expect(empty.status).toBe(409);
    expect(await t.db.select().from(t.schema.contractSignatures).where(eq(t.schema.contractSignatures.id, sigId))).toHaveLength(1);
    expect(await t.db.select().from(t.schema.rentals)).toHaveLength(1);
  });

  it("accepts an old backup without the tables when no signed contract exists here", async () => {
    const b = (await admin.get("/admin/backup/export")).body;
    await t.db.delete(t.schema.contractSignatures);
    const old = { ...b, tables: { ...b.tables } };
    delete old.tables.contract_signatures;
    delete old.tables.contract_signature_events;
    expect((await importJson(old)).status).toBe(200);
  });
});

describe("public API validation language", () => {
  const msg = async (path: string, init: RequestInit = {}) => ((await (await pub(path, init)).json()) as any).error;
  it("defaults to French", async () => {
    expect(await msg("/quote", { method: "POST", body: "{}" })).toBe("Données invalides");
  });
  it("uses the lang query param, the body language, then Accept-Language", async () => {
    expect(await msg("/quote?lang=en", { method: "POST", body: "{}" })).toBe("Invalid data");
    expect(await msg("/quote", { method: "POST", body: JSON.stringify({ language: "en" }) })).toBe("Invalid data");
    expect(await msg("/quote", { method: "POST", body: JSON.stringify({ lang: "en" }), headers: { "accept-language": "fr-CA" } })).toBe("Invalid data");
    expect(await msg("/quote", { method: "POST", body: "{}", headers: { "accept-language": "en-CA,en;q=0.9" } })).toBe("Invalid data");
    expect(await msg("/quote?lang=fr", { method: "POST", body: "{}", headers: { "accept-language": "en" } })).toBe("Données invalides");
  });
  it("staff API stays French", async () => {
    const r = await admin.post("/customers", {});
    expect(r.body.error).toBe("Données invalides");
  });
});
