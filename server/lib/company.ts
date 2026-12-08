// Company info ("Coordonnées de l'entreprise"): the lessor identity printed on quotes, contracts and email footers.
// Stored as plain app settings (key/value), editable in Paramètres.
import { inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";

export const COMPANY_KEYS = [
  "company_name", "company_street", "company_city", "company_province", "company_postal", "company_phone", "company_email",
  "company_neq", "company_gst", "company_qst", "company_website",
] as const;
export type CompanyKey = (typeof COMPANY_KEYS)[number];

export const COMPANY_DEFAULTS: Record<CompanyKey, string> = {
  company_name: "Arctic Cargo", company_street: "", company_city: "", company_province: "", company_postal: "", company_phone: "514-416-4500",
  company_email: "", company_neq: "", company_gst: "", company_qst: "", company_website: "",
};

export type CompanyInfo = {
  name: string; street: string; city: string; province: string; postalCode: string; phone: string; email: string;
  neq: string; gst: string; qst: string; website: string;
};

export const DEFAULT_COMPANY: CompanyInfo = {
  name: "Arctic Cargo", street: "", city: "", province: "", postalCode: "", phone: "514-416-4500", email: "", neq: "", gst: "", qst: "", website: "",
};

/** Builds the company info from raw settings; a missing key falls back to its default, a blank name/phone stays blank-safe (name falls back). */
export function companyFromSettings(s: Record<string, string | undefined>): CompanyInfo {
  const v = (k: CompanyKey) => (s[k] ?? COMPANY_DEFAULTS[k]).trim();
  return {
    name: v("company_name") || COMPANY_DEFAULTS.company_name, street: v("company_street"), city: v("company_city"), province: v("company_province"),
    postalCode: v("company_postal"), phone: v("company_phone"), email: v("company_email"), neq: v("company_neq"), gst: v("company_gst"),
    qst: v("company_qst"), website: v("company_website"),
  };
}

export async function loadCompany(): Promise<CompanyInfo> {
  try {
    const rows = await db().select().from(schema.settings).where(inArray(schema.settings.key, [...COMPANY_KEYS]));
    return companyFromSettings(Object.fromEntries(rows.map((r) => [r.key, r.value])));
  } catch {
    return DEFAULT_COMPANY;
  }
}

/** "Street, City, Province Postal" with empty parts omitted. */
export function companyAddress(c: CompanyInfo): string {
  const tail = [c.province, c.postalCode].filter(Boolean).join(" ");
  return [c.street, c.city, tail].filter(Boolean).join(", ");
}

/** One-line lessor identity for the contract "Locateur" row: "Name - address - phone - email". */
export function lessorLine(c: CompanyInfo): string {
  return [c.name, companyAddress(c), c.phone, c.email].filter(Boolean).join(" - ");
}

/** Registration lines (NEQ, GST/QST numbers), localized, empty ones omitted. */
export function taxLines(c: CompanyInfo, lang: string, only: "all" | "tax" = "all"): string[] {
  const en = lang === "en";
  return [
    ...(only === "all" && c.neq ? [`NEQ : ${c.neq}`] : []),
    ...(c.gst ? [`${en ? "GST" : "TPS"} : ${c.gst}`] : []),
    ...(c.qst ? [`${en ? "QST" : "TVQ"} : ${c.qst}`] : []),
  ];
}

/** Lines printed under the name in headers/footers: address, phone, email, website, then registrations. */
export function companyDetailLines(c: CompanyInfo, lang: string): string[] {
  return [companyAddress(c), [c.phone, c.email].filter(Boolean).join("  |  "), c.website, ...taxLines(c, lang)].filter(Boolean);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function footerText(c: CompanyInfo, lang: string): string {
  return ["--", c.name, ...companyDetailLines(c, lang)].join("\n");
}
export function footerHtml(c: CompanyInfo, lang: string): string {
  return `<div style="font-family:Arial,sans-serif;font-size:12px;color:#555;border-top:1px solid #C0DFF3;margin-top:16px;padding-top:10px"><b>${esc(c.name)}</b>${companyDetailLines(c, lang).map((l) => `<br>${esc(l)}`).join("")}</div>`;
}
