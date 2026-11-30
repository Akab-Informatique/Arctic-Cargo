import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CheckCircle2, MapPin, PackageCheck, Pencil, Phone, Printer, Truck, User } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatTime, toDateKey } from "@/lib/format";
import type { AgendaEvent, Customer } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ErrorBox, Field } from "./shared";
import { addDaysKey, dayStartIso, fmtDayHeading, mapsUrl, nowKey, startOfWeekKey, useInvalidateSchedule } from "./lib";
import "./i18n";

type Range = "today" | "tomorrow" | "week" | "custom";

const PRINT_CSS = `
@media print {
  aside, body header { display: none !important; }
  div.min-h-screen { display: block !important; background: #fff !important; }
  main { padding: 0 !important; }
  body { background: #fff !important; }
  .agenda-event { break-inside: avoid; box-shadow: none !important; }
  .agenda-day { break-inside: avoid-page; }
  @page { margin: 12mm; }
}
`;

export default function AgendaPage() {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const invalidate = useInvalidateSchedule();
  const today = nowKey();
  const [range, setRange] = useState<Range>("today");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDaysKey(today, 6));
  const [editing, setEditing] = useState<AgendaEvent | null>(null);
  const [assignee, setAssignee] = useState("");

  const { startKey, endKey } = useMemo(() => {
    switch (range) {
      case "today": return { startKey: today, endKey: today };
      case "tomorrow": return { startKey: addDaysKey(today, 1), endKey: addDaysKey(today, 1) };
      case "week": { const s = startOfWeekKey(today); return { startKey: s, endKey: addDaysKey(s, 6) }; }
      default: return { startKey: from, endKey: to < from ? from : to };
    }
  }, [range, from, to, today]);

  const start = dayStartIso(startKey);
  const end = dayStartIso(addDaysKey(endKey, 1));
  const agenda = useQuery({ queryKey: ["agenda", start, end], queryFn: () => api.agenda(start, end) });
  const canCustomers = can("customers", "view");
  const customers = useQuery({ queryKey: ["customers", "agenda"], queryFn: () => api.customers.list(), enabled: canCustomers, staleTime: 60_000 });
  const custMap = useMemo(() => new Map<string, Customer>((customers.data ?? []).map((c) => [c.id, c])), [customers.data]);

  const days = useMemo(() => {
    const m = new Map<string, AgendaEvent[]>();
    for (const e of agenda.data ?? []) {
      const k = toDateKey(e.at);
      const a = m.get(k) ?? [];
      a.push(e);
      m.set(k, a);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [agenda.data]);

  const canEdit = can("rentals", "edit");
  const transition = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "delivered" | "picked_up" }) => api.rentals.setStatus(id, status),
    onSuccess: () => { toast.success(t("rental.statusUpdated")); invalidate(); },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const saveAssignee = useMutation({
    mutationFn: ({ ev, value }: { ev: AgendaEvent; value: string }) =>
      api.rentals.update(ev.rentalId, ev.type === "delivery" ? { deliveryAssignedTo: value } : { pickupAssignedTo: value }),
    onSuccess: () => { toast.success(t("agenda.assigneeSaved")); setEditing(null); void qc.invalidateQueries({ queryKey: ["agenda"] }); invalidate(); },
    onError: (e) => toast.error(errorMessage(e, t)),
  });

  const rangeBtn = (r: Range, label: string) => (
    <button
      key={r} type="button" onClick={() => setRange(r)} aria-pressed={range === r}
      className={cn("rounded-md px-3 py-1 text-sm", range === r ? "bg-card font-medium shadow-xs" : "text-muted-foreground hover:text-foreground")}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <style>{PRINT_CSS}</style>
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <h1 className="mr-auto text-2xl">{t("pages.agenda")}</h1>
        <div role="group" className="flex rounded-lg bg-muted p-0.5">
          {rangeBtn("today", t("agenda.today"))}
          {rangeBtn("tomorrow", t("agenda.tomorrow"))}
          {rangeBtn("week", t("agenda.thisWeek"))}
          {rangeBtn("custom", t("agenda.custom"))}
        </div>
        <Button variant="outline" size="sm" onClick={() => window.print()}><Printer />{t("agenda.print")}</Button>
      </div>
      {range === "custom" ? (
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <Field label={t("agenda.from")}><Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label={t("agenda.to")}><Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        </div>
      ) : null}

      <div className="hidden print:block">
        <h1 className="text-xl">Arctic-Cargo · {t("pages.agenda")}</h1>
        <p className="text-sm">{startKey === endKey ? fmtDayHeading(startKey) : `${fmtDayHeading(startKey)} → ${fmtDayHeading(endKey)}`} · {t("agenda.printedOn", { date: formatDateTime(new Date()) })}</p>
      </div>

      {agenda.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 w-full" />)}</div>
      ) : agenda.isError ? (
        <ErrorBox message={errorMessage(agenda.error, t) || t("agenda.loadError")} onRetry={() => void agenda.refetch()} />
      ) : days.length === 0 ? (
        <div className="rounded-lg border bg-card p-10 text-center text-muted-foreground">{t("agenda.empty")}</div>
      ) : (
        days.map(([key, events]) => (
          <section key={key} className="agenda-day flex flex-col gap-2">
            <h2 className="flex items-baseline gap-3 border-b pb-1 text-base capitalize">
              {fmtDayHeading(key)}
              {key === today ? <Badge>{t("agenda.today")}</Badge> : null}
              <span className="text-xs normal-case text-muted-foreground">{t("agenda.count", { count: events.length })}</span>
            </h2>
            <ul className="flex flex-col gap-2">
              {events.map((ev) => {
                const cust = custMap.get(ev.customerId);
                const isDelivery = ev.type === "delivery";
                const done = isDelivery ? ["delivered", "picked_up", "closed"].includes(ev.rentalStatus) : ["picked_up", "closed"].includes(ev.rentalStatus);
                const canAct = canEdit && !done && (isDelivery ? ev.rentalStatus === "confirmed" : ev.rentalStatus === "delivered");
                return (
                  <li key={`${ev.rentalId}-${ev.type}`} className="agenda-event grid grid-cols-[4.5rem_1fr] gap-3 rounded-lg border bg-card p-3 shadow-xs sm:grid-cols-[5rem_1fr_auto]">
                    <div className="text-lg font-semibold tabular-nums">{formatTime(ev.at)}</div>
                    <div className="flex min-w-0 flex-col gap-1 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className={isDelivery ? "bg-success text-white" : "bg-warning text-white"}>
                          {isDelivery ? <Truck className="size-3" /> : <PackageCheck className="size-3" />}
                          {t(`agenda.${ev.type}`)}
                        </Badge>
                        <span className="font-semibold">{ev.trailerUnitNumber}</span>
                        <Link to={`/rentals/${ev.rentalId}`} className="text-primary underline print:no-underline">{ev.customerCompany}</Link>
                        {done ? <Badge variant="outline" className="gap-1"><CheckCircle2 className="size-3 text-success" />{t("agenda.done")}</Badge> : null}
                      </div>
                      {cust?.phone ? (
                        <a href={`tel:${cust.phone}`} className="inline-flex w-fit items-center gap-1.5"><Phone className="size-3.5" />{cust.phone}{cust.contactName ? ` · ${cust.contactName}` : ""}</a>
                      ) : null}
                      <div className="inline-flex items-start gap-1.5">
                        <MapPin className="mt-0.5 size-3.5 shrink-0" />
                        {ev.address ? (
                          <a href={mapsUrl(ev.address)} target="_blank" rel="noreferrer" className="text-primary underline print:text-foreground print:no-underline" title={t("agenda.openMap")}>{ev.address}</a>
                        ) : <span className="text-muted-foreground">{t("agenda.noAddress")}</span>}
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <User className="size-3.5" />
                        {ev.assignedTo || t("agenda.unassigned")}
                      </div>
                    </div>
                    {canEdit ? (
                      <div className="col-span-2 flex flex-wrap items-start gap-2 print:hidden sm:col-span-1 sm:flex-col">
                        {canAct ? (
                          <Button
                            size="sm" disabled={transition.isPending}
                            onClick={() => transition.mutate({ id: ev.rentalId, status: isDelivery ? "delivered" : "picked_up" })}
                          >
                            <CheckCircle2 />{isDelivery ? t("agenda.markDelivered") : t("agenda.markPickedUp")}
                          </Button>
                        ) : null}
                        <Button size="sm" variant="outline" onClick={() => { setEditing(ev); setAssignee(ev.assignedTo ?? ""); }}>
                          <Pencil />{t("agenda.editAssignee")}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("agenda.editAssignee")}</DialogTitle>
            <DialogDescription>{editing ? `${t(`agenda.${editing.type}`)} · ${editing.trailerUnitNumber} · ${editing.customerCompany}` : ""}</DialogDescription>
          </DialogHeader>
          <Field label={t("agenda.assignee")}>
            <Input value={assignee} maxLength={200} autoFocus onChange={(e) => setAssignee(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
            <Button disabled={saveAssignee.isPending} onClick={() => editing && saveAssignee.mutate({ ev: editing, value: assignee.trim() })}>{t("agenda.saveAssignee")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
