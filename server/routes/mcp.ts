// Remote MCP endpoint (stateless Streamable HTTP). Bearer = OAuth access token or ac_live_ API key.
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { db, schema } from "../db/index.ts";
import { clientIp, permissionsFor, rateHit, rateLimit } from "../lib/auth.ts";
import { sha256 } from "../lib/crypto.ts";
import { KEY_PREFIX } from "../lib/apiKeys.ts";
import { resolveAccessToken, resourceMetadataUrl } from "../lib/oauth.ts";
import { buildMcpServer, type McpCtx } from "../lib/mcpTools.ts";

export const mcpRoutes = new Hono();
export const MCP_RATE_LIMIT = 120; // requests per minute, per user

mcpRoutes.use("/mcp", cors({
  origin: "*", allowHeaders: ["Authorization", "Content-Type", "Accept", "Mcp-Protocol-Version", "Mcp-Session-Id"],
  exposeHeaders: ["WWW-Authenticate", "Mcp-Session-Id"], maxAge: 600,
}));

const unauthorized = (description: string) =>
  new Response(JSON.stringify({ error: "invalid_token", error_description: description }), {
    status: 401,
    headers: {
      "Content-Type": "application/json", "Cache-Control": "no-store",
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl()}"`,
    },
  });

async function authenticate(c: Context): Promise<McpCtx | null> {
  const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  if (!m) return null;
  const token = m[1];
  const ip = clientIp(c);
  if (token.startsWith(KEY_PREFIX)) {
    const [row] = await db().select({ key: schema.apiKeys, user: schema.users, role: schema.roles }).from(schema.apiKeys)
      .innerJoin(schema.users, eq(schema.users.id, schema.apiKeys.userId)).leftJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
      .where(eq(schema.apiKeys.keyHash, sha256(token)));
    const now = Date.now();
    if (!row || row.key.revokedAt || (row.key.expiresAt && row.key.expiresAt.getTime() <= now) || !row.user.active) return null;
    if (!row.key.lastUsedAt || now - row.key.lastUsedAt.getTime() > 60_000) {
      await db().update(schema.apiKeys).set({ lastUsedAt: new Date(now) }).where(eq(schema.apiKeys.id, row.key.id));
    }
    const scopes = row.key.scopes;
    const perms = (await permissionsFor(row.user, row.role)).filter((p) => !p.startsWith("api.") && (scopes.length === 0 || scopes.includes(p)));
    return { userId: row.user.id, email: row.user.email, name: row.user.name, permissions: perms, ip, via: "api_key" };
  }
  const r = await resolveAccessToken(token);
  if (!r) return null;
  const perms = (await permissionsFor(r.user, r.role)).filter((p) => !p.startsWith("api."));
  return { userId: r.user.id, email: r.user.email, name: r.user.name, permissions: perms, ip, via: "oauth" };
}

mcpRoutes.all("/mcp", async (c) => {
  if (c.req.method === "OPTIONS") return c.body(null, 204);
  const ctx = await authenticate(c);
  if (!ctx) return unauthorized("Jeton d'accès manquant, invalide, expiré ou révoqué");
  const key = `mcp:${ctx.userId}`;
  if (!rateLimit(key, MCP_RATE_LIMIT, 60_000)) return c.json({ error: "rate_limited", error_description: "Trop de requêtes" }, 429, { "Retry-After": "30" });
  rateHit(key);
  const server = await buildMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(c.req.raw);
  } finally {
    void server.close().catch(() => {});
  }
});
