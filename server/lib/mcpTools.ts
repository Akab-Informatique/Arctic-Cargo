// MCP server "arctic-cargo": read-only tools over the fleet, acting with the permissions of the signed-in employee.
import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { publishedConfig } from "./pricingVersions.ts";
import { requestWindow } from "./booking.ts";
import { normalizePostalCode } from "./geo.ts";
import { computeQuote, saveQuote } from "./quotes.ts";
import { financeFor, effectiveTotal } from "./finance.ts";
import { addDaysKey, torontoDateKey, torontoDayStart } from "./scheduling.ts";
import { agendaEvents, blocking, loadAvailabilityData } from "../routes/schedule.ts";

export type McpCtx = { userId: string; email: string; name: string; permissions: string[]; ip: string; via: "oauth" | "api_key" };

const TZ = "America/Toronto";
const plain = (s: string) => s.replace(/[  ]/g, " ");
const dateFmt = new Intl.DateTimeFormat("fr-CA", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: TZ });
const timeFmt = new Intl.DateTimeFormat("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const moneyFmt = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });
export const fmtDate = (d: Date) => plain(dateFmt.format(d));
export const fmtDateTime = (d: Date) => `${fmtDate(d)}, ${plain(timeFmt.format(d))}`;
export const money = (n: number) => plain(moneyFmt.format(n));

const STATUS_FR: Record<string, string> = {
  available: "disponible", rented: "louée", maintenance: "en entretien", out_of_service: "hors service",
  tentative: "provisoire", confirmed: "confirmée", delivered: "livrée", picked_up: "récupérée", closed: "fermée", cancelled: "annulée",
  new: "nouvelle", accepted: "acceptée", declined: "refusée", expired: "expirée",
};
const KIND_FR: Record<string, string> = { rental: "location", maintenance: "entretien", block: "blocage", hold: "retenue (demande en ligne)" };
const PAY_FR: Record<string, string> = { unpaid: "non payée", deposit_paid: "dépôt payé", paid: "payée", partial: "paiement partiel", overdue: "en retard", refunded: "remboursée" };
const DEPOT_FR: Record<string, string> = { "saint-jerome": "Saint-Jérôme", lanoraie: "Lanoraie" };
const LINE_FR: Record<string, string> = {
  base: "Location (1 à 7 jours)", extra_days: "Jours additionnels", month: "Location au mois", extra_months: "Mois additionnels",
  season: "Haute saison / arrondi", cleaning: "Nettoyage", insurance: "Assurance", delivery: "Livraison et récupération", tps: "TPS", tvq: "TVQ",
};
const CALLBACK_FR: Record<string, string> = {
  bad_postal_code: "code postal invalide", geocode_failed: "adresse introuvable (géocodage impossible)", outside_zones: "hors des zones de livraison",
  near_boundary: "près de la limite d'une zone", no_zones_drawn: "aucune zone de livraison définie", outside_radius: "hors du rayon de livraison",
};

export const INSTRUCTIONS_BASE = [
  "Portail interne d'Arctic Cargo, entreprise québécoise de location de remorques réfrigérées (reefers). Les outils lisent la flotte, les locations, les livraisons, les demandes de réservation et le moteur de soumissions.",
  "Tu agis au nom de l'employé connecté, avec exactement ses permissions : si un outil refuse l'accès, explique-le simplement.",
  "Toutes les dates et heures sont en heure de l'Est (America/Toronto). Les dates en entrée sont au format AAAA-MM-JJ. Une location va du premier jour à 10 h jusqu'au dernier jour à 10 h, avec un délai de nettoyage entre deux locations.",
  "Les prix sont indicatifs et non contractuels : rappelle l'avis de non-responsabilité fourni avec chaque soumission.",
  "Réponds dans la langue de l'utilisateur (français ou anglais). Les numéros d'unité sont des informations internes.",
].join("\n");

// ── helpers ──────────────────────────────────────────────────────────────────
class ToolError extends Error {}
const norm = (s: string) => s.toLowerCase().replace(/[×\s'"’”″′]/g, "").replace(/(ft|pi|pieds?)/g, "");

async function findModels(name?: string) {
  const all = await db().select().from(schema.trailerModels).orderBy(asc(schema.trailerModels.name));
  if (!name?.trim()) return all;
  const q = norm(name);
  const hit = all.filter((m) => norm(m.name).includes(q) || q.includes(norm(m.name)));
  if (!hit.length) throw new ToolError(`Modèle « ${name} » introuvable. Modèles existants : ${all.map((m) => m.name).join(", ") || "aucun"}.`);
  return hit;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "AAAA-MM-JJ attendu").refine((s) => !isNaN(Date.parse(`${s}T00:00:00Z`)), "date invalide");
const depotEnum = z.enum(["saint-jerome", "lanoraie"]);

function dayList(a: string, b: string, max: number): string[] {
  if (b < a) throw new ToolError("La date de fin doit suivre ou égaler la date de début.");
  const out: string[] = [];
  for (let k = a; k <= b; k = addDaysKey(k, 1)) {
    out.push(k);
    if (out.length > max) throw new ToolError(`Plage trop longue (${max} jours maximum).`);
  }
  return out;
}

type Out = { text: string; data: Record<string, unknown> };

async function auditCall(ctx: McpCtx, tool: string, args: unknown, outcome: string) {
  try {
    await db().insert(schema.auditLog).values({
      userId: ctx.userId, userEmail: ctx.email, action: "mcp_tool", entity: "mcp", entityId: tool,
      detail: { args: JSON.stringify(args ?? {}).slice(0, 500), outcome, via: ctx.via }, ip: ctx.ip,
    });
  } catch (e) {
    console.error("[mcp] audit :", e instanceof Error ? e.message : e);
  }
}

// ── tool implementations ─────────────────────────────────────────────────────
const onRequestText = (m: { name: string; staffNote: string }) =>
  `Le modèle « ${m.name} » est offert sur demande : aucune disponibilité n'est calculée. Un employé doit rappeler le client et proposer des solutions de rechange.${m.staffNote ? ` Note interne : ${m.staffNote}` : ""}`;

async function availability(a: { debut: string; fin: string; modele?: string; depot?: "saint-jerome" | "lanoraie" }): Promise<Out> {
  dayList(a.debut, a.fin, 366);
  const { startAt, endAt } = requestWindow(a.debut, a.fin);
  const found = a.modele ? await findModels(a.modele) : null;
  const models = found ? new Set(found.map((m) => m.id)) : null;
  const onRequest = (found ?? []).filter((m) => m.publicMode === "request_only");
  if (found && found.length > 0 && onRequest.length === found.length) {
    const text = onRequest.map(onRequestText).join("\n");
    return { text, data: { requestOnly: true, models: onRequest.map((m) => m.name) } };
  }
  const { cand: all, periods, globalTurn } = await loadAvailabilityData(startAt, endAt, { depot: a.depot });
  const cand = all.filter((x) => !models || (x.t.modelId && models.has(x.t.modelId)));
  const keys = dayList(torontoDateKey(startAt), torontoDateKey(new Date(endAt.getTime() - 1)), 400);
  const days = keys.map((k) => ({ s: torontoDayStart(k), e: torontoDayStart(addDaysKey(k, 1)) }));
  const free: Record<string, unknown>[] = [], partial: Record<string, unknown>[] = [], holds: Record<string, unknown>[] = [];
  let blockedCount = 0;
  for (const x of cand) {
    const mine = periods.filter((y) => y.p.trailerId === x.t.id);
    const conflicts = blocking(mine, globalTurn, startAt, endAt);
    const base = { unit: x.t.unitNumber, model: x.modelName, depot: x.t.depot ? DEPOT_FR[x.t.depot] : null };
    if (!conflicts.length) { free.push({ ...base, status: STATUS_FR[x.t.status] }); continue; }
    const conf = conflicts.map(({ p }) => ({ kind: KIND_FR[p.kind] ?? p.kind, title: p.title, from: fmtDateTime(p.startAt), to: fmtDateTime(p.endAt), holdExpiresAt: p.kind === "hold" && p.expiresAt ? fmtDateTime(p.expiresAt) : null }))
      .sort((p, q) => p.from.localeCompare(q.from));
    for (const { p } of conflicts) if (p.kind === "hold") holds.push({ ...base, request: p.title, expiresAt: p.expiresAt ? fmtDateTime(p.expiresAt) : null });
    const freeDays = days.filter((d) => blocking(mine, globalTurn, d.s, d.e).length === 0).length;
    if (freeDays > 0) partial.push({ ...base, freeDays, totalDays: days.length, conflicts: conf });
    else blockedCount++;
  }
  const head = `Disponibilité du ${fmtDate(startAt)} (10 h) au ${fmtDate(endAt)} (10 h)${a.modele ? ` — modèle « ${a.modele} »` : ""}${a.depot ? ` — dépôt ${DEPOT_FR[a.depot]}` : ""}.`;
  const L = [head, `Remorques entièrement libres : ${free.length}`];
  for (const f of free) L.push(`- ${f.unit} (${f.model ?? "?"}${f.depot ? `, ${f.depot}` : ""}${f.status !== "disponible" ? `, ${f.status}` : ""})`);
  L.push(`Partiellement libres : ${partial.length}`);
  for (const p of partial as { unit: string; model: string; freeDays: number; totalDays: number; conflicts: { kind: string; title: string; from: string; to: string }[] }[]) {
    L.push(`- ${p.unit} (${p.model ?? "?"}) libre ${p.freeDays}/${p.totalDays} jours; conflits : ${p.conflicts.map((c) => `${c.kind}${c.title ? ` « ${c.title} »` : ""} ${c.from} → ${c.to}`).join(" ; ")}`);
  }
  if (holds.length) {
    L.push(`Retenues en attente (demandes en ligne) : ${holds.length}`);
    for (const h of holds as { unit: string; request: string; expiresAt: string | null }[]) L.push(`- ${h.unit} retenue pour « ${h.request} »${h.expiresAt ? ` jusqu'au ${h.expiresAt}` : ""}`);
  }
  L.push(`Occupées toute la période : ${blockedCount}`);
  return { text: L.join("\n"), data: { start: startAt.toISOString(), end: endAt.toISOString(), free, partial, holds, fullyBlocked: blockedCount } };
}

async function nextAvailability(a: { modele?: string; nombre_jours: number; a_partir_du?: string }): Promise<Out> {
  const from = a.a_partir_du ?? torontoDateKey(new Date());
  const keys = dayList(from, addDaysKey(from, 120), 130);
  const models = await findModels(a.modele);
  const first = requestWindow(keys[0], addDaysKey(keys[0], a.nombre_jours));
  const last = requestWindow(keys[keys.length - 1], addDaysKey(keys[keys.length - 1], a.nombre_jours));
  const { cand, periods, globalTurn } = await loadAvailabilityData(first.startAt, last.endAt, {});
  const results: { model: string; options: { date: string; units: string[] }[] }[] = [];
  const onRequest = models.filter((m) => m.publicMode === "request_only");
  for (const m of models.filter((x) => x.publicMode !== "request_only")) {
    const trailers = cand.filter((x) => x.t.modelId === m.id);
    if (!trailers.length) continue;
    const mineBy = new Map(trailers.map((x) => [x.t.id, periods.filter((y) => y.p.trailerId === x.t.id)]));
    const options: { date: string; units: string[] }[] = [];
    for (const k of keys) {
      const { startAt, endAt } = requestWindow(k, addDaysKey(k, a.nombre_jours));
      const units = trailers.filter((x) => blocking(mineBy.get(x.t.id)!, globalTurn, startAt, endAt).length === 0).map((x) => x.t.unitNumber);
      if (units.length) options.push({ date: k, units });
      if (options.length >= 3) break;
    }
    results.push({ model: m.name, options });
  }
  const L = [`Prochaines disponibilités pour ${a.nombre_jours} jour(s), à partir du ${from} (fenêtre de recherche : 120 jours).`];
  for (const r of results) {
    if (!r.options.length) { L.push(`- ${r.model} : aucune disponibilité dans les 120 jours`); continue; }
    L.push(`- ${r.model} : dès le ${fmtDate(new Date(`${r.options[0].date}T12:00:00Z`))} (${r.options[0].units.join(", ")})${r.options.length > 1 ? `; ensuite ${r.options.slice(1).map((o) => `${o.date} (${o.units.length} remorque${o.units.length > 1 ? "s" : ""})`).join(", ")}` : ""}`);
  }
  for (const m of onRequest) L.push(`- ${onRequestText(m)}`);
  if (!results.length && !onRequest.length) L.push("Aucune remorque active pour ce modèle.");
  return { text: L.join("\n"), data: { from, nombreJours: a.nombre_jours, results } };
}

async function fleet(): Promise<Out> {
  const rows = await db().select({ t: schema.trailers, model: schema.trailerModels.name }).from(schema.trailers)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId)).where(eq(schema.trailers.archived, false)).orderBy(asc(schema.trailers.unitNumber));
  const byStatus: Record<string, number> = {}, byModel: Record<string, Record<string, number>> = {}, byDepot: Record<string, Record<string, number>> = {};
  for (const { t, model } of rows) {
    byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    const m = model ?? "Sans modèle", d = t.depot ? DEPOT_FR[t.depot] : "Sans dépôt";
    (byModel[m] ??= {})[t.status] = (byModel[m][t.status] ?? 0) + 1;
    (byDepot[d] ??= {})[t.status] = (byDepot[d][t.status] ?? 0) + 1;
  }
  const fmt = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${v} ${STATUS_FR[k] ?? k}`).join(", ");
  const down = rows.filter((r) => r.t.status === "maintenance" || r.t.status === "out_of_service")
    .map((r) => ({ unit: r.t.unitNumber, model: r.model, status: STATUS_FR[r.t.status], notes: r.t.notes }));
  const L = [`Flotte active : ${rows.length} remorques (${fmt(byStatus)}).`, "Par modèle :", ...Object.entries(byModel).map(([k, v]) => `- ${k} : ${fmt(v)}`),
    "Par dépôt :", ...Object.entries(byDepot).map(([k, v]) => `- ${k} : ${fmt(v)}`)];
  L.push(down.length ? "En entretien / hors service :" : "Aucune remorque en entretien ou hors service.");
  for (const d of down) L.push(`- ${d.unit} (${d.model ?? "?"}) ${d.status}${d.notes ? ` — ${d.notes.slice(0, 120)}` : ""}`);
  return { text: L.join("\n"), data: { total: rows.length, byStatus, byModel, byDepot, unavailable: down } };
}

async function rentalsTool(a: { debut: string; fin: string; statut?: string }): Promise<Out> {
  dayList(a.debut, a.fin, 366);
  const s = torontoDayStart(a.debut), e = torontoDayStart(addDaysKey(a.fin, 1));
  const R = schema.rentals;
  const rows = await db().select({ r: R, company: schema.customers.company, contact: schema.customers.contactName, phone: schema.customers.phone, unit: schema.trailers.unitNumber, model: schema.trailerModels.name })
    .from(R).innerJoin(schema.customers, eq(schema.customers.id, R.customerId)).innerJoin(schema.trailers, eq(schema.trailers.id, R.trailerId))
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId))
    .where(and(lt(R.startAt, e), gt(R.endAt, s), a.statut ? eq(R.status, a.statut as "confirmed") : undefined)).orderBy(asc(R.startAt)).limit(200);
  const fin = await financeFor(rows.map((x) => x.r));
  const items = rows.map((x) => ({
    id: x.r.id, customer: x.company, contact: x.contact, phone: x.phone, unit: x.unit, model: x.model, start: fmtDateTime(x.r.startAt), end: fmtDateTime(x.r.endAt),
    status: STATUS_FR[x.r.status],
    contract: { held: x.r.status === "tentative" && !!x.r.heldAt, sentAt: x.r.contractSentAt ? fmtDateTime(x.r.contractSentAt) : null, signedAt: x.r.contractSignedAt ? fmtDateTime(x.r.contractSignedAt) : null, depositPaidAt: x.r.depositPaidAt ? fmtDateTime(x.r.depositPaidAt) : null },
    paymentStatus: PAY_FR[fin.get(x.r.id)?.paymentStatus ?? ""] ?? fin.get(x.r.id)?.paymentStatus ?? null, total: effectiveTotal(x.r),
  }));
  const L = [`${items.length} location(s) du ${a.debut} au ${a.fin}${a.statut ? ` (statut : ${STATUS_FR[a.statut] ?? a.statut})` : ""}.`];
  for (const i of items) L.push(`- ${i.customer} — ${i.unit} (${i.model ?? "?"}) — ${i.start} → ${i.end} — ${i.status}${i.contract.held ? " (retenue)" : ""}; contrat : ${i.contract.signedAt ? "signé" : i.contract.sentAt ? "envoyé, non signé" : "non envoyé"}; dépôt : ${i.contract.depositPaidAt ? "payé" : "non payé"}; paiement : ${i.paymentStatus ?? "n/d"}; total ${money(i.total)}`);
  return { text: L.join("\n"), data: { rentals: items } };
}

async function agendaTool(a: { debut: string; fin: string }): Promise<Out> {
  dayList(a.debut, a.fin, 62);
  const ev = await agendaEvents(torontoDayStart(a.debut), torontoDayStart(addDaysKey(a.fin, 1)));
  const items = ev.map((x) => ({
    type: x.type === "delivery" ? "livraison" : "récupération", at: fmtDateTime(x.at), customer: x.customerCompany, contact: x.customerContactName, phone: x.customerPhone,
    unit: x.trailerUnitNumber, address: x.address, assignedTo: x.assignedTo, rentalStatus: STATUS_FR[x.rentalStatus] ?? x.rentalStatus,
  }));
  const L = [`${items.length} livraison(s)/récupération(s) du ${a.debut} au ${a.fin}.`];
  for (const i of items) L.push(`- ${i.at} — ${i.type} — ${i.customer} (${i.contact || "contact n/d"}, ${i.phone || "tél. n/d"}) — ${i.unit} — ${i.address || "adresse n/d"} — assigné à : ${i.assignedTo || "personne"}`);
  return { text: L.join("\n"), data: { events: items } };
}

async function quoteTool(ctx: McpCtx, a: { debut: string; fin: string; modele: string; code_postal?: string; adresse?: string; preuve_assurance?: boolean; options?: { id: string; quantite: number }[] }): Promise<Out> {
  dayList(a.debut, a.fin, 366);
  const postal = normalizePostalCode(a.code_postal) ?? normalizePostalCode(/[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d/.exec(a.adresse ?? "")?.[0]);
  if (!postal) throw new ToolError("Un code postal canadien valide est requis (code_postal, ou une adresse qui en contient un).");
  const models = await findModels(a.modele);
  if (models.length !== 1) throw new ToolError(`Modèle ambigu « ${a.modele} » : ${models.map((m) => m.name).join(", ")}. Précise le modèle.`);
  const model = models[0];
  if (model.publicMode === "request_only") return { text: onRequestText(model), data: { outcome: "callback", reason: "request_only" } };
  const { startAt, endAt } = requestWindow(a.debut, a.fin);
  const req = { modelId: model.id, startAt, endAt, postalCode: postal, address: a.adresse || null, hasInsuranceProof: !!a.preuve_assurance, options: (a.options ?? []).map((o) => ({ id: o.id, quantity: o.quantite })) };
  const r = await computeQuote(req);
  const disclaimer = r.config.disclaimer.fr;
  if (r.outcome === "callback") {
    const why = CALLBACK_FR[r.reason] ?? r.reason;
    return { text: `Pas de prix automatique : à rappeler par un employé (${why}).\n${disclaimer}`, data: { outcome: "callback", reason: r.reason, disclaimer } };
  }
  const row = await saveQuote(req, r, { source: "mcp", createdBy: ctx.userId, language: "fr", modelName: model.name });
  const b = r.breakdown;
  const L = [`Soumission ${row.number} — ${model.name}, du ${fmtDate(startAt)} au ${fmtDate(endAt)} (${b.days} jour${b.days > 1 ? "s" : ""}), livraison à ${postal}${a.preuve_assurance ? ", preuve d'assurance du client" : ""}.`];
  for (const l of b.lines) L.push(`- ${l.kind === "option" && l.name ? l.name.fr : LINE_FR[l.kind] ?? l.kind}${l.quantity > 1 ? ` x ${l.quantity}` : ""}${l.note ? ` (${l.note})` : ""} : ${money(l.amount)}`);
  L.push(`Total : ${money(b.total)} — dépôt : ${money(b.deposit)} — solde : ${money(b.balance)}`);
  if (row.validUntil) L.push(`Valide jusqu'au ${fmtDate(row.validUntil)}.`);
  L.push(disclaimer);
  return { text: L.join("\n"), data: { outcome: "priced", quoteNumber: row.number, days: b.days, lines: b.lines, subtotal: b.subtotal, tps: b.tps, tvq: b.tvq, total: b.total, deposit: b.deposit, balance: b.balance, disclaimer } };
}

async function bookingTool(a: { statut?: string; type?: string }): Promise<Out> {
  const B = schema.bookingRequests;
  const status = (a.statut ?? "new") as "new";
  const rows = await db().select({ b: B, model: schema.trailerModels.name, unit: schema.trailers.unitNumber }).from(B)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, B.modelId)).leftJoin(schema.trailers, eq(schema.trailers.id, B.trailerId))
    .where(and(eq(B.status, status), a.type ? eq(B.type, a.type as "booking") : undefined)).orderBy(desc(B.createdAt)).limit(100);
  const items = rows.map((x) => ({
    id: x.b.id, type: x.b.type === "booking" ? "réservation" : "rappel", status: STATUS_FR[x.b.status], company: x.b.company, contact: x.b.contactName, phone: x.b.phone, email: x.b.email,
    model: x.model, heldUnit: x.unit, start: x.b.startDate, end: x.b.endDate, deliveryAddress: x.b.deliveryAddress, holdExpiresAt: x.b.holdExpiresAt ? fmtDateTime(x.b.holdExpiresAt) : null, createdAt: fmtDateTime(x.b.createdAt),
  }));
  const L = [`${items.length} demande(s) ${STATUS_FR[status]}(s)${a.type ? ` de type ${a.type === "booking" ? "réservation" : "rappel"}` : ""}.`];
  for (const i of items) L.push(`- ${i.company || "?"} (${i.contact}, ${i.phone}) — ${i.type} — ${i.model ?? "?"} du ${i.start} au ${i.end}${i.heldUnit ? ` — remorque retenue ${i.heldUnit}` : ""}${i.holdExpiresAt ? ` jusqu'au ${i.holdExpiresAt}` : ""} — reçue ${i.createdAt}`);
  return { text: L.join("\n"), data: { requests: items } };
}

// ── server ───────────────────────────────────────────────────────────────────
export async function buildMcpServer(ctx: McpCtx): Promise<McpServer> {
  const cfg = await publishedConfig();
  const server = new McpServer(
    { name: "arctic-cargo", version: "1.0.0" },
    { instructions: `${INSTRUCTIONS_BASE}\nAvis de non-responsabilité des prix : ${cfg.config.disclaimer.fr}` },
  );
  const tool = <S extends z.ZodRawShape>(
    name: string, title: string, description: string, perm: string, shape: S, fn: (a: z.infer<z.ZodObject<S>>) => Promise<Out>, readOnly = true,
  ) => server.registerTool(name, {
    title, description, inputSchema: shape,
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
  }, (async (args: unknown) => {
    const a = args as z.infer<z.ZodObject<S>>;
    if (!ctx.permissions.includes(perm)) {
      await auditCall(ctx, name, a, `denied:${perm}`);
      return { isError: true, content: [{ type: "text" as const, text: `Permission refusée : cet outil exige la permission « ${perm} », que votre compte n'a pas. Demandez à un administrateur de l'ajouter à votre rôle.` }] };
    }
    try {
      const out = await fn(a);
      await auditCall(ctx, name, a, "ok");
      return { content: [{ type: "text" as const, text: out.text }], structuredContent: out.data };
    } catch (e) {
      const msg = e instanceof ToolError ? e.message : "Erreur interne lors de l'exécution de l'outil.";
      if (!(e instanceof ToolError)) console.error(`[mcp] ${name}:`, e);
      await auditCall(ctx, name, a, `error:${msg.slice(0, 80)}`);
      return { isError: true, content: [{ type: "text" as const, text: msg }] };
    }
  }) as never);

  const modele = z.string().max(100).optional().describe("Nom (ou partie du nom) du modèle de remorque, ex. « 8x20 ». Tous les modèles si omis.");
  tool("verifier_disponibilite", "Vérifier la disponibilité",
    "Dit quelles remorques sont libres pour toute la période (numéros d'unité inclus), lesquelles ne sont libres qu'en partie (avec les conflits) et les retenues en attente de demandes en ligne. Fenêtre : début à 10 h jusqu'à la fin à 10 h, délai de nettoyage inclus.",
    "calendar.view", {
      debut: day.describe("Premier jour de location, AAAA-MM-JJ"), fin: day.describe("Dernier jour (retour à 10 h), AAAA-MM-JJ"), modele,
      depot: depotEnum.optional().describe("Dépôt : « saint-jerome » ou « lanoraie ». Les deux si omis."),
    }, availability);
  tool("prochaine_disponibilite", "Prochaine disponibilité",
    "Trouve la première date de début (dans les 120 prochains jours) à laquelle une remorque est libre pour le nombre de jours demandé, par modèle.",
    "calendar.view", {
      modele, nombre_jours: z.number().int().min(1).max(120).describe("Durée de location voulue, en jours"),
      a_partir_du: day.optional().describe("Date de début de la recherche, AAAA-MM-JJ (aujourd'hui si omis)"),
    }, nextAvailability);
  tool("etat_flotte", "État de la flotte", "Nombre de remorques par statut, par modèle et par dépôt, et liste de celles en entretien ou hors service.", "trailers.view", {}, () => fleet());
  tool("locations", "Locations", "Locations qui chevauchent la période : client, remorque, dates, statut et état du paiement.", "rentals.view", {
    debut: day.describe("Premier jour, AAAA-MM-JJ"), fin: day.describe("Dernier jour inclus, AAAA-MM-JJ"),
    statut: z.enum(["tentative", "confirmed", "delivered", "picked_up", "closed", "cancelled"]).optional().describe("Filtre : tentative (provisoire), confirmed, delivered, picked_up, closed, cancelled"),
  }, rentalsTool);
  tool("agenda_livraisons", "Agenda des livraisons", "Livraisons et récupérations de la période : heure, adresse, personne assignée, téléphone du client.", "agenda.view", {
    debut: day.describe("Premier jour, AAAA-MM-JJ"), fin: day.describe("Dernier jour inclus, AAAA-MM-JJ (62 jours maximum)"),
  }, agendaTool);
  tool("calculer_soumission", "Calculer une soumission",
    "Calcule le prix indicatif complet (location, livraison, assurance, taxes, dépôt) avec le moteur de soumissions officiel, ou indique pourquoi un rappel est nécessaire. Enregistre la soumission (source « mcp »). Exige la permission de consulter les prix.",
    "pricing.view", {
      debut: day.describe("Premier jour, AAAA-MM-JJ"), fin: day.describe("Dernier jour (retour à 10 h), AAAA-MM-JJ"),
      modele: z.string().min(1).max(100).describe("Modèle de remorque, ex. « 8x20 »"),
      code_postal: z.string().max(20).optional().describe("Code postal de livraison, ex. J7Z 1A1"),
      adresse: z.string().max(500).optional().describe("Adresse de livraison (peut remplacer le code postal si elle en contient un)"),
      preuve_assurance: z.boolean().optional().describe("Le client fournit sa preuve d'assurance (assurance non facturée)"),
      options: z.array(z.object({ id: z.string().max(64), quantite: z.number().int().min(1).max(100) })).max(50).optional()
        .describe("Options payantes (id du catalogue, ex. extra-cable = rallonge supplémentaire de 20 pi; l'escalier et une rallonge sont déjà inclus) avec quantité; non soumises à l'assurance"),
    }, (a) => quoteTool(ctx, a), false);
  tool("demandes_reservation", "Demandes de réservation", "Demandes de réservation et de rappel reçues du site public, avec l'expiration de la retenue.", "booking_requests.view", {
    statut: z.enum(["new", "accepted", "declined", "cancelled", "expired"]).optional().describe("Statut (« new » = en attente, par défaut)"),
    type: z.enum(["booking", "callback"]).optional().describe("« booking » = réservation avec retenue, « callback » = à rappeler"),
  }, bookingTool);
  return server;
}

