// Bank-transfer payment: instructions (shown and emailed), amounts and the optional "no card markup" price.
// The bank details are a company setting (Paramètres > Coordonnées de l'entreprise): nothing is hard-coded.
import { readAllSettings } from "./finance.ts";
import { computeQuote, type QuoteRequest } from "./quotes.ts";
import { deliverEmail } from "./mailer.ts";
import { loadCompany } from "./company.ts";
import type { PriceBreakdown } from "./pricing.ts";

export const BANK_DETAILS_KEY = "company_bank_details";
export const REMOVE_FEE_KEY = "transfer_remove_card_fee";

export type TransferSettings = { bankDetails: string; removeCardFee: boolean };
export const transferSettingsFrom = (s: Record<string, string | undefined>): TransferSettings => ({
  bankDetails: (s[BANK_DETAILS_KEY] ?? "").trim(), removeCardFee: s[REMOVE_FEE_KEY] === "true", // off by default
});
export async function loadTransferSettings(): Promise<TransferSettings> {
  return transferSettingsFrom(await readAllSettings());
}

export type TransferInfo = { deposit: number; total: number; balance: number; dueAt: string | null; balanceDueAt: string | null; feeRemoved: boolean };

/** Amounts of a transfer: the card price, or (setting on) the same booking priced again without the card markup. */
export async function transferAmounts(req: QuoteRequest, priced: PriceBreakdown, settings: TransferSettings, dueAt: Date | null): Promise<TransferInfo> {
  let b = priced;
  if (settings.removeCardFee) {
    const r = await computeQuote({ ...req, noCardFee: true });
    if (r.outcome === "priced") b = r.breakdown;
  }
  return { deposit: b.deposit, total: b.total, balance: b.balance, dueAt: dueAt?.toISOString() ?? null, balanceDueAt: b.balanceDueAt, feeRemoved: settings.removeCardFee };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number, lang: string) => new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }).format(n);
const when = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: "America/Toronto" }).format(new Date(iso));

export function transferEmail(p: { lang: string; name: string; ref: string; info: TransferInfo; bankDetails: string; phone: string }) {
  const en = p.lang === "en";
  const missing = !p.bankDetails;
  const lines = en
    ? [`Hello ${p.name},`, "", "You chose to pay your deposit by bank transfer. Your booking stays on hold, it is not confirmed until the signed contract and the deposit are received.", "",
      `Amount of the deposit: ${money(p.info.deposit, "en")} (taxes included; total of the rental ${money(p.info.total, "en")})`,
      p.info.dueAt ? `Please send it before: ${when(p.info.dueAt, "en")}` : "", p.info.balanceDueAt ? `The balance (${money(p.info.balance, "en")}) is due 48 hours before the start: ${when(p.info.balanceDueAt, "en")}` : "", "",
      missing ? `Our bank details are coming: we will contact you shortly with them. Questions: ${p.phone}.` : "Bank details:", ...(missing ? [] : p.bankDetails.split(/\r?\n/)), "",
      `Please put the reference ${p.ref} in the transfer message.`, "", "Arctic Cargo"]
    : [`Bonjour ${p.name},`, "", "Vous avez choisi de payer votre dépôt par virement bancaire. Votre réservation reste retenue, elle n'est pas confirmée tant que le contrat signé et le dépôt ne sont pas reçus.", "",
      `Montant du dépôt : ${money(p.info.deposit, "fr")} (taxes incluses; total de la location ${money(p.info.total, "fr")})`,
      p.info.dueAt ? `À envoyer avant : ${when(p.info.dueAt, "fr")}` : "", p.info.balanceDueAt ? `Le solde (${money(p.info.balance, "fr")}) est exigible 48 heures avant le début : ${when(p.info.balanceDueAt, "fr")}` : "", "",
      missing ? `Nos coordonnées bancaires sont à venir : nous vous contacterons sous peu pour vous les transmettre. Questions : ${p.phone}.` : "Coordonnées bancaires :", ...(missing ? [] : p.bankDetails.split(/\r?\n/)), "",
      `Veuillez indiquer la référence ${p.ref} dans le message du virement.`, "", "Arctic Cargo"];
  const text = lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#0f2a43">${lines.map((l) => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")).join("")}</div>`;
  return { subject: en ? `Bank transfer instructions — Arctic Cargo (${p.ref})` : `Instructions de virement — Arctic Cargo (${p.ref})`, text, html };
}

export async function sendTransferInstructions(r: { id: string; email: string; contactName: string; language: string }, info: TransferInfo, bankDetails: string) {
  const co = await loadCompany();
  const ref = r.id.slice(0, 8).toUpperCase();
  const m = transferEmail({ lang: r.language, name: r.contactName, ref, info, bankDetails, phone: co.phone });
  return deliverEmail({ to: [r.email], ...m, context: `transfer_instructions:${r.id}`, footer: true, lang: r.language });
}
