// Marketing module: staff routes (portal page "Marketing") and the public routes of the annual re-booking email
// (unsubscribe, "book again" link). The public ones live under /api/public/marketing.
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import { count, desc } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, clientIp, rateHit, rateLimit, requireModule, type Env } from "../lib/auth.ts";
import { HttpError, readJson } from "../lib/http.ts";
import { normEmail } from "../lib/customerAuth.ts";
import {
  CATCH_UP_DAYS, addSuppression, loadTemplates, plan, previewMail, resolveRenew, saveTemplate, sendingBlockers, sentList, setPaused,
  templateProblems, unsubscribeByToken, TEMPLATE_VARIABLES,
} from "../lib/marketing.ts";

// ── Staff ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const marketingRoutes = new Hono<Env>();
marketingRoutes.use("*", requireModule("marketing"));

marketingRoutes.get("/status", async (c) => {
  const [n] = await db().select({ n: count() }).from(schema.marketingSuppressions);
  return c.json({ ...(await sendingBlockers()), catchUpDays: CATCH_UP_DAYS, variables: TEMPLATE_VARIABLES, unsubscribed: n.n });
});

/** Emails planned for the next N days (default 30) with what would happen to each one. */
marketingRoutes.get("/upcoming", async (c) => {
  const days = Math.min(120, Math.max(1, Number(c.req.query("days")) || 30));
  const items = await plan(new Date(), days);
  return c.json(items.filter((i) => i.state !== "sent" && i.state !== "skipped").map(({ sendId: _s, ...i }) => i));
});

marketingRoutes.get("/sent", async (c) => {
  const rows = await sentList(200);
  return c.json(rows.map(({ s, company, model }) => ({
    id: s.id, rentalId: s.rentalId, email: s.email, company: company ?? "", modelName: model ?? "", anniversary: s.anniversary, language: s.language,
    basis: s.basis, status: s.status, error: s.error, sentAt: s.sentAt, createdAt: s.createdAt, renewUses: s.renewUses,
  })));
});

marketingRoutes.put("/pause", async (c) => {
  const b = await readJson(c, z.object({ paused: z.boolean() }));
  await setPaused(b.paused);
  await audit(c, b.paused ? "pause" : "resume", "marketing");
  return c.json({ paused: b.paused });
});

marketingRoutes.get("/template", async (c) => c.json(await loadTemplates()));

const tplBody = z.object({ language: z.enum(["fr", "en"]), subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) });
marketingRoutes.put("/template", async (c) => {
  const b = await readJson(c, tplBody);
  const problems = templateProblems(b);
  if (problems.length) throw new HttpError(400, "Modèle invalide", "template_invalid", { problems });
  await saveTemplate(b.language, { subject: b.subject, body: b.body });
  await audit(c, "update", "marketing_template", b.language);
  return c.json(await loadTemplates());
});

/** Renders a template (the saved one, or the draft sent in the body) with sample data. Never sends. */
marketingRoutes.post("/preview", async (c) => {
  const b = await readJson(c, z.object({ language: z.enum(["fr", "en"]), subject: z.string().max(200).optional(), body: z.string().max(5000).optional() }));
  const saved = (await loadTemplates())[b.language];
  const m = await previewMail(b.language, { subject: b.subject?.trim() || saved.subject, body: b.body?.trim() || saved.body });
  return c.json({ subject: m.subject, text: m.text, html: m.html, problems: m.problems });
});

marketingRoutes.get("/suppressions", async (c) => {
  const rows = await db().select().from(schema.marketingSuppressions).orderBy(desc(schema.marketingSuppressions.createdAt)).limit(1000);
  return c.json(rows.map((r) => ({ id: r.id, email: r.email, source: r.source, createdAt: r.createdAt })));
});

/** Staff can add someone who asked by phone or email to stop. Removing is deliberately impossible (only the customer can opt back in). */
marketingRoutes.post("/suppressions", async (c) => {
  const b = await readJson(c, z.object({ email: z.string().trim().email().max(200) }));
  await addSuppression(normEmail(b.email), "manual");
  await audit(c, "create", "marketing_suppression", "", { email: normEmail(b.email) });
  return c.json({ ok: true }, 201);
});

// ── Public (no session): everything is authorised by the signed token ──────────────────────────────────────────────
export const marketingPublicRoutes = new Hono();
marketingPublicRoutes.use("*", bodyLimit({ maxSize: 4 * 1024, onError: () => { throw new HttpError(413, "Requête trop volumineuse", "payload_too_large"); } }));

const ip = (c: Context) => clientIp(c) || "unknown";
function limit(key: string, max: number, windowMs: number) {
  if (!rateLimit(key, max, windowMs)) throw new HttpError(429, "Trop de requêtes, réessayez plus tard", "rate_limited");
  rateHit(key);
}

/**
 * Unsubscribe: immediate, works without sign-in. Token in the query (the List-Unsubscribe header points here for the one-click POST,
 * RFC 8058) or in the JSON body (the page opened from the email link).
 */
marketingPublicRoutes.post("/unsubscribe", async (c) => {
  limit(`mkt-unsub:${ip(c)}`, 30, 3600_000);
  let token = c.req.query("t") ?? "";
  let source: "link" | "one_click" = "one_click";
  if (!token) {
    const b = await readJson(c, z.object({ token: z.string().min(10).max(500) }).partial());
    token = b.token ?? "";
    source = "link";
  }
  if (!(await unsubscribeByToken(token, source))) throw new HttpError(400, "Lien invalide", "invalid_token");
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true });
});

/** "Book again": resolves the signed link into the prefill (model, address, options, last year's dates + 1 year). */
marketingPublicRoutes.get("/renew", async (c) => {
  limit(`mkt-renew:${ip(c)}`, 60, 3600_000);
  const r = await resolveRenew(c.req.query("t") ?? "");
  c.header("Cache-Control", "no-store");
  if (!r.ok) throw new HttpError(r.reason === "expired" ? 410 : r.reason === "used_up" ? 410 : 404, "Lien invalide ou expiré", `renew_${r.reason}`);
  return c.json(r.data);
});

