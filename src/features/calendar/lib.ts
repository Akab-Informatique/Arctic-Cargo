import { useQueryClient } from "@tanstack/react-query";
import { currentLocale } from "@/i18n";
import { fromLocalInput, toDateKey, toLocalInput } from "@/lib/format";
import type { Conflict, RentalStatus } from "@/lib/types";

const loc = () => (currentLocale() === "en" ? "en-CA" : "fr-CA");
const MS_DAY = 86400000;

/** Add n days to a YYYY-MM-DD key (pure calendar arithmetic). */
export function addDaysKey(key: string, n: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function diffDays(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / MS_DAY);
}
/** 0 = Sunday (fr-CA convention). */
export function weekdayOf(key: string): number {
  return new Date(`${key}T00:00:00Z`).getUTCDay();
}
export function startOfWeekKey(key: string): string {
  return addDaysKey(key, -weekdayOf(key));
}
export function startOfMonthKey(key: string): string {
  return `${key.slice(0, 7)}-01`;
}
export function daysInMonth(key: string): number {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function addMonthsKey(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

/** ISO instant of the start of a Toronto day. */
export function dayStartIso(key: string): string {
  return fromLocalInput(`${key}T00:00`);
}
export function atTimeIso(key: string, hhmm: string): string {
  return fromLocalInput(`${key}T${hhmm}`);
}

/** Fractional day index of an instant relative to rangeStartKey, in Toronto local time (DST safe). */
export function dayPos(iso: string | Date, rangeStartKey: string): number {
  const local = toLocalInput(iso);
  const key = local.slice(0, 10);
  const [hh, mm] = local.slice(11).split(":").map(Number);
  return diffDays(rangeStartKey, key) + (hh * 60 + mm) / 1440;
}

export function fmtKey(key: string, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(loc(), { ...opts, timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));
}
export function fmtDayHeading(key: string): string {
  return fmtKey(key, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function nowKey(): string {
  return toDateKey(new Date());
}

export function mapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

export const NEXT_STATUSES: Record<RentalStatus, RentalStatus[]> = {
  tentative: ["confirmed", "cancelled"],
  confirmed: ["delivered", "cancelled"],
  delivered: ["picked_up"],
  picked_up: ["closed"],
  closed: [],
  cancelled: [],
};

export const STATUS_CLASS: Record<RentalStatus, string> = {
  tentative: "bg-primary/15 text-brand-deep border-primary/60",
  confirmed: "bg-[#2a78b0] text-white border-[#1b5f8f]",
  delivered: "bg-[#0D1C2C] text-white border-[#0D1C2C]",
  picked_up: "bg-[#475766] text-white border-[#475766]",
  closed: "bg-[#c9d3dc] text-[#333] border-[#b0bdc9]",
  cancelled: "bg-destructive/10 text-[#9b2c2c] border-destructive/50",
};

/** Client-side conflict detection: same rules as the server (buffer around existing rentals when the new period is a rental). */
export function localConflicts(
  periods: { id: string; kind: string; startAt: string; endAt: string; title: string | null; rentalId: string | null }[],
  start: string, end: string, bufferHours: number, excludeRentalId?: string,
): Conflict[] {
  const s = new Date(start).getTime(), e = new Date(end).getTime();
  const buf = bufferHours * 3600_000;
  return periods
    .filter((p) => !excludeRentalId || p.rentalId !== excludeRentalId)
    .filter((p) => {
      const b = p.kind === "rental" ? buf : 0;
      return new Date(p.startAt).getTime() - b < e && new Date(p.endAt).getTime() + b > s;
    })
    .map((p) => ({ id: p.id, kind: p.kind as Conflict["kind"], startAt: p.startAt, endAt: p.endAt, title: p.title, rentalId: p.rentalId }));
}

export function useInvalidateSchedule() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["periods", "rentals", "agenda", "availability", "trailers", "dashboard", "cal-rental"]) void qc.invalidateQueries({ queryKey: [k] });
  };
}
