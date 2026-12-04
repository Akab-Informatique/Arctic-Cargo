import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { config } from "../config.ts";
import { audit, requireModule, type AuthCtx, type Env } from "../lib/auth.ts";
import { HttpError } from "../lib/http.ts";
import {
  BACKUP_NAME, CONFIRM_TEXT, INCLUDED_TABLES, applyBackup, buildBackup, listBackups, schemaVersion, validateBackup,
} from "../lib/backup.ts";

export const backupRoutes = new Hono<Env>();
backupRoutes.use("*", requireModule("backup"));
// Interactive session only: API keys / connectors must never read or replace the whole database.
backupRoutes.use("*", async (c, next) => {
  if ((c.get("auth") as AuthCtx).apiKeyId) throw new HttpError(403, "Permission refusée", "forbidden");
  await next();
});

const download = (name: string, body: string | Buffer) =>
  new Response(new Uint8Array(typeof body === "string" ? Buffer.from(body) : body), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });

backupRoutes.get("/info", async (c) =>
  c.json({ schemaVersion: await schemaVersion(), confirmText: CONFIRM_TEXT, tables: INCLUDED_TABLES, maxMb: config.backupMaxMb, backups: await listBackups() }));

backupRoutes.get("/export", async (c) => {
  const b = await buildBackup();
  const counts = Object.fromEntries(Object.entries(b.tables).map(([k, v]) => [k, v.length]));
  await audit(c, "export", "backup", "", { source: "export", counts });
  return download(`arctic-cargo-${b.exportedAt.slice(0, 10)}.json`, JSON.stringify(b));
});

backupRoutes.get("/backups/:name", async (c) => {
  const name = c.req.param("name");
  if (!BACKUP_NAME.test(name)) throw new HttpError(404, "Introuvable", "not_found");
  try {
    return download(name, await fs.readFile(path.join(config.backupDir, name)));
  } catch {
    throw new HttpError(404, "Introuvable", "not_found");
  }
});

backupRoutes.post(
  "/import",
  bodyLimit({
    maxSize: config.backupMaxMb * 1024 * 1024,
    onError: (c) => c.json({ error: `Fichier trop volumineux (max ${config.backupMaxMb} Mo)`, code: "too_large" }, 413),
  }),
  async (c) => {
    let confirm: unknown;
    let raw: unknown;
    if ((c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
      const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
      confirm = form.confirm;
      const f = form.file;
      if (!(f instanceof File)) throw new HttpError(400, "Fichier manquant (champ `file`)", "file_required");
      try { raw = JSON.parse(await f.text()); } catch { throw new HttpError(400, "Fichier JSON illisible", "invalid_format"); }
    } else {
      const body = (await c.req.json().catch(() => ({}))) as { confirm?: unknown; backup?: unknown };
      confirm = body.confirm;
      raw = body.backup;
    }
    if (confirm !== CONFIRM_TEXT) throw new HttpError(400, `Confirmation requise : tapez ${CONFIRM_TEXT}`, "confirmation_required");
    const file = await validateBackup(raw);
    let result;
    try {
      result = await applyBackup(file);
    } catch (e) {
      console.error("[backup] import failed, rolled back:", e instanceof Error ? e.message : e);
      throw new HttpError(500, "Importation échouée : aucune donnée n'a été modifiée", "import_failed");
    }
    await audit(c, "import", "backup", "", {
      source: "import", exportedAt: file.exportedAt, counts: result.counts, autoBackup: result.autoBackup, uploadsRestored: result.uploadsRestored,
    });
    return c.json({ ok: true, ...result });
  },
);
