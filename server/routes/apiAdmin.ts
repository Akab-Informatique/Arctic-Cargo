import { Hono } from "hono";
import { and, count, desc, eq, gte, ilike, lt } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, requirePermission, type Env } from "../lib/auth.ts";
import { newApiKey } from "../lib/apiKeys.ts";
import { bad, notFound, param, readJson, readQuery, uuidSchema } from "../lib/http.ts";
import { deliverEmail } from "../lib/mailer.ts";
import { activeProvider, loadMailjet, smtpConfigured } from "../lib/mailProviders.ts";
import { loadGoogleKey, testGoogle } from "../lib/geo.ts";
import { decryptSecret, encryptSecret, maskSecret } from "../lib/secrets.ts";
import { loadStripeConfig, stripeClient, stripeModeOf, STRIPE_KEY_RE, STRIPE_PK_RE, STRIPE_WEBHOOK_RE } from "../lib/stripe.ts";
import { appUrl } from "../lib/booking.ts";
import { MODULES, isPermissionKey } from "../../shared/permissions.ts";
import { siteverify } from "../lib/turnstile.ts";
import { DEFAULT_MAILBOX, testConnection } from "../lib/graph.ts";

const view = requirePermission("api", "view");
const edit = requirePermission("api", "edit");

// ── API keys ─────────────────────────────────────────────────────────────────
export const apiKeysRoutes = new Hono<Env>();

const SCOPE_MODULES = MODULES.filter((m) => m !== "api");
export const SCOPE_KEYS = SCOPE_MODULES.flatMap((m) => [`${m}.view`, `${m}.edit`]);

function keyStatus(k: { revokedAt: Date | null; expiresAt: Date | null }): "active" | "revoked" | "expired" {
  if (k.revokedAt) return "revoked";
  if (k.expiresAt && k.expiresAt.getTime() <= Date.now()) return "expired";
  return "active";
}

function publicKey(k: typeof schema.apiKeys.$inferSelect, ownerName: string | null, ownerEmail: string | null) {
  const { keyHash: _h, ...rest } = k;
  return { ...rest, ownerName, ownerEmail, status: keyStatus(k) };
}

apiKeysRoutes.get("/", view, async (c) => {
  const rows = await db()
    .select({ key: schema.apiKeys, name: schema.users.name, email: schema.users.email })
    .from(schema.apiKeys).leftJoin(schema.users, eq(schema.users.id, schema.apiKeys.userId))
    .orderBy(desc(schema.apiKeys.createdAt));
  return c.json(rows.map((r) => publicKey(r.key, r.name, r.email)));
});

apiKeysRoutes.post("/", edit, async (c) => {
  const body = await readJson(c, z.object({
    name: z.string().trim().min(1).max(100),
    userId: uuidSchema,
    scopes: z.array(z.string()).max(100).default([]),
    expiresAt: z.string().nullish().transform((s) => (s ? new Date(s) : null)),
  }));
  for (const s of body.scopes) if (!isPermissionKey(s) || !SCOPE_KEYS.includes(s)) throw bad(`Portée invalide : ${s}`, "invalid_scope");
  if (body.expiresAt && (isNaN(body.expiresAt.getTime()) || body.expiresAt.getTime() <= Date.now())) throw bad("La date d'expiration doit être dans le futur", "invalid_expiry");
  const [owner] = await db().select().from(schema.users).where(eq(schema.users.id, body.userId));
  if (!owner || !owner.active) throw bad("Utilisateur propriétaire invalide", "invalid_owner");
  const { secret, hash, last4 } = newApiKey();
  const auth = c.get("auth");
  const [row] = await db().insert(schema.apiKeys).values({
    name: body.name, userId: owner.id, keyHash: hash, last4, scopes: [...new Set(body.scopes)], expiresAt: body.expiresAt, createdBy: auth.user.id,
  }).returning();
  await audit(c, "create", "api_key", row.id, { name: row.name, owner: owner.email, scopes: row.scopes });
  // The secret is returned here, once, and can never be read again.
  return c.json({ key: publicKey(row, owner.name, owner.email), secret }, 201);
});

apiKeysRoutes.post("/:id/revoke", edit, async (c) => {
  const id = param(c);
  const [row] = await db().update(schema.apiKeys).set({ revokedAt: new Date() })
    .where(and(eq(schema.apiKeys.id, id))).returning();
  if (!row) throw notFound();
  await audit(c, "revoke", "api_key", id, { name: row.name });
  return c.json(publicKey(row, null, null));
});

// ── Request log ──────────────────────────────────────────────────────────────
export const apiLogRoutes = new Hono<Env>();

apiLogRoutes.get("/", view, async (c) => {
  const q = readQuery(c, z.object({
    keyId: uuidSchema.optional(),
    status: z.string().regex(/^[1-5](\d\d|xx)$/).optional(),
    path: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }));
  const L = schema.apiRequestLog;
  const where = and(
    q.keyId ? eq(L.keyId, q.keyId) : undefined,
    q.status ? (q.status.endsWith("xx")
      ? and(gte(L.status, Number(q.status[0]) * 100), lt(L.status, Number(q.status[0]) * 100 + 100))
      : eq(L.status, Number(q.status))) : undefined,
    q.path ? ilike(L.path, `%${q.path.replace(/[%_\\]/g, "\\$&")}%`) : undefined,
  );
  const [{ n }] = await db().select({ n: count() }).from(L).where(where);
  const items = await db()
    .select({ log: L, keyName: schema.apiKeys.name })
    .from(L).leftJoin(schema.apiKeys, eq(schema.apiKeys.id, L.keyId))
    .where(where).orderBy(desc(L.at)).limit(q.limit).offset(q.offset);
  return c.json({ total: n, items: items.map((r) => ({ ...r.log, keyName: r.keyName })) });
});

// ── Integrations ─────────────────────────────────────────────────────────────
export const integrationsRoutes = new Hono<Env>();

const PROVIDERS = {
  mailjet: { secrets: ["apiKey", "secretKey"], config: ["senderEmail", "senderName", "replyTo"] },
  google_maps: { secrets: ["apiKey"], config: [] },
  stripe: { secrets: ["secretKey", "publishableKey", "webhookSecret"], config: ["mode"] },
  turnstile: { secrets: ["secretKey"], config: ["siteKey"] },
  microsoft365: { secrets: ["clientSecret"], config: ["tenantId", "clientId", "mailbox"] },
} as const;

function publicIntegration(provider: keyof typeof PROVIDERS, row?: typeof schema.integrations.$inferSelect) {
  const secrets: Record<string, string | null> = {};
  for (const k of PROVIDERS[provider].secrets) secrets[k] = maskSecret(decryptSecret(row?.secrets[k])); // "••••1234", never the value
  return {
    provider, enabled: row?.enabled ?? false, config: row?.config ?? {}, secrets,
    ...(provider === "stripe" ? { webhookUrl: `${appUrl()}/api/stripe/webhook` } : {}),
    lastTestAt: row?.lastTestAt ?? null, lastTestOk: row?.lastTestOk ?? null, lastError: row?.lastError ?? "",
  };
}

const getRow = async (provider: string) =>
  (await db().select().from(schema.integrations).where(eq(schema.integrations.provider, provider)))[0];

integrationsRoutes.get("/", view, async (c) => c.json([
  publicIntegration("mailjet", await getRow("mailjet")), publicIntegration("google_maps", await getRow("google_maps")), publicIntegration("stripe", await getRow("stripe")),
  publicIntegration("turnstile", await getRow("turnstile")), publicIntegration("microsoft365", await getRow("microsoft365")),
]));

integrationsRoutes.get("/mail-status", view, async (c) => {
  const mj = await loadMailjet().catch(() => null);
  return c.json({ provider: await activeProvider(), mailjetConfigured: !!mj, mailjetEnabled: !!mj?.enabled, smtpConfigured: smtpConfigured() });
});

const email = z.string().trim().email().max(200);
const mailjetBody = z.object({
  enabled: z.boolean(),
  config: z.object({
    senderEmail: email.or(z.literal("")),
    senderName: z.string().trim().max(100).default("Arctic Cargo"),
    replyTo: email.or(z.literal("")).default(""),
  }),
  secrets: z.object({ apiKey: z.string().trim().max(200).optional(), secretKey: z.string().trim().max(200).optional() }).default({}),
});

integrationsRoutes.put("/mailjet", edit, async (c) => {
  const body = await readJson(c, mailjetBody);
  const cur = await getRow("mailjet");
  const secrets = { ...(cur?.secrets ?? {}) };
  for (const k of PROVIDERS.mailjet.secrets) {
    const v = body.secrets[k];
    if (v) secrets[k] = encryptSecret(v); // empty / absent = keep the current secret
  }
  const config = { ...body.config, senderName: body.config.senderName || "Arctic Cargo" };
  if (body.enabled && (!secrets.apiKey || !secrets.secretKey || !config.senderEmail)) {
    throw bad("Clés API et courriel de l'expéditeur requis pour activer Mailjet", "incomplete");
  }
  const values = { provider: "mailjet", config, secrets, enabled: body.enabled, updatedAt: new Date() };
  const [row] = await db().insert(schema.integrations).values(values)
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values }).returning();
  await audit(c, "update", "integration", "mailjet", { enabled: body.enabled, config, secretsChanged: Object.keys(body.secrets).filter((k) => body.secrets[k as "apiKey"]) });
  return c.json(publicIntegration("mailjet", row));
});

integrationsRoutes.post("/mailjet/test", edit, async (c) => {
  const mj = await loadMailjet();
  if (!mj) throw bad("Configurez d'abord les clés API et le courriel de l'expéditeur", "incomplete");
  const to = c.get("auth").user.email;
  const r = await deliverEmail({
    to: [to], subject: "Test Mailjet — Arctic Cargo", text: "Ce courriel confirme que l'intégration Mailjet fonctionne.", context: "integration_test:mailjet",
  }, { provider: "mailjet", retry: false });
  const ok = r.status === "sent";
  await db().update(schema.integrations).set({ lastTestAt: new Date(), lastTestOk: ok, lastError: ok ? "" : r.error })
    .where(eq(schema.integrations.provider, "mailjet"));
  await audit(c, "test", "integration", "mailjet", { ok });
  return c.json({ ok, to, error: r.error, messageId: r.messageId, integration: publicIntegration("mailjet", await getRow("mailjet")) });
});

// Google Maps (geocoding + routes) for postal-code delivery pricing.
integrationsRoutes.put("/google_maps", edit, async (c) => {
  const body = await readJson(c, z.object({ enabled: z.boolean(), secrets: z.object({ apiKey: z.string().trim().max(200).optional() }).default({}) }));
  const cur = await getRow("google_maps");
  const secrets = { ...(cur?.secrets ?? {}) };
  if (body.secrets.apiKey) secrets.apiKey = encryptSecret(body.secrets.apiKey);
  if (body.enabled && !secrets.apiKey) throw bad("Clé API requise pour activer Google Maps", "incomplete");
  const values = { provider: "google_maps", config: {}, secrets, enabled: body.enabled, updatedAt: new Date() };
  const [row] = await db().insert(schema.integrations).values(values)
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values }).returning();
  await audit(c, "update", "integration", "google_maps", { enabled: body.enabled, secretsChanged: !!body.secrets.apiKey });
  return c.json(publicIntegration("google_maps", row));
});

integrationsRoutes.post("/google_maps/test", edit, async (c) => {
  const key = await loadGoogleKey();
  if (!key) throw bad("Enregistrez d'abord la clé API", "incomplete");
  const r = await testGoogle(key.apiKey);
  await db().update(schema.integrations).set({ lastTestAt: new Date(), lastTestOk: r.ok, lastError: r.error }).where(eq(schema.integrations.provider, "google_maps"));
  await audit(c, "test", "integration", "google_maps", { ok: r.ok });
  return c.json({ ok: r.ok, error: r.error, integration: publicIntegration("google_maps", await getRow("google_maps")) });
});

// Stripe online payments. Secret key / publishable key / webhook signing secret are stored encrypted; the mode (test/live) comes from the key.
const stripeBody = z.object({
  enabled: z.boolean(),
  secrets: z.object({
    secretKey: z.string().trim().regex(STRIPE_KEY_RE, "Clé secrète Stripe invalide (sk_test_… ou sk_live_…)").optional().or(z.literal("")),
    publishableKey: z.string().trim().regex(STRIPE_PK_RE, "Clé publiable invalide (pk_test_… ou pk_live_…)").optional().or(z.literal("")),
    webhookSecret: z.string().trim().regex(STRIPE_WEBHOOK_RE, "Secret de webhook invalide (whsec_…)").optional().or(z.literal("")),
  }).default({}),
});

integrationsRoutes.put("/stripe", edit, async (c) => {
  const body = await readJson(c, stripeBody);
  const cur = await getRow("stripe");
  const secrets = { ...(cur?.secrets ?? {}) };
  for (const k of PROVIDERS.stripe.secrets) {
    const v = body.secrets[k];
    if (v) secrets[k] = encryptSecret(v); // empty / absent = keep the current secret
  }
  const secretKey = decryptSecret(secrets.secretKey);
  if (body.enabled && (!secretKey || !secrets.webhookSecret)) throw bad("Clé secrète et secret de webhook requis pour activer Stripe", "incomplete");
  const config = { mode: secretKey ? stripeModeOf(secretKey) : "" };
  const values = { provider: "stripe", config, secrets, enabled: body.enabled, updatedAt: new Date() };
  const [row] = await db().insert(schema.integrations).values(values)
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values }).returning();
  await audit(c, "update", "integration", "stripe", { enabled: body.enabled, mode: config.mode, secretsChanged: PROVIDERS.stripe.secrets.filter((k) => body.secrets[k]) });
  return c.json(publicIntegration("stripe", row));
});

integrationsRoutes.post("/stripe/test", edit, async (c) => {
  const cfg = await loadStripeConfig();
  if (!cfg) throw bad("Enregistrez d'abord la clé secrète Stripe", "incomplete");
  let ok = false;
  let error = "";
  try {
    await stripeClient(cfg.secretKey).balance.retrieve();
    ok = true;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  await db().update(schema.integrations).set({ lastTestAt: new Date(), lastTestOk: ok, lastError: error }).where(eq(schema.integrations.provider, "stripe"));
  await audit(c, "test", "integration", "stripe", { ok, mode: cfg.mode });
  return c.json({ ok, error, mode: cfg.mode, integration: publicIntegration("stripe", await getRow("stripe")) });
});

// Microsoft 365 (Graph, app-only): delivery / pickup events in a shared calendar. Disabled / incomplete = nothing is sent to Graph.
integrationsRoutes.put("/microsoft365", edit, async (c) => {
  const body = await readJson(c, z.object({
    enabled: z.boolean(),
    config: z.object({
      tenantId: z.string().trim().max(100).regex(/^[A-Za-z0-9.-]*$/, "Tenant ID invalide").default(""),
      clientId: z.string().trim().max(100).regex(/^[A-Za-z0-9-]*$/, "Client ID invalide").default(""),
      mailbox: z.string().trim().max(200).default(""),
    }),
    secrets: z.object({ clientSecret: z.string().trim().max(300).optional() }).default({}),
  }));
  if (body.config.mailbox && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.config.mailbox)) throw bad("Boîte calendrier : adresse invalide", "invalid_mailbox");
  const cur = await getRow("microsoft365");
  const secrets = { ...(cur?.secrets ?? {}) };
  if (body.secrets.clientSecret) secrets.clientSecret = encryptSecret(body.secrets.clientSecret);
  if (body.enabled && (!secrets.clientSecret || !body.config.tenantId || !body.config.clientId)) throw bad("Tenant ID, Client ID et secret requis pour activer Microsoft 365", "incomplete");
  const config = { tenantId: body.config.tenantId, clientId: body.config.clientId, mailbox: body.config.mailbox || DEFAULT_MAILBOX };
  const values = { provider: "microsoft365", config, secrets, enabled: body.enabled, updatedAt: new Date() };
  const [row] = await db().insert(schema.integrations).values(values)
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values }).returning();
  await audit(c, "update", "integration", "microsoft365", { enabled: body.enabled, config, secretsChanged: !!body.secrets.clientSecret });
  return c.json(publicIntegration("microsoft365", row));
});

integrationsRoutes.post("/microsoft365/test", edit, async (c) => {
  const cur = await getRow("microsoft365");
  const secret = decryptSecret(cur?.secrets.clientSecret);
  const cfg = cur?.config as Record<string, string> | undefined;
  if (!secret || !cfg?.tenantId || !cfg?.clientId) throw bad("Enregistrez d'abord le Tenant ID, le Client ID et le secret", "incomplete");
  const r = await testConnection({ tenantId: cfg.tenantId, clientId: cfg.clientId, clientSecret: secret, mailbox: cfg.mailbox || DEFAULT_MAILBOX });
  await db().update(schema.integrations).set({ lastTestAt: new Date(), lastTestOk: r.ok, lastError: r.error }).where(eq(schema.integrations.provider, "microsoft365"));
  await audit(c, "test", "integration", "microsoft365", { ok: r.ok });
  return c.json({ ok: r.ok, error: r.error, integration: publicIntegration("microsoft365", await getRow("microsoft365")) });
});

// Cloudflare Turnstile (CAPTCHA on the public booking flow). Disabled / incomplete = verification skipped.
integrationsRoutes.put("/turnstile", edit, async (c) => {
  const body = await readJson(c, z.object({
    enabled: z.boolean(),
    config: z.object({ siteKey: z.string().trim().max(200).default("") }).default({ siteKey: "" }),
    secrets: z.object({ secretKey: z.string().trim().max(200).optional() }).default({}),
  }));
  const cur = await getRow("turnstile");
  const secrets = { ...(cur?.secrets ?? {}) };
  if (body.secrets.secretKey) secrets.secretKey = encryptSecret(body.secrets.secretKey);
  if (body.enabled && (!secrets.secretKey || !body.config.siteKey)) throw bad("Clé du site et clé secrète requises pour activer Turnstile", "incomplete");
  const values = { provider: "turnstile", config: { siteKey: body.config.siteKey }, secrets, enabled: body.enabled, updatedAt: new Date() };
  const [row] = await db().insert(schema.integrations).values(values)
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values }).returning();
  await audit(c, "update", "integration", "turnstile", { enabled: body.enabled, secretsChanged: !!body.secrets.secretKey });
  return c.json(publicIntegration("turnstile", row));
});

integrationsRoutes.post("/turnstile/test", edit, async (c) => {
  const cur = await getRow("turnstile");
  const secret = decryptSecret(cur?.secrets.secretKey);
  if (!secret) throw bad("Enregistrez d'abord la clé secrète", "incomplete");
  // A dummy token is always rejected, but with "invalid-input-secret" only when the secret key itself is wrong.
  const r = await siteverify(secret, "XXXX.DUMMY.TOKEN.XXXX");
  const secretBad = r.errors.includes("invalid-input-secret");
  const unreachable = r.errors.some((e) => e === "TimeoutError" || e === "network" || e === "TypeError");
  const ok = !secretBad && !unreachable;
  const error = ok ? "" : secretBad ? "Clé secrète refusée par Cloudflare" : "Cloudflare injoignable";
  await db().update(schema.integrations).set({ lastTestAt: new Date(), lastTestOk: ok, lastError: error }).where(eq(schema.integrations.provider, "turnstile"));
  await audit(c, "test", "integration", "turnstile", { ok });
  return c.json({ ok, error, integration: publicIntegration("turnstile", await getRow("turnstile")) });
});
