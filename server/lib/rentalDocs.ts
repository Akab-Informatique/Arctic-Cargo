import { asUnitKind, unitWord, withUnitWording } from "../../shared/unitKind.ts";
// Staff documents of a rental: quote PDF, contract PDF, and "send the deposit link" (email + both PDFs + Stripe link).
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, gt } from "drizzle-orm";
import PDFDocument from "pdfkit";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import { disclaimerFor } from "../../shared/pricingConfig.ts";
import { HttpError, notFound } from "./http.ts";
import { effectiveTotal, financeFor } from "./finance.ts";
import { dateText, label, moneyText, renderQuotePdf, type QuotePdfData } from "./quotes.ts";
import { publishedConfig } from "./pricingVersions.ts";
import { createPaymentLink, linkAmount, loadStripeConfig, paymentLinkEmail } from "./stripe.ts";
import { activeProvider } from "./mailProviders.ts";
import { deliverEmail } from "./mailer.ts";
import { publicEmailAllowed } from "./limits.ts";
import type { PriceBreakdown } from "./pricing.ts";
import { companyAddress, loadCompany, taxLines, type CompanyInfo } from "./company.ts";

// ── Context ──────────────────────────────────────────────────────────────────
export async function rentalDocContext(rentalId: string) {
  const [rental] = await db().select().from(schema.rentals).where(eq(schema.rentals.id, rentalId));
  if (!rental) throw notFound();
  const [customer] = await db().select().from(schema.customers).where(eq(schema.customers.id, rental.customerId));
  const [trailer] = await db().select({ unit: schema.trailers.unitNumber, modelId: schema.trailers.modelId }).from(schema.trailers).where(eq(schema.trailers.id, rental.trailerId));
  const [model] = trailer?.modelId ? await db().select({ name: schema.trailerModels.name, kind: schema.trailerModels.kind }).from(schema.trailerModels).where(eq(schema.trailerModels.id, trailer.modelId)) : [];
  const [request] = await db().select({ language: schema.bookingRequests.language }).from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, rentalId)).limit(1);
  const fin = (await financeFor([rental])).get(rentalId)!;
  const lang: "fr" | "en" = request?.language === "en" ? "en" : "fr";
  const pricing = (rental.pricing as unknown as PriceBreakdown | null) ?? null;
  return { rental, customer, unit: trailer?.unit ?? "", modelName: model?.name ?? null, kind: asUnitKind(model?.kind), lang, fin, pricing, total: effectiveTotal(rental) };
}
type Ctx = Awaited<ReturnType<typeof rentalDocContext>>;

export const quoteNumber = (id: string) => `LOC-${id.slice(0, 8).toUpperCase()}`;

/** Breakdown printed on the documents: the stored pricing (overrides already applied), with a manual total override reflected in total/deposit/balance. */
function breakdownOf(c: Ctx): PriceBreakdown {
  const b = c.pricing ?? ({ days: 0, lines: [], rentalBase: 0, optionsTotal: 0, insuranceWaived: false, subtotal: 0, tps: 0, tvq: 0, total: 0, deposit: 0, balance: 0, balanceDueAt: c.fin.balanceDueAt, seasonPct: 0 } as unknown as PriceBreakdown);
  return { ...b, total: c.total, deposit: c.fin.depositAmount, balance: Math.round((c.total - c.fin.depositAmount) * 100) / 100 };
}

// ── Quote PDF ────────────────────────────────────────────────────────────────
export async function rentalQuotePdf(rentalId: string): Promise<{ pdf: Buffer; filename: string }> {
  const c = await rentalDocContext(rentalId);
  const company = await loadCompany();
  const cfg = (await publishedConfig()).config;
  const b = breakdownOf(c);
  const data: QuotePdfData = {
    number: quoteNumber(rentalId), lang: c.lang, createdAt: new Date(), validUntil: null, modelName: [c.modelName, c.unit].filter(Boolean).join(" - ") || null,
    startAt: c.rental.startAt, endAt: c.rental.endAt, address: c.rental.deliveryAddress || null,
    client: c.customer ? { name: c.customer.company, contact: c.customer.contactName, email: c.customer.email, phone: c.customer.phone } : null,
    company, b, disclaimer: disclaimerFor(cfg, c.lang), balanceDueAt: new Date(c.fin.balanceDueAt), depositPct: b.rules?.depositPct ?? cfg.rates.depositPct,
  };
  return { pdf: await renderQuotePdf(data), filename: `${data.number}.pdf` };
}

// ── Contract PDF ─────────────────────────────────────────────────────────────
export type ContractBlock = { kind: "h1" | "h2" | "p" | "li" | "quote" | "rule"; text: string };

const contractPath = (lang: string) => path.join(config.root, "docs", "contrat", `contrat-location-${lang === "en" ? "en" : "fr"}.md`);

/** Parses the client's contract markdown. Text is kept verbatim; only the leading transcription/translation note and photo/logo placeholders are dropped. */
export function contractBlocks(lang: string, src?: string): ContractBlock[] {
  const lines = (src ?? fs.readFileSync(contractPath(lang), "utf8")).replace(/\r\n/g, "\n").split("\n");
  const out: ContractBlock[] = [];
  let seenContent = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^\[(Logo|Photo)\s*:[^\]]*\]$/.test(line.trim())) continue;
    if (!seenContent && line.startsWith(">")) {
      seenContent = true;
      // The English text is a translation: the customer must see that the French version prevails.
      if (lang === "en") out.push({ kind: "p", text: "Translation for information. In case of discrepancy, the French version prevails." });
      continue;
    }
    seenContent = true;
    if (line.trim() === "---") out.push({ kind: "rule", text: "" });
    else if (line.startsWith("## ")) out.push({ kind: "h2", text: line.slice(3) });
    else if (line.startsWith("# ")) out.push({ kind: "h1", text: line.slice(2) });
    else if (/^- /.test(line)) out.push({ kind: "li", text: line.slice(2) });
    else if (line.startsWith(">")) out.push({ kind: "quote", text: line.replace(/^>\s?/, "") });
    else out.push({ kind: "p", text: line });
  }
  return out;
}

/** Everything the contract shows, as plain data: this is what an e-signature request freezes (and what the signing page renders). */
export type ContractSnapshot = {
  v: 1; lang: "fr" | "en"; number: string; title: string; createdAt: string;
  sections: { title: string; rows: { k: string; v: string }[]; note?: string }[];
  blocks: ContractBlock[];
  insurance: { kind: "own_proof" | "waiver"; pct: number; amount: string | null };
  customer: { company: string; contactName: string; email: string };
  total: number;
};

/** Rows of the "Locateur" block: only the filled-in fields (no blank labels). */
export function lessorRows(co: CompanyInfo, lang: string): [string, string][] {
  const en = lang === "en";
  const rows: [string, string][] = [[en ? "Lessor" : "Locateur", co.name]];
  const addr = companyAddress(co);
  if (addr) rows.push([en ? "Lessor address" : "Adresse du locateur", addr]);
  if (co.phone) rows.push([en ? "Lessor phone" : "Téléphone du locateur", co.phone]);
  if (co.email) rows.push([en ? "Lessor email" : "Courriel du locateur", co.email]);
  if (co.website) rows.push([en ? "Website" : "Site Web", co.website]);
  if (co.neq) rows.push(["NEQ", co.neq]);
  for (const l of taxLines(co, lang, "tax")) { const [k, v] = l.split(" : "); rows.push([k, v]); }
  return rows;
}

export async function contractSnapshotData(rentalId: string): Promise<ContractSnapshot> {
  const c = await rentalDocContext(rentalId);
  const co = await loadCompany();
  const { lang } = c;
  const t = (fr: string, e: string) => (lang === "en" ? e : fr);
  const b = breakdownOf(c);
  const ins = b.lines.find((l) => l.kind === "insurance");
  const pct = b.rules?.insurancePct ?? 16;
  const own = c.rental.hasInsuranceProof;
  const rows = (...r: [string, string][]) => r.map(([k, v]) => ({ k, v }));
  const sections: ContractSnapshot["sections"] = [
    { title: t("Parties", "Parties"), rows: rows(
      ...lessorRows(co, lang), [t("Locataire", "Lessee"), c.customer?.company ?? ""], [t("Contact", "Contact"), c.customer?.contactName ?? ""],
      [t("Téléphone", "Phone"), c.customer?.phone ?? ""], [t("Courriel", "Email"), c.customer?.email ?? ""], [t("Adresse du locataire", "Lessee address"), c.customer?.address ?? ""],
    ) },
    { title: t(`${unitWord(c.kind, "fr", { capital: true })} et période`, `${unitWord(c.kind, "en", { capital: true })} and period`), rows: [
      ...rows([t(unitWord(c.kind, "fr", { capital: true }), unitWord(c.kind, "en", { capital: true })), [c.modelName, c.unit].filter(Boolean).join(" - ")], [t("Début", "Start"), dateText(c.rental.startAt, lang)], [t("Fin", "End"), dateText(c.rental.endAt, lang)], [t("Adresse de livraison", "Delivery address"), c.rental.deliveryAddress]),
      ...(c.rental.pickupAddress ? rows([t("Adresse de récupération", "Pickup address"), c.rental.pickupAddress]) : []),
    ] },
    { title: t("Prix", "Price"), rows: [
      ...b.lines.map((l) => ({ k: label(l, lang) + (l.note ? ` (${l.note})` : ""), v: moneyText(l.amount, lang) })),
      ...rows(["Total", moneyText(b.total, lang)], [t("Dépôt (non remboursable)", "Deposit (non-refundable)"), moneyText(b.deposit, lang)],
        [t("Solde, payable avant le", "Balance, due before"), `${moneyText(b.balance, lang)} - ${dateText(new Date(c.fin.balanceDueAt), lang)}`]),
    ] },
    { title: t("Exonération et assurance", "Waiver and insurance"), rows: [], note: own
      ? t("Le locataire a fourni sa propre preuve d'assurance.", "The lessee has provided their own proof of insurance.")
      : t(`Exonération en cas de pertes ou de dommages de ${pct} % : ${ins ? moneyText(ins.amount, lang) : "-"}.`, `Loss and damage waiver of ${pct}%: ${ins ? moneyText(ins.amount, lang) : "-"}.`) },
  ];
  return {
    v: 1, lang, number: quoteNumber(rentalId), title: t("Contrat de location", "Rental agreement"), createdAt: new Date().toISOString(), sections, blocks: contractBlocks(lang).map((b) => ({ ...b, text: withUnitWording(b.text, c.kind, lang) })),
    insurance: { kind: own ? "own_proof" : "waiver", pct, amount: own || !ins ? null : moneyText(ins.amount, lang) },
    customer: { company: c.customer?.company ?? "", contactName: c.customer?.contactName ?? "", email: c.customer?.email ?? "" }, total: b.total,
  };
}

export async function rentalContractPdf(rentalId: string): Promise<{ pdf: Buffer; filename: string }> {
  const snap = await contractSnapshotData(rentalId);
  return renderContractPdf(snap, (await loadCompany()).name);
}

export async function renderContractPdf(snap: ContractSnapshot, companyName = "Arctic Cargo"): Promise<{ pdf: Buffer; filename: string }> {
  const { lang } = snap;
  const t = (fr: string, e: string) => (lang === "en" ? e : fr);
  const blocks = snap.blocks;
  const pdf = await new Promise<Buffer>((resolve, reject) => {
    const M = 54, W = 504, BOTTOM = 62;
    const doc = new PDFDocument({ size: "LETTER", margins: { top: M, left: M, right: M, bottom: BOTTOM }, bufferPages: true, info: { Title: `${snap.title} ${snap.number}`, Author: companyName } });
    const chunks: Buffer[] = [];
    doc.on("data", (x: Buffer) => chunks.push(x));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const limit = () => doc.page.height - BOTTOM;
    /** Starts a new page unless `h` points still fit on this one (keeps headings with their next paragraph, signature blocks together). */
    const ensure = (h: number) => { if (doc.y + h > limit()) doc.addPage(); };

    // Rental details first
    const kv = (k: string, v: string) => {
      ensure(18);
      const y = doc.y;
      doc.font("Helvetica-Bold").fontSize(10).fillColor("#333").text(k, M, y, { width: 170 });
      const yAfterKey = doc.y;
      doc.font("Helvetica").text(v || "-", M + 175, y, { width: W - 175 });
      doc.y = Math.max(doc.y, yAfterKey);
      doc.moveDown(0.3);
    };
    const section = (s: string) => { ensure(60); doc.moveDown(0.5).font("Helvetica-Bold").fontSize(12).fillColor("#0D1C2C").text(s, M).moveDown(0.25); };
    doc.fillColor("#0D1C2C").font("Helvetica-Bold").fontSize(22).text(companyName);
    doc.font("Helvetica").fontSize(16).text(t("Détails de la location", "Rental details"));
    doc.fontSize(10).fillColor("#555").text(`${t("Contrat", "Agreement")} ${snap.number}`);
    for (const sec of snap.sections) {
      section(sec.title);
      for (const r of sec.rows) kv(r.k, r.v);
      if (sec.note) doc.font("Helvetica").fontSize(10).fillColor("#333").text(sec.note, M, doc.y, { width: W });
    }

    // Contract text, verbatim, flowing continuously from the details
    const hr = () => { ensure(16); const y = doc.y + 4; doc.moveTo(M, y).lineTo(M + W, y).strokeColor("#BBB").lineWidth(0.5).stroke(); doc.y = y + 8; };
    doc.moveDown(1.2);
    for (const k of blocks) {
      if (k.kind === "rule") { hr(); continue; }
      if (k.kind === "h1") { ensure(70); doc.moveDown(0.3).font("Helvetica-Bold").fontSize(13).fillColor("#0D1C2C").text(k.text, M, doc.y, { width: W }).moveDown(0.35); }
      else if (k.kind === "h2") { ensure(60); doc.moveDown(0.45).font("Helvetica-Bold").fontSize(10.5).fillColor("#0D1C2C").text(k.text, M, doc.y, { width: W }).moveDown(0.2); }
      else if (k.kind === "li") doc.font("Helvetica").fontSize(10).fillColor("#222").text(`-  ${k.text}`, M + 12, doc.y, { width: W - 12 }).moveDown(0.2);
      else if (k.kind === "quote") doc.font("Helvetica-Oblique").fontSize(10).fillColor("#222").text(k.text, M + 12, doc.y, { width: W - 12 }).moveDown(0.3);
      else doc.font("Helvetica").fontSize(10).fillColor("#222").text(k.text, M, doc.y, { width: W, align: "justify" }).moveDown(0.3);
    }

    // Signature blocks, kept together on one page (filled in electronically through the signing page; the signed copy adds a signature page)
    ensure(185);
    doc.moveDown(1).font("Helvetica-Bold").fontSize(11).fillColor("#0D1C2C").text("Signatures", M, doc.y, { width: W });
    doc.moveDown(0.8);
    const sig = (who: string, x: number, y: number) => {
      doc.font("Helvetica-Bold").fontSize(10).fillColor("#333").text(who, x, y, { width: 240, lineBreak: false });
      [t("Nom", "Name"), "Signature", "Date"].forEach((l, i) => {
        const ly = y + 24 + i * 32;
        doc.moveTo(x, ly + 14).lineTo(x + 230, ly + 14).strokeColor("#333").lineWidth(0.6).stroke();
        doc.font("Helvetica").fontSize(8).fillColor("#555").text(l, x, ly + 16, { width: 230, lineBreak: false });
      });
    };
    const sy = doc.y;
    sig(t("Le Locataire", "The Lessee"), M, sy);
    sig(t(`Le Locateur (${companyName})`, `The Lessor (${companyName})`), M + 270, sy);

    // Page numbers: drawn with the bottom margin lifted, otherwise writing in the footer area makes PDFKit append blank pages
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      doc.page.margins.bottom = 0;
      doc.font("Helvetica").fontSize(8).fillColor("#777").text(`Page ${i + 1} ${t("de", "of")} ${range.count}`, M, doc.page.height - 38, { width: W, align: "center", lineBreak: false });
      doc.page.margins.bottom = BOTTOM;
    }
    doc.end();
  });
  return { pdf, filename: `${t("Contrat", "Contract")}-${snap.number}.pdf` };
}

// ── Deposit link: status + send ──────────────────────────────────────────────
export type SendBlock = "zero_total" | "stripe_not_configured" | "mail_not_configured" | "no_email" | "nothing_due" | "cancelled" | "amount_too_small";

export async function depositSendStatus(rentalId: string) {
  const c = await rentalDocContext(rentalId);
  const stripeCfg = await loadStripeConfig();
  const provider = await activeProvider().catch(() => "log" as const);
  const email = (c.customer?.email ?? "").trim();
  let reason: SendBlock | null = null;
  let amount = c.fin.depositDue;
  if (c.total <= 0) reason = "zero_total";
  else if (c.rental.status === "cancelled") reason = "cancelled";
  else if (!stripeCfg?.enabled) reason = "stripe_not_configured";
  else if (provider === "log") reason = "mail_not_configured";
  else if (!email) reason = "no_email";
  else {
    try { amount = linkAmount("deposit", c.fin); } catch (e) { reason = e instanceof HttpError && e.code === "amount_too_small" ? "amount_too_small" : "nothing_due"; }
  }
  return { canSend: reason === null, reason, email, amount, language: c.lang, total: c.total, sentAt: c.rental.depositLinkSentAt, sentTo: c.rental.depositLinkSentTo };
}

/** Reuses an open deposit link of the right amount that stays valid for at least 2 more hours; else creates one (the Stripe layer sends no email). */
async function depositLink(rentalId: string, amount: number, userId: string) {
  const S = schema.stripeCheckoutSessions;
  const [open] = await db().select().from(S)
    .where(and(eq(S.rentalId, rentalId), eq(S.kind, "deposit"), eq(S.status, "open"), gt(S.expiresAt, new Date(Date.now() + 2 * 3600_000))))
    .orderBy(desc(S.createdAt)).limit(1);
  if (open && Number(open.amount) === amount) return { session: open, reused: true };
  const { session } = await createPaymentLink({ rentalId, kind: "deposit", source: "staff", userId, sendMail: false });
  return { session, reused: false };
}

const BLOCK_MESSAGE: Record<SendBlock, string> = {
  zero_total: "Le total est de 0 $ : saisissez les prix avant d'envoyer",
  stripe_not_configured: "Stripe n'est pas activé (Intégrations)",
  mail_not_configured: "Aucun service de courriel n'est configuré (Mailjet)",
  no_email: "Le client n'a pas de courriel",
  nothing_due: "Aucun dépôt à percevoir",
  cancelled: "Location annulée",
  amount_too_small: "Montant minimal de 0,50 $",
};

export async function sendDepositLink(rentalId: string, userId: string) {
  const st = await depositSendStatus(rentalId);
  if (st.reason) throw new HttpError(409, BLOCK_MESSAGE[st.reason], st.reason);
  if (!(await publicEmailAllowed(st.email))) throw new HttpError(429, "Limite quotidienne de courriels atteinte pour ce destinataire", "email_cap");
  const c = await rentalDocContext(rentalId);
  const { session, reused } = await depositLink(rentalId, st.amount, userId);
  const [quote, contract] = await Promise.all([rentalQuotePdf(rentalId), rentalContractPdf(rentalId)]);
  const m = paymentLinkEmail({
    lang: c.lang, kind: "deposit", amount: st.amount, url: session.url, company: c.customer?.contactName || c.customer?.company || "",
    startAt: c.rental.startAt, endAt: c.rental.endAt, expiresAt: session.expiresAt, reminder: false,
  });
  const note = c.lang === "en" ? "Attached: your quote and the rental agreement." : "En pièces jointes : votre soumission et le contrat de location.";
  const r = await deliverEmail({
    to: [st.email], subject: m.subject, text: `${m.text}\n\n${note}`,
    html: m.html.replace(/<p>Arctic Cargo<\/p>/, `<p>${note}</p><p>Arctic Cargo</p>`), context: `rental_deposit:${rentalId}`, footer: true, lang: c.lang,
    attachments: [
      { filename: quote.filename, content: quote.pdf, contentType: "application/pdf" },
      { filename: contract.filename, content: contract.pdf, contentType: "application/pdf" },
    ],
  });
  if (r.status === "failed") throw new HttpError(409, "L'envoi du courriel a échoué", "mail_failed");
  const sentAt = new Date();
  await db().update(schema.rentals).set({ depositLinkSentAt: sentAt, depositLinkSentTo: st.email }).where(eq(schema.rentals.id, rentalId));
  return { sentAt, sentTo: st.email, amount: st.amount, url: session.url, reused, sessionId: session.id, mail: r.status };
}
