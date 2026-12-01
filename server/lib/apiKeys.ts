import type { MiddlewareHandler } from "hono";
import { eq, lt } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { permissionsFor, clientIp, rateLimit, rateHit, type Env } from "./auth.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { HttpError } from "./http.ts";

export const KEY_PREFIX = "ac_live_";
export const KEY_RATE_LIMIT = 120; // requests per minute, per key
export const LOG_RETENTION_DAYS = 90;

/** `ac_live_` + 32 random bytes (base64url). Only the SHA-256 hash and the last 4 characters are stored. */
export function newApiKey() {
  const secret = KEY_PREFIX + randomToken(32);
  return { secret, hash: sha256(secret), last4: secret.slice(-4) };
}

/**
 * Accepts `Authorization: Bearer ac_live_...` on /api/*, in addition to session cookies.
 * The key acts with its owner's permissions, intersected with the key's scopes (if any), never `api.*`.
 * Every call made with a key is written to `api_request_log`.
 */
export const apiKeyAuth: MiddlewareHandler<Env> = async (c, next) => {
  const m = /^Bearer\s+(ac_live_\S+)$/.exec(c.req.header("authorization") ?? "");
  if (!m) return next();
  const started = Date.now();
  const [row] = await db()
    .select({ key: schema.apiKeys, user: schema.users, role: schema.roles })
    .from(schema.apiKeys)
    .innerJoin(schema.users, eq(schema.users.id, schema.apiKeys.userId))
    .leftJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(eq(schema.apiKeys.keyHash, sha256(m[1])));
  if (!row || row.key.revokedAt || (row.key.expiresAt && row.key.expiresAt.getTime() <= started) || !row.user.active) {
    throw new HttpError(401, "Clé API invalide", "invalid_api_key");
  }
  const keyId = row.key.id;
  let status = 500;
  try {
    const rlKey = `apikey:${keyId}`;
    if (!rateLimit(rlKey, KEY_RATE_LIMIT, 60_000)) throw new HttpError(429, "Trop de requêtes", "rate_limited");
    rateHit(rlKey);
    const now = new Date();
    if (!row.key.lastUsedAt || now.getTime() - row.key.lastUsedAt.getTime() > 60_000) {
      await db().update(schema.apiKeys).set({ lastUsedAt: now }).where(eq(schema.apiKeys.id, keyId));
    }
    const scopes = row.key.scopes;
    const owner = await permissionsFor(row.user, row.role);
    const permissions = owner.filter((p) => !p.startsWith("api.") && (scopes.length === 0 || scopes.includes(p)));
    c.set("auth", { user: row.user, role: row.role, permissions, sessionId: `key:${keyId}`, mfaVerified: true, apiKeyId: keyId });
    await next();
    status = c.res.status;
  } catch (e) {
    status = e instanceof HttpError ? e.status : 500;
    throw e;
  } finally {
    await db().insert(schema.apiRequestLog).values({
      keyId, method: c.req.method, path: c.req.path, status, ms: Date.now() - started, ip: clientIp(c),
    }).catch((e) => console.error("[api-log]", e instanceof Error ? e.message : e));
  }
};

export async function purgeApiLog(): Promise<void> {
  await db().delete(schema.apiRequestLog).where(lt(schema.apiRequestLog.at, new Date(Date.now() - LOG_RETENTION_DAYS * 86400_000)));
}

let timer: NodeJS.Timeout | null = null;
export function startApiLogCleanup() {
  if (timer) return;
  const run = () => purgeApiLog().catch((e) => console.error("[api-log] nettoyage :", e));
  void run();
  timer = setInterval(run, 24 * 3600_000);
  timer.unref();
}
