// Structured postal addresses: validation values and the one-line composed form kept in the legacy columns.
import { z } from "zod";

export const PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"] as const;
export type Province = (typeof PROVINCES)[number];

export const provinceField = z.enum(PROVINCES).default("QC");
export const countryField = z.string().trim().min(1).max(100).default("Canada");

export type AddressParts = { street: string; city: string; postalCode: string; province: string; country: string };

/** "581 rang du Camp Notre-Dame, Saint-Liguori, QC J0K 2X0, Canada" */
export function composeAddress(a: AddressParts): string {
  const provPostal = [a.province, a.postalCode].map((s) => s.trim()).filter(Boolean).join(" ");
  return [a.street, a.city, provPostal, a.country].map((s) => s.trim()).filter(Boolean).join(", ");
}
