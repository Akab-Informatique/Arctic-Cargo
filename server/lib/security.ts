// Security headers (CSP, framing) and CSRF protection.
import type { MiddlewareHandler } from "hono";
import { config } from "../config.ts";
import { HttpError } from "./http.ts";

/** Public booking pages that may be embedded in an iframe on the marketing site. */
const EMBEDDABLE = /^\/(reserver|book|paiement\/[^/]+|payment\/[^/]+)\/?$/;
/** Interactive trailer animation (static files) shown in an iframe on the booking page. */
const ANATOMIE = /^\/anatomie\//;
const CROSS_ORIGIN_RESOURCE = /^\/(\.well-known|oauth|mcp)(\/|$)/;

export const isEmbeddablePath = (pathname: string) => EMBEDDABLE.test(pathname) || ANATOMIE.test(pathname);

export function buildCsp(frameAncestors: string): string {
  const d = [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com https://js.stripe.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
    "font-src 'self' data:",
    "connect-src 'self' https://challenges.cloudflare.com",
    "frame-src 'self' https://challenges.cloudflare.com https://js.stripe.com https://hooks.stripe.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ];
  if (config.production) d.push("upgrade-insecure-requests");
  return d.join("; ");
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  const path = new URL(c.req.url).pathname;
  const embed = isEmbeddablePath(path);
  const h = c.res.headers;
  h.set("Content-Security-Policy", buildCsp(
    ANATOMIE.test(path) ? ["'self'", ...config.embedOrigins].join(" ") : embed ? (config.embedOrigins.join(" ") || "'none'") : "'none'",
  ));
  if (embed) h.delete("X-Frame-Options");
  else h.set("X-Frame-Options", "DENY");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=(), payment=()");
  h.set("Cross-Origin-Resource-Policy", CROSS_ORIGIN_RESOURCE.test(path) ? "cross-origin" : "same-origin");
  h.set("X-DNS-Prefetch-Control", "off");
  if (config.production) h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
};

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

function allowedOrigins(): string[] {
  const out = new Set<string>(config.production ? [] : DEV_ORIGINS);
  const app = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (app) { try { out.add(new URL(app).origin); } catch { /* ignore */ } }
  return [...out];
}

/** Rejects cross-site state-changing requests on /api/*. Non-browser clients (no Sec-Fetch-Site / Origin) are not a CSRF vector. */
export const csrfProtection: MiddlewareHandler = async (c, next) => {
  if (SAFE.has(c.req.method)) return next();
  const path = new URL(c.req.url).pathname;
  if (path === "/api/stripe/webhook") return next();
  if (/^Bearer\s+\S+/i.test(c.req.header("authorization") ?? "")) return next();
  const fetchSite = c.req.header("sec-fetch-site");
  if (fetchSite) {
    if (fetchSite === "same-origin" || fetchSite === "none") return next();
    throw new HttpError(403, "Requête inter-sites refusée", "csrf");
  }
  const origin = c.req.header("origin");
  if (!origin) return next();
  let host = "";
  let norm = "";
  try { const u = new URL(origin); host = u.host; norm = u.origin; } catch { /* invalid */ }
  const mine = [c.req.header("host"), c.req.header("x-forwarded-host")].filter(Boolean);
  if (norm && (allowedOrigins().includes(norm) || mine.includes(host))) return next();
  throw new HttpError(403, "Requête inter-sites refusée", "csrf");
};
