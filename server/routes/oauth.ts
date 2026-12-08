// OAuth 2.1 endpoints + discovery metadata (root paths, outside /api).
import { Hono } from "hono";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import { z } from "zod";
import { audit, clientIp, rateHit, rateLimit } from "../lib/auth.ts";
import {
  OAuthError, appUrl, checkAuthorize, exchangeCode, mcpUrl, refresh, registerClient, validRedirectUri, type AuthorizeParams,
} from "../lib/oauth.ts";

export const oauthRoutes = new Hono();

const open = cors({ origin: "*", allowHeaders: ["Authorization", "Content-Type", "Mcp-Protocol-Version", "Mcp-Session-Id", "Accept"], exposeHeaders: ["WWW-Authenticate", "Mcp-Session-Id"], maxAge: 600 });
oauthRoutes.use("/.well-known/*", open);
oauthRoutes.use("/oauth/register", open);
oauthRoutes.use("/oauth/token", open);

const small = bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: "invalid_request", error_description: "Corps trop volumineux" }, 413) });
oauthRoutes.use("/oauth/register", small);
oauthRoutes.use("/oauth/token", small);

const oauthError = (c: Context, status: 400 | 401 | 429, error: string, description: string) =>
  c.json({ error, error_description: description }, status, { "Cache-Control": "no-store", Pragma: "no-cache" });

function limited(c: Context, name: string, max: number, windowMs: number): boolean {
  const key = `oauth-${name}:${clientIp(c) || "unknown"}`;
  if (!rateLimit(key, max, windowMs)) return true;
  rateHit(key);
  return false;
}

// ── Discovery ────────────────────────────────────────────────────────────────
const protectedResource = (c: Context) => c.json({
  resource: mcpUrl(), authorization_servers: [appUrl()], bearer_methods_supported: ["header"], scopes_supported: ["mcp"],
  resource_name: "Arctic Cargo",
});
oauthRoutes.get("/.well-known/oauth-protected-resource", protectedResource);
oauthRoutes.get("/.well-known/oauth-protected-resource/*", protectedResource);

const authServer = (c: Context) => c.json({
  issuer: appUrl(),
  authorization_endpoint: `${appUrl()}/oauth/authorize`,
  token_endpoint: `${appUrl()}/oauth/token`,
  registration_endpoint: `${appUrl()}/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  scopes_supported: ["mcp"],
});
oauthRoutes.get("/.well-known/oauth-authorization-server", authServer);
oauthRoutes.get("/.well-known/oauth-authorization-server/*", authServer);

// ── Dynamic Client Registration (RFC 7591, public clients only) ──────────────
const registerBody = z.object({
  client_name: z.string().trim().max(100).optional(),
  redirect_uris: z.array(z.unknown()).min(1).max(10),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
}).passthrough();

oauthRoutes.post("/oauth/register", async (c) => {
  if (limited(c, "register", 30, 3600_000)) return oauthError(c, 429, "slow_down", "Trop de requêtes");
  const parsed = registerBody.safeParse(await c.req.json().catch(() => null));
  const bad = (d: string) => oauthError(c, 400, "invalid_client_metadata", d);
  if (!parsed.success) return c.json({ error: "invalid_redirect_uri", error_description: "redirect_uris requis" }, 400, { "Cache-Control": "no-store" });
  const b = parsed.data;
  if (!b.redirect_uris.every(validRedirectUri)) {
    return c.json({ error: "invalid_redirect_uri", error_description: "redirect_uris : https ou http://localhost / 127.0.0.1 seulement, sans fragment" }, 400, { "Cache-Control": "no-store" });
  }
  if (b.token_endpoint_auth_method && b.token_endpoint_auth_method !== "none") return bad("Seuls les clients publics (token_endpoint_auth_method=none) sont acceptés");
  if (b.grant_types?.some((g) => g !== "authorization_code" && g !== "refresh_token")) return bad("grant_types non pris en charge");
  const name = (b.client_name || "Client MCP").replace(/[\u0000-\u001f<>]/g, "").slice(0, 100) || "Client MCP";
  const client = await registerClient(name, [...new Set(b.redirect_uris as string[])]);
  if (!client) return oauthError(c, 429, "slow_down", "Trop de clients enregistrés, réessayez plus tard");
  return c.json({
    client_id: client.id, client_name: client.name, redirect_uris: client.redirectUris, grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"], token_endpoint_auth_method: "none", client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
  }, 201, { "Cache-Control": "no-store" });
});

// ── Authorization endpoint: validate, then hand over to the React consent page ──
const htmlError = (c: Context, msg: string) =>
  c.html(`<!doctype html><meta charset="utf-8"><title>Arctic Cargo</title><body style="font-family:sans-serif;max-width:480px;margin:4rem auto"><h1>Demande d'autorisation invalide</h1><p>${msg.replace(/[<>&]/g, "")}</p></body>`, 400);

oauthRoutes.get("/oauth/authorize", async (c) => {
  if (limited(c, "authorize", 60, 60_000)) return c.text("Trop de requêtes", 429);
  const p = c.req.query() as AuthorizeParams;
  const r = await checkAuthorize(p);
  if (!r.ok) {
    if (r.fatal) return htmlError(c, r.description);
    const u = new URL(r.redirectUri!);
    u.searchParams.set("error", r.error);
    u.searchParams.set("error_description", r.description);
    if (p.state) u.searchParams.set("state", p.state);
    return c.redirect(u.toString(), 302);
  }
  const q = new URLSearchParams();
  for (const k of ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const) {
    if (p[k]) q.set(k, p[k]!);
  }
  // The SPA sends anonymous visitors to /login and brings them back here.
  return c.redirect(`/autoriser-connexion?${q.toString()}`, 302);
});

// ── Token endpoint ───────────────────────────────────────────────────────────
oauthRoutes.post("/oauth/token", async (c) => {
  if (limited(c, "token", 60, 60_000)) return oauthError(c, 429, "slow_down", "Trop de requêtes");
  const ct = c.req.header("content-type") ?? "";
  let f: Record<string, string> = {};
  try {
    if (ct.includes("application/json")) f = Object.fromEntries(Object.entries(await c.req.json()).map(([k, v]) => [k, String(v)]));
    else f = Object.fromEntries([...(await c.req.formData()).entries()].map(([k, v]) => [k, String(v)]));
  } catch {
    return oauthError(c, 400, "invalid_request", "Corps illisible");
  }
  try {
    const r = f.grant_type === "authorization_code" ? await exchangeCode(f)
      : f.grant_type === "refresh_token" ? await refresh(f)
      : (() => { throw new OAuthError("unsupported_grant_type", "grant_type non pris en charge"); })();
    await audit(c, f.grant_type === "refresh_token" ? "oauth_refresh" : "oauth_token", "oauth_client", r.clientId, {}, { userId: r.userId });
    return c.json(r.response, 200, { "Cache-Control": "no-store", Pragma: "no-cache" });
  } catch (e) {
    if (e instanceof OAuthError) return oauthError(c, 400, e.error, e.message);
    throw e;
  }
});
