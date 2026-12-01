import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CalendarCheck, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatMoney, formatNumber, todayKey } from "@/lib/format";
import { DEPOTS, type AvailableTrailer, type Depot, type PartialTrailer, type TrailerModel } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { addDaysKey, addMonthsKey, atTimeIso, daysInMonth, fmtKey, startOfMonthKey, weekdayOf } from "./lib";
import { ErrorBox, Field, NativeSelect } from "./shared";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s: string | null): s is string => !!s && DAY_RE.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`));

function useWide() {
  const q = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

type Sel = { start: string | null; end: string | null; modelId: string; depot: string };

export default function AvailabilityPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const wide = useWide();
  const today = todayKey();

  const start = validDay(sp.get("start")) ? sp.get("start") : null;
  const end = start && validDay(sp.get("end")) && sp.get("end")! >= start ? sp.get("end") : null;
  const modelId = sp.get("modelId") ?? "";
  const depot = DEPOTS.includes(sp.get("depot") as Depot) ? sp.get("depot")! : "";
  const sel: Sel = { start, end, modelId, depot };

  const write = (n: Sel) => {
    const p = new URLSearchParams();
    if (n.start) p.set("start", n.start);
    if (n.start && n.end) p.set("end", n.end);
    if (n.modelId) p.set("modelId", n.modelId);
    if (n.depot) p.set("depot", n.depot);
    setSp(p, { replace: true });
  };

  const [month, setMonth] = useState(() => startOfMonthKey(start ?? today));
  const [hover, setHover] = useState<string | null>(null);

  const models = useQuery({ queryKey: ["models", "avail"], queryFn: () => api.models.list(), retry: false });

  const monthsShown = wide ? 2 : 1;
  const rangeFrom = month;
  const rangeTo = addDaysKey(addMonthsKey(month, 2), -1);
  const daily = useQuery({
    queryKey: ["availability", "daily", rangeFrom, rangeTo, modelId, depot],
    queryFn: () => api.availabilityDaily({ start: rangeFrom, end: rangeTo, modelId: modelId || undefined, depot: depot || undefined }),
    placeholderData: (prev) => prev,
  });
  const dailyMap = useMemo(() => new Map((daily.data ?? []).map((d) => [d.date, d])), [daily.data]);

  const pick = (day: string) => {
    if (!start || end) write({ ...sel, start: day, end: null });
    else if (day < start) write({ ...sel, start: day, end: start });
    else write({ ...sel, end: day });
  };

  // selection used for the results: a lone start date means one day
  const effEnd = end ?? start;
  const rentalStart = start ? atTimeIso(start, "10:00") : null;
  const rentalEndKey = start && effEnd ? (effEnd > start ? effEnd : addDaysKey(start, 1)) : null;
  const rentalEnd = rentalEndKey ? atTimeIso(rentalEndKey, "10:00") : null;

  const prevent = !!start;
  const lo = start && (end ?? (hover && hover >= start ? hover : start));
  const previewEnd = start && !end && hover && hover >= start ? hover : end;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl">{t("pages.availability")}</h1>
          <p className="text-sm text-muted-foreground">{t("avail2.subtitle")}</p>
        </div>
        <Field label={t("avail2.model")} className="min-w-44">
          <NativeSelect value={modelId} onChange={(e) => write({ ...sel, modelId: e.target.value })}>
            <option value="">{t("cal.allModels")}</option>
            {(models.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </NativeSelect>
        </Field>
        <Field label={t("avail2.depot")} className="min-w-44">
          <NativeSelect value={depot} onChange={(e) => write({ ...sel, depot: e.target.value })}>
            <option value="">{t("avail2.allDepots")}</option>
            {DEPOTS.map((d) => <option key={d} value={d}>{t(`avail2.depots.${d}`)}</option>)}
          </NativeSelect>
        </Field>
      </div>

      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label={t("avail2.start")}>
            <Input type="date" value={start ?? ""} min={today} onChange={(e) => {
              const v = e.target.value;
              if (!v) return write({ ...sel, start: null, end: null });
              setMonth(startOfMonthKey(v));
              write({ ...sel, start: v, end: end && end >= v ? end : null });
            }} />
          </Field>
          <Field label={t("avail2.end")}>
            <Input type="date" value={end ?? ""} min={start ?? today} disabled={!start} onChange={(e) => {
              const v = e.target.value;
              write({ ...sel, end: v && start && v >= start ? v : null });
            }} />
          </Field>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setMonth(startOfMonthKey(today))}>{t("avail2.today")}</Button>
            <Button variant="outline" size="icon-sm" aria-label={t("avail2.prev")} onClick={() => setMonth(addMonthsKey(month, -1))}><ChevronLeft /></Button>
            <Button variant="outline" size="icon-sm" aria-label={t("avail2.next")} onClick={() => setMonth(addMonthsKey(month, 1))}><ChevronRight /></Button>
            <Button variant="ghost" size="sm" disabled={!prevent} onClick={() => { write({ ...sel, start: null, end: null }); setHover(null); }}><X />{t("avail2.clear")}</Button>
          </div>
        </div>

        <div className={cn("grid gap-6", wide && "grid-cols-2")} onMouseLeave={() => setHover(null)}>
          {Array.from({ length: monthsShown }, (_, i) => addMonthsKey(month, i)).map((m) => (
            <MonthGrid
              key={m}
              month={m}
              today={today}
              start={start}
              end={previewEnd ?? null}
              lo={lo}
              loading={daily.isPending}
              data={dailyMap}
              onPick={pick}
              onHover={setHover}
            />
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>{t("avail2.legendTitle")} :</span>
          <Legend cls="bg-success/20 text-success" label={t("avail2.legendMany")} />
          <Legend cls="bg-warning/25 text-warning" label={t("avail2.legendFew")} />
          <Legend cls="bg-destructive/15 text-destructive" label={t("avail2.legendNone")} />
          <span className="ml-auto">{t("avail2.hint")}</span>
        </div>
        {daily.isError ? <p role="alert" className="mt-2 text-sm text-destructive">{t("avail2.dailyError")}</p> : null}
      </div>

      {start && rentalStart && rentalEnd && rentalEndKey ? (
        <Results
          startKey={start}
          endKey={effEnd!}
          rentalStart={rentalStart}
          rentalEnd={rentalEnd}
          rentalEndKey={rentalEndKey}
          modelId={modelId}
          depot={depot}
          models={models.data ?? []}
        />
      ) : (
        <p className="rounded-lg border border-dashed bg-card p-8 text-center text-sm text-muted-foreground">{t("avail2.noSelection")}</p>
      )}
    </div>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><span className={cn("inline-block size-3 rounded-sm", cls)} />{label}</span>;
}

function tone(available: number, total: number): string {
  if (available <= 0) return "bg-destructive/15 text-destructive";
  if (available <= Math.max(1, Math.ceil(total * 0.3))) return "bg-warning/25 text-warning";
  return "bg-success/20 text-success";
}

function MonthGrid({ month, today, start, end, lo, loading, data, onPick, onHover }: {
  month: string; today: string; start: string | null; end: string | null; lo: string | null;
  loading: boolean; data: Map<string, { available: number; total: number }>;
  onPick: (d: string) => void; onHover: (d: string | null) => void;
}) {
  const { t } = useTranslation();
  const lead = weekdayOf(month);
  const n = daysInMonth(month);
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: n }, (_, i) => addDaysKey(month, i))];
  const heads = Array.from({ length: 7 }, (_, i) => fmtKey(addDaysKey("2024-01-07", i), { weekday: "short" }));
  const hi = end ?? start;
  return (
    <div>
      <h2 className="mb-2 text-center text-base font-semibold capitalize">{fmtKey(month, { month: "long", year: "numeric" })}</h2>
      <div className="grid grid-cols-7 gap-1 text-center text-xs capitalize text-muted-foreground">
        {heads.map((h, i) => <div key={i}>{h}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <div key={`b${i}`} />;
          const past = d < today;
          const info = data.get(d);
          const isEdge = d === start || d === hi;
          const inRange = !!start && !!hi && d >= start && d <= hi;
          const previewing = !end && !!lo && !!start && d >= start && d <= lo;
          return (
            <button
              key={d}
              type="button"
              disabled={past}
              onClick={() => onPick(d)}
              onMouseEnter={() => onHover(d)}
              onFocus={() => onHover(d)}
              aria-pressed={inRange || previewing}
              aria-label={`${fmtKey(d, { dateStyle: "full" })}${info ? ` — ${t("avail2.freeCount", { count: info.available })}` : ""}`}
              className={cn(
                "flex aspect-square min-h-11 flex-col items-center justify-center gap-0.5 rounded-md border text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                past ? "cursor-not-allowed border-transparent opacity-35" : "hover:border-primary",
                (inRange || previewing) && !isEdge && "border-primary/40 bg-primary/15",
                isEdge && "border-primary bg-primary text-primary-foreground",
                d === today && !isEdge && "ring-1 ring-primary/50",
              )}
            >
              <span className="leading-none">{Number(d.slice(8))}</span>
              {past ? null : info ? (
                <span className={cn("min-w-5 rounded px-1 text-[11px] font-semibold leading-4", isEdge ? "bg-white/90 text-foreground" : tone(info.available, info.total))}>{info.available}</span>
              ) : loading ? <span className="h-4 w-5 animate-pulse rounded bg-muted" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Results({ startKey, endKey, rentalStart, rentalEnd, rentalEndKey, modelId, depot, models }: {
  startKey: string; endKey: string; rentalStart: string; rentalEnd: string; rentalEndKey: string;
  modelId: string; depot: string; models: TrailerModel[];
}) {
  const { t } = useTranslation();
  const params = { start: rentalStart, end: rentalEnd, modelId: modelId || undefined, depot: (depot || undefined) as Depot | undefined };
  const free = useQuery({ queryKey: ["availability", "free", params], queryFn: () => api.availability(params) });
  const partial = useQuery({ queryKey: ["availability", "partial", params], queryFn: () => api.availabilityPartial(params) });

  const groups = useMemo(() => {
    const byModel = new Map<string, AvailableTrailer[]>();
    for (const x of free.data ?? []) byModel.set(x.modelId ?? "", [...(byModel.get(x.modelId ?? "") ?? []), x]);
    return [...byModel.entries()].map(([id, list]) => ({ id, list, model: models.find((m) => m.id === id) ?? null, name: list[0].modelName }));
  }, [free.data, models]);

  const sameDay = startKey === endKey;
  const days = Math.max(1, Math.round((new Date(`${rentalEndKey}T00:00:00Z`).getTime() - new Date(`${startKey}T00:00:00Z`).getTime()) / 86400000));
  const label = (k: string) => fmtKey(k, { dateStyle: "medium" });

  return (
    <section className="flex flex-col gap-3" aria-live="polite">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-xl">{t("avail2.resultsTitle")}</h2>
        <span className="text-sm font-medium">{sameDay ? t("avail2.selectionOne", { start: label(startKey) }) : t("avail2.selection", { start: label(startKey), end: label(endKey) })}</span>
        <span className="text-sm text-muted-foreground">{t("avail2.nights", { count: days })} · {t("avail2.window", { start: label(startKey), end: label(rentalEndKey) })}</span>
      </div>

      {free.isPending ? (
        <div className="grid gap-3 md:grid-cols-2"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
      ) : free.isError ? (
        <ErrorBox message={errorMessage(free.error, t)} onRetry={() => free.refetch()} />
      ) : groups.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">{t("avail2.none")}</p>
      ) : (
        <>
          <p className="text-sm font-medium">{t("avail2.free", { count: free.data.length })}</p>
          <div className="grid gap-3 lg:grid-cols-2">
            {groups.map((g) => <ModelGroup key={g.id} group={g} start={rentalStart} end={rentalEnd} />)}
          </div>
        </>
      )}

      {partial.data && partial.data.length > 0 ? <PartialList list={partial.data} /> : null}
    </section>
  );
}

function ModelGroup({ group, start, end }: { group: { id: string; list: AvailableTrailer[]; model: TrailerModel | null; name: string | null }; start: string; end: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canRent = useCan()("rentals", "edit");
  const m = group.model;
  const quote = useQuery({
    queryKey: ["availability", "quote", group.id, group.list[0].id, start, end],
    queryFn: () => api.pricing.quote({ ...(group.id ? { modelId: group.id } : { trailerId: group.list[0].id }), startAt: start, endAt: end, zoneId: null, hasInsuranceProof: false }),
    retry: false,
  });
  const dims = m && m.lengthFt && m.widthFt ? t("avail2.dims", { l: formatNumber(m.lengthFt), w: formatNumber(m.widthFt) }) : null;
  const temp = m && m.tempMinC !== null && m.tempMaxC !== null ? t("avail2.temp", { min: formatNumber(m.tempMinC), max: formatNumber(m.tempMaxC) }) : null;
  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b p-3">
        <div className="mr-auto">
          <h3 className="text-base font-semibold">{group.name ?? t("avail2.noModel")} <span className="text-sm font-normal text-muted-foreground">({group.list.length})</span></h3>
          {dims || temp ? <p className="text-xs text-muted-foreground">{[dims, temp].filter(Boolean).join(" · ")}</p> : null}
        </div>
        {quote.data ? (
          <div className="text-right" title={t("avail2.quoteNote")}>
            <div className="text-xs text-muted-foreground">{t("avail2.from")}</div>
            <div className="text-lg font-semibold leading-tight">{formatMoney(quote.data.total)}</div>
          </div>
        ) : quote.isPending ? <Skeleton className="h-9 w-20" /> : null}
      </div>
      <ul className="divide-y">
        {group.list.map((x) => (
          <li key={x.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="font-medium">{x.unitNumber}</span>
            <span className="mr-auto text-muted-foreground">{x.depot ? t(`avail2.depots.${x.depot}`) : ""}</span>
            {canRent ? (
              <Button size="xs" onClick={() => navigate(`/rentals/new?${new URLSearchParams({ trailerId: x.id, start, end }).toString()}`)}>
                <CalendarCheck />{t("avail2.reserve")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PartialList({ list }: { list: PartialTrailer[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 p-3 text-left">
        <ChevronDown className={cn("size-4 transition-transform", !open && "-rotate-90")} />
        <span className="font-medium">{t("avail2.partialTitle", { count: list.length })}</span>
        <span className="hidden text-sm text-muted-foreground sm:inline">{t("avail2.partialHint")}</span>
      </button>
      {open ? (
        <ul className="divide-y border-t">
          {list.map((x) => (
            <li key={x.id} className="p-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-medium">{x.unitNumber}</span>
                <span className="text-muted-foreground">{[x.modelName, x.depot ? t(`avail2.depots.${x.depot}`) : null].filter(Boolean).join(" · ")}</span>
                <span className="ml-auto text-xs text-success">{t("avail2.partialFree", { free: x.freeDays, total: x.totalDays })}</span>
              </div>
              <ul className="mt-1.5 flex flex-col gap-1">
                {x.conflicts.map((c) => (
                  <li key={c.id} className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1 text-xs">
                    <span className="font-medium">{t(`avail2.kind.${c.kind}`)}{c.title ? ` · ${c.title}` : ""}</span>
                    <span className="text-muted-foreground"> — {formatDateTime(c.startAt)} → {formatDateTime(c.endAt)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
