// The single quote engine: version + geo + delivery + rental price -> breakdown, persisted as a numbered quote.
import { DEFAULT_COMPANY, companyDetailLines, loadCompany, type CompanyInfo } from "./company.ts";
import crypto from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import PDFDocument from "pdfkit";
import { db, schema } from "../db/index.ts";
import { disclaimerFor, optionsOf, type DeliveryOutcome, type GeoResult, type PricingConfig, type SelectedOption } from "../../shared/pricingConfig.ts";
import { haversineKm, computeDelivery, nearestDepot } from "./delivery.ts";
import { geocode, roadDistanceKm } from "./geo.ts";
import { bad } from "./http.ts";
import { computePrice, seasonPctForRange, type PriceBreakdown, type PriceLine, type PricingRules, type ResolvedOption } from "./pricing.ts";
import { configFor, publishedConfig } from "./pricingVersions.ts";
import { torontoDateKey } from "./scheduling.ts";
import { deliverEmail } from "./mailer.ts";
import type { Q } from "./scheduling.ts";

export type QuoteRow = typeof schema.quotes.$inferSelect;

/** Rates (+ model overrides) of a config as engine rules. */
export function rulesForConfig(cfg: PricingConfig, modelId?: string | null): PricingRules {
  const r = cfg.rates;
  const o = (modelId && cfg.modelOverrides[modelId]) || {};
  return {
    weeklyMin: o.weeklyMin ?? r.weeklyMin, extraDay: o.extraDay ?? r.extraDay, month: o.month ?? r.month, extraMonth: o.extraMonth ?? r.extraMonth,
    cleaning: o.cleaning ?? r.cleaning, insurancePct: r.insurancePct, depositPct: r.depositPct, taxesEnabled: r.taxesEnabled,
    tpsPct: r.tpsPct, tvqPct: r.tvqPct, balanceHoursBeforeStart: r.balanceHoursBeforeStart, cardFeePct: r.cardFeePct ?? 3,
  };
}

export const MAX_OPTION_QUANTITY = 999;

/**
 * Validates selected options (ids + quantities) against the catalog and returns them resolved with catalog prices.
 * Unknown / inactive option, quantity above the maximum or invalid quantity -> 400. Quantity 0 is ignored; duplicates are summed.
 * `allowInactive`: ids that may stay selected even if deactivated since (existing rentals being re-priced).
 */
export function resolveOptions(cfg: PricingConfig, selected: SelectedOption[] | null | undefined, allowInactive: string[] = []): ResolvedOption[] {
  const qty = new Map<string, number>();
  for (const s of selected ?? []) {
    if (!Number.isInteger(s.quantity) || s.quantity < 0) throw bad("Quantité d'option invalide", "invalid_option");
    if (s.quantity > 0) qty.set(s.id, (qty.get(s.id) ?? 0) + s.quantity);
  }
  const out: ResolvedOption[] = [];
  for (const [id, quantity] of qty) {
    const o = optionsOf(cfg).find((x) => x.id === id);
    if (!o || (!o.active && !allowInactive.includes(id))) throw bad("Option inconnue ou non disponible", "unknown_option");
    // maxQuantity 0 = no maximum (a technical cap still protects the amounts)
    if ((o.maxQuantity > 0 && quantity > o.maxQuantity) || quantity > MAX_OPTION_QUANTITY) throw bad("Quantité d'option supérieure au maximum permis", "option_quantity");
    out.push({ id: o.id, name: o.name, unitPrice: o.price, billing: o.billing, quantity, taxable: o.taxable });
  }
  const order = (id: string) => optionsOf(cfg).find((x) => x.id === id)?.sortOrder ?? 0;
  return out.sort((a, b) => order(a.id) - order(b.id));
}

/**
 * Boxes are priced like the trailer of the same format: the model id whose pricing overrides apply.
 * (No duplicated grid: the overrides live on the trailer model in the versioned pricing configuration.)
 */
export async function pricingModelId(modelId: string | null | undefined, q: Q = db()): Promise<string | null> {
  if (!modelId) return null;
  const [m] = await q.select({ kind: schema.trailerModels.kind, l: schema.trailerModels.lengthFt, w: schema.trailerModels.widthFt }).from(schema.trailerModels).where(eq(schema.trailerModels.id, modelId));
  if (!m || m.kind !== "box" || m.l == null || m.w == null) return modelId;
  const [t] = await q.select({ id: schema.trailerModels.id }).from(schema.trailerModels)
    .where(and(eq(schema.trailerModels.kind, "trailer"), eq(schema.trailerModels.lengthFt, m.l), eq(schema.trailerModels.widthFt, m.w)))
    .orderBy(asc(schema.trailerModels.createdAt)).limit(1);
  return t?.id ?? modelId;
}

export type QuoteRequest = {
  options?: SelectedOption[] | null; allowInactiveOptions?: string[];
  modelId?: string | null; startAt: Date; endAt: Date; postalCode?: string | null; address?: string | null;
  street?: string | null; city?: string | null; province?: string | null; country?: string | null;
  hasInsuranceProof?: boolean; zoneId?: string | null; fixedDeliveryFee?: number | null;
  version?: "published" | "draft"; language?: string;
  /** Bank-transfer price without the card markup (setting transfer_remove_card_fee). */
  noCardFee?: boolean;
};
export type QuoteResult =
  | { outcome: "priced"; breakdown: PriceBreakdown; delivery: DeliveryOutcome | null; geo: GeoResult | null; versionId: string; versionStatus: "published" | "draft"; config: PricingConfig }
  | { outcome: "callback"; reason: string; delivery: DeliveryOutcome; geo: GeoResult | null; versionId: string; versionStatus: "published" | "draft"; config: PricingConfig };

/** Pure-ish computation (reads config, geocodes). Never persists. */
export async function computeQuote(req: QuoteRequest, q: Q = db()): Promise<QuoteResult> {
  const v = await configFor(req.version ?? "published", q);
  const cfg = v.config;
  const base = { versionId: v.id, versionStatus: v.status, config: cfg };
  let deliveryFee = 0;
  let delivery: DeliveryOutcome | null = null;
  let geo: GeoResult | null = null;
  if (req.postalCode) {
    geo = await geocode({ postalCode: req.postalCode, address: req.address });
    if (!geo.ok) {
      const reason = geo.reason === "bad_postal_code" ? "bad_postal_code" : "geocode_failed";
      return { outcome: "callback", reason, delivery: { outcome: "callback", reason }, geo, ...base };
    }
    const pt = { lat: geo.lat!, lng: geo.lng! };
    const near = nearestDepot(cfg.delivery.depots, pt);
    const road = cfg.delivery.mode !== "zone" && near ? await roadDistanceKm(near.depot, pt, cfg.delivery.roadFactor).catch(() => ({ km: haversineKm(near.depot, pt) * cfg.delivery.roadFactor, source: "estimate" as const })) : near ? { km: haversineKm(near.depot, pt) * cfg.delivery.roadFactor, source: "estimate" as const } : null;
    delivery = computeDelivery(cfg.delivery, pt, geo.precision, road);
    if (delivery.outcome === "callback") return { outcome: "callback", reason: delivery.reason, delivery, geo, ...base };
    deliveryFee = delivery.fee;
  } else if (req.fixedDeliveryFee != null) {
    deliveryFee = req.fixedDeliveryFee;
  } else if (req.zoneId) {
    const z = cfg.delivery.zones.find((x) => x.id === req.zoneId);
    if (z) deliveryFee = z.fee;
    else {
      const [legacy] = await q.select().from(schema.deliveryZones).where(eq(schema.deliveryZones.id, req.zoneId));
      if (!legacy) throw bad("Zone de livraison inconnue", "unknown_zone");
      deliveryFee = Number(legacy.fee);
    }
  }
  const days = Math.max(1, Math.ceil((req.endAt.getTime() - req.startAt.getTime()) / 86_400_000 - 1e-9));
  const options = resolveOptions(cfg, req.options, req.allowInactiveOptions);
  const breakdown = computePrice({
    startAt: req.startAt, endAt: req.endAt, rules: { ...rulesForConfig(cfg, await pricingModelId(req.modelId, q)), ...(req.noCardFee ? { cardFeePct: 0 } : {}) }, deliveryFee, options, hasInsuranceProof: !!req.hasInsuranceProof,
    seasonPct: seasonPctForRange(torontoDateKey(req.startAt), days, cfg.highSeason), rounding: cfg.rates.rounding,
  });
  return { outcome: "priced", breakdown, delivery, geo, ...base };
}

async function nextNumber(): Promise<string> {
  const res = (await db().execute(sql`select nextval('quote_number_seq') as n`)) as unknown as { rows: { n: string | number }[] };
  const n = Number(res.rows[0].n);
  return `S-${new Date().getFullYear()}-${String(n).padStart(6, "0")}`;
}

export type LeadContact = { firstName: string; lastName: string; phone: string; company?: string };
export type SaveOpts = { source: "public" | "internal" | "mcp"; createdBy?: string | null; language?: string; modelName?: string | null; contact?: LeadContact };

const contactCols = (c?: LeadContact) => ({ firstName: c?.firstName ?? "", lastName: c?.lastName ?? "", phone: c?.phone ?? "", company: c?.company ?? "" });

/** Lightweight lead: a "callback" quote row (no price) so staff can call the person back. */
export async function saveCallbackLead(req: QuoteRequest, r: QuoteResult | null, o: SaveOpts, reason?: string): Promise<QuoteRow> {
  const [row] = await db().insert(schema.quotes).values({
    number: await nextNumber(), accessToken: crypto.randomBytes(18).toString("base64url"), pricingVersionId: r?.versionId ?? null,
    source: o.source, outcome: "callback", language: o.language ?? "fr", createdBy: o.createdBy ?? null,
    inputs: {
      modelId: req.modelId ?? null, modelName: o.modelName ?? null, startAt: req.startAt.toISOString(), endAt: req.endAt.toISOString(),
      postalCode: req.postalCode ?? null, address: req.address ?? null, street: req.street ?? null, city: req.city ?? null, province: req.province ?? null, country: req.country ?? null, hasInsuranceProof: !!req.hasInsuranceProof, zoneId: null,
      ...(reason ? { callbackReason: reason } : r && r.outcome === "callback" ? { callbackReason: r.reason } : { callbackReason: "prices_hidden" }),
    },
    geo: (r?.geo ?? null) as unknown as Record<string, unknown> | null, delivery: (r?.delivery ?? null) as unknown as Record<string, unknown> | null,
    ...contactCols(o.contact),
  }).returning();
  return row;
}

/** Persists a priced result as a numbered quote. */
export async function saveQuote(req: QuoteRequest, r: Extract<QuoteResult, { outcome: "priced" }>, o: SaveOpts): Promise<QuoteRow> {
  const validDays = r.config.rates.quoteValidDays;
  const [row] = await db().insert(schema.quotes).values({
    number: await nextNumber(), accessToken: crypto.randomBytes(18).toString("base64url"), pricingVersionId: r.versionId,
    source: o.source, outcome: "priced", language: o.language ?? "fr", createdBy: o.createdBy ?? null,
    inputs: {
      modelId: req.modelId ?? null, modelName: o.modelName ?? null, startAt: req.startAt.toISOString(), endAt: req.endAt.toISOString(),
      postalCode: req.postalCode ?? null, address: req.address ?? null, street: req.street ?? null, city: req.city ?? null, province: req.province ?? null, country: req.country ?? null, hasInsuranceProof: !!req.hasInsuranceProof, zoneId: req.zoneId ?? null,
      options: r.breakdown.lines.filter((l) => l.kind === "option").map((l) => ({ id: l.optionId, quantity: (req.options ?? []).filter((s) => s.id === l.optionId).reduce((n, s) => n + s.quantity, 0) })),
    },
    geo: r.geo as unknown as Record<string, unknown> | null, delivery: r.delivery as unknown as Record<string, unknown> | null,
    breakdown: r.breakdown as unknown as Record<string, unknown>,
    total: r.breakdown.total.toFixed(2), deposit: r.breakdown.deposit.toFixed(2),
    validUntil: new Date(Date.now() + validDays * 86_400_000),
    ...contactCols(o.contact),
  }).returning();
  return row;
}

export async function modelName(modelId: string | null | undefined): Promise<string | null> {
  if (!modelId) return null;
  const [m] = await db().select({ n: schema.trailerModels.name }).from(schema.trailerModels).where(eq(schema.trailerModels.id, modelId));
  return m?.n ?? null;
}

export async function loadQuote(id: string, q: Q = db()): Promise<QuoteRow | null> {
  const [row] = await q.select().from(schema.quotes).where(eq(schema.quotes.id, id));
  return row ?? null;
}

/** Full quote for staff screens. */
export async function quoteJson(q: QuoteRow) {
  const { config } = q.pricingVersionId
    ? await db().select().from(schema.pricingVersions).where(eq(schema.pricingVersions.id, q.pricingVersionId)).then((r) => ({ config: r[0]?.data ?? null }))
    : { config: null };
  const cfg = config ?? (await publishedConfig()).config;
  const { accessToken: _t, emailSends: _e, ...rest } = q;
  return {
    ...rest, total: q.total == null ? null : Number(q.total), deposit: q.deposit == null ? null : Number(q.deposit),
    disclaimer: cfg.disclaimer,
  };
}

/** What a public visitor may see: no rules, version, zone name, depot, km or coordinates. */
export function publicQuote(q: QuoteRow, modelNameStr: string | null, startDate: string, endDate: string, cfg: PricingConfig) {
  const b = q.breakdown as unknown as PriceBreakdown;
  const inputs = q.inputs as { postalCode?: string | null };
  return {
    number: q.number, token: q.accessToken, validUntil: q.validUntil?.toISOString() ?? null, validDays: cfg.rates.quoteValidDays,
    days: b.days, modelName: modelNameStr, startDate, endDate, postalCode: inputs.postalCode ?? null,
    lines: b.lines.map((l) => ({ kind: l.kind, quantity: l.quantity, unitAmount: l.unitAmount, amount: l.amount, ...(l.kind === "tps" || l.kind === "tvq" || l.kind === "insurance" ? { note: l.note } : {}), ...(l.kind === "option" ? { optionId: l.optionId, name: l.name } : {}) })),
    insuranceWaived: b.insuranceWaived, subtotal: b.subtotal, tps: b.tps, tvq: b.tvq, total: b.total, deposit: b.deposit, balance: b.balance, balanceDueAt: b.balanceDueAt,
    disclaimer: disclaimerFor(cfg, q.language),
  };
}

// ── Rendering (email + PDF) ──────────────────────────────────────────────────
const LABELS: Record<string, { fr: string; en: string }> = {
  base: { fr: "Location (1 à 7 jours)", en: "Rental (1 to 7 days)" },
  extra_days: { fr: "Jours additionnels", en: "Extra days" },
  month: { fr: "Réservation", en: "Booking" },
  extra_months: { fr: "Mois additionnels", en: "Extra months" },
  season: { fr: "Ajustement haute saison / arrondi", en: "High season adjustment / rounding" },
  cleaning: { fr: "Nettoyage", en: "Cleaning" },
  insurance: { fr: "Assurance", en: "Insurance" },
  delivery: { fr: "Livraison et récupération", en: "Delivery and pickup" },
  option: { fr: "Option", en: "Option" },
  tps: { fr: "TPS", en: "GST" },
  tvq: { fr: "TVQ", en: "QST" },
};
export const label = (l: PriceLine, lang: string) => ((l.kind === "option" && l.name ? l.name[lang === "en" ? "en" : "fr"] : LABELS[l.kind]?.[lang === "en" ? "en" : "fr"]) ?? l.kind) + (l.quantity > 1 ? ` x ${l.quantity}` : "");
/** Plain-space currency (PDF base fonts have no narrow no-break space). */
export const moneyText = (n: number, lang: string) =>
  new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }).format(n).replace(/[  ]/g, " ");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const dateText = (d: Date, lang: string) => new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { dateStyle: "long", timeZone: "America/Toronto" }).format(d);

type QuoteView = { number: string; lang: string; modelName: string | null; startAt: Date; endAt: Date; postalCode: string | null; validUntil: Date | null; createdAt: Date; b: PriceBreakdown; disclaimer: string };

function view(q: QuoteRow, lang: string, cfg: PricingConfig): QuoteView {
  const i = q.inputs as { modelName?: string | null; startAt: string; endAt: string; postalCode?: string | null };
  return {
    number: q.number, lang, modelName: i.modelName ?? null, startAt: new Date(i.startAt), endAt: new Date(i.endAt), postalCode: i.postalCode ?? null,
    validUntil: q.validUntil, createdAt: q.createdAt, b: q.breakdown as unknown as PriceBreakdown, disclaimer: disclaimerFor(cfg, lang),
  };
}

export function quoteEmailHtml(v: QuoteView): string {
  const en = v.lang === "en";
  const rows = v.b.lines.map((l) => `<tr><td style="padding:5px 10px;border-bottom:1px solid #C0DFF3">${esc(label(l, v.lang))}${l.note ? ` (${esc(l.note)})` : ""}</td><td style="padding:5px 10px;border-bottom:1px solid #C0DFF3;text-align:right">${moneyText(l.amount, v.lang)}</td></tr>`).join("");
  const t = (fr: string, e: string) => (en ? e : fr);
  return `<div style="font-family:Arial,sans-serif;color:#333;max-width:620px"><h2 style="color:#0D1C2C">${t("Votre soumission", "Your quote")} ${esc(v.number)}</h2>
<p>${esc(v.modelName ?? "")}<br>${esc(dateText(v.startAt, v.lang))} &rarr; ${esc(dateText(v.endAt, v.lang))}${v.postalCode ? `<br>${t("Livraison", "Delivery")} : ${esc(v.postalCode)}` : ""}</p>
<table style="border-collapse:collapse;width:100%">${rows}
<tr><td style="padding:8px 10px"><b>Total</b></td><td style="padding:8px 10px;text-align:right"><b>${moneyText(v.b.total, v.lang)}</b></td></tr>
<tr><td style="padding:5px 10px">${t("Dépôt non remboursable", "Non-refundable deposit")}</td><td style="padding:5px 10px;text-align:right">${moneyText(v.b.deposit, v.lang)}</td></tr>
<tr><td style="padding:5px 10px">${t("Solde", "Balance")}</td><td style="padding:5px 10px;text-align:right">${moneyText(v.b.balance, v.lang)}</td></tr></table>
${v.validUntil ? `<p>${t("Valide jusqu'au", "Valid until")} ${esc(dateText(v.validUntil, v.lang))}</p>` : ""}
<p style="font-size:12px;color:#555;border-top:1px solid #C0DFF3;padding-top:10px">${esc(v.disclaimer)}</p>
<p>Arctic Cargo</p></div>`;
}

export function quoteEmailText(v: QuoteView): string {
  const en = v.lang === "en";
  const t = (fr: string, e: string) => (en ? e : fr);
  return [
    `${t("Votre soumission", "Your quote")} ${v.number}`, v.modelName ?? "", `${dateText(v.startAt, v.lang)} -> ${dateText(v.endAt, v.lang)}`, "",
    ...v.b.lines.map((l) => `${label(l, v.lang)} : ${moneyText(l.amount, v.lang)}`), "",
    `Total : ${moneyText(v.b.total, v.lang)}`, `${t("Dépôt", "Deposit")} : ${moneyText(v.b.deposit, v.lang)}`, `${t("Solde", "Balance")} : ${moneyText(v.b.balance, v.lang)}`,
    ...(v.validUntil ? ["", `${t("Valide jusqu'au", "Valid until")} ${dateText(v.validUntil, v.lang)}`] : []), "", v.disclaimer, "", "Arctic Cargo",
  ].join("\n");
}

/** Everything the quote PDF prints. Built from a saved quote (quotePdf) or from a rental (server/lib/rentalDocs.ts). */
export type QuotePdfData = {
  number: string; lang: string; createdAt: Date; validUntil: Date | null; modelName: string | null; startAt: Date; endAt: Date;
  /** Delivery address, or just a postal code for public quotes. */
  address: string | null; client?: { name: string; contact?: string; email?: string; phone?: string } | null;
  b: PriceBreakdown; disclaimer: string; balanceDueAt?: Date | null; depositPct?: number; heading?: string;
  /** Lessor identity (Coordonnées de l'entreprise); defaults to name + phone only. */
  company?: CompanyInfo;
};

/** The single quote PDF generator (pdfkit). */
export function renderQuotePdf(d: QuotePdfData): Promise<Buffer> {
  const lang = d.lang;
  const en = lang === "en";
  const t = (fr: string, e: string) => (en ? e : fr);
  const co = d.company ?? DEFAULT_COMPANY;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 50, info: { Title: `${d.heading ?? t("Soumission", "Quote")} ${d.number}`, Author: co.name } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fillColor("#0D1C2C").fontSize(22).text(co.name);
    const coLines = companyDetailLines(co, lang);
    if (coLines.length) doc.font("Helvetica").fontSize(9).fillColor("#555").text(coLines.join(String.fromCharCode(10)));
    doc.fontSize(10).fillColor("#555").text(`${d.heading ?? t("Soumission", "Quote")} ${d.number}  |  ${dateText(d.createdAt, lang)}`);
    if (d.validUntil) doc.text(`${t("Valide jusqu'au", "Valid until")} ${dateText(d.validUntil, lang)}`);
    doc.moveDown().fillColor("#333").fontSize(11);
    if (d.client) {
      doc.font("Helvetica-Bold").text(d.client.name).font("Helvetica");
      const extra = [d.client.contact, d.client.email, d.client.phone].filter(Boolean).join("  |  ");
      if (extra) doc.text(extra);
      doc.moveDown(0.5);
    }
    if (d.modelName) doc.text(d.modelName);
    doc.text(`${dateText(d.startAt, lang)} - ${dateText(d.endAt, lang)} (${d.b.days} ${t(d.b.days > 1 ? "jours" : "jour", d.b.days > 1 ? "days" : "day")})`);
    if (d.address) doc.text(`${t("Livraison", "Delivery")} : ${d.address}`);
    doc.moveDown();
    const row = (a: string, b: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(11).text(a, 50, y, { width: 360 });
      doc.text(b, 420, y, { width: 142, align: "right" });
      doc.moveDown(0.3);
    };
    for (const l of d.b.lines) row(label(l, lang) + (l.note ? ` (${l.note})` : ""), moneyText(l.amount, lang));
    doc.moveDown(0.5);
    row("Total", moneyText(d.b.total, lang), true);
    row(d.depositPct ? t(`Dépôt non remboursable (${d.depositPct} %)`, `Non-refundable deposit (${d.depositPct}%)`) : t("Dépôt non remboursable", "Non-refundable deposit"), moneyText(d.b.deposit, lang));
    row(d.balanceDueAt ? t(`Solde, payable avant le ${dateText(d.balanceDueAt, lang)}`, `Balance, due before ${dateText(d.balanceDueAt, lang)}`) : t("Solde", "Balance"), moneyText(d.b.balance, lang));
    doc.moveDown().font("Helvetica").fontSize(9).fillColor("#555").text(d.disclaimer, 50, doc.y, { width: 512 });
    doc.moveDown().text([co.name, co.phone].filter(Boolean).join(" - "));
    doc.end();
  });
}

export async function quotePdf(q: QuoteRow, lang: string, cfg: PricingConfig): Promise<Buffer> {
  const v = view(q, lang, cfg);
  return renderQuotePdf({
    company: await loadCompany(),
    number: q.number, lang, createdAt: q.createdAt, validUntil: v.validUntil, modelName: v.modelName, startAt: v.startAt, endAt: v.endAt,
    address: v.postalCode, b: v.b, disclaimer: v.disclaimer,
  });
}

/** Emails the quote (HTML + PDF attachment, disclaimer included). */
export async function emailQuote(q: QuoteRow, to: string, lang: string, cfg: PricingConfig) {
  const v = view(q, lang, cfg);
  const pdf = await quotePdf(q, lang, cfg);
  return deliverEmail({
    to: [to], subject: `${lang === "en" ? "Your Arctic Cargo quote" : "Votre soumission Arctic Cargo"} ${q.number}`,
    text: quoteEmailText(v), html: quoteEmailHtml(v), context: `quote:${q.id}`, footer: true, lang,
    attachments: [{ filename: `${q.number}.pdf`, content: pdf, contentType: "application/pdf" }],
  });
}

export const quoteView = view;
