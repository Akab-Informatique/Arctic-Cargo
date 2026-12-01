// Session-authenticated endpoints used by the React app: consent screen and "Connexions Claude".
import { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, hasPermission, requireAuth, type Env } from "../lib/auth.ts";
import { HttpError, notFound, param, readJson } from "../lib/http.ts";
import { appUrl, checkAuthorize, issueCode, mcpUrl, revokeGrant, type AuthorizeParams } from "../lib/oauth.ts";

export const claudeRoutes = new Hono<Env>();
claudeRoutes.use("*", requireAuth);
claudeRoutes.use("*", async (c, next) => {
  // Connections are managed by a person at a screen, never with an API key or from a connector.
  const a = c.get("auth");
  if (a.apiKeyId) throw new HttpError(403, "Session requise", "forbidden");
  await next();
});

claudeRoutes.get("/info", (c) => c.json({ appUrl: appUrl(), mcpUrl: mcpUrl() }));

const PARAMS = ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

async function validated(p: AuthorizeParams) {
  const r = await checkAuthorize(p, { needResponseType: false });
  if (!r.ok) throw new HttpError(400, r.description, r.error);
  return r;
}

claudeRoutes.get("/consent", async (c) => {
  const r = await validated(c.req.query() as AuthorizeParams);
  return c.json({ clientName: r.client.name, redirectHost: new URL(r.redirectUri).host });
});

claudeRoutes.post("/consent", async (c) => {
  const b = await readJson(c, z.object({
    client_id: z.string(), redirect_uri: z.string(), code_challenge: z.string(), code_challenge_method: z.string(), state: z.string(),
    scope: z.string().optional(), resource: z.string().optional(), approve: z.boolean(),
  }));
  const auth = c.get("auth");
  const r = await validated(Object.fromEntries(PARAMS.map((k) => [k, b[k]])) as AuthorizeParams);
  const u = new URL(r.redirectUri);
  if (!b.approve) {
    u.searchParams.set("error", "access_denied");
    u.searchParams.set("state", b.state);
    await audit(c, "oauth_denied", "oauth_client", r.client.id, { client: r.client.name });
    return c.json({ redirectTo: u.toString() });
  }
  if (auth.user.kind !== "staff") throw new HttpError(403, "Réservé au personnel", "forbidden");
  const code = await issueCode(auth.user.id, r.client.id, r.redirectUri, b.code_challenge, b.resource ?? "");
  u.searchParams.set("code", code);
  u.searchParams.set("state", b.state);
  await audit(c, "oauth_authorize", "oauth_client", r.client.id, { client: r.client.name });
  return c.json({ redirectTo: u.toString() });
});

function status(g: { revokedAt: Date | null; refreshExpiresAt: Date }): "active" | "revoked" | "expired" {
  if (g.revokedAt) return "revoked";
  return g.refreshExpiresAt.getTime() <= Date.now() ? "expired" : "active";
}

claudeRoutes.get("/connections", async (c) => {
  const auth = c.get("auth");
  const all = c.req.query("scope") === "all";
  if (all && !hasPermission(auth, "api.view")) throw new HttpError(403, "Permission refusée", "forbidden", { permission: "api.view" });
  const T = schema.oauthTokens;
  const q = db().select({ g: T, userName: schema.users.name, userEmail: schema.users.email, clientName: schema.oauthClients.name })
    .from(T).innerJoin(schema.users, eq(schema.users.id, T.userId)).innerJoin(schema.oauthClients, eq(schema.oauthClients.id, T.clientId));
  const rows = await (all ? q : q.where(eq(T.userId, auth.user.id))).orderBy(desc(T.createdAt)).limit(500);
  return c.json(rows.map((r) => ({
    id: r.g.id, userId: r.g.userId, userName: r.userName, userEmail: r.userEmail, clientName: r.clientName, createdAt: r.g.createdAt,
    lastUsedAt: r.g.lastUsedAt, expiresAt: r.g.refreshExpiresAt, revokedAt: r.g.revokedAt, status: status(r.g),
  })));
});

claudeRoutes.post("/connections/:id/revoke", async (c) => {
  const auth = c.get("auth");
  const id = param(c);
  const canAll = hasPermission(auth, "api.edit");
  const row = await revokeGrant(id, canAll ? undefined : auth.user.id);
  if (!row) throw notFound();
  await audit(c, "revoke", "oauth_grant", id, { owner: row.userId });
  return c.json({ ok: true });
});
