// Annual re-booking email (marketing). Sent once per rental, 3 months before the first anniversary of its start date.
// Canadian anti-spam law (CASL / LCAP): valid consent only, identification + working unsubscribe in every message, immediate
// unsubscribe, suppression list kept by normalised email. Pure date/template helpers are exported for the tests.
import crypto from "node:crypto";
import { and, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { appUrl } from "./booking.ts";
import { companyAddress, loadCompany, type CompanyInfo } from "./company.ts";
import { activeProvider } from "./mailProviders.ts";
import { deliverEmail, type DeliveryResult } from "./mailer.ts";
import type { Mail } from "./mailProviders.ts";
import { normEmail, ownedRentals } from "./customerAuth.ts";
import { reorderPayload } from "./reorder.ts";
import { addDaysKey, torontoDateKey } from "./scheduling.ts";

// ── Rules ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const LEAD_MONTHS = 3;
/** A missed day is caught up for this many days after the target date (never after the anniversary itself). */
export const CATCH_UP_DAYS = 30;
/** Implied consent (CASL): an existing business relationship lasts 2 years after the rental. */
export const IMPLIED_YEARS = 2;
export const MAX_ATTEMPTS = 3;
export const RENEW_MAX_USES = 10;
export const RENEW_TTL_DAYS = 120;
/** Statuses of a rental that really happened or is firm (not a hold, not cancelled). */
export const ELIGIBLE_STATUSES = ["confirmed", "delivered", "picked_up", "closed"] as const;

// ── Dates (YYYY-MM-DD keys, Toronto calendar) ───────────────────────────────────────────────────────────────────
const dim = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");

/** key + n months; the day is clamped to the length of the target month (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsClamped(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, dim(t.getUTCFullYear(), t.getUTCMonth())))}`;
}
export const addYearsClamped = (key: string, n: number) => addMonthsClamped(key, 12 * n);

/** First anniversary of a start date: the date the new rental would start. */
export const anniversaryOf = (startKey: string) => addYearsClamped(startKey, 1);
/** D + 1 year - 3 months. */
export const sendDateFor = (startKey: string) => addMonthsClamped(anniversaryOf(startKey), -LEAD_MONTHS);

export type Timing = "before" | "due" | "late";
/** "before" the window, "due" inside [send date, send date + catch-up] (and before the anniversary), "late" afterwards. */
export function timingOf(startKey: string, todayKey: string): Timing {
  const send = sendDateFor(startKey);
  if (todayKey < send) return "before";
  if (todayKey > addDaysKey(send, CATCH_UP_DAYS) || todayKey >= anniversaryOf(startKey)) return "late";
  return "due";
}

// ── Signed tokens ────────────────────────────────────────────────────────────────────────────────────────────────
type TokenKind = "u" | "r";
type TokenBody = { k: TokenKind; s: string; x?: number };
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const mac = (data: string) => crypto.createHmac("sha256", config.secret).update(`marketing-token:${data}`).digest("base64url");

/** `payload.signature`. Carries only the id of the send row (never an email, a name or an address). */
export function signToken(kind: TokenKind, sendId: string, expiresAt?: Date): string {
  const body: TokenBody = { k: kind, s: sendId, ...(expiresAt ? { x: Math.floor(expiresAt.getTime() / 1000) } : {}) };
  const p = b64(JSON.stringify(body));
  return `${p}.${mac(p)}`;
}

export type TokenCheck = { ok: true; sendId: string } | { ok: false; reason: "invalid" | "expired" };
export function verifyToken(token: string, kind: TokenKind, now = new Date()): TokenCheck {
  const [p, sig, ...rest] = String(token ?? "").split(".");
  if (!p || !sig || rest.length) return { ok: false, reason: "invalid" };
  const want = mac(p);
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: "invalid" };
  let body: TokenBody;
  try { body = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as TokenBody; } catch { return { ok: false, reason: "invalid" }; }
  if (body.k !== kind || typeof body.s !== "string") return { ok: false, reason: "invalid" };
  if (body.x !== undefined && body.x * 1000 <= now.getTime()) return { ok: false, reason: "expired" };
  return { ok: true, sendId: body.s };
}

// ── Settings: pause + editable template ─────────────────────────────────────────────────────────────────────────
export const PAUSE_KEY = "marketing_paused";
export const TEMPLATE_VARIABLES = ["firstName", "company", "model", "date", "link", "companyName"] as const;
export type Lang = "fr" | "en";
export type Template = { subject: string; body: string };

export const DEFAULT_TEMPLATES: Record<Lang, Template> = {
  fr: {
    subject: "Besoin d'une remorque pour votre événement?",
    body: [
      "Bonjour {{firstName}},", "",
      "Il y a un an, vous avez loué chez {{companyName}} ({{model}}). Votre événement revient bientôt?", "",
      "Cliquez ici pour repasser votre commande : même modèle, même adresse, mêmes options, avec les dates de l'an dernier décalées d'un an (à partir du {{date}}). Vous pouvez tout ajuster avant de confirmer.", "",
      "{{link}}", "",
      "Au plaisir de vous servir,", "L'équipe {{companyName}}",
    ].join("\n"),
  },
  en: {
    subject: "Need a trailer for your event?",
    body: [
      "Hello {{firstName}},", "",
      "A year ago you rented from {{companyName}} ({{model}}). Is your event coming up again?", "",
      "Click here to place your order again: same model, same address, same options, with last year's dates moved forward one year (from {{date}}). You can adjust everything before confirming.", "",
      "{{link}}", "",
      "We look forward to serving you,", "The {{companyName}} team",
    ].join("\n"),
  },
};

const tplKey = (l: Lang, f: "subject" | "body") => `marketing_tpl_${l}_${f}`;

async function settingValues(keys: string[]): Promise<Record<string, string>> {
  const rows = await db().select().from(schema.settings).where(inArray(schema.settings.key, keys));
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
async function setSetting(key: string, value: string) {
  await db().insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
}

export async function isPaused(): Promise<boolean> {
  return (await settingValues([PAUSE_KEY]))[PAUSE_KEY] === "1";
}
export const setPaused = (paused: boolean) => setSetting(PAUSE_KEY, paused ? "1" : "0");

export async function loadTemplates(): Promise<Record<Lang, Template>> {
  const v = await settingValues((["fr", "en"] as const).flatMap((l) => [tplKey(l, "subject"), tplKey(l, "body")]));
  const one = (l: Lang): Template => ({ subject: v[tplKey(l, "subject")]?.trim() || DEFAULT_TEMPLATES[l].subject, body: v[tplKey(l, "body")]?.trim() || DEFAULT_TEMPLATES[l].body });
  return { fr: one("fr"), en: one("en") };
}
export async function saveTemplate(l: Lang, t: Template) {
  await setSetting(tplKey(l, "subject"), t.subject.trim());
  await setSetting(tplKey(l, "body"), t.body.trim());
}

/** Problems of a template: unknown variables, a body without the "book again" link. */
export function templateProblems(t: Template): string[] {
  const out: string[] = [];
  const known = new Set<string>(TEMPLATE_VARIABLES);
  for (const m of `${t.subject}\n${t.body}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) if (!known.has(m[1])) out.push(`unknown:${m[1]}`);
  if (!/\{\{\s*link\s*\}\}/.test(t.body)) out.push("missing_link");
  return [...new Set(out)];
}

export type Vars = Record<(typeof TEMPLATE_VARIABLES)[number], string>;
export const renderTemplate = (s: string, v: Partial<Vars>) =>
  s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (v as Record<string, string>)[k] ?? "").replace(/[ \t]+([,.!?:;])/g, "$1");

// ── The email itself ────────────────────────────────────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export const renewUrl = (lang: Lang, token: string) => `${appUrl()}${lang === "en" ? "/book" : "/reserver"}?renew=${encodeURIComponent(token)}`;
export const unsubscribePage = (lang: Lang, token: string) => `${appUrl()}${lang === "en" ? "/unsubscribe" : "/desabonnement"}?t=${encodeURIComponent(token)}`;
export const unsubscribeApiUrl = (token: string) => `${appUrl()}/api/public/marketing/unsubscribe?t=${encodeURIComponent(token)}`;

/** What is missing in the company identity for a compliant email (empty = fine to send). */
export function companyBlockers(co: CompanyInfo): ("address" | "contact" | "name")[] {
  const out: ("address" | "contact" | "name")[] = [];
  if (!co.name.trim()) out.push("name");
  if (!co.street.trim() || !co.city.trim() || !co.postalCode.trim()) out.push("address");
  if (!co.email.trim() && !co.phone.trim()) out.push("contact");
  return out;
}

/** Mandatory identification block (not editable): sender name, postal address, a way to reach us, the unsubscribe link. */
export function legalFooter(co: CompanyInfo, lang: Lang, unsubUrl: string): { text: string; html: string } {
  const en = lang === "en";
  const contact = [co.phone, co.email, co.website].filter(Boolean).join("  |  ");
  const why = en
    ? "You receive this message because you rented from us or agreed to receive our offers. You can stop receiving these emails at any time:"
    : "Vous recevez ce message parce que vous avez loué chez nous ou accepté de recevoir nos offres. Vous pouvez ne plus en recevoir à tout moment :";
  const link = en ? "Unsubscribe" : "Me désabonner";
  const text = ["--", co.name, companyAddress(co), ...(contact ? [contact] : []), "", why, `${link} : ${unsubUrl}`].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:12px;color:#555;border-top:1px solid #C0DFF3;margin-top:24px;padding-top:12px"><b>${esc(co.name)}</b><br>${esc(companyAddress(co))}<br>${esc(contact)}<p style="margin:10px 0 0">${esc(why)} <a href="${esc(unsubUrl)}" style="color:#0D1C2C">${esc(link)}</a></p></div>`;
  return { text, html };
}

export function buildMarketingMail(p: { to: string; lang: Lang; tpl: Template; vars: Vars; company: CompanyInfo; renewLink: string; unsubPage: string; unsubApi: string; context?: string }): Mail {
  const vars = { ...p.vars, link: p.renewLink };
  const subject = renderTemplate(p.tpl.subject, vars).replace(/\s+/g, " ").trim();
  const body = renderTemplate(p.tpl.body, vars);
  const foot = legalFooter(p.company, p.lang, p.unsubPage);
  const paragraphs = body.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).map((para) =>
    para === p.renewLink
      ? `<p style="margin:18px 0"><a href="${esc(p.renewLink)}" style="background:#67b1e2;color:#0f2a43;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">${p.lang === "en" ? "Book again" : "Repasser ma commande"}</a></p><p style="font-size:12px;color:#555;word-break:break-all">${esc(p.renewLink)}</p>`
      : `<p style="margin:0 0 14px">${esc(para).replace(/\n/g, "<br>")}</p>`);
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#0f2a43;font-size:15px;line-height:1.5">${paragraphs.join("")}${foot.html}</div>`;
  return {
    to: [p.to], subject, text: `${body}\n\n${foot.text}`, html, lang: p.lang, context: p.context ?? "marketing",
    footer: false,
    headers: { "List-Unsubscribe": `<${p.unsubApi}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

const monthName = (key: string, lang: Lang) => new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));
export const formatKey = monthName;

// ── Suppression list ────────────────────────────────────────────────────────────────────────────────────────────
export async function isSuppressed(email: string): Promise<boolean> {
  const [r] = await db().select({ id: schema.marketingSuppressions.id }).from(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, normEmail(email))).limit(1);
  return !!r;
}
export async function addSuppression(email: string, source: "link" | "one_click" | "account" | "manual"): Promise<void> {
  const e = normEmail(email);
  if (!e) return;
  await db().insert(schema.marketingSuppressions).values({ email: e, source }).onConflictDoNothing();
  // A withdrawn consent is withdrawn everywhere: the account (if any) no longer carries an express consent.
  await db().update(schema.customerAccounts).set({ marketingConsent: false, marketingConsentAt: new Date(), updatedAt: new Date() }).where(eq(schema.customerAccounts.email, e));
}
/** Only the customer himself, signed in, can opt back in (never a public form: the email there is not confirmed). */
export async function liftSuppression(email: string): Promise<void> {
  await db().delete(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, normEmail(email)));
}

/** Unsubscribes the person the token was sent to. Immediate. Returns false for an invalid token. */
export async function unsubscribeByToken(token: string, source: "link" | "one_click"): Promise<boolean> {
  const v = verifyToken(token, "u");
  if (!v.ok) return false;
  const [s] = await db().select().from(schema.marketingSends).where(eq(schema.marketingSends.id, v.sendId));
  if (!s) return false;
  await addSuppression(s.email, source);
  return true;
}

// ── Consent ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type Basis = "express" | "implied";

/**
 * Valid consent at this instant: express (box ticked, not withdrawn) or implied (a rental that started less than 2 years ago).
 * A suppressed email never has any. Checked again at send time.
 */
export async function consentBasis(email: string, rentalStartKey: string, todayKey: string): Promise<Basis | null> {
  const e = normEmail(email);
  if (!e || (await isSuppressed(e))) return null;
  const [acct] = await db().select({ c: schema.customerAccounts.marketingConsent }).from(schema.customerAccounts).where(eq(schema.customerAccounts.email, e));
  if (acct?.c) return "express";
  const [req] = await db().select({ id: schema.bookingRequests.id }).from(schema.bookingRequests)
    .where(and(sql`lower(${schema.bookingRequests.email}) = ${e}`, eq(schema.bookingRequests.marketingConsent, true))).limit(1);
  if (req) return "express";
  return todayKey < addYearsClamped(rentalStartKey, IMPLIED_YEARS) ? "implied" : null;
}

/** What the customer space shows in its checkbox. */
export async function expressConsentOf(email: string): Promise<boolean> {
  const e = normEmail(email);
  if (await isSuppressed(e)) return false;
  const [acct] = await db().select({ c: schema.customerAccounts.marketingConsent }).from(schema.customerAccounts).where(eq(schema.customerAccounts.email, e));
  if (acct?.c) return true;
  const [req] = await db().select({ id: schema.bookingRequests.id }).from(schema.bookingRequests)
    .where(and(sql`lower(${schema.bookingRequests.email}) = ${e}`, eq(schema.bookingRequests.marketingConsent, true))).limit(1);
  return !!req;
}

export async function setAccountConsent(accountEmail: string, consent: boolean): Promise<void> {
  const e = normEmail(accountEmail);
  if (consent) {
    await liftSuppression(e);
    await db().update(schema.customerAccounts).set({ marketingConsent: true, marketingConsentAt: new Date(), updatedAt: new Date() }).where(eq(schema.customerAccounts.email, e));
  } else {
    await addSuppression(e, "account");
  }
}

// ── Planning ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type PlanState = "ready" | "retry" | "sent" | "skipped" | "gave_up" | "no_email" | "suppressed" | "no_consent" | "already_booked";
export type PlanItem = {
  rentalId: string; startKey: string; sendDate: string; anniversary: string; timing: Timing; state: PlanState;
  email: string; firstName: string; company: string; modelName: string; modelId: string; language: Lang; basis: Basis | null; sendId: string | null;
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

/**
 * Rentals whose send window touches [today, today + horizonDays] (plus the catch-up days before today), with what would happen to each.
 * `horizonDays: 0` is what the daily task uses; the portal asks for 30.
 */
export async function plan(now: Date, horizonDays = 0): Promise<PlanItem[]> {
  const today = torontoDateKey(now);
  // start D is in the window when sendDate(D) is in [today - catchUp, today + horizon]  =>  D roughly in [today - 10 months - 1 day, today - 8 months + 1 day]; fetch a wide band, filter exactly below.
  const from = new Date(now.getTime() - 14 * 31 * 86_400_000);
  const to = new Date(now.getTime() - 6 * 28 * 86_400_000);
  const R = schema.rentals;
  const rows = await db().select({ r: R, cust: schema.customers, model: schema.trailerModels }).from(R)
    .innerJoin(schema.customers, eq(schema.customers.id, R.customerId))
    .innerJoin(schema.trailers, eq(schema.trailers.id, R.trailerId))
    .innerJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId))
    .where(and(gte(R.startAt, from), lte(R.startAt, to), inArray(R.status, [...ELIGIBLE_STATUSES])));
  const out: PlanItem[] = [];
  const horizon = addDaysKey(today, horizonDays);
  for (const { r, cust, model } of rows) {
    const startKey = torontoDateKey(r.startAt);
    const send = sendDateFor(startKey);
    if (send > horizon || todayAfterWindow(startKey, today)) continue;
    const [req] = await db().select().from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, r.id)).limit(1);
    const email = normEmail(cust.email || req?.email || "");
    const [acct] = email ? await db().select({ l: schema.customerAccounts.language }).from(schema.customerAccounts).where(eq(schema.customerAccounts.email, email)) : [];
    const language: Lang = (req?.language ?? acct?.l) === "en" ? "en" : "fr";
    const anniversary = anniversaryOf(startKey);
    const [prior] = await db().select().from(schema.marketingSends).where(and(eq(schema.marketingSends.rentalId, r.id), eq(schema.marketingSends.year, Number(anniversary.slice(0, 4)))));
    const item: PlanItem = {
      rentalId: r.id, startKey, sendDate: send, anniversary, timing: timingOf(startKey, today), state: "ready", email,
      firstName: (req?.firstName || cust.contactName.trim().split(/\s+/)[0] || "").trim(), company: cust.company, modelName: model.name, modelId: model.id,
      language, basis: null, sendId: prior?.id ?? null,
    };
    if (prior?.status === "sent" || prior?.status === "sending") item.state = "sent";
    else if (prior?.status === "skipped") item.state = "skipped";
    else if (prior?.status === "failed") item.state = prior.attempts >= MAX_ATTEMPTS ? "gave_up" : "retry";
    if (item.state === "ready" || item.state === "retry") {
      if (!EMAIL_RE.test(email)) item.state = "no_email";
      else if (await isSuppressed(email)) item.state = "suppressed";
      else {
        item.basis = await consentBasis(email, startKey, today);
        if (!item.basis) item.state = "no_consent";
        else {
          const another = (await ownedRentals(email)).some((x) => x.id !== r.id && x.status !== "cancelled" && x.startAt.getTime() > now.getTime());
          if (another) item.state = "already_booked";
        }
      }
    }
    out.push(item);
  }
  return out.sort((a, b) => a.sendDate.localeCompare(b.sendDate) || a.email.localeCompare(b.email));
}
const todayAfterWindow = (startKey: string, today: string) => timingOf(startKey, today) === "late";

// ── The daily task ──────────────────────────────────────────────────────────────────────────────────────────────
export type RunSummary = { checked: number; sent: number; failed: number; skipped: number; blocked: "paused" | "company_incomplete" | "no_provider" | null };
export type RunOptions = { now?: Date; deliver?: (m: Mail) => Promise<Pick<DeliveryResult, "status" | "error">>; };

/** Why nothing would be sent right now (shown in the portal): pause, company identity incomplete, no mail provider. */
export async function sendingBlockers(): Promise<{ paused: boolean; company: ("address" | "contact" | "name")[]; provider: string }> {
  const co = await loadCompany();
  return { paused: await isPaused(), company: companyBlockers(co), provider: await activeProvider().catch(() => "log") };
}

/** Builds the real email of a planned item (the send row must exist: its id is inside the signed links). */
async function emailFor(item: PlanItem, sendId: string, tpl: Template, co: CompanyInfo, now: Date): Promise<Mail> {
  const renewTok = signToken("r", sendId, new Date(now.getTime() + RENEW_TTL_DAYS * 86_400_000));
  const unsubTok = signToken("u", sendId);
  return buildMarketingMail({
    to: item.email, lang: item.language, tpl, company: co, context: `marketing:${item.rentalId}`,
    vars: { firstName: item.firstName, company: item.company, model: item.modelName, date: formatKey(item.anniversary, item.language), link: "", companyName: co.name },
    renewLink: renewUrl(item.language, renewTok), unsubPage: unsubscribePage(item.language, unsubTok), unsubApi: unsubscribeApiUrl(unsubTok),
  });
}

let running = false;
/**
 * Sends the emails due today (or missed within the catch-up window). Idempotent: the (rental, year) unique row is claimed BEFORE sending,
 * so two runs (or two servers) can never send the same email twice. Consent and the suppression list are checked right before each send.
 */
export async function runMarketing(opts: RunOptions = {}): Promise<RunSummary> {
  const now = opts.now ?? new Date();
  const out: RunSummary = { checked: 0, sent: 0, failed: 0, skipped: 0, blocked: null };
  if (running) return { ...out, blocked: null };
  running = true;
  try {
    if (await isPaused()) return { ...out, blocked: "paused" };
    const co = await loadCompany();
    if (companyBlockers(co).length) return { ...out, blocked: "company_incomplete" };
    if (!opts.deliver && (await activeProvider().catch(() => "log")) === "log") return { ...out, blocked: "no_provider" };
    const deliver = opts.deliver ?? ((m: Mail) => deliverEmail(m));
    const tpls = await loadTemplates();
    const items = (await plan(now, 0)).filter((i) => i.timing === "due");
    out.checked = items.length;
    const today = torontoDateKey(now);
    const seen = new Set<string>();
    for (const it of items) {
      if (it.state !== "ready" && it.state !== "retry") { out.skipped++; continue; }
      // Consent is re-verified now, at the moment of sending.
      const basis = await consentBasis(it.email, it.startKey, today);
      if (!basis) { out.skipped++; continue; }
      const S = schema.marketingSends;
      const year = Number(it.anniversary.slice(0, 4));
      let claimed = (await db().insert(S).values({ rentalId: it.rentalId, year, anniversary: it.anniversary, email: it.email, language: it.language, basis, status: "sending", attempts: 1 })
        .onConflictDoNothing().returning())[0];
      if (!claimed) {
        claimed = (await db().update(S).set({ status: "sending", attempts: sql`${S.attempts} + 1`, error: "", updatedAt: new Date() })
          .where(and(eq(S.rentalId, it.rentalId), eq(S.year, year), eq(S.status, "failed"), sql`${S.attempts} < ${MAX_ATTEMPTS}`)).returning())[0];
      }
      if (!claimed) { out.skipped++; continue; }
      // One email per person: a second rental of the same address (same run, or a send in the last 30 days) is recorded as skipped, never sent.
      const recent = seen.has(it.email) || (await db().select({ id: S.id }).from(S).where(and(eq(S.email, it.email), eq(S.status, "sent"), gte(S.sentAt, new Date(now.getTime() - 30 * 86_400_000)), ne(S.rentalId, it.rentalId))).limit(1)).length > 0;
      if (recent) {
        await db().update(S).set({ status: "skipped", error: "duplicate_email", updatedAt: new Date() }).where(eq(S.id, claimed.id));
        out.skipped++;
        continue;
      }
      seen.add(it.email);
      try {
        const mail = await emailFor(it, claimed.id, tpls[it.language], co, now);
        const res = await deliver(mail);
        if (res.status === "failed") throw new Error(res.error || "échec d'envoi");
        await db().update(S).set({ status: "sent", sentAt: new Date(), error: "", updatedAt: new Date() }).where(eq(S.id, claimed.id));
        out.sent++;
      } catch (e) {
        await db().update(S).set({ status: "failed", error: String(e instanceof Error ? e.message : e).slice(0, 500), updatedAt: new Date() }).where(eq(S.id, claimed.id));
        out.failed++;
      }
    }
    return out;
  } finally {
    running = false;
  }
}

let timer: NodeJS.Timeout | undefined;
const torontoHour = (d: Date) => Number(new Intl.DateTimeFormat("en-CA", { hour: "2-digit", hourCycle: "h23", timeZone: "America/Toronto" }).format(d));
/** Checks every hour and acts during business hours (Toronto, 9 h to 17 h), so the daily send goes out in the morning and a missed day is caught up. */
export function startMarketing() {
  if (timer) return;
  const run = () => {
    const h = torontoHour(new Date());
    if (h < 9 || h > 17) return;
    runMarketing().then((r) => { if (r.sent || r.failed) console.log("[marketing] relances :", JSON.stringify(r)); }).catch((e) => console.error("[marketing] relances :", e));
  };
  setTimeout(run, 120_000).unref();
  timer = setInterval(run, 3600_000);
  timer.unref();
}

// ── "Book again" link ───────────────────────────────────────────────────────────────────────────────────────────
export type RenewResult = { ok: true; data: Awaited<ReturnType<typeof renewData>> } | { ok: false; reason: "invalid" | "expired" | "used_up" };

async function renewData(rentalId: string, email: string, language: Lang) {
  const [r] = await db().select().from(schema.rentals).where(eq(schema.rentals.id, rentalId));
  if (!r) return null;
  const base = await reorderPayload(r, normEmail(email));
  const [req] = await db().select().from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, r.id)).limit(1);
  const startKey = req?.startDate ?? torontoDateKey(r.startAt);
  let endKey = req?.endDate ?? torontoDateKey(r.endAt);
  if (endKey <= addDaysKey(startKey, 1)) endKey = startKey;
  return {
    modelId: base.modelId, prefill: { ...base.prefill, email: normEmail(email) }, options: base.options, language,
    startDate: addYearsClamped(startKey, 1), endDate: addYearsClamped(endKey, 1),
  };
}

/** Resolves the signed link server-side (no personal data in the URL). Counts the use; refuses when expired, altered or used up. */
export async function resolveRenew(token: string, now = new Date()): Promise<RenewResult> {
  const v = verifyToken(token, "r", now);
  if (!v.ok) return v;
  const S = schema.marketingSends;
  const [row] = await db().update(S).set({ renewUses: sql`${S.renewUses} + 1`, updatedAt: new Date() })
    .where(and(eq(S.id, v.sendId), inArray(S.status, ["sending", "sent"]), sql`${S.renewUses} < ${RENEW_MAX_USES}`)).returning();
  if (!row) {
    const [exists] = await db().select({ id: S.id }).from(S).where(eq(S.id, v.sendId));
    return { ok: false, reason: exists ? "used_up" : "invalid" };
  }
  const data = await renewData(row.rentalId, row.email, row.language === "en" ? "en" : "fr");
  return data ? { ok: true, data } : { ok: false, reason: "invalid" };
}

// ── Portal listings ─────────────────────────────────────────────────────────────────────────────────────────────
export async function sentList(limit = 200) {
  const S = schema.marketingSends;
  return db().select({ s: S, company: schema.customers.company, model: schema.trailerModels.name }).from(S)
    .leftJoin(schema.rentals, eq(schema.rentals.id, S.rentalId))
    .leftJoin(schema.customers, eq(schema.customers.id, schema.rentals.customerId))
    .leftJoin(schema.trailers, eq(schema.trailers.id, schema.rentals.trailerId))
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId))
    .orderBy(desc(S.createdAt)).limit(limit);
}

/** Sample email for the portal preview (never sent). */
export async function previewMail(lang: Lang, tpl: Template): Promise<Mail & { problems: string[] }> {
  const co = await loadCompany();
  const date = formatKey(anniversaryOf(addMonthsClamped(torontoDateKey(new Date()), -LEAD_MONTHS)), lang);
  const mail = buildMarketingMail({
    to: "client@exemple.com", lang, tpl, company: co,
    vars: { firstName: "Alex", company: "Entreprise Exemple", model: lang === "en" ? "Refrigerated trailer 7' x 10'" : "Remorque réfrigérée 7' x 10'", date, link: "", companyName: co.name },
    renewLink: renewUrl(lang, "APERCU"), unsubPage: unsubscribePage(lang, "APERCU"), unsubApi: unsubscribeApiUrl("APERCU"),
  });
  return { ...mail, problems: templateProblems(tpl) };
}
