import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { ZodError } from "zod";
import { config } from "./config.ts";
import { HttpError, invalidDataMessage, requestLang } from "./lib/http.ts";
import type { Env } from "./lib/auth.ts";
import { authRoutes } from "./routes/auth.ts";
import { auditRoutes, permissionsRoutes, rolesRoutes, settingsRoutes, usersRoutes } from "./routes/admin.ts";
import {
  customersRoutes, documentsRoutes, filesRoutes, maintenanceDueRoutes, maintenanceRecordsRoutes, modelsRoutes, trailersRoutes,
} from "./routes/fleet.ts";
import { deliveryZonesRoutes, pricingRoutes } from "./routes/finance.ts";
import { agendaRoutes, availabilityRoutes, publicSettingsRoutes, dashboardRoutes, periodsRoutes, rentalsRoutes } from "./routes/schedule.ts";
import { publicRoutes } from "./routes/public.ts";
import { bookingRoutes } from "./routes/booking.ts";
import { apiKeysRoutes, apiLogRoutes, integrationsRoutes } from "./routes/apiAdmin.ts";
import { oauthRoutes } from "./routes/oauth.ts";
import { claudeRoutes } from "./routes/claude.ts";
import { backupRoutes } from "./routes/backup.ts";
import { stripeRoutes } from "./routes/stripe.ts";
import { rentalContractRoutes, signRoutes } from "./routes/contracts.ts";
import { accountRoutes } from "./routes/account.ts";
import { fleetMapRoutes } from "./routes/fleetMap.ts";
import { marketingPublicRoutes, marketingRoutes } from "./routes/marketing.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { apiKeyAuth } from "./lib/apiKeys.ts";
import { csrfProtection, securityHeaders } from "./lib/security.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};

export function createApp() {
  const app = new Hono<Env>();
  app.use("*", securityHeaders);

  const api = new Hono<Env>();
  api.use("*", csrfProtection);
  api.use("*", apiKeyAuth);
  api.get("/health", (c) => c.json({ ok: true }));
  api.route("/auth", authRoutes);
  api.route("/users", usersRoutes);
  api.route("/roles", rolesRoutes);
  api.route("/permissions", permissionsRoutes);
  api.route("/audit", auditRoutes);
  api.route("/settings", settingsRoutes);
  api.route("/public-settings", publicSettingsRoutes);
  api.route("/trailer-models", modelsRoutes);
  api.route("/trailers", trailersRoutes);
  api.route("/files", filesRoutes);
  api.route("/documents", documentsRoutes);
  api.route("/maintenance-records", maintenanceRecordsRoutes);
  api.route("/maintenance-due", maintenanceDueRoutes);
  api.route("/customers", customersRoutes);
  api.route("/periods", periodsRoutes);
  api.route("/rentals", rentalContractRoutes);
  api.route("/rentals", rentalsRoutes);
  api.route("/sign", signRoutes);
  api.route("/availability", availabilityRoutes);
  api.route("/agenda", agendaRoutes);
  api.route("/pricing", pricingRoutes);
  api.route("/delivery-zones", deliveryZonesRoutes);
  api.route("/dashboard", dashboardRoutes);
  api.route("/public/marketing", marketingPublicRoutes);
  api.route("/public", publicRoutes);
  api.route("/booking-requests", bookingRoutes);
  api.route("/api-keys", apiKeysRoutes);
  api.route("/api-log", apiLogRoutes);
  api.route("/integrations", integrationsRoutes);
  api.route("/stripe", stripeRoutes);
  api.route("/account", accountRoutes);
  api.route("/marketing", marketingRoutes);
  api.route("/fleet-map", fleetMapRoutes);
  api.route("/claude", claudeRoutes);
  api.route("/admin/backup", backupRoutes);
  api.notFound((c) => c.json({ error: "Introuvable", code: "not_found" }, 404));
  app.route("/api", api);
  app.route("/", oauthRoutes);
  app.route("/", mcpRoutes);

  app.onError(async (err, c) => {
    if (err instanceof HttpError) {
      return c.json({ ...err.extra, error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
    }
    if (err instanceof ZodError) {
      const pub = /^\/api\/public(\/|$)/.test(new URL(c.req.url).pathname);
      return c.json({ error: pub ? invalidDataMessage(await requestLang(c)) : "Données invalides", code: "validation", issues: err.issues }, 400);
    }
    console.error("[api]", err);
    return c.json({ error: "Erreur interne", code: "internal" }, 500);
  });

  if (config.production) {
    const index = path.join(config.distDir, "index.html");
    app.get("*", (c) => {
      const url = new URL(c.req.url);
      if (/^\/(api|oauth|mcp|\.well-known)(\/|$)/.test(url.pathname)) return c.json({ error: "Introuvable", code: "not_found" }, 404);
      let file = path.join(config.distDir, path.normalize(decodeURIComponent(url.pathname)));
      const inside = file.startsWith(config.distDir + path.sep);
      if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = index;
      if (!fs.existsSync(file)) return c.text("Frontend non construit", 404);
      const headers: Record<string, string> = { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" };
      if (file !== index && url.pathname.startsWith("/assets/")) headers["Cache-Control"] = "public, max-age=31536000, immutable";
      else headers["Cache-Control"] = "no-cache";
      return new Response(new Uint8Array(fs.readFileSync(file)), { headers });
    });
  }
  return app;
}
