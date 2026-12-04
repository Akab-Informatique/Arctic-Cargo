// OAuth 2.1 authorization server for MCP connectors (public clients, PKCE S256, rotating refresh tokens).
import crypto from "node:crypto";
import { and, count, eq, gt, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { randomToken, sha256 } from "./crypto.ts";

export const appUrl = () => (process.env.APP_URL ?? "").trim().replace(/\/+$/, "") || "http://localhost:5173";
export const mcpUrl = () => `${appUrl()}/mcp`;
export const resourceMetadataUrl = () => `${appUrl()}/.well-known/oauth-protected-resource`;

export const ACCESS_TTL_MS = 3600_000;
export const REFRESH_TTL_MS = 30 * 86400_000;
export const CODE_TTL_MS = 60_000;
export const ACCESS_PREFIX = "acat_";
export const REFRESH_PREFIX = "acrt_";

/** https, or http on localhost / 127.0.0.1 (any port); no fragment. */
export function validRedirectUri(u: unknown): u is string {
  if (typeof u !== "string" || u.length > 2000) return false;
  let url: URL;
  try { url = new URL(u); } catch { return false; }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

export const MAX_CLIENTS = 200;
export const CLIENT_UNUSED_MS = 30 * 86400_000;

/** Deletes clients registered more than 30 days ago that never got a token. */
export async function pruneClients(now = Date.now()) {
  const C = schema.oauthClients;
  const stale = await db().select({ id: C.id }).from(C)
    .where(and(lt(C.createdAt, new Date(now - CLIENT_UNUSED_MS)), notExists(db().select({ x: sql`1` }).from(schema.oauthTokens).where(eq(schema.oauthTokens.clientId, C.id)))));
  if (stale.length) await db().delete(C).where(inArray(C.id, stale.map((r) => r.id)));
}

/** Registers a public client. Returns null when the registry is full (after pruning unused clients). */
export async function registerClient(name: string, redirectUris: string[]) {
  await pruneClients();
  const [{ n }] = await db().select({ n: count() }).from(schema.oauthClients);
  if (n >= MAX_CLIENTS) return null;
  const [row] = await db().insert(schema.oauthClients).values({ id: randomToken(18), name, redirectUris }).returning();
  return row;
}

export async function getClient(id: unknown) {
  if (typeof id !== "string" || !id) return null;
  const [row] = await db().select().from(schema.oauthClients).where(eq(schema.oauthClients.id, id));
  return row ?? null;
}

export type AuthorizeParams = {
  client_id?: string; redirect_uri?: string; response_type?: string; code_challenge?: string; code_challenge_method?: string;
  state?: string; scope?: string; resource?: string;
};

export type AuthorizeCheck =
  | { ok: true; client: typeof schema.oauthClients.$inferSelect; redirectUri: string }
  | { ok: false; fatal: boolean; error: string; description: string; redirectUri?: string };

const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;

/** Validates an authorization request. `fatal` errors (unknown client / redirect_uri) must never redirect. */
export async function checkAuthorize(p: AuthorizeParams, opts: { needResponseType?: boolean } = {}): Promise<AuthorizeCheck> {
  const client = await getClient(p.client_id);
  if (!client) return { ok: false, fatal: true, error: "invalid_client", description: "Client inconnu" };
  if (!p.redirect_uri || !client.redirectUris.includes(p.redirect_uri)) {
    return { ok: false, fatal: true, error: "invalid_request", description: "redirect_uri non enregistrée" };
  }
  const fail = (error: string, description: string) => ({ ok: false as const, fatal: false, error, description, redirectUri: p.redirect_uri });
  if (opts.needResponseType !== false && p.response_type !== "code") return fail("unsupported_response_type", "response_type=code requis");
  if (p.code_challenge_method !== "S256") return fail("invalid_request", "PKCE S256 requis");
  if (!p.code_challenge || !CHALLENGE.test(p.code_challenge)) return fail("invalid_request", "code_challenge invalide");
  if (p.resource && p.resource.replace(/\/+$/, "") !== mcpUrl()) return fail("invalid_target", "resource doit être " + mcpUrl());
  if (!p.state) return fail("invalid_request", "state requis");
  if (p.state.length > 2000) return fail("invalid_request", "state trop long");
  return { ok: true, client, redirectUri: p.redirect_uri };
}

export async function issueCode(userId: string, clientId: string, redirectUri: string, challenge: string, resource: string): Promise<string> {
  const code = randomToken(32);
  await db().insert(schema.oauthCodes).values({
    codeHash: sha256(code), clientId, userId, redirectUri, codeChallenge: challenge, resource: resource.slice(0, 500), expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  return code;
}

const pkceOk = (verifier: string, challenge: string) => {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(crypto.createHash("sha256").update(verifier).digest("base64url"));
  const b = Buffer.from(challenge);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export class OAuthError extends Error {
  constructor(public error: string, message: string, public status = 400) { super(message); }
}

function newTokenPair() {
  const access = ACCESS_PREFIX + randomToken(32);
  const refreshTok = REFRESH_PREFIX + randomToken(32);
  const now = Date.now();
  return {
    access, refresh: refreshTok, accessHash: sha256(access), refreshHash: sha256(refreshTok),
    accessExpiresAt: new Date(now + ACCESS_TTL_MS), refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
  };
}
const body = (t: ReturnType<typeof newTokenPair>) => ({
  access_token: t.access, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, refresh_token: t.refresh, scope: "mcp",
});

/** authorization_code grant. The code is consumed atomically (single use) before PKCE is checked. */
export async function exchangeCode(p: { code?: string; client_id?: string; redirect_uri?: string; code_verifier?: string }) {
  if (!p.code || !p.client_id || !p.code_verifier) throw new OAuthError("invalid_request", "code, client_id et code_verifier requis");
  const C = schema.oauthCodes;
  const [row] = await db().update(C).set({ usedAt: new Date() })
    .where(and(eq(C.codeHash, sha256(p.code)), isNull(C.usedAt), gt(C.expiresAt, new Date()))).returning();
  if (!row || row.clientId !== p.client_id) throw new OAuthError("invalid_grant", "Code invalide, expiré ou déjà utilisé");
  if (p.redirect_uri !== row.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri différente");
  if (!pkceOk(p.code_verifier, row.codeChallenge)) throw new OAuthError("invalid_grant", "Vérificateur PKCE invalide");
  const [u] = await db().select({ active: schema.users.active }).from(schema.users).where(eq(schema.users.id, row.userId));
  if (!u?.active) throw new OAuthError("invalid_grant", "Utilisateur inactif");
  const T = schema.oauthTokens;
  // one grant per user + client: a new authorization replaces the previous one
  await db().update(T).set({ revokedAt: new Date() }).where(and(eq(T.userId, row.userId), eq(T.clientId, row.clientId), isNull(T.revokedAt)));
  const t = newTokenPair();
  await db().insert(T).values({
    userId: row.userId, clientId: row.clientId, accessHash: t.accessHash, accessExpiresAt: t.accessExpiresAt,
    refreshHash: t.refreshHash, refreshExpiresAt: t.refreshExpiresAt,
  });
  return { userId: row.userId, clientId: row.clientId, response: body(t) };
}

/** refresh_token grant with rotation. Re-using an already rotated refresh token revokes the whole grant. */
export async function refresh(p: { refresh_token?: string; client_id?: string }) {
  if (!p.refresh_token || !p.client_id) throw new OAuthError("invalid_request", "refresh_token et client_id requis");
  const T = schema.oauthTokens;
  const h = sha256(p.refresh_token);
  const [prev] = await db().select().from(T).where(eq(T.prevRefreshHash, h));
  if (prev) {
    await db().update(T).set({ revokedAt: new Date() }).where(and(eq(T.id, prev.id), isNull(T.revokedAt)));
    throw new OAuthError("invalid_grant", "Jeton de rafraîchissement déjà utilisé : connexion révoquée");
  }
  const t = newTokenPair();
  const [row] = await db().update(T).set({
    accessHash: t.accessHash, accessExpiresAt: t.accessExpiresAt, refreshHash: t.refreshHash, refreshExpiresAt: t.refreshExpiresAt, prevRefreshHash: h,
  }).where(and(eq(T.refreshHash, h), eq(T.clientId, p.client_id), isNull(T.revokedAt), gt(T.refreshExpiresAt, new Date()))).returning();
  if (!row) throw new OAuthError("invalid_grant", "Jeton de rafraîchissement invalide ou expiré");
  const [u] = await db().select({ active: schema.users.active }).from(schema.users).where(eq(schema.users.id, row.userId));
  if (!u?.active) throw new OAuthError("invalid_grant", "Utilisateur inactif");
  return { userId: row.userId, clientId: row.clientId, response: body(t) };
}

/** Resolves an OAuth access token to its grant + user + role (null when unknown / revoked / expired / inactive user). */
export async function resolveAccessToken(token: string) {
  const T = schema.oauthTokens;
  const [row] = await db()
    .select({ grant: T, user: schema.users, role: schema.roles, client: schema.oauthClients.name })
    .from(T)
    .innerJoin(schema.users, eq(schema.users.id, T.userId))
    .innerJoin(schema.oauthClients, eq(schema.oauthClients.id, T.clientId))
    .leftJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(eq(T.accessHash, sha256(token)));
  const now = Date.now();
  if (!row || row.grant.revokedAt || row.grant.accessExpiresAt.getTime() <= now || row.grant.refreshExpiresAt.getTime() <= now || !row.user.active) return null;
  if (!row.grant.lastUsedAt || now - row.grant.lastUsedAt.getTime() > 60_000) {
    await db().update(T).set({ lastUsedAt: new Date(now) }).where(eq(T.id, row.grant.id));
  }
  return row;
}

export async function revokeGrant(id: string, userId?: string) {
  const T = schema.oauthTokens;
  const [row] = await db().update(T).set({ revokedAt: new Date() })
    .where(and(eq(T.id, id), isNull(T.revokedAt), userId ? eq(T.userId, userId) : undefined)).returning();
  return row ?? null;
}
