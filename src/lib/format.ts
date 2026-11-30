import { currentLocale } from "@/i18n";

export const TZ = "America/Toronto";
const loc = () => (currentLocale() === "en" ? "en-CA" : "fr-CA");

/** Date-only strings (YYYY-MM-DD) are shown as is; instants are shown in Toronto time. */
export function formatDate(v: string | Date | null | undefined): string {
  if (!v) return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return new Intl.DateTimeFormat(loc(), { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${v}T00:00:00Z`));
  }
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(loc(), { dateStyle: "medium", timeZone: TZ }).format(d);
}

export function formatDateTime(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(loc(), { dateStyle: "medium", timeStyle: "short", timeZone: TZ }).format(d);
}

export function formatTime(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(loc(), { timeStyle: "short", timeZone: TZ }).format(d);
}

export function formatNumber(n: number | null | undefined, opts?: Intl.NumberFormatOptions): string {
  if (n === null || n === undefined) return "";
  return new Intl.NumberFormat(loc(), opts).format(n);
}

export function formatMoney(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  return new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(n);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
}

/** YYYY-MM-DD of an instant in Toronto time. */
export function toDateKey(v: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(v));
}

/** Today's date (YYYY-MM-DD) in Toronto. */
export function todayKey(): string {
  return toDateKey(new Date());
}

/** Value for <input type="datetime-local"> from an ISO instant (Toronto local time). */
export function toLocalInput(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** ISO instant from a Toronto-local "YYYY-MM-DDTHH:mm" string. */
export function fromLocalInput(s: string): string {
  if (!s) return "";
  const [date, time = "00:00"] = s.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const asToronto = new Date(`${toLocalInput(new Date(guess))}:00Z`).getTime();
  return new Date(guess - (asToronto - guess)).toISOString();
}
