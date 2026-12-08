// Business-data export / import ("Sauvegarde"): move the data of a local instance to production.
// Users, roles, sessions, MFA, integrations (secrets), API keys/log and OAuth data are NEVER included.
import fs from "node:fs/promises";
import path from "node:path";
import { eq, getTableColumns, getTableName, sql, type Column } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { HttpError } from "./http.ts";

export const BACKUP_FORMAT = "arctic-cargo-backup";
export const BACKUP_VERSION = 1;
export const CONFIRM_TEXT = "REMPLACER";
const SEQUENCES = ["quote_number_seq"] as const;
const BATCH = 200;

type Tbl = { table: PgTable; /** absent from backups made before the e-signature feature: tolerated on import (see assertSignedContractsKept) */ optional?: boolean; /** properties holding a users.id (nulled when the user does not exist in the target) */ userFks?: string[] };

/** Insert order (parents first). Deletion runs in reverse order. */
const INCLUDED: Tbl[] = [
  { table: schema.settings },
  { table: schema.trailerModels },
  { table: schema.trailers },
  { table: schema.customers },
  { table: schema.deliveryZones },
  { table: schema.pricingVersions, userFks: ["createdBy", "publishedBy"] },
  { table: schema.quotes, userFks: ["createdBy"] },
  { table: schema.files, userFks: ["uploadedBy"] },
  { table: schema.documents },
  { table: schema.maintenanceRecords },
  { table: schema.maintenanceDue },
  { table: schema.rentals, userFks: ["createdBy"] },
  { table: schema.contractSignatures, userFks: ["createdBy"], optional: true },
  { table: schema.contractSignatureEvents, optional: true },
  { table: schema.trailerPeriods, userFks: ["createdBy"] },
  { table: schema.rentalPayments, userFks: ["recordedBy"] },
  { table: schema.stripeCheckoutSessions, userFks: ["createdBy"] },
  { table: schema.bookingRequests, userFks: ["handledBy"] },
  { table: schema.emailLog },
  { table: schema.auditLog },
  { table: schema.geocodeCache },
];
const byName = new Map(INCLUDED.map((t) => [getTableName(t.table), t]));
export const INCLUDED_TABLES = INCLUDED.map((t) => getTableName(t.table));

export interface BackupFile {
  format: string;
  version: number;
  schemaVersion: string;
  exportedAt: string;
  tables: Record<string, Record<string, unknown>[]>;
  sequences?: Record<string, { lastValue: number; isCalled: boolean }>;
  /** storagePath -> base64 bytes of uploaded files (insurance proofs, photos, documents). */
  uploads?: Record<string, string>;
}

/** Latest migration tag (e.g. "0005_oauth_mcp"): both instances must be on the same one. */
export async function schemaVersion(): Promise<string> {
  const journal = JSON.parse(await fs.readFile(path.join(config.root, "drizzle", "meta", "_journal.json"), "utf8")) as { entries: { tag: string }[] };
  return journal.entries[journal.entries.length - 1]?.tag ?? "";
}

const isBytea = (c: Column) => c.getSQLType() === "bytea";
/** bytea columns (signed PDFs, signature images) travel as base64 strings in the JSON file. */
function serialize(t: Tbl, row: Record<string, unknown>): Record<string, unknown> {
  const cols = getTableColumns(t.table) as Record<string, Column>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Uint8Array && cols[k] && isBytea(cols[k]) ? Buffer.from(v).toString("base64") : v;
  return out;
}

export async function buildBackup(): Promise<BackupFile> {
  const tables: BackupFile["tables"] = {};
  for (const t of INCLUDED) tables[getTableName(t.table)] = ((await db().select().from(t.table)) as Record<string, unknown>[]).map((r) => serialize(t, r));
  const sequences: NonNullable<BackupFile["sequences"]> = {};
  for (const s of SEQUENCES) {
    const r = (await db().execute(sql.raw(`select last_value, is_called from ${s}`))) as unknown as { rows: { last_value: string | number; is_called: boolean }[] };
    if (r.rows[0]) sequences[s] = { lastValue: Number(r.rows[0].last_value), isCalled: !!r.rows[0].is_called };
  }
  const uploads: Record<string, string> = {};
  for (const f of tables.files as { storagePath: string }[]) {
    try {
      uploads[f.storagePath] = (await fs.readFile(path.join(config.uploadsDir, path.basename(f.storagePath)))).toString("base64");
    } catch { /* file row without bytes on disk: skipped */ }
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, schemaVersion: await schemaVersion(), exportedAt: new Date().toISOString(), tables, sequences, uploads };
}

export function countRows(b: Pick<BackupFile, "tables">): Record<string, number> {
  return Object.fromEntries(Object.entries(b.tables).map(([k, v]) => [k, v.length]));
}

/** Writes an automatic backup of the current data in BACKUP_DIR and returns its file name. */
export async function writeAutoBackup(): Promise<string> {
  await fs.mkdir(config.backupDir, { recursive: true });
  const name = `auto-avant-import-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  await fs.writeFile(path.join(config.backupDir, name), JSON.stringify(await buildBackup()), { mode: 0o600 });
  return name;
}

export const BACKUP_NAME = /^[A-Za-z0-9._-]+\.json$/;

export async function listBackups() {
  let names: string[] = [];
  try { names = await fs.readdir(config.backupDir); } catch { /* none yet */ }
  const out: { name: string; size: number; createdAt: string }[] = [];
  for (const name of names.filter((n) => BACKUP_NAME.test(n))) {
    const st = await fs.stat(path.join(config.backupDir, name));
    out.push({ name, size: st.size, createdAt: st.mtime.toISOString() });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Structural validation; throws 400 (format/version) or 409 (schema mismatch). Returns the typed file. */
export async function validateBackup(raw: unknown): Promise<BackupFile> {
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new HttpError(400, "Fichier invalide : ce n'est pas une sauvegarde Arctic-Cargo", "invalid_format");
  if (raw.version !== BACKUP_VERSION) throw new HttpError(400, `Version de sauvegarde non supportée (${String(raw.version)})`, "unsupported_version");
  const target = await schemaVersion();
  if (raw.schemaVersion !== target) {
    throw new HttpError(409, `Schéma incompatible : la sauvegarde est en ${String(raw.schemaVersion)}, ce serveur est en ${target}. Mettez les deux instances à la même version.`, "schema_mismatch", { fileSchemaVersion: raw.schemaVersion, serverSchemaVersion: target });
  }
  if (!isObj(raw.tables)) throw new HttpError(400, "Sauvegarde invalide : tables manquantes", "invalid_format");
  for (const [name, rows] of Object.entries(raw.tables)) {
    const t = byName.get(name);
    if (!t) throw new HttpError(400, `Table inconnue ou non importable : ${name}`, "invalid_format");
    if (!Array.isArray(rows) || !rows.every(isObj)) throw new HttpError(400, `Table invalide : ${name}`, "invalid_format");
    const cols = getTableColumns(t.table);
    for (const r of rows) for (const k of Object.keys(r)) if (!(k in cols)) throw new HttpError(400, `Colonne inconnue ${name}.${k}`, "invalid_format");
  }
  for (const t of INCLUDED) if (!t.optional && !(getTableName(t.table) in raw.tables)) throw new HttpError(400, `Table manquante : ${getTableName(t.table)}`, "invalid_format");
  await assertSignedContractsKept(raw.tables as BackupFile["tables"]);
  return raw as unknown as BackupFile;
}

/**
 * "Remplacer tout" deletes every business row, and signed contracts are legal evidence: refuse the import (409) when the backup
 * does not carry every signed contract currently stored here (backup without the e-signature tables, or made before a signature).
 */
export async function assertSignedContractsKept(tables: BackupFile["tables"]): Promise<void> {
  const signed = await db().select({ id: schema.contractSignatures.id }).from(schema.contractSignatures).where(eq(schema.contractSignatures.status, "signed"));
  if (!signed.length) return;
  const inBackup = new Set((tables.contract_signatures ?? []).filter((r) => r.status === "signed").map((r) => String(r.id)));
  const missing = signed.filter((s) => !inBackup.has(s.id)).length;
  if (missing) {
    throw new HttpError(409, `Importation refusée : ${missing} contrat(s) signé(s) de ce serveur ne sont pas dans la sauvegarde (elle n'inclut pas les signatures électroniques ou a été faite avant leur signature). Exportez une sauvegarde récente depuis ce serveur ou fusionnez-les avant de remplacer.`, "signed_contracts_missing", { missingSignedContracts: missing });
  }
}

function revive(t: Tbl, row: Record<string, unknown>, users: Set<string>) {
  const cols = getTableColumns(t.table) as Record<string, Column>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = cols[k].columnType === "PgTimestamp" && typeof v === "string" ? new Date(v) : isBytea(cols[k]) && typeof v === "string" ? Buffer.from(v, "base64") : v;
  }
  for (const k of t.userFks ?? []) if (typeof out[k] === "string" && !users.has(out[k] as string)) out[k] = null;
  return out;
}

export interface ImportResult { counts: Record<string, number>; autoBackup: string; uploadsRestored: number }

/** Replaces all business data in ONE transaction (auto-backup first). Rolls back entirely on any error. */
export async function applyBackup(file: BackupFile): Promise<ImportResult> {
  const autoBackup = await writeAutoBackup();
  const users = new Set((await db().select({ id: schema.users.id }).from(schema.users)).map((u) => u.id));
  await db().transaction(async (tx) => {
    await tx.update(schema.users).set({ customerId: null }); // client users point to customers
    for (const t of [...INCLUDED].reverse()) await tx.delete(t.table);
    for (const t of INCLUDED) {
      const rows = (file.tables[getTableName(t.table)] ?? []).map((r) => revive(t, r, users));
      for (let i = 0; i < rows.length; i += BATCH) await tx.insert(t.table).values(rows.slice(i, i + BATCH) as never);
    }
    for (const [name, s] of Object.entries(file.sequences ?? {})) {
      if (!(SEQUENCES as readonly string[]).includes(name) || !Number.isFinite(s.lastValue)) continue;
      await tx.execute(sql.raw(`select setval('${name}', ${Math.max(1, Math.trunc(s.lastValue))}, ${s.isCalled ? "true" : "false"})`));
    }
  });
  let uploadsRestored = 0;
  await fs.mkdir(config.uploadsDir, { recursive: true });
  for (const [storagePath, b64] of Object.entries(file.uploads ?? {})) {
    if (typeof b64 !== "string") continue;
    await fs.writeFile(path.join(config.uploadsDir, path.basename(storagePath)), Buffer.from(b64, "base64"));
    uploadsRestored++;
  }
  return { counts: countRows(file), autoBackup, uploadsRestored };
}
