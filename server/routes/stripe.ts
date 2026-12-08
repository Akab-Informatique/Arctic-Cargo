// Stripe: webhook (public, signature-verified) + staff actions on rentals (permission: rentals, same as recording payments).
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { audit, requireAuth, requirePermission, type Env } from "../lib/auth.ts";
import { HttpError, param, readJson } from "../lib/http.ts";
import { appUrl } from "../lib/booking.ts";
import { activeProvider } from "../lib/mailProviders.ts";
import { createPaymentLink, linksOfRental, loadStripeConfig, processWebhook, sendBalanceReminders, sessionJson } from "../lib/stripe.ts";

export const stripeRoutes = new Hono<Env>();

/** Raw body is required for the signature: nothing reads or parses it before this handler. */
stripeRoutes.post("/webhook", bodyLimit({ maxSize: 1024 * 1024, onError: () => { throw new HttpError(413, "Requête trop volumineuse", "payload_too_large"); } }), async (c) => {
  const raw = Buffer.from(await c.req.arrayBuffer());
  const r = await processWebhook(raw, c.req.header("stripe-signature"));
  return c.json({ received: true, duplicate: r.duplicate });
});

stripeRoutes.get("/status", requireAuth, async (c) => {
  const cfg = await loadStripeConfig();
  return c.json({ enabled: !!cfg?.enabled, mode: cfg?.mode ?? null, webhookUrl: `${appUrl()}/api/stripe/webhook` });
});

const linkBody = z.object({
  kind: z.enum(["deposit", "balance", "other"]),
  amount: z.number().positive().max(10_000_000).optional(),
  sendEmail: z.boolean().default(true),
});

stripeRoutes.get("/rentals/:id/links", requirePermission("rentals", "view"), async (c) => c.json(await linksOfRental(param(c))));

stripeRoutes.post("/rentals/:id/links", requirePermission("rentals", "edit"), async (c) => {
  const id = param(c);
  const b = await readJson(c, linkBody);
  const r = await createPaymentLink({ rentalId: id, kind: b.kind, amount: b.amount, source: "staff", userId: c.get("auth").user.id, sendMail: b.sendEmail });
  return c.json({ session: sessionJson(r.session), email: r.email }, 201);
});

stripeRoutes.post("/balance-reminders", requirePermission("rentals", "edit"), async (c) => {
  const r = await sendBalanceReminders();
  await audit(c, "stripe_balance_reminders", "rental", "", { ...r });
  return c.json(r);
});

// Staff "Envoyer le lien de paiement": deposit or full remaining invoice, to an email chosen by staff. Payments are recorded by the webhook.
const payLinkBody = z.object({ type: z.enum(["deposit", "full"]), email: z.string().trim().email().max(200), sendEmail: z.boolean().default(true) });
stripeRoutes.post("/rentals/:id/payment-link", requirePermission("rentals", "edit"), async (c) => {
  const id = param(c);
  const b = await readJson(c, payLinkBody);
  const cfg = await loadStripeConfig();
  if (!cfg?.enabled) throw new HttpError(409, "Stripe n'est pas encore configuré — Paramètres > Intégrations", "stripe_not_configured");
  const r = await createPaymentLink({
    rentalId: id, kind: b.type === "deposit" ? "deposit" : "balance", full: b.type === "full", source: "staff", userId: c.get("auth").user.id,
    toEmail: b.email, sendMail: b.sendEmail,
  });
  const mailConfigured = (await activeProvider().catch(() => "log" as const)) !== "log";
  await audit(c, "payment_link_send", "rental", id, { type: b.type, to: b.email, amount: Number(r.session.amount), mail: r.email, sessionId: r.session.id });
  return c.json({ session: sessionJson(r.session), url: r.session.url, amount: Number(r.session.amount), email: r.email, to: b.email, mailConfigured }, 201);
});
