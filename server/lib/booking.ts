import { withUnitWording, type UnitKind } from "../../shared/unitKind.ts";
// Booking requests: windows, holds (temporary trailer reservation), expiry and emails.
import { and, asc, eq, inArray, lte, ne } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { readAllSettings } from "./finance.ts";
import { optionsOf, type PricingConfig } from "../../shared/pricingConfig.ts";
import { quoteView, type QuoteRow } from "./quotes.ts";
import { parseRecipients, sendEmail } from "./mailer.ts";
import { addDaysKey, findConflicts, torontoDayStart, withTrailerLock } from "./scheduling.ts";

type Req = typeof schema.bookingRequests.$inferSelect;
const BR = schema.bookingRequests;
const P = schema.trailerPeriods;
const T = schema.trailers;

export const appUrl = () => (process.env.APP_URL ?? "").trim().replace(/\/+$/, "") || "http://localhost:5173";

export function holdHours(settings: Record<string, string>): number {
  const n = Number(settings.booking_hold_hours);
  return Number.isFinite(n) && n > 0 && n <= 720 ? n : 24;
}

/** Instant of HH:MM (America/Toronto) on a YYYY-MM-DD day. */
export function torontoAt(key: string, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(torontoDayStart(key).getTime() + ((h || 0) * 60 + (m || 0)) * 60_000);
}

/** Rental window of a request: start day at the delivery time -> end day at 10:00 (a single day = until 10:00 the next day). */
export function requestWindow(startDate: string, endDate: string, deliveryTime = "10:00") {
  const endKey = endDate > startDate ? endDate : addDaysKey(startDate, 1);
  return { startAt: torontoAt(startDate, deliveryTime), endAt: torontoAt(endKey, "10:00") };
}

/** Free trailers (by unit number) of a model for [startAt, endAt), excluding archived/out-of-service ones. */
export async function freeTrailersOfModel(modelId: string, startAt: Date, endAt: Date) {
  const cand = await db().select({ id: T.id }).from(T)
    .where(and(eq(T.modelId, modelId), eq(T.archived, false), ne(T.status, "out_of_service"))).orderBy(asc(T.unitNumber));
  const out: string[] = [];
  for (const c of cand) {
    if (!(await findConflicts(db(), { trailerId: c.id, startAt, endAt, kind: "hold" })).length) out.push(c.id);
  }
  return out;
}

/**
 * Tries each trailer of the model (by unit number) and, on the first free one, atomically inserts
 * the booking request and its hold. Returns the request row, or null when no trailer is free.
 */
export async function insertWithHold(
  values: Omit<typeof BR.$inferInsert, "type" | "trailerId" | "holdExpiresAt">,
  hours: number,
): Promise<Req | null> {
  const { startAt, endAt } = requestWindow(values.startDate, values.endDate, values.deliveryTime);
  const modelId = values.modelId!;
  const cand = await db().select({ id: T.id }).from(T)
    .where(and(eq(T.modelId, modelId), eq(T.archived, false), ne(T.status, "out_of_service"))).orderBy(asc(T.unitNumber));
  for (const c of cand) {
    const row = await withTrailerLock([c.id], async (tx) => {
      if ((await findConflicts(tx, { trailerId: c.id, startAt, endAt, kind: "hold" })).length) return null;
      const expiresAt = new Date(Date.now() + hours * 3600_000);
      const [r] = await tx.insert(BR).values({ ...values, type: "booking", trailerId: c.id, holdExpiresAt: expiresAt }).returning();
      await tx.insert(P).values({
        trailerId: c.id, kind: "hold", startAt, endAt, title: values.company ?? "", bookingRequestId: r.id, expiresAt,
      });
      return r;
    });
    if (row) return row;
  }
  return null;
}

export async function removeHold(requestId: string) {
  await db().delete(P).where(and(eq(P.bookingRequestId, requestId), eq(P.kind, "hold")));
}

/** Accept logic shared with the Stripe webhook: the rental takes the trailer over, so the hold goes away. */
export async function markRequestAccepted(requestId: string, userId: string | null) {
  await removeHold(requestId);
  await db().update(BR).set({ status: "accepted", handledBy: userId, handledAt: new Date() }).where(eq(BR.id, requestId));
}

/** Marks requests whose hold ran out as `expired` and frees their trailers. Returns the number of expired holds. */
export async function expireHolds(): Promise<number> {
  const now = new Date();
  const dead = await db().select({ id: P.id, rid: P.bookingRequestId }).from(P).where(and(eq(P.kind, "hold"), lte(P.expiresAt, now)));
  if (dead.length) {
    await db().delete(P).where(inArray(P.id, dead.map((d) => d.id)));
  }
  const rids = dead.map((d) => d.rid).filter((x): x is string => !!x);
  if (rids.length) await db().update(BR).set({ status: "expired" }).where(and(inArray(BR.id, rids), eq(BR.status, "new")));
  // requests of type booking whose hold timestamp passed but that have no hold row any more
  await db().update(BR).set({ status: "expired" }).where(and(eq(BR.type, "booking"), eq(BR.status, "new"), lte(BR.holdExpiresAt, now)));
  return dead.length;
}

let timer: NodeJS.Timeout | null = null;
export function startHoldCleanup() {
  if (timer) return;
  const run = () => expireHolds().catch((e) => console.error("[booking] nettoyage des retenues :", e));
  void run();
  timer = setInterval(run, 15 * 60_000);
  timer.unref();
}

/** Extends (or re-creates) the hold of a request by `hours`. Throws a string code when impossible. */
export async function extendHold(r: Req, hours: number): Promise<Req> {
  if (r.type !== "booking" || !r.trailerId) throw new Error("no_hold");
  if (r.status !== "new" && r.status !== "expired") throw new Error("not_open");
  const { startAt, endAt } = requestWindow(r.startDate, r.endDate, r.deliveryTime);
  const [existing] = await db().select().from(P).where(and(eq(P.bookingRequestId, r.id), eq(P.kind, "hold")));
  const base = existing?.expiresAt && existing.expiresAt.getTime() > Date.now() ? existing.expiresAt.getTime() : Date.now();
  const expiresAt = new Date(base + hours * 3600_000);
  await withTrailerLock([r.trailerId], async (tx) => {
    if (!existing) {
      const conflicts = await findConflicts(tx, { trailerId: r.trailerId!, startAt, endAt, kind: "hold" });
      if (conflicts.length) throw new Error("taken");
      await tx.insert(P).values({ trailerId: r.trailerId!, kind: "hold", startAt, endAt, title: r.company, bookingRequestId: r.id, expiresAt });
    } else {
      await tx.update(P).set({ expiresAt, updatedAt: new Date() }).where(eq(P.id, existing.id));
    }
    await tx.update(BR).set({ status: "new", holdExpiresAt: expiresAt }).where(eq(BR.id, r.id));
  });
  const [row] = await db().select().from(BR).where(eq(BR.id, r.id));
  return row;
}

// ── Emails ───────────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number, lang: string) => new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }).format(n);
const dayLabel = (k: string, lang: string) =>
  new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${k}T12:00:00Z`));
const when = (d: Date) => new Intl.DateTimeFormat("fr-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto" }).format(d);

export type Estimate = { subtotal: number; total: number; days: number } | null;

export async function sendStaffEmail(
  r: Req, modelName: string, unitNumber: string | null, estimate: Estimate,
  file?: { filename: string; content: Buffer; contentType: string },
  q?: { quote: QuoteRow | null; cfg: PricingConfig; callbackReason: string | null },
  kind: UnitKind = "trailer",
) {
  const w = (s: string) => withUnitWording(s, kind, "fr");
  const settings = await readAllSettings();
  const to = parseRecipients(settings.booking_request_emails ?? "info@arctic-cargo.com");
  if (!to.length) return;
  const link = `${appUrl()}/booking-requests/${r.id}`;
  const callback = r.type === "callback";
  const requestOnly = q?.callbackReason === "request_only";
  const subject = w(requestOnly
    ? `Rappel — modèle sur demande : ${modelName} (${r.company})`
    : callback
    ? `Demande à rappeler — aucune remorque libre pour ces dates (${r.company})`
    : `Nouvelle demande de réservation — remorque retenue 24 h (${r.company})`);
  const rows: [string, string][] = [
    ["Type", w(requestOnly ? "Rappel — modèle sur demande (aucune retenue)" : callback ? "À rappeler (aucune remorque libre : aucune retenue)" : "Réservation")],
    ["Modèle", modelName],
    ["Du", `${dayLabel(r.startDate, "fr")} à ${r.deliveryTime}`],
    ["Au", dayLabel(r.endDate, "fr")],
    ["Entreprise", r.company], ["Contact", r.contactName], ["Courriel", r.email], ["Téléphone", r.phone],
    ["Adresse de facturation", r.billingAddress], ["Adresse de livraison", r.deliveryAddress], ["Heure de livraison souhaitée", r.deliveryTime],
    ["Assurance du client", r.hasOwnInsurance ? `Oui${file ? ` (preuve jointe : ${file.filename})` : " (aucune preuve jointe)"}` : "Non (assurance Arctic Cargo)"],
    ["Paiement du dépôt", r.paymentMethod === "transfer" ? "Par virement (instructions envoyées au client)" : "Par carte (lien Stripe après validation)"],
    ["Notes", r.notes || "—"], ["Langue", r.language === "en" ? "Anglais" : "Français"],
  ];
  if (r.options?.length) {
    const names = new Map(optionsOf(q?.cfg ?? {}).map((o) => [o.id, o.name.fr]));
    rows.push(["Options", r.options.map((o) => `${names.get(o.id) ?? o.id} x ${o.quantity}`).join(", ")]);
  }
  if (estimate) rows.push(["Estimation", `${money(estimate.subtotal, "fr")} avant taxes (${estimate.days} jour${estimate.days > 1 ? "s" : ""}, hors livraison) — ${money(estimate.total, "fr")} taxes incluses`]);
  if (!callback && unitNumber && r.holdExpiresAt) rows.push([w("Remorque retenue"), `${unitNumber} jusqu'au ${when(r.holdExpiresAt)}`]);
  if (q?.quote) {
    const v = quoteView(q.quote, "fr", q.cfg);
    rows.push(["Soumission", `${q.quote.number} - total ${money(v.b.total, "fr")}, dépôt ${money(v.b.deposit, "fr")}${v.validUntil ? `, valide jusqu'au ${when(v.validUntil)}` : ""}`]);
    rows.push(["Détail du prix", v.b.lines.map((l) => `${l.kind === "option" && l.name ? l.name.fr : l.kind}${l.quantity > 1 ? ` x${l.quantity}` : ""} : ${money(l.amount, "fr")}`).join("\n")]);
    rows.push(["Avis", v.disclaimer]);
  } else if (requestOnly) {
    rows.push(["Prix", "Non calculé : modèle offert sur demande, à proposer par téléphone."]);
  } else if (q?.callbackReason) {
    rows.push(["Livraison", `Prix non calculé (${q.callbackReason}) : à confirmer par téléphone. Code postal : ${r.deliveryPostalCode}`]);
  }
  rows.push(["Reçue le", when(r.createdAt)]);
  const intro = w(requestOnly
    ? "Ce modèle est offert sur demande : aucune disponibilité ni prix calculé, aucune remorque retenue. Veuillez rappeler le client (voir la note interne dans les notes ci-dessous)."
    : callback
    ? "Aucune remorque de ce modèle n'est libre pour ces dates : aucune remorque n'a été retenue. Veuillez rappeler le client."
    : `La remorque ${unitNumber ?? ""} est retenue jusqu'au ${r.holdExpiresAt ? when(r.holdExpiresAt) : "—"}. Acceptez ou refusez la demande avant l'échéance.`);
  const text = [intro, "", ...rows.map(([k, v]) => `${k} : ${v}`), "", `Ouvrir la demande : ${link}`].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;color:#333;max-width:640px"><h2 style="color:#0D1C2C">${esc(subject)}</h2>
<p>${esc(intro)}</p><table style="border-collapse:collapse;width:100%">${rows.map(([k, v]) =>
    `<tr><td style="padding:6px 10px;border-bottom:1px solid #C0DFF3;background:#EEF6FC;width:38%"><b>${esc(k)}</b></td><td style="padding:6px 10px;border-bottom:1px solid #C0DFF3">${esc(v).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>
<p><a href="${esc(link)}" style="display:inline-block;background:#0D1C2C;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Ouvrir la demande</a></p></div>`;
  await sendEmail({
    to, subject, text, html, replyTo: r.email, context: `booking_request:${r.id}`,
    attachments: file ? [file] : undefined,
  });
}

export async function sendCustomerEmail(r: Req, modelName: string) {
  const en = r.language === "en";
  const callback = r.type === "callback";
  const ref = r.id.slice(0, 8).toUpperCase();
  const subject = en ? `Your request was received — Arctic Cargo (${ref})` : `Votre demande a bien été reçue — Arctic Cargo (${ref})`;
  const lines = en
    ? [`Hello ${r.contactName},`, "", "Thank you for your request. It has been received but is NOT confirmed yet.",
      callback ? "A member of our team will contact you shortly to find a solution." : "A member of our team will review it and get back to you shortly to confirm.",
      "", `Reference: ${ref}`, `Model: ${modelName}`, `From: ${dayLabel(r.startDate, "en")}`, `To: ${dayLabel(r.endDate, "en")}`,
      "", "Policy: a non-refundable 25% deposit is required at booking, and full payment is due 48 hours before the start date.",
      "", "Arctic Cargo"]
    : [`Bonjour ${r.contactName},`, "", "Merci pour votre demande. Elle a bien été reçue, mais elle n'est PAS encore confirmée.",
      callback ? "Un membre de notre équipe communiquera avec vous sous peu pour trouver une solution." : "Un membre de notre équipe l'examinera et vous reviendra sous peu pour la confirmer.",
      "", `Référence : ${ref}`, `Modèle : ${modelName}`, `Du : ${dayLabel(r.startDate, "fr")}`, `Au : ${dayLabel(r.endDate, "fr")}`,
      "", "Politique : un dépôt non remboursable de 25 % est exigé à la réservation et le paiement complet est exigé 48 h avant la date de début.",
      "", "Arctic Cargo"];
  const html = `<div style="font-family:Arial,sans-serif;color:#333;max-width:560px">${lines.map((l) => (l ? `<p style="margin:0 0 10px">${esc(l)}</p>` : "")).join("")}</div>`;
  await sendEmail({ to: [r.email], subject, text: lines.join("\n"), html, context: `booking_request_customer:${r.id}`, footer: true, lang: r.language });
}

export async function sendDeclineEmail(r: Req, message: string) {
  const en = r.language === "en";
  const subject = en ? "About your Arctic Cargo request" : "À propos de votre demande Arctic Cargo";
  const lines = en
    ? [`Hello ${r.contactName},`, "", "Unfortunately we are unable to follow up on your request for the requested dates.", ...(message ? ["", message] : []), "", "Arctic Cargo"]
    : [`Bonjour ${r.contactName},`, "", "Malheureusement, nous ne pouvons pas donner suite à votre demande pour les dates demandées.", ...(message ? ["", message] : []), "", "Arctic Cargo"];
  await sendEmail({ to: [r.email], subject, text: lines.join("\n"), html: `<div style="font-family:Arial,sans-serif;color:#333">${lines.map((l) => (l ? `<p>${esc(l)}</p>` : "")).join("")}</div>`, context: `booking_request_decline:${r.id}`, footer: true, lang: r.language });
}
