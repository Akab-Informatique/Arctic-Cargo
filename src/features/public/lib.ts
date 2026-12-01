import { useEffect, useState } from "react";
import { todayKey } from "@/lib/format";

export const PHONE_DISPLAY = "514 416-4500";
export const PHONE_HREF = "tel:+15144164500";
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function validKey(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

export function isPastKey(k: string): boolean {
  return k < todayKey();
}

export function lastDayOfMonthKey(monthStart: string): string {
  const [y, m] = monthStart.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => (typeof window !== "undefined" ? window.matchMedia(q).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

export function money(n: number, lang: string): string {
  return new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(n);
}

export function fileProblem(f: File): "type" | "size" | null {
  const okType = /^(application\/pdf|image\/jpeg|image\/png)$/.test(f.type) || /\.(pdf|jpe?g|png)$/i.test(f.name);
  if (!okType) return "type";
  if (f.size > MAX_FILE_BYTES) return "size";
  return null;
}
