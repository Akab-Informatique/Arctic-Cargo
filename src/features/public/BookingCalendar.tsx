import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { todayKey } from "@/lib/format";
import { addDaysKey, addMonthsKey, daysInMonth, fmtDayHeading, fmtKey, startOfMonthKey, startOfWeekKey, weekdayOf } from "@/features/calendar/lib";
import type { DayState } from "./api";

interface Props {
  monthStart: string;
  monthCount: number;
  onMonthChange: (monthStart: string) => void;
  states: Map<string, DayState>;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  start: string | null;
  end: string | null;
  awaitingEnd: boolean;
  onPick: (day: string) => void;
}

const STATE_CLASS: Record<DayState, string> = {
  available: "border-emerald-200 bg-emerald-50 text-emerald-950 hover:border-emerald-500",
  few: "border-amber-300 bg-amber-100 text-amber-950 hover:border-amber-600",
};
const DOT_CLASS: Record<DayState, string> = { available: "bg-emerald-600", few: "bg-amber-600" };
const MAX_MONTHS_AHEAD = 18;

export default function BookingCalendar(p: Props) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<string | null>(null);
  const today = todayKey();
  const months = useMemo(() => Array.from({ length: p.monthCount }, (_, i) => addMonthsKey(p.monthStart, i)), [p.monthStart, p.monthCount]);
  const canPrev = p.monthStart > startOfMonthKey(today);
  const canNext = addMonthsKey(p.monthStart, p.monthCount) <= addMonthsKey(startOfMonthKey(today), MAX_MONTHS_AHEAD);
  const weekdays = useMemo(() => {
    const s = startOfWeekKey(today);
    return Array.from({ length: 7 }, (_, i) => {
      const k = addDaysKey(s, i);
      return { short: fmtKey(k, { weekday: "short" }), long: fmtKey(k, { weekday: "long" }) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, t]);

  const previewEnd = p.awaitingEnd && p.start && hover && hover >= p.start ? hover : p.end;

  function dayLabel(day: string, st: DayState | undefined, past: boolean): string {
    const parts = [fmtDayHeading(day)];
    if (past) parts.push(t("pub.calendar.past"));
    else if (st) parts.push(t(`pub.calendar.${st}`));
    if (p.start && day === p.start) parts.push(t("pub.calendar.start"));
    if (p.end && day === p.end && p.end !== p.start) parts.push(t("pub.calendar.end"));
    else if (p.start && p.end && day > p.start && day < p.end) parts.push(t("pub.calendar.inRange"));
    return parts.join(", ");
  }

  function renderMonth(m: string) {
    const lead = weekdayOf(m);
    const n = daysInMonth(m);
    const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${m.slice(0, 8)}${String(i + 1).padStart(2, "0")}`)];
    return (
      <div key={m} className="min-w-0 flex-1">
        <h3 className="mb-3 text-center text-base font-semibold capitalize text-navy" id={`cal-h-${m}`}>
          {fmtKey(m, { month: "long", year: "numeric" })}
        </h3>
        <div role="group" aria-labelledby={`cal-h-${m}`} className="grid grid-cols-7 gap-1">
          {weekdays.map((w) => (
            <div key={w.long} aria-hidden="true" className="pb-1 text-center text-xs font-medium uppercase text-muted-foreground">
              {w.short.replace(".", "")}
            </div>
          ))}
          {cells.map((day, i) => {
            if (!day) return <div key={`b${i}`} aria-hidden="true" />;
            const past = day < today;
            const st = p.states.get(day);
            const isStart = day === p.start;
            const isEnd = !!p.end && day === p.end;
            const inRange = !!p.start && !!previewEnd && day > p.start && day < previewEnd;
            const edge = isStart || isEnd || (p.awaitingEnd && hover === day && !!p.start && day >= p.start);
            return (
              <div key={day} className="min-w-0">
                <button
                  type="button"
                  disabled={past}
                  aria-label={dayLabel(day, st, past)}
                  aria-pressed={isStart || isEnd || inRange}
                  onClick={() => p.onPick(day)}
                  onMouseEnter={() => setHover(day)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(day)}
                  onBlur={() => setHover(null)}
                  className={cn(
                    "relative flex h-12 w-full min-w-0 flex-col items-center justify-center rounded-md border text-sm font-medium outline-none transition-colors",
                    "focus-visible:z-10 focus-visible:ring-[3px] focus-visible:ring-navy focus-visible:ring-offset-2",
                    "motion-reduce:transition-none sm:h-14",
                    past
                      ? "cursor-not-allowed border-transparent bg-transparent text-muted-foreground/60"
                      : st
                        ? STATE_CLASS[st]
                        : "border-border bg-white text-foreground hover:border-primary",
                    p.loading && !st && !past && "animate-pulse motion-reduce:animate-none",
                    inRange && "border-[#67B1E2] bg-[#C0DFF3] text-navy",
                    edge && "border-navy bg-navy text-white hover:border-navy",
                  )}
                >
                  <span aria-hidden="true">{i - lead + 1}</span>
                  {!past && st && !edge && <span aria-hidden="true" className={cn("mt-0.5 h-1.5 w-1.5 rounded-full", DOT_CLASS[st])} />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground sm:hidden">{t("pub.calendar.hint")}</p>
      <div className="mb-4 flex items-center justify-between gap-2">
        <Button type="button" variant="outline" size="icon-lg" disabled={!canPrev} onClick={() => p.onMonthChange(addMonthsKey(p.monthStart, -1))} aria-label={t("pub.calendar.prev")}>
          <ChevronLeft />
        </Button>
        <p className="hidden text-sm text-muted-foreground sm:block">{t("pub.calendar.hint")}</p>
        <Button type="button" variant="outline" size="icon-lg" disabled={!canNext} onClick={() => p.onMonthChange(addMonthsKey(p.monthStart, 1))} aria-label={t("pub.calendar.next")}>
          <ChevronRight />
        </Button>
      </div>
      {p.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          {t("pub.calendar.error")}
          <Button type="button" size="sm" variant="outline" onClick={p.onRetry}>
            {t("pub.retry")}
          </Button>
        </div>
      ) : null}
      <div className={cn("flex flex-col gap-8 lg:flex-row lg:gap-10", p.error && "mt-4")}>
        {months.map((m) => renderMonth(m))}
      </div>
      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label={t("pub.calendar.legend")}>
        {(["available", "few"] as DayState[]).map((s) => (
          <li key={s} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn("inline-block h-4 w-4 rounded border", STATE_CLASS[s].split(" hover")[0])} />
            {t(`pub.calendar.${s}`)}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block h-4 w-4 rounded border border-navy bg-navy" />
          {t("pub.calendar.selected")}
        </li>
      </ul>
    </div>
  );
}

export function CalendarSkeleton() {
  return <Skeleton className="h-80 w-full" />;
}
