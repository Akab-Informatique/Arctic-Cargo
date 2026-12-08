// E-signature: staff actions on a rental's contract and hold (permission rentals.*) + the public signing endpoints (token only).
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { audit, clientIp, rateHit, rateLimit, requirePermission, type Env } from "../lib/auth.ts";
import { HttpError, param, readJson } from "../lib/http.ts";
import {
  assertOpen, cancelPendingSignatures, contractOverview, contractSendStatus, downloadFor, effectiveStatus, extendHold, findByToken, logEvent, publicView,
  releaseHold, sendCode, sendContractForSignature, signContract, signedPdfOf, verifyCode, type Ctx,
} from "../lib/contracts.ts";

const ctxOf = (c: Context): Ctx => ({ ip: clientIp(c), ua: (c.req.header("user-agent") ?? "").slice(0, 300) });
const pdfResponse = (c: Context, f: { pdf: Buffer; filename: string }, disposition: "inline" | "attachment" = "inline") =>
  c.body(new Uint8Array(f.pdf), 200, { "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="${f.filename}"`, "Cache-Control": "no-store" });

// ── Staff (mounted under /api/rentals) ───────────────────────────────────────
export const rentalContractRoutes = new Hono<Env>();

rentalContractRoutes.get("/:id/contract", requirePermission("rentals", "view"), async (c) => c.json(await contractOverview(param(c))));
rentalContractRoutes.get("/:id/contract/send-status", requirePermission("rentals", "view"), async (c) => c.json(await contractSendStatus(param(c))));
rentalContractRoutes.get("/:id/contract/signed-pdf", requirePermission("rentals", "view"), async (c) => {
  const id = param(c);
  const f = await signedPdfOf(id);
  await audit(c, "contract_download", "rental", id, {});
  return pdfResponse(c, f);
});

const send = (resend: boolean) => async (c: Context<Env>) => {
  const id = param(c);
  const r = await sendContractForSignature(id, c.get("auth").user.id, ctxOf(c), { resend });
  await audit(c, resend ? "contract_resend" : "contract_send", "rental", id, { to: r.sentTo, signatureId: r.signatureId, expiresAt: r.expiresAt, mail: r.mail });
  return c.json({ sentTo: r.sentTo, expiresAt: r.expiresAt, mail: r.mail });
};
rentalContractRoutes.post("/:id/contract/send", requirePermission("rentals", "edit"), send(false));
rentalContractRoutes.post("/:id/contract/resend", requirePermission("rentals", "edit"), send(true));
rentalContractRoutes.post("/:id/contract/cancel", requirePermission("rentals", "edit"), async (c) => {
  const id = param(c);
  const n = await cancelPendingSignatures(id, ctxOf(c), "staff_cancelled");
  if (!n) throw new HttpError(409, "Aucune demande de signature en attente", "nothing_pending");
  await audit(c, "contract_cancel", "rental", id, {});
  return c.json({ cancelled: n });
});

rentalContractRoutes.post("/:id/hold/extend", requirePermission("rentals", "edit"), async (c) => {
  const id = param(c);
  const r = await extendHold(id);
  await audit(c, "hold_extend", "rental", id, {});
  return c.json(r);
});
rentalContractRoutes.post("/:id/hold/release", requirePermission("rentals", "edit"), async (c) => {
  const id = param(c);
  const { reason } = await readJson(c, z.object({ reason: z.string().trim().min(1, "Une raison est requise").max(500) }));
  const r = await releaseHold(id, reason, ctxOf(c));
  await audit(c, "hold_release", "rental", id, { reason });
  return c.json(r);
});

// ── Public signing (mounted under /api/sign) ─────────────────────────────────
export const signRoutes = new Hono<Env>();
signRoutes.use("*", bodyLimit({ maxSize: 400 * 1024, onError: () => { throw new HttpError(413, "Requête trop volumineuse", "payload_too_large"); } }));

/** Per-IP limits on every public signing endpoint; unknown tokens answer a generic 404 (no oracle). */
function limit(c: Context, bucket: string, max: number, windowMs: number) {
  const key = `sign:${bucket}:${clientIp(c) || "?"}`;
  if (!rateLimit(key, max, windowMs)) throw new HttpError(429, "Trop de requêtes, réessayez plus tard", "rate_limited");
  rateHit(key);
}
async function load(c: Context, bucket: string, max: number, windowMs: number) {
  limit(c, bucket, max, windowMs);
  const s = await findByToken(c.req.param("token") ?? "");
  if (!s) throw new HttpError(404, "Lien introuvable", "not_found");
  return s;
}

signRoutes.get("/:token", async (c) => {
  const s = await load(c, "view", 120, 60_000);
  // Log one "opened" event per 10 minutes and per IP so reloads do not flood the trail.
  const ctx = ctxOf(c);
  if (effectiveStatus(s) === "pending" && rateLimit(`sign:opened:${s.id}:${ctx.ip}`, 1, 600_000)) { rateHit(`sign:opened:${s.id}:${ctx.ip}`); await logEvent(s.id, "opened", ctx); }
  c.header("Cache-Control", "no-store");
  return c.json(publicView(s));
});

signRoutes.get("/:token/pdf", async (c) => {
  const s = await load(c, "pdf", 30, 600_000);
  return pdfResponse(c, await downloadFor(s, ctxOf(c)), "attachment");
});

signRoutes.post("/:token/code", async (c) => {
  const s = await load(c, "code", 10, 3600_000);
  c.header("Cache-Control", "no-store");
  return c.json(await sendCode(s, ctxOf(c)));
});

signRoutes.post("/:token/verify", async (c) => {
  const s = await load(c, "verify", 30, 3600_000);
  const { code } = await readJson(c, z.object({ code: z.string().regex(/^\d{6}$/, "Code à 6 chiffres") }));
  c.header("Cache-Control", "no-store");
  return c.json(await verifyCode(s, code, ctxOf(c)));
});

const signBody = z.object({
  proof: z.string().min(20).max(200),
  name: z.string().trim().min(2).max(200),
  company: z.string().trim().max(200).default(""),
  title: z.string().trim().max(200).default(""),
  authorized: z.boolean().default(false),
  consent: z.boolean(),
  insuranceAck: z.boolean(),
  kind: z.enum(["drawn", "typed"]),
  signaturePng: z.string().max(300_000).optional(),
});

signRoutes.post("/:token/sign", async (c) => {
  const s = await load(c, "sign", 20, 3600_000);
  assertOpen(s);
  const b = await readJson(c, signBody);
  c.header("Cache-Control", "no-store");
  return c.json(await signContract(s, b, ctxOf(c)));
});
