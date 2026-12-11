// Customer accounts (client portal). A user type SEPARATE from the staff: own tables (customer_accounts / customer_sessions /
// customer_login_tokens), own cookie, never accepted by staff routes (and the staff cookie is never accepted here).
// Authentication = magic link by email (no password to steal or reuse). The token is random, only its SHA-256 is stored,
// it expires after 15 minutes and works once. The account sees the data whose email matches its CONFIRMED email.
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, count, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { clientIp } from "./auth.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { HttpError } from "./http.ts";
import { appUrl } from "./booking.ts";
import { deliverEmail } from "./mailer.ts";

export const CLIENT_COOKIE = "arctic_client";
export const CLIENT_SESSION_ABSOLUTE_MS = 30 * 24 * 3600_000;
export const CLIENT_SESSION_IDLE_MS = 14 * 24 * 3600_000;
export const LOGIN_TOKEN_TTL_MS = 15 * 60_000;
/** Magic links per recipient and per rolling 24 h (counted in email_log, survives restarts). */
export const MAX_LOGIN_LINKS_PER_DAY = 5;

type Account = typeof schema.customerAccounts.$inferSelect;
export type CustomerCtx = { account: Account; sessionId: string };
export type CustomerEnv = { Variables: { customer: CustomerCtx } };

export const normEmail = (e: string) => e.trim().toLowerCase();

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Where the emailed link lands (the SPA page that confirms the token with a POST: link scanners cannot burn it with a GET). */
export const loginPath = (lang: string) => (lang === "en" ? "/my-account/signin" : "/compte/connexion");
export const accountPath = (lang: string) => (lang === "en" ? "/my-account" : "/compte");

export function loginLinkEmail(p: { lang: string; url: string; minutes: number }): { subject: string; text: string; html: string } {
  const en = p.lang === "en";
  const subject = en ? "Your Arctic Cargo sign-in link" : "Votre lien de connexion Arctic Cargo";
  const lines = en
    ? ["Hello,", "", "Use the link below to sign in to your Arctic Cargo customer account:", p.url, "",
      `This link is valid for ${p.minutes} minutes and can be used once. If you did not ask for it, you can ignore this message: nobody can sign in without it.`, "", "Arctic Cargo"]
    : ["Bonjour,", "", "Utilisez le lien ci-dessous pour vous connecter à votre compte client Arctic Cargo :", p.url, "",
      `Ce lien est valide ${p.minutes} minutes et ne peut servir qu'une seule fois. Si vous ne l'avez pas demandé, ignorez ce message : personne ne peut se connecter sans lui.`, "", "Arctic Cargo"];
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#0f2a43">
<p>${esc(lines[0])}</p><p>${esc(lines[2])}</p>
<p><a href="${esc(p.url)}" style="background:#67b1e2;color:#0f2a43;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">${en ? "Sign in" : "Me connecter"}</a></p>
<p style="font-size:13px;color:#555">${esc(en ? "Link:" : "Lien :")} ${esc(p.url)}</p>
<p style="font-size:13px;color:#555">${esc(lines[5])}</p><p>Arctic Cargo</p></div>`;
  return { subject, text: lines.join("\n"), html };
}

/** True when this recipient already got the maximum number of magic links in the last 24 h. */
export async function loginLinkCapReached(email: string): Promise<boolean> {
  const L = schema.emailLog;
  const [r] = await db().select({ n: count() }).from(L).where(and(gt(L.at, new Date(Date.now() - 24 * 3600_000)), eq(L.to, normEmail(email)), sql`${L.context} like 'account_link:%'`));
  return r.n >= MAX_LOGIN_LINKS_PER_DAY;
}

/** Creates a token and sends the link. Returns false when the daily cap blocked it (nothing sent). */
export async function sendLoginLink(emailRaw: string, lang: "fr" | "en", ip = ""): Promise<boolean> {
  const email = normEmail(emailRaw);
  if (await loginLinkCapReached(email)) return false;
  const token = randomToken(32);
  await db().insert(schema.customerLoginTokens).values({ tokenHash: sha256(token), email, language: lang, expiresAt: new Date(Date.now() + LOGIN_TOKEN_TTL_MS), ip });
  const m = loginLinkEmail({ lang, url: `${appUrl()}${loginPath(lang)}?t=${encodeURIComponent(token)}`, minutes: LOGIN_TOKEN_TTL_MS / 60_000 });
  await deliverEmail({ to: [email], ...m, context: `account_link:${sha256(email).slice(0, 12)}`, footer: true, lang });
  return true;
}

/** Atomically burns a token (single use, not expired). Returns the email it was sent to, or null. */
export async function consumeLoginToken(token: string): Promise<{ email: string; language: "fr" | "en" } | null> {
  if (!token || token.length > 200) return null;
  const T = schema.customerLoginTokens;
  const [row] = await db().update(T).set({ usedAt: new Date() })
    .where(and(eq(T.tokenHash, sha256(token)), isNull(T.usedAt), gt(T.expiresAt, new Date()))).returning();
  return row ? { email: row.email, language: row.language === "en" ? "en" : "fr" } : null;
}

/** The email is confirmed (token clicked): create the account on first use, or return the existing one. */
export async function upsertAccount(email: string, language: "fr" | "en", name = ""): Promise<Account> {
  const A = schema.customerAccounts;
  const [row] = await db().insert(A).values({ email: normEmail(email), language, name }).onConflictDoUpdate({ target: A.email, set: { lastLoginAt: new Date(), updatedAt: new Date() } }).returning();
  return row;
}

export async function createCustomerSession(c: Context, accountId: string): Promise<void> {
  const token = randomToken();
  await db().insert(schema.customerSessions).values({
    id: sha256(token), accountId, ip: clientIp(c), userAgent: (c.req.header("user-agent") ?? "").slice(0, 300), expiresAt: new Date(Date.now() + CLIENT_SESSION_ABSOLUTE_MS),
  });
  setCookie(c, CLIENT_COOKIE, token, { httpOnly: true, sameSite: "Lax", secure: config.cookieSecure, path: "/", maxAge: Math.floor(CLIENT_SESSION_ABSOLUTE_MS / 1000) });
}

export async function destroyCustomerSession(c: Context): Promise<void> {
  const token = getCookie(c, CLIENT_COOKIE);
  if (token) await db().delete(schema.customerSessions).where(eq(schema.customerSessions.id, sha256(token)));
  deleteCookie(c, CLIENT_COOKIE, { path: "/" });
}

export async function loadCustomer(c: Context): Promise<CustomerCtx | null> {
  const token = getCookie(c, CLIENT_COOKIE);
  if (!token) return null;
  const id = sha256(token);
  const S = schema.customerSessions;
  const [row] = await db().select({ s: S, a: schema.customerAccounts }).from(S).innerJoin(schema.customerAccounts, eq(schema.customerAccounts.id, S.accountId)).where(eq(S.id, id));
  if (!row) return null;
  const now = Date.now();
  if (row.s.expiresAt.getTime() <= now || now - row.s.lastSeenAt.getTime() > CLIENT_SESSION_IDLE_MS) {
    await db().delete(S).where(eq(S.id, id));
    return null;
  }
  if (now - row.s.lastSeenAt.getTime() > 60_000) await db().update(S).set({ lastSeenAt: new Date(now) }).where(eq(S.id, id));
  return { account: row.a, sessionId: id };
}

/** Gate of every customer route. Answers 401 for anonymous callers and for staff cookies (a different cookie, never read here). */
export const requireCustomer: MiddlewareHandler<CustomerEnv> = async (c, next) => {
  const ctx = await loadCustomer(c);
  if (!ctx) throw new HttpError(401, "Non authentifié", "unauthenticated");
  c.set("customer", ctx);
  c.header("Cache-Control", "no-store");
  await next();
};

// ── What an account owns: everything carrying its confirmed email ───────────────────────────────────────────────────
const lowerOf = (col: unknown) => sql`lower(${col})`;

/** Rentals of the account: of a customer with that email, or created from a booking request made with that email. */
export async function ownedRentals(email: string) {
  const R = schema.rentals;
  const e = normEmail(email);
  const custIds = db().select({ id: schema.customers.id }).from(schema.customers).where(eq(lowerOf(schema.customers.email), e));
  const reqRentals = db().select({ id: schema.bookingRequests.rentalId }).from(schema.bookingRequests)
    .where(and(eq(lowerOf(schema.bookingRequests.email), e), sql`${schema.bookingRequests.rentalId} is not null`));
  return db().select().from(R).where(or(inArray(R.customerId, custIds), inArray(R.id, reqRentals)));
}

/** The rental when (and only when) it belongs to the account; otherwise a 404 (never a 403: no existence oracle). */
export async function ownedRental(email: string, rentalId: string) {
  const row = (await ownedRentals(email)).find((r) => r.id === rentalId);
  if (!row) throw new HttpError(404, "Introuvable", "not_found");
  return row;
}
