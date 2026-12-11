// Customer space (/compte): magic-link sign-in and the signed-in customer's own rentals, documents, payments and re-orders.
// Staff routes never accept a customer session and these routes never accept a staff session (separate cookie and tables).
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { clientIp, rateHit, rateLimit } from "../lib/auth.ts";
import { HttpError, param, readJson, requestLang } from "../lib/http.ts";
import { asUnitKind } from "../../shared/unitKind.ts";
import { optionsOf } from "../../shared/pricingConfig.ts";
import { financeFor, effectiveTotal } from "../lib/finance.ts";
import { configFor, versionRow } from "../lib/pricingVersions.ts";
import { quotePdf } from "../lib/quotes.ts";
import { rentalContractPdf, rentalQuotePdf } from "../lib/rentalDocs.ts";
import { signedPdfOf } from "../lib/contracts.ts";
import { createPaymentLink, loadStripeConfig } from "../lib/stripe.ts";
import { requireTurnstile } from "../lib/turnstile.ts";
import {
  consumeLoginToken, createCustomerSession, destroyCustomerSession, normEmail, ownedRental, ownedRentals, requireCustomer, sendLoginLink,
  upsertAccount, type CustomerEnv,
} from "../lib/customerAuth.ts";

export const accountRoutes = new Hono<CustomerEnv>();

const tooBig = () => { throw new HttpError(413, "Requête trop volumineuse", "payload_too_large"); };
accountRoutes.use("*", bodyLimit({ maxSize: 16 * 1024, onError: tooBig }));

const ip = (c: Context) => clientIp(c) || "unknown";
function limit(key: string, max: number, windowMs: number) {
  if (!rateLimit(key, max, windowMs)) throw new HttpError(429, "Trop de requêtes, réessayez plus tard", "rate_limited");
  rateHit(key);
}

// ── Sign-in (public: no session needed) ──────────────────────────────────────────────────────────────────────────
const emailBody = z.object({ email: z.string().trim().email().max(200), language: z.enum(["fr", "en"]).optional() });

/**
 * Asks for a sign-in link. Always answers { ok: true }: the response never says whether the address is known (no account oracle).
 * The same call creates the account the first time the link is used.
 */
accountRoutes.post("/login-link", async (c) => {
  limit(`acct-link-ip:${ip(c)}`, 10, 3600_000);
  await requireTurnstile(c);
  const b = await readJson(c, emailBody);
  const email = normEmail(b.email);
  limit(`acct-link-email:${email}`, 3, 3600_000);
  const lang = b.language ?? (await requestLang(c));
  await sendLoginLink(email, lang, ip(c)).catch((e) => console.error("[account] lien de connexion impossible :", e instanceof Error ? e.message : e));
  return c.json({ ok: true });
});

/** Confirms the emailed token (POST: a link scanner doing a GET cannot burn it). Single use. Opens the customer session. */
accountRoutes.post("/verify", async (c) => {
  limit(`acct-verify:${ip(c)}`, 20, 15 * 60_000);
  const b = await readJson(c, z.object({ token: z.string().min(10).max(200) }));
  const t = await consumeLoginToken(b.token);
  if (!t) throw new HttpError(400, "Lien invalide ou expiré", "invalid_token");
  const account = await upsertAccount(t.email, t.language);
  await createCustomerSession(c, account.id);
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, email: account.email, language: account.language });
});

accountRoutes.post("/logout", async (c) => {
  await destroyCustomerSession(c);
  return c.json({ ok: true });
});

// ── Everything below needs a customer session ────────────────────────────────────────────────────────────────────
accountRoutes.use("*", requireCustomer);

type BR = typeof schema.bookingRequests.$inferSelect;

/** Details to prefill the booking form: from the most recent request made with this email, else from the customer record. */
async function prefillFor(email: string) {
  const [r] = await db().select().from(schema.bookingRequests).where(sql`lower(${schema.bookingRequests.email}) = ${email}`).orderBy(desc(schema.bookingRequests.createdAt)).limit(1);
  if (r) return prefillOf(r);
  const [cu] = await db().select().from(schema.customers).where(sql`lower(${schema.customers.email}) = ${email}`).orderBy(desc(schema.customers.createdAt)).limit(1);
  if (!cu) return null;
  const [first, ...rest] = cu.contactName.trim().split(/\s+/);
  return { firstName: first ?? "", lastName: rest.join(" "), phone: cu.phone, company: cu.company, street: "", city: "", postalCode: "", province: "QC", country: "Canada", ownInsurance: false };
}
const prefillOf = (r: BR) => ({
  firstName: r.firstName, lastName: r.lastName, phone: r.phone, company: r.company,
  street: r.deliveryStreet, city: r.deliveryCity, postalCode: r.deliveryPostalCode, province: r.deliveryProvince || "QC", country: r.deliveryCountry || "Canada",
  ownInsurance: r.hasOwnInsurance,
});

accountRoutes.get("/me", async (c) => {
  const a = c.get("customer").account;
  return c.json({ email: a.email, language: a.language, prefill: await prefillFor(a.email) });
});

type Phase = "upcoming" | "current" | "past" | "cancelled";
const phaseOf = (status: string, start: Date, end: Date, now = new Date()): Phase =>
  status === "cancelled" ? "cancelled" : end <= now || status === "closed" || status === "picked_up" ? "past" : start <= now ? "current" : "upcoming";

/** The rentals (past, current, upcoming) and the requests still waiting for validation, all carrying the confirmed email. */
accountRoutes.get("/rentals", async (c) => {
  const a = c.get("customer").account;
  const rows = await ownedRentals(a.email);
  const fins = await financeFor(rows);
  const trailers = rows.length ? await db().select({ id: schema.trailers.id, unit: schema.trailers.unitNumber, model: schema.trailerModels.name, kind: schema.trailerModels.kind }).from(schema.trailers)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId)).where(inArray(schema.trailers.id, [...new Set(rows.map((r) => r.trailerId))])) : [];
  const sigs = rows.length ? await db().select({ rentalId: schema.contractSignatures.rentalId, status: schema.contractSignatures.status }).from(schema.contractSignatures).where(inArray(schema.contractSignatures.rentalId, rows.map((r) => r.id))) : [];
  const stripeOn = !!(await loadStripeConfig().catch(() => null))?.enabled;
  const reqs = await db().select().from(schema.bookingRequests).where(sql`lower(${schema.bookingRequests.email}) = ${a.email}`).orderBy(desc(schema.bookingRequests.createdAt));
  const rentals = rows.map((r) => {
    const t = trailers.find((x) => x.id === r.trailerId);
    const f = fins.get(r.id)!;
    const phase = phaseOf(r.status, r.startAt, r.endAt);
    return {
      kind: "rental" as const, id: r.id, status: r.status, phase, startAt: r.startAt, endAt: r.endAt, address: r.deliveryAddress,
      unit: t?.unit ?? "", modelName: t?.model ?? "", unitKind: asUnitKind(t?.kind), total: effectiveTotal(r),
      amountPaid: f.amountPaid, balanceDue: f.balanceDue, depositDue: f.depositDue, paymentStatus: f.paymentStatus,
      contractSigned: !!r.contractSignedAt || sigs.some((s) => s.rentalId === r.id && s.status === "signed"),
      canPay: { online: stripeOn && r.status !== "cancelled" && f.balanceDue > 0, deposit: f.depositDue > 0, balance: f.balanceDue > 0 },
      documents: { quote: true, contract: r.status !== "cancelled" },
      awaitingTransfer: f.depositDue > 0 && r.status !== "cancelled" && reqs.some((q) => q.rentalId === r.id && q.paymentMethod === "transfer"),
    };
  }).sort((x, y) => y.startAt.getTime() - x.startAt.getTime());
  const requests = reqs.filter((r) => !r.rentalId && r.status === "new" && r.type === "booking").map((r) => ({
    kind: "request" as const, id: r.id, reference: r.id.slice(0, 8).toUpperCase(), startDate: r.startDate, endDate: r.endDate, address: r.deliveryAddress,
    hasQuote: !!r.quoteId,
  }));
  return c.json({ rentals, requests });
});

const pdf = (c: Context, f: { pdf: Buffer; filename: string }) =>
  c.body(new Uint8Array(f.pdf), 200, { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${f.filename}"`, "Cache-Control": "no-store" });

accountRoutes.get("/rentals/:id/quote-pdf", async (c) => {
  const r = await ownedRental(c.get("customer").account.email, param(c));
  return pdf(c, await rentalQuotePdf(r.id));
});

/** The signed contract when there is one, otherwise the contract as it stands. */
accountRoutes.get("/rentals/:id/contract-pdf", async (c) => {
  const r = await ownedRental(c.get("customer").account.email, param(c));
  if (r.status === "cancelled") throw new HttpError(404, "Introuvable", "not_found");
  return pdf(c, await signedPdfOf(r.id).catch(() => rentalContractPdf(r.id)));
});

/** Quote of a request not yet turned into a rental. */
accountRoutes.get("/requests/:id/quote-pdf", async (c) => {
  const email = c.get("customer").account.email;
  const [r] = await db().select().from(schema.bookingRequests).where(and(eq(schema.bookingRequests.id, param(c)), sql`lower(${schema.bookingRequests.email}) = ${email}`));
  if (!r?.quoteId) throw new HttpError(404, "Introuvable", "not_found");
  const [q] = await db().select().from(schema.quotes).where(eq(schema.quotes.id, r.quoteId));
  if (!q) throw new HttpError(404, "Introuvable", "not_found");
  const cfg = q.pricingVersionId ? (await versionRow(q.pricingVersionId)).data : (await configFor("published")).config;
  return pdf(c, { pdf: await quotePdf(q, r.language === "en" ? "en" : "fr", cfg), filename: `${q.number}.pdf` });
});

/** Stripe payment link for the deposit or the whole remaining balance (same logic as the staff links; never emailed here). */
accountRoutes.post("/rentals/:id/pay", async (c) => {
  const a = c.get("customer").account;
  limit(`acct-pay:${a.id}`, 10, 3600_000);
  const r = await ownedRental(a.email, param(c));
  const b = await readJson(c, z.object({ type: z.enum(["deposit", "full"]) }));
  if (!(await loadStripeConfig().catch(() => null))?.enabled) throw new HttpError(409, "Le paiement en ligne n'est pas disponible", "stripe_not_configured");
  const link = await createPaymentLink({ rentalId: r.id, kind: b.type === "deposit" ? "deposit" : "balance", full: b.type === "full", source: "customer", userId: null, toEmail: a.email, sendMail: false });
  return c.json({ url: link.session.url, amount: Number(link.session.amount) });
});

/** What to prefill to book the same thing again with new dates (model, address, options, insurance, contact). */
accountRoutes.get("/rentals/:id/reorder", async (c) => {
  const a = c.get("customer").account;
  const r = await ownedRental(a.email, param(c));
  const [t] = await db().select({ modelId: schema.trailers.modelId }).from(schema.trailers).where(eq(schema.trailers.id, r.trailerId));
  const [req] = await db().select().from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, r.id)).limit(1);
  const base = req ? prefillOf(req) : await prefillFor(a.email);
  const cfg = (await configFor("published")).config;
  const active = new Map(optionsOf(cfg).filter((o) => o.active).map((o) => [o.id, o]));
  const options = r.options.filter((o) => o.quantity > 0 && active.has(o.id));
  return c.json({
    modelId: t?.modelId ?? null,
    prefill: { ...(base ?? { firstName: "", lastName: "", phone: "", company: "", street: "", city: "", postalCode: "", province: "QC", country: "Canada" }), ownInsurance: r.hasInsuranceProof, ...(base?.street ? {} : { street: r.deliveryAddress }) },
    options,
    days: Math.max(1, Math.round((r.endAt.getTime() - r.startAt.getTime()) / 86_400_000)),
  });
});
