/**
 * Import / upsert trailers from an xlsx workbook through the HTTP API (never deletes).
 *
 * Usage: node --import tsx scripts/import-trailers.ts <file.xlsx> [--base-url http://localhost:5173] [--dry-run] [--include-empty]
 * Env:   ADMIN_EMAIL, ADMIN_PASSWORD (loaded from .env if present)
 *
 * Expected layout (sheet "Remorque identification"): header row containing PLAQUE / MODELE;
 *   col A = row #, col B = VIN, col E = plate, col F = model (may carry a year, e.g. "RICHE REMOR 2024"),
 *   col H = trailer name, used as the unit number. Rows without a VIN and plate are skipped unless --include-empty.
 * Adjust COLS below for another layout.
 */
import ExcelJS from "exceljs";
import fs from "node:fs";

const COLS = { num: 1, vin: 2, plate: 5, model: 6, model2: 7, name: 8 };

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--base-url");
const flag = (n: string) => args.includes(n);
const bi = args.indexOf("--base-url");
const baseUrl = (bi >= 0 ? args[bi + 1] : "http://localhost:5173").replace(/[/]+$/, "");
const dry = flag("--dry-run");
if (!file || !fs.existsSync(file)) { console.error("Usage: import-trailers.ts <file.xlsx> [--base-url URL] [--dry-run] [--include-empty]"); process.exit(1); }

if (fs.existsSync(".env")) {
  for (const l of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const cell = (row: ExcelJS.Row, i: number): string => {
  const v = row.getCell(i).value as unknown;
  if (v == null) return "";
  if (typeof v === "object") return String((v as { text?: string; result?: unknown }).text ?? (v as { result?: unknown }).result ?? "").trim();
  return String(v).trim();
};

type Parsed = { unit: string; vin: string; plate: string; model: string; year: number | null; notes: string; flags: string[] };
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);
const parsed: Parsed[] = [];
const skipped: string[] = [];
const seen = new Set<string>();
for (const ws of wb.worksheets) {
  let headerRow = 0;
  ws.eachRow((r, i) => { if (!headerRow && /PLAQUE/i.test(cell(r, COLS.plate))) headerRow = i; });
  ws.eachRow((r, i) => {
    if (i <= headerRow) return;
    const name = cell(r, COLS.name) || (cell(r, COLS.vin) || cell(r, COLS.plate) ? "" : cell(r, COLS.model));
    const vin = cell(r, COLS.vin).replace(/\s+/g, "").toUpperCase();
    const plate = cell(r, COLS.plate).replace(/\s+/g, "").toUpperCase();
    const modelRaw = (cell(r, COLS.model2) || cell(r, COLS.model)).replace(/\s+/g, " ").trim();
    if (!name) { skipped.push(`${ws.name} ligne ${i}: numéro d'unité (nom) manquant`); return; }
    if (!vin && !plate && !flag("--include-empty")) { skipped.push(`${ws.name} ligne ${i}: "${name}" sans NIV ni plaque ni modèle (ignorée)`); return; }
    if (seen.has(name.toLowerCase())) { skipped.push(`${ws.name} ligne ${i}: doublon "${name}"`); return; }
    seen.add(name.toLowerCase());
    const ym = modelRaw.match(/\b(19|20)\d{2}\b/);
    const flags: string[] = [];
    if (vin && vin.length !== 17) flags.push(`NIV de ${vin.length} caractères`);
    const num = cell(r, COLS.num);
    // Rows with only a name (no VIN/plate) carry that name in the model column: no model for them.
    const hasIdent = Boolean(vin || plate);
    const unit = name === name.toUpperCase() ? name.charAt(0) + name.slice(1).toLowerCase() : name;
    parsed.push({
      unit, vin, plate, model: hasIdent ? modelRaw.replace(/\s*\b(19|20)\d{2}\b/, "").trim() : "", year: hasIdent && ym ? Number(ym[0]) : null,
      notes: num ? `Colonne #: ${num}` : "", flags,
    });
  });
}

// --- API ---
let cookie = "";
async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const login = await api("POST", "/auth/login", { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
if (login?.mfaRequired) throw new Error("MFA requis: non supporté par ce script");

const models: { id: string; name: string }[] = await api("GET", "/trailer-models");
const trailers: { id: string; unitNumber: string }[] = await api("GET", "/trailers?archived=all");
const modelId = new Map(models.map((m) => [m.name.toLowerCase(), m.id]));
const byUnit = new Map(trailers.map((t) => [t.unitNumber.toLowerCase(), t.id]));
const counts = { created: 0, updated: 0, modelsCreated: [] as string[] };

for (const p of parsed) {
  let mid: string | null = null;
  if (p.model) {
    mid = modelId.get(p.model.toLowerCase()) ?? null;
    if (!mid) {
      counts.modelsCreated.push(p.model);
      if (dry) modelId.set(p.model.toLowerCase(), "dry");
      else modelId.set(p.model.toLowerCase(), (await api("POST", "/trailer-models", { name: p.model })).id);
      mid = modelId.get(p.model.toLowerCase())!;
    }
  }
  const body = { unitNumber: p.unit, modelId: dry && mid === "dry" ? null : mid, vin: p.vin, plate: p.plate, year: p.year, notes: p.notes };
  const existing = byUnit.get(p.unit.toLowerCase());
  console.log(`${existing ? "UPDATE" : "CREATE"} ${p.unit} | ${p.model || "-"} | ${p.vin || "-"} | ${p.plate || "-"} | ${p.year ?? "-"}${p.flags.length ? "  FLAG: " + p.flags.join(", ") : ""}`);
  if (existing) counts.updated++; else counts.created++;
  if (dry) continue;
  if (existing) await api("PATCH", `/trailers/${existing}`, body); else await api("POST", "/trailers", body);
}
console.log(`\n${dry ? "[DRY-RUN] " : ""}created=${counts.created} updated=${counts.updated} skipped=${skipped.length} flagged=${parsed.filter((p) => p.flags.length).length}`);
console.log(`models to create/created: ${counts.modelsCreated.length ? [...new Set(counts.modelsCreated)].join(", ") : "none"}`);
for (const s of skipped) console.log("SKIPPED", s);
