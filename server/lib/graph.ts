// Microsoft 365 (Microsoft Graph), app-only: OAuth2 client credentials, calendar events in one shared mailbox.
// Application permission required: Calendars.ReadWrite (see docs/microsoft365.md). No secret is ever logged.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { decryptSecret } from "./secrets.ts";

export const DEFAULT_MAILBOX = "info@arctic-cargo.com";
export const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
export const tokenUrl = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;

export type GraphConfig = { tenantId: string; clientId: string; clientSecret: string; mailbox: string };
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = (u, i) => globalThis.fetch(u, i);
/** Tests inject a fake fetch. */
export function setGraphFetch(f: FetchLike | null) { fetchImpl = f ?? ((u, i) => globalThis.fetch(u, i)); tokens.clear(); }

/** Enabled and complete Microsoft 365 integration, or null (then nothing is sent to Graph). */
export async function loadMicrosoft365(): Promise<GraphConfig | null> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "microsoft365"));
  if (!row?.enabled) return null;
  const clientSecret = decryptSecret(row.secrets.clientSecret);
  const c = row.config as Record<string, string>;
  if (!clientSecret || !c.tenantId || !c.clientId) return null;
  return { tenantId: c.tenantId, clientId: c.clientId, clientSecret, mailbox: c.mailbox || DEFAULT_MAILBOX };
}

export class GraphError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) { super(message); }
}

// Token cache until expiry (60 s margin). Keyed by tenant + client + a hash of the secret, so a changed secret never reuses an old token.
const tokens = new Map<string, { token: string; expiresAt: number }>();
const cacheKey = (c: GraphConfig) => `${c.tenantId}|${c.clientId}|${createHash("sha256").update(c.clientSecret).digest("hex").slice(0, 12)}`;

export async function getToken(c: GraphConfig, now = Date.now()): Promise<string> {
  const hit = tokens.get(cacheKey(c));
  if (hit && hit.expiresAt > now) return hit.token;
  let res: Response;
  try {
    res = await fetchImpl(tokenUrl(c.tenantId), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }).toString(),
    });
  } catch (e) {
    throw new GraphError(`Microsoft 365 injoignable (${e instanceof Error ? e.message : "réseau"})`, 0, true);
  }
  const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
  if (!res.ok || !data?.access_token) {
    // error_description can be long and multi-line: keep the first line only.
    const why = (data?.error_description ?? data?.error ?? "").split(/\r?\n/)[0].slice(0, 200);
    throw new GraphError(`Jeton Microsoft refusé (${res.status}${why ? ` : ${why}` : ""})`, res.status, res.status >= 500 || res.status === 429);
  }
  tokens.set(cacheKey(c), { token: data.access_token, expiresAt: now + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000 });
  return data.access_token;
}

/** One Graph call. A 401 drops the cached token and retries once. Throws GraphError; 404 on DELETE is not an error (already gone). */
export async function graph(c: GraphConfig, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> | null }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(c);
    let res: Response;
    try {
      res = await fetchImpl(`${GRAPH_BASE}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), Prefer: 'outlook.timezone="Eastern Standard Time"' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new GraphError(`Microsoft Graph injoignable (${e instanceof Error ? e.message : "réseau"})`, 0, true);
    }
    if (res.status === 401 && attempt === 0) { tokens.delete(cacheKey(c)); continue; }
    if (res.ok) return { status: res.status, data: res.status === 204 ? null : ((await res.json().catch(() => null)) as Record<string, unknown> | null) };
    if (method === "DELETE" && res.status === 404) return { status: 404, data: null };
    const err = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error;
    throw new GraphError(`Graph ${method} ${res.status}${err?.code ? ` ${err.code}` : ""}${err?.message ? ` : ${err.message.split(/\r?\n/)[0].slice(0, 200)}` : ""}`, res.status, res.status >= 500 || res.status === 429 || res.status === 408);
  }
  throw new GraphError("Graph : authentification refusée", 401, false);
}

export type GraphEvent = {
  subject: string; bodyHtml: string; location: string; start: string; end: string; transactionId?: string;
};
const tz = "Eastern Standard Time"; // Windows name of America/Toronto (handles daylight saving time)
const payload = (e: GraphEvent) => ({
  subject: e.subject,
  body: { contentType: "HTML", content: e.bodyHtml },
  start: { dateTime: e.start, timeZone: tz },
  end: { dateTime: e.end, timeZone: tz },
  location: { displayName: e.location },
});
const box = (c: GraphConfig) => `/users/${encodeURIComponent(c.mailbox)}`;

export async function createEvent(c: GraphConfig, e: GraphEvent): Promise<string> {
  // transactionId makes a retried create idempotent (Graph ignores a repeated one instead of duplicating the event).
  const r = await graph(c, "POST", `${box(c)}/events`, { ...payload(e), ...(e.transactionId ? { transactionId: e.transactionId } : {}) });
  const id = r.data?.id;
  if (typeof id !== "string" || !id) throw new GraphError("Graph : identifiant d'événement absent de la réponse", 502, true);
  return id;
}
export const updateEvent = (c: GraphConfig, id: string, e: GraphEvent) => graph(c, "PATCH", `${box(c)}/events/${encodeURIComponent(id)}`, payload(e));
export const deleteEvent = (c: GraphConfig, id: string) => graph(c, "DELETE", `${box(c)}/events/${encodeURIComponent(id)}`);

/** Settings "Tester la connexion": token + read access to the calendar of the target mailbox. */
export async function testConnection(c: GraphConfig): Promise<{ ok: boolean; error: string }> {
  try {
    await graph(c, "GET", `${box(c)}/calendar?$select=id,name`);
    return { ok: true, error: "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur inconnue" };
  }
}
