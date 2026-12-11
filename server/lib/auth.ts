import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { getConnInfo } from "@hono/node-server/conninfo";
import { and, eq, ne } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { HttpError } from "./http.ts";
import { effectivePermissions, type PermAction, type PermModule, type PermissionOverride } from "../../shared/permissions.ts";

export const COOKIE = "arctic_session";
export const SESSION_ABSOLUTE_MS = 12 * 3600_000;
export const SESSION_IDLE_MS = 4 * 3600_000;
export const MFA_PENDING_MS = 10 * 60_000;

type UserRow = typeof schema.users.$inferSelect;
type RoleRow = typeof schema.roles.$inferSelect;

export type AuthCtx = {
  user: UserRow;
  role: RoleRow | null;
  permissions: string[];
  sessionId: string;
  mfaVerified: boolean;
  /** Set when the request was authenticated with an API key (Bearer ac_live_...). */
  apiKeyId?: string;
};
export type Env = { Variables: { auth: AuthCtx } };

/** Resolves the client IP according to TRUST_PROXY (never trusts X-Forwarded-For blindly). */
export function resolveClientIp(mode: string, header: (n: string) => string | undefined, socket: () => string): string {
  const m = mode.trim().toLowerCase();
  if (m === "cloudflare") {
    const v = header("cf-connecting-ip")?.trim();
    if (v) return v;
  } else if (/^\d+$/.test(m) && Number(m) > 0) {
    const parts = (header("x-forwarded-for") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const v = parts[parts.length - Number(m)];
    if (v) return v;
  }
  return socket();
}

export function clientIp(c: Context): string {
  return resolveClientIp(config.trustProxy, (n) => c.req.header(n), () => {
    try {
      return getConnInfo(c).remote.address ?? "";
    } catch {
      return "";
    }
  });
}

export async function loadOverrides(userId: string): Promise<PermissionOverride[]> {
  const rows = await db().select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, userId));
  return rows.map((r) => ({ permission: r.permission as PermissionOverride["permission"], effect: r.effect }));
}

export async function permissionsFor(user: { id: string; roleId: string | null }, role: RoleRow | null): Promise<string[]> {
  return effectivePermissions(role?.permissions ?? [], await loadOverrides(user.id));
}

export async function createSession(c: Context, userId: string, mfaVerified: boolean): Promise<void> {
  const token = randomToken();
  const now = Date.now();
  await db().insert(schema.sessions).values({
    id: sha256(token),
    userId,
    mfaVerified,
    ip: clientIp(c),
    userAgent: (c.req.header("user-agent") ?? "").slice(0, 300),
    expiresAt: new Date(now + (mfaVerified ? SESSION_ABSOLUTE_MS : MFA_PENDING_MS)),
  });
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: config.cookieSecure,
    path: "/",
    maxAge: Math.floor(SESSION_ABSOLUTE_MS / 1000),
  });
}

export async function revokeSessions(userId: string, exceptSessionId?: string): Promise<void> {
  const s = schema.sessions;
  await db().delete(s).where(exceptSessionId ? and(eq(s.userId, userId), ne(s.id, exceptSessionId)) : eq(s.userId, userId));
}

export async function destroyCurrentSession(c: Context): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await db().delete(schema.sessions).where(eq(schema.sessions.id, sha256(token)));
  deleteCookie(c, COOKIE, { path: "/" });
}

/** Resolves the session cookie (valid, not expired/idle, active user). MFA-pending sessions are returned with mfaVerified=false. */
export async function loadSession(c: Context): Promise<AuthCtx | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const id = sha256(token);
  const [row] = await db()
    .select({ session: schema.sessions, user: schema.users, role: schema.roles })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .leftJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(eq(schema.sessions.id, id));
  if (!row) return null;
  const now = Date.now();
  const { session, user, role } = row;
  if (session.expiresAt.getTime() <= now || now - session.lastSeenAt.getTime() > SESSION_IDLE_MS || !user.active || user.kind !== "staff") {
    await db().delete(schema.sessions).where(eq(schema.sessions.id, id));
    return null;
  }
  if (now - session.lastSeenAt.getTime() > 60_000) {
    await db().update(schema.sessions).set({ lastSeenAt: new Date(now) }).where(eq(schema.sessions.id, id));
  }
  return { user, role, permissions: await permissionsFor(user, role), sessionId: id, mfaVerified: session.mfaVerified };
}

/** Signed-in (MFA done) session, without the must-change-password / TOTP-setup gates. Used by /api/auth/*. */
export const requireSession: MiddlewareHandler<Env> = async (c, next) => {
  const auth = await loadSession(c);
  if (!auth || !auth.mfaVerified) throw new HttpError(401, "Non authentifié", "unauthenticated");
  c.set("auth", auth);
  await next();
};

/** Full gate for every business route. */
export const requireAuth: MiddlewareHandler<Env> = async (c, next) => {
  const preset = c.get("auth") as AuthCtx | undefined;
  if (preset?.apiKeyId) return next(); // authenticated by apiKeyAuth
  const auth = await loadSession(c);
  if (!auth || !auth.mfaVerified) throw new HttpError(401, "Non authentifié", "unauthenticated");
  if (auth.user.mustChangePassword) {
    throw new HttpError(403, "Le mot de passe doit être changé", "must_change_password");
  }
  if (auth.role?.requireTotp && !auth.user.totpEnabled && !config.devSkipTotp) {
    throw new HttpError(403, "L'authentification à deux facteurs doit être configurée", "totp_setup_required");
  }
  c.set("auth", auth);
  await next();
};

export const hasPermission = (auth: AuthCtx, key: string) => auth.permissions.includes(key);

function check(auth: AuthCtx, key: string) {
  if (!hasPermission(auth, key)) throw new HttpError(403, "Permission refusée", "forbidden", { permission: key });
}

/** requirePermission("trailers","edit") or requirePermission("audit.view"). Includes requireAuth. */
export function requirePermission(module: PermModule | string, action?: PermAction): MiddlewareHandler<Env> {
  const key = action ? `${module}.${action}` : module;
  return async (c, next) => {
    await requireAuth(c, async () => {});
    check(c.get("auth"), key);
    await next();
  };
}

/** GET/HEAD need view, DELETE needs delete, everything else needs edit. */
export function requireModule(module: PermModule): MiddlewareHandler<Env> {
  return async (c, next) => {
    await requireAuth(c, async () => {});
    const m = c.req.method;
    const action: PermAction = m === "GET" || m === "HEAD" ? "view" : m === "DELETE" ? "delete" : "edit";
    check(c.get("auth"), `${module}.${action}`);
    await next();
  };
}

// ── Audit ────────────────────────────────────────────────────────────────────
export async function audit(
  c: Context,
  action: string,
  entity = "",
  entityId = "",
  detail: Record<string, unknown> = {},
  actor?: { userId?: string | null; email?: string },
): Promise<void> {
  const auth = (c as Context<Env>).get("auth" as never) as AuthCtx | undefined;
  try {
    await db().insert(schema.auditLog).values({
      userId: actor?.userId ?? auth?.user.id ?? null,
      userEmail: actor?.email ?? auth?.user.email ?? "",
      action,
      entity,
      entityId,
      detail,
      ip: clientIp(c),
    });
  } catch (e) {
    console.error("[audit] write failed:", e instanceof Error ? e.message : e);
  }
}

// ── Simple in-memory rate limiting ───────────────────────────────────────────
const buckets = new Map<string, number[]>();
const MAX_BUCKETS = 50_000;
const MAX_WINDOW_MS = 24 * 3600_000;
let lastPrune = 0;

/** Drops expired buckets (at most once a minute) and, past MAX_BUCKETS, the oldest ones. */
export function pruneBuckets(now = Date.now(), force = false) {
  if (!force && now - lastPrune < 60_000 && buckets.size <= MAX_BUCKETS) return;
  lastPrune = now;
  for (const [k, hits] of buckets) {
    if (!hits.length || now - hits[hits.length - 1] > MAX_WINDOW_MS) buckets.delete(k);
  }
  if (buckets.size > MAX_BUCKETS) {
    const over = buckets.size - MAX_BUCKETS;
    let i = 0;
    for (const k of buckets.keys()) { if (i++ >= over) break; buckets.delete(k); }
  }
}
export const bucketCount = () => buckets.size;

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  pruneBuckets(now);
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length) buckets.set(key, hits); else buckets.delete(key);
  return hits.length < max;
}
export function rateHit(key: string) {
  const hits = buckets.get(key) ?? [];
  hits.push(Date.now());
  buckets.set(key, hits);
}
export function rateClear(key: string) {
  buckets.delete(key);
}
export function resetRateLimits() {
  buckets.clear();
}
