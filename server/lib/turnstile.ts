// Cloudflare Turnstile (CAPTCHA) verification for the public endpoints.
import crypto from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { clientIp } from "./auth.ts";
import { HttpError } from "./http.ts";
import { decryptSecret } from "./secrets.ts";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TOKEN_HEADER = "x-turnstile-token";
export const PASS_COOKIE = "ac_ts";
const PASS_TTL_S = 15 * 60;

export type TurnstileConfig = { siteKey: string; secretKey: string };

/** Active Turnstile config, or null when the integration is disabled / incomplete (verification is then skipped). */
export async function loadTurnstile(): Promise<TurnstileConfig | null> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "turnstile"));
  if (!row?.enabled) return null;
  const secretKey = decryptSecret(row.secrets.secretKey);
  const siteKey = String((row.config as Record<string, unknown>).siteKey ?? "");
  return secretKey && siteKey ? { siteKey, secretKey } : null;
}

export async function warnIfTurnstileMissing() {
  if (!config.production) return;
  if (!(await loadTurnstile().catch(() => null))) {
    console.warn("[turnstile] Turnstile n'est pas configuré : les formulaires publics ne sont PAS protégés par un CAPTCHA (Intégrations > Cloudflare Turnstile).");
  }
}

const sign = (exp: number) => crypto.createHmac("sha256", config.secret).update(`turnstile-pass:${exp}`).digest("base64url");

function passCookieValid(c: Context): boolean {
  const v = getCookie(c, PASS_COOKIE);
  if (!v) return false;
  const [expRaw, mac] = v.split(".");
  const exp = Number(expRaw);
  if (!mac || !Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
  const a = Buffer.from(mac), b = Buffer.from(sign(exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function setPassCookie(c: Context) {
  const exp = Math.floor(Date.now() / 1000) + PASS_TTL_S;
  setCookie(c, PASS_COOKIE, `${exp}.${sign(exp)}`, {
    httpOnly: true, secure: config.cookieSecure, sameSite: config.cookieSecure ? "None" : "Lax", path: "/api/public", maxAge: PASS_TTL_S,
  });
}

/** Calls Cloudflare siteverify (5 s timeout). Returns the error codes on failure. */
export async function siteverify(secret: string, token: string, remoteIp?: string): Promise<{ ok: boolean; errors: string[] }> {
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set("remoteip", remoteIp);
    const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5000) });
    const j = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    return { ok: j.success === true, errors: j["error-codes"] ?? [] };
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.name : "network"] };
  }
}

/**
 * Throws 403 captcha_required / captcha_failed unless Turnstile is off, a valid token header is sent,
 * or (when `allowPassCookie`) a recent verification cookie is present. A good token on a cookie-enabled route sets the cookie.
 */
export async function requireTurnstile(c: Context, opts: { allowPassCookie?: boolean; issuePassCookie?: boolean } = {}): Promise<void> {
  const cfg = await loadTurnstile();
  if (!cfg) return;
  const token = (c.req.header(TOKEN_HEADER) ?? "").trim();
  if (!token) {
    if (opts.allowPassCookie && passCookieValid(c)) return;
    throw new HttpError(403, "Vérification anti-robot requise", "captcha_required");
  }
  if (token.length > 2048) throw new HttpError(403, "Vérification anti-robot échouée", "captcha_failed");
  const r = await siteverify(cfg.secretKey, token, clientIp(c) || undefined);
  if (!r.ok) throw new HttpError(403, "Vérification anti-robot échouée", "captcha_failed");
  if (opts.issuePassCookie) setPassCookie(c);
}
