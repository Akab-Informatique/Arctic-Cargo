import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CalendarSearch, ChevronLeft, ChevronRight, PackageCheck, Plus, Truck, X } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, fromLocalInput, toLocalInput } from "@/lib/format";
import type { AvailableTrailer, Period, Rental, TrailerRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ErrorBox, Field, NativeSelect, useTurnaroundHours } from "./shared";
import { PeriodDialog, type PeriodDraft } from "./PeriodDialog";
import { PeriodPanel } from "./PeriodPanel";
import {
  addDaysKey, addMonthsKey, atTimeIso, dayPos, dayStartIso, daysInMonth, fmtKey, nowKey, startOfMonthKey, startOfWeekKey,
} from "./lib";
import "./i18n";
import "./i18n.contract";
import { HoldPanel } from "@/features/booking/HoldPanel";
import { countdown, useNow } from "@/features/booking/countdown";
import "@/features/booking/i18n";

type View = "week" | "2weeks" | "month";
const DAY_W: Record<View, number> = { week: 128, "2weeks": 76, month: 42 };
const LANE_H = 28;

function barStyle(p: Period, status?: string, held?: boolean): { className: string; style?: React.CSSProperties } {
  if (p.kind === "maintenance") return { className: "bg-[#F2B33D] text-[#0D1C2C] border-[#c98f1d]" };
  if (p.kind === "hold") return { className: "border-dashed border-2 text-[#3b1d8f] border-[#8B5CF6]", style: { backgroundImage: "repeating-linear-gradient(45deg,#ddd0fd 0 6px,#efe8fe 6px 12px)" } };
  if (p.kind === "block") return { className: "bg-[#9AA5B1] text-white border-[#7b8794]" };
  switch (status) {
    case "tentative":
      if (held) return { className: "text-[#3b1d8f] border-[#8B5CF6] border-dashed border-2", style: { backgroundImage: "repeating-linear-gradient(135deg,#ddd0fd 0 5px,#f6f2ff 5px 10px)" } };
      return {
        className: "text-[#0D1C2C] border-[#67B1E2]",
        style: { backgroundImage: "repeating-linear-gradient(45deg,#67B1E2 0 6px,#b5d9f1 6px 12px)" },
      };
    case "delivered": return { className: "bg-[#1f5f8b] text-white border-[#154566]" };
    case "picked_up": case "closed": return { className: "bg-[#7f95a8] text-white border-[#667b8e]" };
    default: return { className: "bg-[#3b8fc7] text-white border-[#2a6f9e]" };
  }
}

type Lane = { p: Period; lane: number };
function assignLanes(periods: Period[]): { items: Lane[]; lanes: number } {
  const sorted = [...periods].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const ends: number[] = [];
  const items: Lane[] = [];
  for (const p of sorted) {
    const s = new Date(p.startAt).getTime();
    let lane = ends.findIndex((e) => e <= s);
    if (lane < 0) { lane = ends.length; ends.push(0); }
    ends[lane] = new Date(p.endAt).getTime();
    items.push({ p, lane });
  }
  return { items, lanes: Math.max(1, ends.length) };
}

export default function CalendarPage() {
  const { t } = useTranslation();
  const now = useNow();
  const can = useCan();
  const bufferHours = useTurnaroundHours();

  const [view, setView] = useState<View>("2weeks");
  const [startKey, setStartKey] = useState(() => startOfWeekKey(nowKey()));
  const [modelId, setModelId] = useState("");
  const [trailerStatus, setTrailerStatus] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<PeriodDraft | null>(null);
  const [editing, setEditing] = useState<Period | null>(null);
  const [availOpen, setAvailOpen] = useState(false);
  const [highlight, setHighlight] = useState<Set<string>>(new Set());

  const days = view === "week" ? 7 : view === "2weeks" ? 14 : daysInMonth(startKey);
  const LABEL_W = typeof window !== "undefined" && window.innerWidth < 640 ? 112 : 168;
  const W = DAY_W[view];
  const keys = useMemo(() => Array.from({ length: days }, (_, i) => addDaysKey(startKey, i)), [startKey, days]);
  const rangeStart = dayStartIso(startKey);
  const rangeEnd = dayStartIso(addDaysKey(startKey, days));
  const today = nowKey();

  const changeView = (v: View) => {
    setView(v);
    setStartKey(v === "month" ? startOfMonthKey(startKey) : startOfWeekKey(startKey));
  };
  const shift = (dir: 1 | -1) => {
    if (view === "month") setStartKey(addMonthsKey(startKey, dir));
    else setStartKey(addDaysKey(startKey, dir * (view === "week" ? 7 : 14)));
  };
  const goToday = () => setStartKey(view === "month" ? startOfMonthKey(today) : startOfWeekKey(today));

  const trailers = useQuery({ queryKey: ["trailers", "cal"], queryFn: () => api.trailers.list({ archived: false }) });
  const models = useQuery({ queryKey: ["models", "cal"], queryFn: () => api.models.list() });
  const periods = useQuery({ queryKey: ["periods", rangeStart, rangeEnd], queryFn: () => api.periods.list({ start: rangeStart, end: rangeEnd }) });
  const canViewRentals = can("rentals", "view");
  const rentals = useQuery({
    queryKey: ["rentals", "cal", rangeStart, rangeEnd],
    queryFn: () => api.rentals.list({ start: rangeStart, end: rangeEnd }),
    enabled: canViewRentals,
  });

  const rentalMap = useMemo(() => new Map<string, Rental>((rentals.data ?? []).map((r) => [r.id, r])), [rentals.data]);
  const periodsByTrailer = useMemo(() => {
    const m = new Map<string, Period[]>();
    for (const p of periods.data ?? []) {
      const a = m.get(p.trailerId) ?? [];
      a.push(p);
      m.set(p.trailerId, a);
    }
    return m;
  }, [periods.data]);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (trailers.data ?? []).filter((x) =>
      (!modelId || x.modelId === modelId) && (!trailerStatus || x.status === trailerStatus) && (!q || x.unitNumber.toLowerCase().includes(q)),
    );
    const m = new Map<string, TrailerRow[]>();
    for (const x of list) {
      const k = x.modelName ?? "";
      const a = m.get(k) ?? [];
      a.push(x);
      m.set(k, a);
    }
    return [...m.entries()]
      .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
      .map(([name, rows]) => ({ name, rows: rows.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true })) }));
  }, [trailers.data, modelId, trailerStatus, search]);

  const selectedPeriod = (periods.data ?? []).find((p) => p.id === selected) ?? null;
  const canCreate = can("calendar", "edit") || can("rentals", "edit");

  // drag selection
  const [drag, setDrag] = useState<{ trailerId: string; a: number; b: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  useEffect(() => {
    const cancel = () => setDrag(null);
    window.addEventListener("blur", cancel);
    window.addEventListener("pointerup", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pointerup", cancel);
    };
  }, []);

  const openDraft = (tr: TrailerRow, a: number, b: number) => {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    setDraft({ trailerId: tr.id, unit: tr.unitNumber, startAt: atTimeIso(keys[lo], "08:00"), endAt: atTimeIso(keys[hi], "17:00") });
  };

  const headerMonths = useMemo(() => {
    const out: { label: string; span: number }[] = [];
    for (const k of keys) {
      const label = fmtKey(k, { month: "long", year: "numeric" });
      const last = out[out.length - 1];
      if (last && last.label === label) last.span++;
      else out.push({ label, span: 1 });
    }
    return out;
  }, [keys]);

  const rangeLabel = `${fmtKey(keys[0], { day: "numeric", month: "short" })} – ${fmtKey(keys[keys.length - 1], { day: "numeric", month: "short", year: "numeric" })}`;
  const gridW = days * W;
  const lineBg = `repeating-linear-gradient(to right, transparent 0, transparent ${W - 1}px, var(--border) ${W - 1}px, var(--border) ${W}px)`;
  const todayIdx = keys.indexOf(today);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl">{t("pages.calendar")}</h1>
        <Button variant="outline" size="sm" onClick={() => setAvailOpen((o) => !o)} aria-expanded={availOpen}>
          <CalendarSearch />{t("cal.avail.title")}
        </Button>
      </div>

      {availOpen ? (
        <AvailabilityCard
          onResults={(ids) => setHighlight(new Set(ids))}
          onClose={() => { setAvailOpen(false); setHighlight(new Set()); }}
          models={models.data ?? []}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" onClick={() => shift(-1)} aria-label={t("cal.prev")}><ChevronLeft /></Button>
          <Button variant="outline" size="sm" onClick={goToday}>{t("cal.today")}</Button>
          <Button variant="outline" size="icon-sm" onClick={() => shift(1)} aria-label={t("cal.next")}><ChevronRight /></Button>
        </div>
        <span className="min-w-40 text-sm font-medium">{rangeLabel}</span>
        <div role="group" className="flex rounded-lg bg-muted p-0.5">
          {(["week", "2weeks", "month"] as View[]).map((v) => (
            <button
              key={v} type="button" onClick={() => changeView(v)} aria-pressed={view === v}
              className={cn("rounded-md px-3 py-2 text-sm sm:py-1", view === v ? "bg-card font-medium shadow-xs" : "text-muted-foreground hover:text-foreground")}
            >
              {t(`cal.${v === "2weeks" ? "twoWeeks" : v}`)}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Input className="h-10 w-full sm:h-9 sm:w-40" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("cal.searchTrailer")} aria-label={t("cal.searchTrailer")} />
          <NativeSelect className="w-44" value={modelId} onChange={(e) => setModelId(e.target.value)} aria-label={t("cal.allModels")}>
            <option value="">{t("cal.allModels")}</option>
            {(models.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </NativeSelect>
          <NativeSelect className="w-44" value={trailerStatus} onChange={(e) => setTrailerStatus(e.target.value)} aria-label={t("cal.allStatuses")}>
            <option value="">{t("cal.allStatuses")}</option>
            {(["available", "rented", "maintenance", "out_of_service"] as const).map((s) => <option key={s} value={s}>{t(`cal.trailerStatus.${s}`)}</option>)}
          </NativeSelect>
        </div>
      </div>

      <Legend />

      {trailers.isLoading || periods.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
      ) : trailers.isError || periods.isError ? (
        <ErrorBox message={errorMessage(trailers.error ?? periods.error, t) || t("cal.loadError")} onRetry={() => { void trailers.refetch(); void periods.refetch(); }} />
      ) : groups.length === 0 ? (
        <div className="rounded-lg border bg-card p-10 text-center text-muted-foreground">{t("cal.noTrailers")}</div>
      ) : (
        <div className="max-h-[calc(100vh-17rem)] min-h-64 overflow-auto rounded-lg border bg-card">
          <div style={{ width: LABEL_W + gridW }} className="relative">
            {/* sticky date header */}
            <div className="sticky top-0 z-30 bg-card">
              <div className="flex border-b">
                <div style={{ width: LABEL_W }} className="sticky left-0 z-40 shrink-0 border-r bg-card" />
                <div className="flex" style={{ width: gridW }}>
                  {headerMonths.map((m, i) => (
                    <div key={i} style={{ width: m.span * W }} className="truncate border-r px-2 py-0.5 text-xs font-medium capitalize text-muted-foreground">{m.label}</div>
                  ))}
                </div>
              </div>
              <div className="flex border-b">
                <div style={{ width: LABEL_W }} className="sticky left-0 z-40 flex shrink-0 items-center border-r bg-card px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t("cal.trailer")}
                </div>
                <div className="flex" style={{ width: gridW }}>
                  {keys.map((k) => {
                    const wd = new Date(`${k}T00:00:00Z`).getUTCDay();
                    return (
                      <div
                        key={k} style={{ width: W }}
                        className={cn("border-r py-1 text-center text-xs leading-tight", (wd === 0 || wd === 6) && "bg-muted/60", k === today && "bg-primary/25 font-semibold")}
                      >
                        <div className="capitalize text-muted-foreground">{fmtKey(k, { weekday: view === "month" ? "narrow" : "short" })}</div>
                        <div>{fmtKey(k, { day: "numeric" })}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {groups.map((g) => (
              <div key={g.name || "none"}>
                <div className="sticky left-0 z-10 flex border-b bg-secondary/70 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-secondary-foreground" style={{ width: LABEL_W + gridW }}>
                  <span className="sticky left-3">{g.name || t("cal.noModel")} · {g.rows.length}</span>
                </div>
                {g.rows.map((tr) => {
                  const { items, lanes } = assignLanes(periodsByTrailer.get(tr.id) ?? []);
                  const h = lanes * LANE_H + 12;
                  const isHit = highlight.has(tr.id);
                  return (
                    <div key={tr.id} className="flex border-b" style={{ height: h }}>
                      <div
                        style={{ width: LABEL_W }}
                        className={cn("sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r px-3 text-sm", isHit ? "bg-[#d9f2e3]" : "bg-card")}
                      >
                        <span className="truncate font-medium">{tr.unitNumber}</span>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {isHit ? <span className="font-semibold text-success">{t("cal.avail.badge")}</span> : t(`cal.trailerStatus.${tr.status}`)}
                        </span>
                      </div>
                      <div
                        className={cn("relative select-none", canCreate && "cursor-crosshair", isHit && "bg-[#d9f2e3]/50")}
                        style={{ width: gridW, backgroundImage: lineBg, touchAction: "pan-x pan-y" }}
                        data-testid={`row-${tr.unitNumber}`}
                        onPointerDown={(e) => {
                          if (!canCreate || e.pointerType !== "mouse" || e.button !== 0) return;
                          const idx = Math.max(0, Math.min(days - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / W)));
                          setDrag({ trailerId: tr.id, a: idx, b: idx });
                        }}
                        onPointerMove={(e) => {
                          const d = dragRef.current;
                          if (!d || d.trailerId !== tr.id) return;
                          const idx = Math.max(0, Math.min(days - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / W)));
                          if (idx !== d.b) setDrag({ ...d, b: idx });
                        }}
                        onPointerUp={(e) => {
                          const d = dragRef.current;
                          if (!d || e.pointerType !== "mouse") return;
                          setDrag(null);
                          if (d.trailerId === tr.id) openDraft(tr, d.a, d.b);
                        }}
                        onClick={(e) => {
                          const pt = (e.nativeEvent as PointerEvent).pointerType;
                          if (!canCreate || !pt || pt === "mouse") return;
                          const idx = Math.max(0, Math.min(days - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / W)));
                          openDraft(tr, idx, idx);
                        }}
                      >
                        {keys.map((k, i) => {
                          const wd = new Date(`${k}T00:00:00Z`).getUTCDay();
                          return (wd === 0 || wd === 6) && k !== today ? <div key={k} className="pointer-events-none absolute inset-y-0 bg-muted/50" style={{ left: i * W, width: W }} /> : null;
                        })}
                        {todayIdx >= 0 ? <div className="pointer-events-none absolute inset-y-0 bg-primary/15" style={{ left: todayIdx * W, width: W }} /> : null}
                        {drag && drag.trailerId === tr.id ? (
                          <div
                            className="pointer-events-none absolute inset-y-1 rounded border-2 border-dashed border-primary bg-primary/20"
                            style={{ left: Math.min(drag.a, drag.b) * W, width: (Math.abs(drag.a - drag.b) + 1) * W }}
                          />
                        ) : null}

                        {items.map(({ p, lane }) => {
                          const rental = p.rentalId ? rentalMap.get(p.rentalId) : undefined;
                          const status = rental?.status ?? p.rental?.status;
                          const s = Math.max(0, dayPos(p.startAt, startKey));
                          const e = Math.min(days, dayPos(p.endAt, startKey));
                          if (e <= 0 || s >= days) return null;
                          const left = s * W;
                          const width = Math.max(8, (e - s) * W);
                          const top = 6 + lane * LANE_H;
                          const held = p.kind === "rental" && status === "tentative" && !!(p.rental?.heldAt ?? rental?.heldAt);
                          const bs = barStyle(p, status, held);
                          const hold = p.kind === "hold" ? countdown(t, p.expiresAt ?? p.bookingRequest?.expiresAt, now) : null;
                          const baseLabel = p.kind === "rental" ? (rental?.customerCompany ?? p.rental?.customerCompany ?? p.title ?? "") : p.kind === "hold" ? (p.bookingRequest?.company ?? p.title ?? t("cal.kind.hold")) : (p.title || t(`cal.kind.${p.kind}`));
                          const label = hold ? `${baseLabel} · ${hold.text}` : baseLabel;
                          const tip = held ? `${label}
${t("held.pending")}` : label;
                          const buf = p.rental?.turnaroundHours ?? rental?.turnaroundHours ?? bufferHours;
                          const overdue = (p.rental?.paymentStatus ?? rental?.paymentStatus) === "overdue";
                          const tailEnd = Math.min(days, dayPos(p.endAt, startKey) + buf / 24);
                          const showTail = p.kind === "rental" && buf > 0 && dayPos(p.endAt, startKey) < days;
                          return (
                            <div key={p.id}>
                              {showTail ? (
                                <div
                                  className="pointer-events-none absolute rounded-r border border-dashed border-primary/50"
                                  title={t("cal.legend.buffer")}
                                  style={{
                                    left: Math.max(0, e) * W, width: Math.max(0, (tailEnd - e) * W), top, height: LANE_H - 6,
                                    backgroundImage: "repeating-linear-gradient(45deg, rgba(103,177,226,.35) 0 4px, transparent 4px 8px)",
                                  }}
                                />
                              ) : null}
                              <button
                                type="button"
                                onPointerDown={(ev) => ev.stopPropagation()}
                                onPointerUp={(ev) => ev.stopPropagation()}
                                onClick={(ev) => { ev.stopPropagation(); setSelected(p.id); }}
                                title={`${p.trailerUnitNumber} · ${tip}\n${formatDateTime(p.startAt)} → ${formatDateTime(p.endAt)}`}
                                className={cn("absolute flex items-center overflow-hidden rounded border px-1.5 text-left text-xs font-medium shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer", bs.className)}
                                style={{ left, width, top, height: LANE_H - 6, ...bs.style }}
                              >
                                {overdue ? <span className="mr-1 size-2 shrink-0 rounded-full bg-destructive ring-1 ring-white" title={t("pay.overdueBadge")} aria-label={t("pay.overdueBadge")} /> : null}
                                <span className={cn("truncate", hold?.urgent && "text-[#b42318]")}>{label}</span>
                                {held ? <span className="ml-1 hidden shrink-0 truncate text-[10px] font-normal opacity-80 sm:inline">· {t("held.pending")}</span> : null}
                              </button>
                              {rental ? <Markers rental={rental} startKey={startKey} days={days} W={W} top={top} /> : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
      {canCreate ? <p className="flex items-center gap-1.5 text-xs text-muted-foreground print:hidden"><Plus className="size-3" />{t("cal.dragHint")}</p> : null}

      <HoldPanel period={selectedPeriod?.kind === "hold" ? selectedPeriod : null} onClose={() => setSelected(null)} />
      <PeriodPanel
        period={selectedPeriod?.kind === "hold" ? null : selectedPeriod}
        rental={selectedPeriod?.rentalId ? rentalMap.get(selectedPeriod.rentalId) ?? null : null}
        onClose={() => setSelected(null)}
        onEdit={(p) => { setSelected(null); setEditing(p); }}
      />
      <PeriodDialog draft={draft} period={editing} onClose={() => { setDraft(null); setEditing(null); }} />
    </div>
  );
}

function Markers({ rental, startKey, days, W, top }: { rental: Rental; startKey: string; days: number; W: number; top: number }) {
  const { t } = useTranslation();
  const out: React.ReactNode[] = [];
  const mk = (iso: string | null, kind: "delivery" | "pickup") => {
    if (!iso) return;
    const x = dayPos(iso, startKey);
    if (x < 0 || x > days) return;
    const Icon = kind === "delivery" ? Truck : PackageCheck;
    out.push(
      <span
        key={kind}
        title={`${t(`cal.legend.${kind}`)} · ${formatDateTime(iso)}`}
        className={cn("pointer-events-none absolute z-[5] flex size-4 items-center justify-center rounded-full border bg-white shadow-xs", kind === "delivery" ? "border-success text-success" : "border-warning text-warning")}
        style={{ left: Math.max(0, x * W - 8), top: top - 4 }}
      >
        <Icon className="size-2.5" />
      </span>,
    );
  };
  mk(rental.deliveryAt, "delivery");
  mk(rental.pickupAt, "pickup");
  return <>{out}</>;
}

function Legend() {
  const { t } = useTranslation();
  const item = (cls: string, label: string, style?: React.CSSProperties) => (
    <span className="inline-flex items-center gap-1.5"><span className={cn("inline-block h-3 w-5 rounded-sm border", cls)} style={style} />{label}</span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground print:hidden">
      {item("border-[#67B1E2]", t("cal.legend.tentative"), { backgroundImage: "repeating-linear-gradient(45deg,#67B1E2 0 3px,#b5d9f1 3px 6px)" })}
      {item("border-dashed border-[#8B5CF6]", t("held.pending"), { backgroundImage: "repeating-linear-gradient(135deg,#ddd0fd 0 3px,#f6f2ff 3px 6px)" })}
      {item("bg-[#3b8fc7] border-[#2a6f9e]", t("cal.legend.confirmed"))}
      {item("bg-[#F2B33D] border-[#c98f1d]", t("cal.legend.maintenance"))}
      {item("bg-[#9AA5B1] border-[#7b8794]", t("cal.legend.block"))}
      {item("border-dashed border-[#8B5CF6]", t("cal.legend.hold"), { backgroundImage: "repeating-linear-gradient(45deg,#ddd0fd 0 3px,#efe8fe 3px 6px)" })}
      {item("border-dashed border-primary/60", t("cal.legend.buffer"), { backgroundImage: "repeating-linear-gradient(45deg, rgba(103,177,226,.35) 0 3px, transparent 3px 6px)" })}
      <span className="inline-flex items-center gap-1"><Truck className="size-3.5 text-success" />{t("cal.legend.delivery")}</span>
      <span className="inline-flex items-center gap-1"><PackageCheck className="size-3.5 text-warning" />{t("cal.legend.pickup")}</span>
    </div>
  );
}

function AvailabilityCard({ models, onResults, onClose }: {
  models: { id: string; name: string }[]; onResults: (ids: string[]) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canRent = useCan()("rentals", "edit");
  const [start, setStart] = useState(() => toLocalInput(atTimeIso(nowKey(), "08:00")));
  const [end, setEnd] = useState(() => toLocalInput(atTimeIso(addDaysKey(nowKey(), 7), "17:00")));
  const [modelId, setModelId] = useState("");
  const [params, setParams] = useState<{ start: string; end: string; modelId?: string } | null>(null);
  const [rangeError, setRangeError] = useState(false);

  const q = useQuery({
    queryKey: ["availability", params],
    queryFn: () => api.availability(params!),
    enabled: !!params,
  });

  useEffect(() => {
    onResults(params && q.data ? q.data.map((x) => x.id) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, params]);

  const search = () => {
    const s = fromLocalInput(start), e = fromLocalInput(end);
    if (!start || !end || e <= s) { setRangeError(true); return; }
    setRangeError(false);
    setParams({ start: s, end: e, modelId: modelId || undefined });
  };

  const results: AvailableTrailer[] = q.data ?? [];
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("cal.avail.start")}><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label={t("cal.avail.end")}><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <Field label={t("cal.avail.model")} className="min-w-44">
          <NativeSelect value={modelId} onChange={(e) => setModelId(e.target.value)}>
            <option value="">{t("cal.allModels")}</option>
            {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </NativeSelect>
        </Field>
        <Button onClick={search} disabled={q.isFetching}><CalendarSearch />{t("cal.avail.search")}</Button>
        <Button variant="ghost" onClick={onClose}><X />{t("cal.avail.clear")}</Button>
      </div>
      {rangeError ? <p role="alert" className="mt-2 text-sm text-destructive">{t("cal.avail.invalidRange")}</p> : null}
      {q.isError ? <p role="alert" className="mt-2 text-sm text-destructive">{errorMessage(q.error, t)}</p> : null}
      {params && q.data ? (
        <div className="mt-3">
          <p className="mb-2 text-sm font-medium">{results.length ? t("cal.avail.results", { count: results.length }) : t("cal.avail.none")}</p>
          <ul className="flex flex-wrap gap-2">
            {results.map((x) => (
              <li key={x.id} className="flex items-center gap-2 rounded-md border bg-background px-3 py-1.5 text-sm">
                <span className="font-medium">{x.unitNumber}</span>
                {x.modelName ? <span className="text-muted-foreground">{x.modelName}</span> : null}
                {canRent ? (
                  <Button
                    size="xs"
                    onClick={() => navigate(`/rentals/new?${new URLSearchParams({ trailerId: x.id, start: params.start, end: params.end }).toString()}`)}
                  >
                    {t("cal.avail.startRental")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );

}
