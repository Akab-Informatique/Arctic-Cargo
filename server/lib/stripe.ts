// Stripe online payments: Checkout Sessions (payment links), webhook processing, balance reminders.
// Staff validate first: a link is only created for an existing rental (accepted request or manual rental).
import { and, desc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import Stripe from "stripe";
import { db, schema } from "../db/index.ts";
import { bad, HttpError } from "./http.ts";
import { appUrl, markRequestAccepted } from "./booking.ts";
import { financeFor, readAllSettings } from "./finance.ts";
import { parseRecipients, deliverEmail, sendEmail } from "./mailer.ts";
import { decryptSecret } from "./secrets.ts";
import { findConflicts, withTrailerLock } from "./scheduling.ts";

export type StripeKind = "deposit" | "balance" | "other";
type SessionRow = typeof schema.stripeCheckoutSessions.$inferSelect;
type Rental = typeof schema.rentals.$inferSelect;

export type StripeConfig = { secretKey: string; publishableKey: string; webhookSecret: string; mode: "test" | "live"; enabled: boolean };

export const stripeModeOf = (secretKey: string): "test" | "live" => (/^(sk|rk)_live_/.test(secretKey) ? "live" : "test");
export const STRIPE_KEY_RE = /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/;
export const STRIPE_WEBHOOK_RE = /^whsec_[A-Za-z0-9]+$/;
export const STRIPE_PK_RE = /^pk_(test|live)_[A-Za-z0-9]+$/;

/** Decrypted credentials of the "stripe" integration, or null when no secret key is stored. */
export async function loadStripeConfig(): Promise<StripeConfig | null> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "stripe"));
  if (!row) return null;
  const secretKey = decryptSecret(row.secrets.secretKey);
  if (!secretKey) return null;
  return {
    secretKey, publishableKey: decryptSecret(row.secrets.publishableKey) ?? "", webhookSecret: decryptSecret(row.secrets.webhookSecret) ?? "",
    mode: stripeModeOf(secretKey), enabled: row.enabled,
  };
}

let override: Stripe | null = null;
/** Tests only: replaces the Stripe client (the real SDK instance with its network methods stubbed). */
export function setStripeClientForTests(c: Stripe | null) { override = c; }
export const stripeClient = (secretKey: string): Stripe => override ?? new Stripe(secretKey, { maxNetworkRetries: 1, timeout: 20_000 });

async function activeStripe(): Promise<{ stripe: Stripe; cfg: StripeConfig }> {
  const cfg = await loadStripeConfig();
  if (!cfg?.enabled) throw new HttpError(409, "Stripe n'est pas activé (Intégrations)", "stripe_not_configured");
  return { stripe: stripeClient(cfg.secretKey), cfg };
}

// ── Amounts & context ────────────────────────────────────────────────────────
const cents = (n: number) => Math.round(n * 100);
const MIN_CENTS = 50; // Stripe minimum charge in CAD

async function rentalContext(rentalId: string) {
  const [rental] = await db().select().from(schema.rentals).where(eq(schema.rentals.id, rentalId));
  if (!rental) throw new HttpError(404, "Introuvable", "not_found");
  const [customer] = await db().select().from(schema.customers).where(eq(schema.customers.id, rental.customerId));
  const [trailer] = await db().select({ u: schema.trailers.unitNumber }).from(schema.trailers).where(eq(schema.trailers.id, rental.trailerId));
  const [request] = await db().select().from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, rentalId)).limit(1);
  const fin = (await financeFor([rental])).get(rentalId)!;
  return { rental, customer, unit: trailer?.u ?? "", request: request ?? null, fin };
}

/** Amount of a link: deposit = deposit still due, balance = whole remaining amount, other = free amount. */
export function linkAmount(kind: StripeKind, fin: { depositDue: number; balanceDue: number }, custom?: number): number {
  const a = kind === "deposit" ? fin.depositDue : kind === "balance" ? fin.balanceDue : custom ?? 0;
  const v = Math.round(a * 100) / 100;
  if (!(v > 0)) throw bad(kind === "deposit" ? "Aucun dépôt à percevoir" : kind === "balance" ? "Aucun solde à percevoir" : "Montant requis", "nothing_due");
  if (cents(v) < MIN_CENTS) throw bad("Montant minimal de 0,50 $", "amount_too_small");
  return v;
}

// ── Email templates (FR / EN) ────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number, lang: string) => new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }).format(n);
const when = (d: Date, lang: string) => new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: "America/Toronto" }).format(d);

const LABEL = {
  fr: { deposit: "Dépôt de réservation", balance: "Solde de la location", other: "Paiement" },
  en: { deposit: "Reservation deposit", balance: "Rental balance", other: "Payment" },
} as const;

export function paymentLinkEmail(p: {
  lang: string; kind: StripeKind; amount: number; url: string; company: string; startAt: Date; endAt: Date; expiresAt: Date | null; reminder: boolean;
}): { subject: string; text: string; html: string } {
  const en = p.lang === "en";
  const label = LABEL[en ? "en" : "fr"][p.kind];
  const subject = en
    ? `${p.reminder ? "Reminder: " : ""}Payment link — ${label} (${money(p.amount, "en")})`
    : `${p.reminder ? "Rappel : " : ""}Lien de paiement — ${label} (${money(p.amount, "fr")})`;
  const lines = en
    ? [
      `Hello ${p.company},`, "",
      p.reminder ? "The balance of your Arctic Cargo rental is due 48 hours before the start date." : "Your reservation request has been validated by our team.",
      `${label}: ${money(p.amount, "en")} (taxes included)`,
      `Rental: ${when(p.startAt, "en")} to ${when(p.endAt, "en")}`, "",
      "Pay securely online by card:", p.url, "",
      p.expiresAt ? `This link is valid until ${when(p.expiresAt, "en")}. Contact us if it has expired and we will send a new one.` : "",
      p.kind === "deposit" ? "The 25% deposit is non-refundable." : "",
      "", "Arctic Cargo",
    ]
    : [
      `Bonjour ${p.company},`, "",
      p.reminder ? "Le solde de votre location Arctic Cargo est exigible 48 heures avant la date de début." : "Votre demande de réservation a été validée par notre équipe.",
      `${label} : ${money(p.amount, "fr")} (taxes incluses)`,
      `Location : du ${when(p.startAt, "fr")} au ${when(p.endAt, "fr")}`, "",
      "Payez en ligne, de façon sécurisée, par carte :", p.url, "",
      p.expiresAt ? `Ce lien est valide jusqu'au ${when(p.expiresAt, "fr")}. S'il a expiré, contactez-nous et nous vous en enverrons un nouveau.` : "",
      p.kind === "deposit" ? "Le dépôt de 25 % n'est pas remboursable." : "",
      "", "Arctic Cargo",
    ];
  const text = lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#0f2a43">
<p>${esc(lines[0])}</p><p>${esc(lines[2])}</p>
<p><strong>${esc(label)}</strong> : ${esc(money(p.amount, p.lang))}<br>${esc(lines[4])}</p>
<p><a href="${esc(p.url)}" style="background:#67b1e2;color:#0f2a43;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">${en ? "Pay now" : "Payer maintenant"}</a></p>
<p style="font-size:13px;color:#555">${esc(en ? "Link:" : "Lien :")} ${esc(p.url)}</p>
${p.expiresAt ? `<p style="font-size:13px;color:#555">${esc(en ? `Valid until ${when(p.expiresAt, "en")}.` : `Valide jusqu'au ${when(p.expiresAt, "fr")}.`)}</p>` : ""}
${p.kind === "deposit" ? `<p style="font-size:13px;color:#555">${esc(en ? "The 25% deposit is non-refundable." : "Le dépôt de 25 % n'est pas remboursable.")}</p>` : ""}
<p>Arctic Cargo</p></div>`;
  return { subject, text, html };
}

// ── Checkout session creation ────────────────────────────────────────────────
export type CreateLinkOpts = {
  rentalId: string; kind: StripeKind; amount?: number; source: "staff" | "accept" | "auto"; userId: string | null; reminder?: boolean; sendMail?: boolean;
};

export async function createPaymentLink(o: CreateLinkOpts): Promise<{ session: SessionRow; email: "sent" | "logged" | "failed" | "skipped" }> {
  const { stripe, cfg } = await activeStripe();
  const ctx = await rentalContext(o.rentalId);
  if (ctx.rental.status === "cancelled") throw new HttpError(409, "Location annulée", "rental_cancelled");
  const amount = linkAmount(o.kind, ctx.fin, o.amount);
  const lang = ctx.request?.language === "en" ? "en" : "fr";
  const email = (ctx.customer?.email || ctx.request?.email || "").trim();
  const base = appUrl();
  const L = lang === "en" ? "en" : "fr";
  const path = (p: "merci" | "annule") => (L === "en" ? (p === "merci" ? "/payment/thanks" : "/payment/cancelled") : `/paiement/${p}`);
  const metadata = { rental_id: o.rentalId, kind: o.kind, source: o.source };
  const expiresAtSec = Math.floor(Date.now() / 1000) + 23 * 3600; // Stripe maximum is 24 h
  const name = `Arctic Cargo — ${LABEL[L][o.kind]}${ctx.unit ? ` (${ctx.unit})` : ""}`;

  // A new link replaces the previous open one of the same kind (never two live links for the same amount).
  const S = schema.stripeCheckoutSessions;
  const older = await db().select().from(S).where(and(eq(S.rentalId, o.rentalId), eq(S.kind, o.kind), eq(S.status, "open")));
  for (const s of older) {
    await stripe.checkout.sessions.expire(s.stripeSessionId).catch(() => undefined);
    await db().update(S).set({ status: "expired" }).where(and(eq(S.id, s.id), eq(S.status, "open")));
  }

  const created = await stripe.checkout.sessions.create({
    mode: "payment",
    currency: "cad",
    line_items: [{ quantity: 1, price_data: { currency: "cad", unit_amount: cents(amount), product_data: { name } } }],
    ...(email ? { customer_email: email } : {}),
    metadata,
    payment_intent_data: { metadata, description: name },
    locale: L,
    expires_at: expiresAtSec,
    success_url: `${base}${path("merci")}?lang=${L}`,
    cancel_url: `${base}${path("annule")}?lang=${L}`,
  });
  if (!created.url) throw new HttpError(500, "Stripe n'a pas retourné de lien de paiement", "stripe_no_url");

  const [session] = await db().insert(S).values({
    rentalId: o.rentalId, bookingRequestId: ctx.request?.id ?? null, stripeSessionId: created.id, kind: o.kind, source: o.source, status: "open",
    amount: amount.toFixed(2), currency: "cad", url: created.url, mode: cfg.mode, customerEmail: email, language: lang,
    expiresAt: new Date((created.expires_at ?? expiresAtSec) * 1000), createdBy: o.userId,
  }).returning();

  let mail: "sent" | "logged" | "failed" | "skipped" = "skipped";
  if (email && o.sendMail !== false) {
    const m = paymentLinkEmail({
      lang, kind: o.kind, amount, url: created.url, company: ctx.customer?.contactName || ctx.customer?.company || "", startAt: ctx.rental.startAt, endAt: ctx.rental.endAt,
      expiresAt: session.expiresAt, reminder: !!o.reminder,
    });
    mail = (await deliverEmail({ to: [email], ...m, context: `stripe_link:${o.rentalId}` })).status;
  }
  await auditStripe(o.userId ? "link_create" : "link_create_auto", "rental", o.rentalId, { sessionId: session.id, kind: o.kind, amount, source: o.source, email: mail }, o.userId);
  return { session, email: mail };
}

export const sessionJson = (s: SessionRow) => ({ ...s, amount: Number(s.amount) });

// ── Audit & staff notification ───────────────────────────────────────────────
async function auditStripe(action: string, entity: string, entityId: string, detail: Record<string, unknown>, userId: string | null = null) {
  try {
    let email = "stripe";
    if (userId) {
      const [u] = await db().select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
      email = u?.email ?? "";
    }
    await db().insert(schema.auditLog).values({ userId, userEmail: email, action, entity, entityId, detail: { source: "stripe", ...detail }, ip: "" });
  } catch (e) {
    console.error("[stripe] audit impossible :", e instanceof Error ? e.message : e);
  }
}

async function notifyStaffPayment(rental: Rental, kind: string, amount: number, ref: string) {
  try {
    const to = parseRecipients((await readAllSettings())["notify_new_rental_emails"]);
    if (!to.length) return;
    const [c] = await db().select({ company: schema.customers.company }).from(schema.customers).where(eq(schema.customers.id, rental.customerId));
    await sendEmail({
      to, subject: `Paiement Stripe reçu : ${c?.company ?? ""} — ${money(amount, "fr")}`,
      text: [`Un paiement en ligne a été reçu.`, "", `Client : ${c?.company ?? ""}`, `Type : ${LABEL.fr[(kind as StripeKind)] ?? kind}`, `Montant : ${money(amount, "fr")}`, `Référence Stripe : ${ref}`, `Location : ${appUrl()}/rentals/${rental.id}`].join("\n"),
      context: `stripe_payment:${rental.id}`,
    });
  } catch (e) {
    console.error("[stripe] notification impossible :", e instanceof Error ? e.message : e);
  }
}

// ── Webhook ──────────────────────────────────────────────────────────────────
export type WebhookOutcome = { duplicate: boolean; recorded: boolean };

/** Verifies the signature (raw body) and processes the event. Throws HttpError(400) on a bad signature. */
export async function processWebhook(raw: Buffer, signature: string | undefined): Promise<WebhookOutcome> {
  const cfg = await loadStripeConfig();
  if (!cfg?.webhookSecret) throw new HttpError(400, "Webhook Stripe non configuré", "stripe_webhook_not_configured");
  if (!signature) throw new HttpError(400, "Signature manquante", "bad_signature");
  let event: Stripe.Event;
  try {
    event = stripeClient(cfg.secretKey).webhooks.constructEvent(raw, signature, cfg.webhookSecret);
  } catch {
    throw new HttpError(400, "Signature invalide", "bad_signature");
  }
  return handleStripeEvent(event);
}

type Paid = { rentalId: string; kind: StripeKind; amountCents: number; paymentIntent: string; sessionId: string | null; paidAt: Date };

/** Idempotent on the event id (stored in stripe_events) and on the payment intent (one payment per intent). */
export async function handleStripeEvent(event: Stripe.Event): Promise<WebhookOutcome> {
  const S = schema.stripeCheckoutSessions;
  let paid: Paid | null = null;

  const duplicate = await db().transaction(async (tx) => {
    const ins = await tx.insert(schema.stripeEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: schema.stripeEvents.id });
    if (!ins.length) return true;

    if (event.type === "checkout.session.expired") {
      const s = event.data.object as Stripe.Checkout.Session;
      await tx.update(S).set({ status: "expired" }).where(and(eq(S.stripeSessionId, s.id), eq(S.status, "open")));
    } else if (event.type === "checkout.session.completed") {
      const s = event.data.object as Stripe.Checkout.Session;
      if (s.payment_status === "paid" || s.payment_status === "no_payment_required") {
        const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? "";
        paid = await paidFrom(tx, { metadata: s.metadata, amountCents: s.amount_total ?? 0, currency: s.currency, pi, sessionId: s.id, created: event.created });
      }
    } else if (event.type === "payment_intent.succeeded") {
      const p = event.data.object as Stripe.PaymentIntent;
      paid = await paidFrom(tx, { metadata: p.metadata, amountCents: p.amount_received ?? p.amount, currency: p.currency, pi: p.id, sessionId: null, created: event.created });
    }
    return false;
  });
  if (duplicate) return { duplicate: true, recorded: false };

  let recorded = false;
  const p = paid as Paid | null;
  if (p) recorded = await finalizePayment(p);
  if (event.type === "checkout.session.expired") {
    const s = event.data.object as Stripe.Checkout.Session;
    const [row] = await db().select().from(S).where(eq(S.stripeSessionId, s.id));
    if (row) await auditStripe("link_expired", "rental", row.rentalId, { sessionId: row.id, kind: row.kind });
  }
  return { duplicate: false, recorded };
}

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Resolves the rental/kind of a paid event; null when the event is not ours or already recorded. */
async function paidFrom(tx: Tx, e: { metadata: Stripe.Metadata | null | undefined; amountCents: number; currency: string | null; pi: string; sessionId: string | null; created: number }): Promise<Paid | null> {
  const rentalId = e.metadata?.rental_id;
  if (!rentalId || !e.pi || e.currency?.toLowerCase() !== "cad" || e.amountCents <= 0) return null;
  const [rental] = await tx.select({ id: schema.rentals.id }).from(schema.rentals).where(eq(schema.rentals.id, rentalId));
  if (!rental) return null;
  const kind: StripeKind = e.metadata?.kind === "deposit" || e.metadata?.kind === "balance" ? e.metadata.kind : "other";
  const paidAt = new Date(e.created * 1000);
  const S = schema.stripeCheckoutSessions;
  const row = await tx.insert(schema.rentalPayments).values({
    rentalId, kind, amount: (e.amountCents / 100).toFixed(2), method: "stripe", paidAt, reference: e.pi, notes: "Paiement en ligne (Stripe)",
  }).onConflictDoNothing().returning({ id: schema.rentalPayments.id });
  // The session row is updated whichever event came first.
  const match = e.sessionId ? eq(S.stripeSessionId, e.sessionId) : eq(S.paymentIntentId, e.pi);
  await tx.update(S).set({ status: "completed", paidAt, paymentIntentId: e.pi }).where(match);
  if (!row.length) return null; // payment of this intent already recorded
  return { rentalId, kind, amountCents: e.amountCents, paymentIntent: e.pi, sessionId: e.sessionId, paidAt };
}

/** After commit: audit, staff email, and request/rental confirmation once the deposit is covered. */
async function finalizePayment(p: Paid): Promise<boolean> {
  const amount = p.amountCents / 100;
  const [rental] = await db().select().from(schema.rentals).where(eq(schema.rentals.id, p.rentalId));
  if (!rental) return false;
  await auditStripe("payment_add", "rental", p.rentalId, { kind: p.kind, amount, method: "stripe", reference: p.paymentIntent });
  const fin = (await financeFor([rental])).get(p.rentalId);
  if (fin && (fin.paymentStatus === "deposit_paid" || fin.paymentStatus === "paid")) {
    try {
      const [req] = await db().select().from(schema.bookingRequests).where(and(eq(schema.bookingRequests.rentalId, p.rentalId), inArray(schema.bookingRequests.status, ["new", "expired"])));
      if (req) await markRequestAccepted(req.id, null);
      if (rental.status === "tentative") {
        await withTrailerLock([rental.trailerId], async (tx) => {
          const conflicts = await findConflicts(tx, { trailerId: rental.trailerId, startAt: rental.startAt, endAt: rental.endAt, kind: "rental", excludeRentalId: rental.id });
          if (conflicts.length) return;
          await tx.update(schema.rentals).set({ status: "confirmed", updatedAt: new Date() }).where(and(eq(schema.rentals.id, rental.id), eq(schema.rentals.status, "tentative")));
          await tx.insert(schema.auditLog).values({ userEmail: "stripe", action: "status", entity: "rental", entityId: rental.id, detail: { source: "stripe", from: "tentative", to: "confirmed" } });
        });
      }
    } catch (e) {
      console.error("[stripe] confirmation de la location impossible :", e instanceof Error ? e.message : e);
    }
  }
  await notifyStaffPayment(rental, p.kind, amount, p.paymentIntent);
  return true;
}

// ── Balance reminders ────────────────────────────────────────────────────────
export const BALANCE_REMINDER_DAYS = 3;
let running = false;

/**
 * Emails a Stripe link for the remaining balance of rentals starting within 3 days that are not fully paid.
 * Safe to run twice: a rental that already got an automatic balance link (or has a live balance link) is skipped.
 */
export async function sendBalanceReminders(now = new Date()): Promise<{ checked: number; sent: number; skipped: number; errors: number }> {
  const out = { checked: 0, sent: 0, skipped: 0, errors: 0 };
  if (running) return out;
  running = true;
  try {
    const cfg = await loadStripeConfig();
    if (!cfg?.enabled) return out;
    const R = schema.rentals;
    const S = schema.stripeCheckoutSessions;
    const rows = await db().select().from(R).where(and(
      inArray(R.status, ["tentative", "confirmed"]), gt(R.startAt, now), lte(R.startAt, new Date(now.getTime() + BALANCE_REMINDER_DAYS * 86400_000)),
    ));
    out.checked = rows.length;
    const fins = await financeFor(rows, now);
    for (const r of rows) {
      const fin = fins.get(r.id);
      if (!fin || fin.balanceDue <= 0) { out.skipped++; continue; }
      const existing = await db().select().from(S).where(and(eq(S.rentalId, r.id), eq(S.kind, "balance"), or(eq(S.source, "auto"), and(eq(S.status, "open"), or(isNull(S.expiresAt), gt(S.expiresAt, now))))));
      if (existing.length) { out.skipped++; continue; }
      try {
        const res = await createPaymentLink({ rentalId: r.id, kind: "balance", source: "auto", userId: null, reminder: true });
        if (res.email === "skipped") out.skipped++; else out.sent++;
      } catch (e) {
        out.errors++;
        console.error("[stripe] rappel de solde impossible :", e instanceof Error ? e.message : e);
      }
    }
    return out;
  } finally {
    running = false;
  }
}

let timer: NodeJS.Timeout | undefined;
/** Runs the balance reminders every 6 hours (idempotent). */
export function startBalanceReminders() {
  if (timer) return;
  const run = () => sendBalanceReminders().catch((e) => console.error("[stripe] rappels de solde :", e));
  setTimeout(run, 60_000).unref();
  timer = setInterval(run, 6 * 3600_000);
  timer.unref();
}

/** Latest links of a rental, newest first. Opens that passed their expiry are reported as expired. */
export async function linksOfRental(rentalId: string) {
  const S = schema.stripeCheckoutSessions;
  const rows = await db().select().from(S).where(eq(S.rentalId, rentalId)).orderBy(desc(S.createdAt)).limit(50);
  return rows.map((s) => sessionJson(s.status === "open" && s.expiresAt && s.expiresAt.getTime() <= Date.now() ? { ...s, status: "expired" as const } : s));
}

