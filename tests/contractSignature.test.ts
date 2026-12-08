import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, desc, eq, like } from "drizzle-orm";
import crypto from "node:crypto";
import { ADMIN, boot } from "./helpers.ts";

type Client = InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let t: Awaited<ReturnType<typeof boot>>;
let admin: Client, reader: Client;
let n = 0;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
  await t.makeUser("Lecture seule", "ro-sig@test.local");
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  reader = await t.loggedIn("ro-sig@test.local");
});
beforeEach(async () => { (await import("../server/lib/auth.ts")).resetRateLimits(); });

async function makeRental(opts: { total?: number; email?: string } = {}) {
  n++;
  const cust = (await admin.post("/customers", { company: `Sig Co ${n}`, contactName: "Jeanne Sig", phone: "514-555-0000", email: opts.email ?? `sig${n}@example.com` })).body.id;
  const trailer = (await admin.post("/trailers", { unitNumber: `SIG-${n}` })).body.id;
  const body: Record<string, unknown> = { customerId: cust, trailerId: trailer, startAt: `2034-0${(n % 9) + 1}-01T10:00:00Z`, endAt: `2034-0${(n % 9) + 1}-08T10:00:00Z`, deliveryAddress: "1 rue Test, Laval", hasInsuranceProof: false };
  if (opts.total === 0) { body.totalOverride = 0; body.totalOverrideReason = "Test"; } else body.priceOverrides = { lines: { base: opts.total ?? 500 }, reason: "Entente" };
  const r = await admin.post("/rentals", body);
  expect(r.status).toBe(201);
  return r.body as { id: string; depositAmount: number };
}
async function lastMail(context: string) {
  const [row] = await t.db.select().from(t.schema.emailLog).where(like(t.schema.emailLog.context, context)).orderBy(desc(t.schema.emailLog.at)).limit(1);
  return row;
}
async function tokenOf(rentalId: string) { return /\/signer\/([A-Za-z0-9_-]+)/.exec((await lastMail(`contract_sign:${rentalId}`)).body)![1]; }
async function pub(method: string, url: string, body?: unknown) {
  const res = await t.app.request(`/api/sign${url}`, { method, headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let parsed: any = text; try { parsed = JSON.parse(text); } catch { /* pdf */ } // eslint-disable-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: parsed };
}
async function codeFor(rentalId: string) { return /: (\d{6})/.exec((await lastMail(`contract_code:${rentalId}`)).body)![1]; }
const signBody = (proof: string, extra: Record<string, unknown> = {}) => ({ proof, name: "Jeanne Signataire", company: "Sig Co", title: "Présidente", authorized: true, consent: true, insuranceAck: true, kind: "drawn", signaturePng: PNG, ...extra });
async function fullSign(rentalId: string) {
  const token = await tokenOf(rentalId);
  expect((await pub("POST", `/${token}/code`)).status).toBe(200);
  const v = await pub("POST", `/${token}/verify`, { code: await codeFor(rentalId) });
  expect(v.status).toBe(200);
  return { token, sign: await pub("POST", `/${token}/sign`, signBody(v.body.proof)) };
}
async function rentalRow(id: string) { return (await t.db.select().from(t.schema.rentals).where(eq(t.schema.rentals.id, id)))[0]; }
const sigRow = async (rentalId: string) => (await t.db.select().from(t.schema.contractSignatures).where(eq(t.schema.contractSignatures.rentalId, rentalId)))[0];

describe("contract e-signature", () => {
  it("send -> code -> sign stores the signed PDF and its hash; the link is single-use", async () => {
    const r = await makeRental();
    expect((await reader.post(`/rentals/${r.id}/contract/send`)).status).toBe(403);
    const zero = await makeRental({ total: 0 });
    expect((await admin.post(`/rentals/${zero.id}/contract/send`)).body.code).toBe("zero_total");

    expect((await admin.post(`/rentals/${r.id}/contract/send`)).status).toBe(200);
    let row = await rentalRow(r.id);
    expect(row.contractSentAt).toBeTruthy();
    expect(row.heldAt).toBeTruthy();
    expect((await lastMail(`contract_sign:${r.id}`)).body).toContain("/signer/");
    const token = await tokenOf(r.id);
    let sig = await sigRow(r.id);
    expect(sig.tokenHash).toBe(crypto.createHash("sha256").update(token).digest("hex"));
    expect(sig.snapshotSha256).toBe(crypto.createHash("sha256").update(sig.snapshotPdf).digest("hex"));

    const view = await pub("GET", `/${token}`);
    expect(view.status).toBe(200);
    expect(view.body.contract.blocks.length).toBeGreaterThan(5);
    expect(JSON.stringify(view.body)).not.toMatch(/tokenHash|codeHash|signaturePng/);
    expect((await pub("POST", `/${token}/sign`, signBody("x".repeat(30)))).body.code).toBe("not_verified");
    await pub("POST", `/${token}/code`);
    const v = await pub("POST", `/${token}/verify`, { code: await codeFor(r.id) });
    expect(v.status).toBe(200);
    expect((await pub("POST", `/${token}/sign`, signBody(v.body.proof, { consent: false }))).body.code).toBe("consent_required");
    expect((await pub("POST", `/${token}/sign`, signBody(v.body.proof, { authorized: false }))).body.code).toBe("authority_required");
    expect((await pub("POST", `/${token}/sign`, signBody(v.body.proof, { signaturePng: "data:image/jpeg;base64,AAAA" }))).body.code).toBe("bad_signature_image");
    const big = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(210_000)]).toString("base64")}`;
    expect([400, 413]).toContain((await pub("POST", `/${token}/sign`, signBody(v.body.proof, { signaturePng: big }))).status);

    const ok = await pub("POST", `/${token}/sign`, signBody(v.body.proof));
    expect(ok.status).toBe(200);
    sig = await sigRow(r.id);
    expect(sig.status).toBe("signed");
    expect(sig.signedPdfSha256).toBe(crypto.createHash("sha256").update(sig.signedPdf!).digest("hex"));
    expect(sig.signedPdf!.subarray(0, 5).toString()).toBe("%PDF-");
    expect(sig.signedPdfSha256).not.toBe(sig.snapshotSha256);
    const events = (await t.db.select().from(t.schema.contractSignatureEvents).where(eq(t.schema.contractSignatureEvents.signatureId, sig.id))).map((e) => e.event);
    for (const e of ["sent", "opened", "code_sent", "code_verified", "signed"]) expect(events).toContain(e);
    row = await rentalRow(r.id);
    expect(row.contractSignedAt).toBeTruthy();
    expect(row.status).toBe("tentative");
    expect((await lastMail(`contract_signed:${r.id}`)).body).toContain("Contrat-signe");

    expect((await pub("POST", `/${token}/sign`, signBody(v.body.proof))).body.code).toBe("already_signed");
    expect((await pub("POST", `/${token}/code`)).body.code).toBe("already_signed");
    expect((await pub("GET", `/${token}`)).body.status).toBe("signed");
    expect((await pub("GET", "/" + "a".repeat(43))).status).toBe(404);
    const staffPdf = await t.app.request(`/api/rentals/${r.id}/contract/signed-pdf`, { headers: { cookie: admin.cookie, "sec-fetch-site": "same-origin" } });
    expect(staffPdf.status).toBe(200);
    expect((await t.app.request(`/api/rentals/${r.id}/contract/signed-pdf`, { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(401);
  });

  it("rejects an expired token and a cancelled one", async () => {
    const r = await makeRental();
    await admin.post(`/rentals/${r.id}/contract/send`);
    const token = await tokenOf(r.id);
    await t.db.update(t.schema.contractSignatures).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(t.schema.contractSignatures.rentalId, r.id));
    expect((await pub("GET", `/${token}`)).body.status).toBe("expired");
    expect((await pub("POST", `/${token}/code`)).body.code).toBe("expired");
    expect((await pub("GET", `/${token}/pdf`)).status).toBe(410);
    const r2 = await makeRental();
    await admin.post(`/rentals/${r2.id}/contract/send`);
    const t2 = await tokenOf(r2.id);
    expect((await admin.post(`/rentals/${r2.id}/contract/cancel`)).status).toBe(200);
    expect((await pub("POST", `/${t2}/code`)).body.code).toBe("cancelled");
  });

  it("locks after 5 wrong codes and a resend rotates the link", async () => {
    const r = await makeRental();
    await admin.post(`/rentals/${r.id}/contract/send`);
    const token = await tokenOf(r.id);
    await pub("POST", `/${token}/code`);
    const good = await codeFor(r.id);
    const wrong = good === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await pub("POST", `/${token}/verify`, { code: wrong })).body.code).toBe("bad_code");
    const locked = await pub("POST", `/${token}/verify`, { code: good });
    expect(locked.status).toBe(423);
    expect(locked.body.code).toBe("code_locked");
    expect((await pub("POST", `/${token}/code`)).body.code).toBe("code_too_soon");
    expect((await admin.post(`/rentals/${r.id}/contract/resend`)).status).toBe(200);
    expect((await pub("GET", `/${token}`)).body.status).toBe("cancelled");
    expect((await pub("GET", `/${await tokenOf(r.id)}`)).body.status).toBe("pending");
  });

  it("deposit + signature confirm the rental in either order", async () => {
    const a = await makeRental();
    await admin.post(`/rentals/${a.id}/contract/send`);
    expect((await fullSign(a.id)).sign.status).toBe(200);
    expect((await rentalRow(a.id)).status).toBe("tentative");
    const dep = (await admin.get(`/rentals/${a.id}`)).body.depositAmount;
    expect((await admin.post(`/rentals/${a.id}/payments`, { kind: "deposit", amount: dep, method: "cash" })).status).toBe(201);
    const row = await rentalRow(a.id);
    expect(row.depositPaidAt).toBeTruthy();
    expect(row.status).toBe("confirmed");
    expect((await t.db.select().from(t.schema.auditLog)).some((x) => x.action === "status" && x.entityId === a.id && (x.detail as { to?: string }).to === "confirmed")).toBe(true);

    const b = await makeRental();
    const [req] = await t.db.insert(t.schema.bookingRequests).values({ startDate: "2034-01-01", endDate: "2034-01-08", company: "Req Co", rentalId: b.id, status: "new" }).returning();
    const dep2 = (await admin.get(`/rentals/${b.id}`)).body.depositAmount;
    await admin.post(`/rentals/${b.id}/payments`, { kind: "deposit", amount: dep2, method: "cash" });
    expect((await rentalRow(b.id)).status).toBe("tentative");
    await admin.post(`/rentals/${b.id}/contract/send`);
    await fullSign(b.id);
    expect((await rentalRow(b.id)).status).toBe("confirmed");
    expect((await t.db.select().from(t.schema.bookingRequests).where(eq(t.schema.bookingRequests.id, req.id)))[0].status).toBe("accepted");
    expect((await admin.post(`/rentals/${b.id}/contract/send`)).body.code).toBe("not_provisional");
  });

  it("never releases a held rental automatically (alerts and emails only)", async () => {
    const r = await makeRental();
    await admin.post(`/rentals/${r.id}/contract/send`);
    const old = new Date(Date.now() - 30 * 86400_000);
    await t.db.update(t.schema.rentals).set({ heldAt: old, contractSentAt: old }).where(eq(t.schema.rentals.id, r.id));
    await t.db.update(t.schema.contractSignatures).set({ expiresAt: new Date(Date.now() - 86400_000) }).where(eq(t.schema.contractSignatures.rentalId, r.id));
    await t.db.insert(t.schema.settings).values({ key: "notify_new_rental_emails", value: "staff@example.com" }).onConflictDoNothing();
    const { sendHoldAlertReminders, holdAlertOf } = await import("../server/lib/contracts.ts");
    const { expireHolds } = await import("../server/lib/booking.ts");
    const { sendBalanceReminders } = await import("../server/lib/stripe.ts");
    const far = new Date(Date.now() + 365 * 86400_000);
    expect((await sendHoldAlertReminders(far)).alerted).toBeGreaterThan(0);
    expect((await sendHoldAlertReminders(far)).alerted).toBe(0);
    await expireHolds();
    await sendBalanceReminders(far);
    const row = await rentalRow(r.id);
    expect(row.status).toBe("tentative");
    expect((await t.db.select().from(t.schema.trailerPeriods).where(eq(t.schema.trailerPeriods.rentalId, r.id))).length).toBe(1);
    expect((await t.db.select().from(t.schema.auditLog)).some((x) => x.entityId === r.id && x.action === "hold_release")).toBe(false);
    expect(holdAlertOf(row, 48)).toMatchObject({ contractUnsignedHours: expect.any(Number), depositUnpaidHours: expect.any(Number) });
    const dash = await admin.get("/dashboard");
    expect(dash.body.heldAlerts.some((a: { rentalId: string }) => a.rentalId === r.id)).toBe(true);
    const free = await admin.get(`/availability?start=${encodeURIComponent(row.startAt.toISOString())}&end=${encodeURIComponent(row.endAt.toISOString())}`);
    expect(free.body.some((x: { id: string }) => x.id === row.trailerId)).toBe(false);
  });

  it("manual release needs a reason and the permission, and is audited", async () => {
    const r = await makeRental();
    await admin.post(`/rentals/${r.id}/contract/send`);
    expect((await reader.post(`/rentals/${r.id}/hold/release`, { reason: "Test" })).status).toBe(403);
    expect((await admin.post(`/rentals/${r.id}/hold/release`, {})).status).toBe(400);
    expect((await admin.post(`/rentals/${r.id}/hold/release`, { reason: "   " })).status).toBe(400);
    expect((await rentalRow(r.id)).status).toBe("tentative");
    expect((await admin.post(`/rentals/${r.id}/hold/extend`)).status).toBe(200);
    expect((await admin.post(`/rentals/${r.id}/hold/release`, { reason: "Le client ne répond plus" })).status).toBe(200);
    expect((await rentalRow(r.id)).status).toBe("cancelled");
    expect((await t.db.select().from(t.schema.trailerPeriods).where(eq(t.schema.trailerPeriods.rentalId, r.id))).length).toBe(0);
    const a = (await t.db.select().from(t.schema.auditLog).where(and(eq(t.schema.auditLog.entityId, r.id), eq(t.schema.auditLog.action, "hold_release"))))[0];
    expect(a.detail).toMatchObject({ reason: "Le client ne répond plus" });
    expect((await pub("GET", `/${await tokenOf(r.id)}`)).body.status).toBe("cancelled");
  });

  it("a signed contract cannot be altered (SQL trigger), its PDF hash is checked, and its rental cannot be deleted", async () => {
    const r = await makeRental();
    expect((await admin.post(`/rentals/${r.id}/contract/send`)).status).toBe(200);
    expect((await fullSign(r.id)).sign.status).toBe(200);
    const sig = await sigRow(r.id);
    const S = t.schema.contractSignatures;
    for (const patch of [{ signedPdf: Buffer.from("%PDF-forged") }, { signerName: "Someone Else" }, { status: "pending" as const }, { snapshotSha256: "0".repeat(64) }]) {
      await expect(t.db.update(S).set(patch).where(eq(S.id, sig.id))).rejects.toThrow();
    }
    await expect(t.db.update(t.schema.contractSignatureEvents).set({ event: "x" }).where(eq(t.schema.contractSignatureEvents.signatureId, sig.id))).rejects.toThrow();
    const del = await admin.del(`/rentals/${r.id}`);
    expect(del.status).toBe(409);
    expect(del.body.code).toBe("contract_signed");
    expect((await t.app.request(`/api/rentals/${r.id}/contract/signed-pdf`, { headers: { cookie: admin.cookie, "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });
});
