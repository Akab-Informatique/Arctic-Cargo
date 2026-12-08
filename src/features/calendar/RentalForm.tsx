import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, Plus, X } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { fromLocalInput, toLocalInput } from "@/lib/format";
import type { Customer, RentalInput, RentalStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { PricingFields, type PricingState } from "./RentalPricingFields";
import { RentalDocActions } from "./RentalDocActions";
import { keepOptions, parseOptionsParam } from "./RentalOptions";
import type { SelectedOption } from "@shared/pricingConfig";
import { ConflictList, ErrorBox, Field, NativeSelect, RentalStatusBadge, useConflictGuard, useTurnaroundHours } from "./shared";
import { localConflicts, useInvalidateSchedule } from "./lib";
import "./i18n";
import "@/features/booking/i18n";

function useDebounced<T>(v: T, ms = 250): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const id = setTimeout(() => setD(v), ms);
    return () => clearTimeout(id);
  }, [v, ms]);
  return d;
}

/** Date part of a local input value with the default 10:00 time. */
const at10 = (local: string) => (local ? `${local.slice(0, 10)}T10:00` : "");

function CustomerPicker({ value, onChange, disabled }: { value: { id: string; label: string } | null; onChange: (c: { id: string; label: string } | null) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const can = useCan();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const canView = can("customers", "view");
  const list = useQuery({ queryKey: ["customers", "search", dq], queryFn: () => api.customers.list(dq.trim() || undefined), enabled: canView && open });

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm">
        <span className="font-medium">{value.label}</span>
        {!disabled ? <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={() => onChange(null)}>{t("rental.form.change")}</Button> : null}
      </div>
    );
  }
  return (
    <div className="relative flex flex-col gap-2">
      <div className="flex gap-2">
        <Input
          value={q} placeholder={t("rental.form.searchCustomer")} aria-label={t("rental.form.customer")} disabled={!canView}
          onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        />
        {can("customers", "edit") ? (
          <Button type="button" variant="outline" onClick={() => setCreating(true)}><Plus />{t("rental.form.newCustomer")}</Button>
        ) : null}
      </div>
      {open && canView ? (
        <ul className="max-h-56 overflow-auto rounded-md border bg-popover text-sm shadow-md">
          {list.isLoading ? <li className="px-3 py-2 text-muted-foreground">{t("common.loading")}</li> : null}
          {list.data?.length === 0 ? <li className="px-3 py-2 text-muted-foreground">{t("rental.form.noCustomer")}</li> : null}
          {list.data?.slice(0, 20).map((c) => (
            <li key={c.id}>
              <button type="button" className="flex w-full flex-col px-3 py-2 text-left hover:bg-accent" onClick={() => { onChange({ id: c.id, label: c.company }); setOpen(false); setQ(""); }}>
                <span className="font-medium">{c.company}</span>
                <span className="text-xs text-muted-foreground">{[c.contactName, c.phone].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <QuickCustomerDialog open={creating} initial={q} onClose={() => setCreating(false)} onCreated={(c) => { onChange({ id: c.id, label: c.company }); setCreating(false); setOpen(false); }} />
    </div>
  );
}

function QuickCustomerDialog({ open, initial, onClose, onCreated }: { open: boolean; initial: string; onClose: () => void; onCreated: (c: Customer) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ company: "", contactName: "", phone: "", email: "", address: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF((x) => ({ ...x, company: initial })); }, [open, initial]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.company.trim()) return;
    setBusy(true);
    try {
      const c = await api.customers.create({ ...f, company: f.company.trim(), notes: "" });
      toast.success(t("rental.form.customerCreated"));
      void qc.invalidateQueries({ queryKey: ["customers"] });
      onCreated(c);
    } catch (err) {
      toast.error(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t("rental.form.newCustomer")}</DialogTitle>
            <DialogDescription className="sr-only">{t("rental.form.newCustomer")}</DialogDescription>
          </DialogHeader>
          <Field label={t("rental.form.company")}><Input required value={f.company} onChange={set("company")} maxLength={200} /></Field>
          <Field label={t("rental.form.contactName")}><Input value={f.contactName} onChange={set("contactName")} maxLength={200} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("rental.form.phone")}><Input type="tel" value={f.phone} onChange={set("phone")} maxLength={50} /></Field>
            <Field label={t("rental.form.email")}><Input type="email" value={f.email} onChange={set("email")} maxLength={320} /></Field>
          </div>
          <Field label={t("rental.form.address")}><Input value={f.address} onChange={set("address")} maxLength={500} /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={busy}>{t("common.create")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function RentalForm() {
  const { t } = useTranslation();
  const { id } = useParams();
  const editing = !!id;
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidateSchedule();
  const qc = useQueryClient();
  const guard = useConflictGuard();
  const bufferHours = useTurnaroundHours();

  const existing = useQuery({ queryKey: ["rentals", "one", id], queryFn: () => api.rentals.get(id!), enabled: editing });
  const requestId = editing ? null : sp.get("requestId");
  const prefillModelId = editing ? null : sp.get("modelId");
  const trailers = useQuery({
    queryKey: ["trailers", "form", prefillModelId ?? ""],
    queryFn: () => api.trailers.list({ archived: false, ...(prefillModelId ? { modelId: prefillModelId } : {}) }),
  });
  const fromRequest = useQuery({
    queryKey: ["booking-requests", "one", requestId], queryFn: () => api.bookingRequests.get(requestId!), enabled: !!requestId,
  });

  const [customer, setCustomer] = useState<{ id: string; label: string } | null>(null);
  const [trailerId, setTrailerId] = useState(sp.get("trailerId") ?? "");
  const [start, setStart] = useState(() => toLocalInput(sp.get("start")));
  const [end, setEnd] = useState(() => toLocalInput(sp.get("end")));
  const [deliveryAddress, setDeliveryAddress] = useState(() => (editing ? "" : sp.get("deliveryAddress") ?? ""));
  // From a request the start already carries the customer's delivery time; otherwise default to 10:00.
  const [deliveryAt, setDeliveryAt] = useState(() => (!editing && sp.get("requestId") ? toLocalInput(sp.get("start")) : at10(toLocalInput(sp.get("start")))));
  const [deliveryAssignedTo, setDeliveryAssignedTo] = useState("");
  const [pickupAt, setPickupAt] = useState(() => at10(toLocalInput(sp.get("end"))));
  const [pickupAssignedTo, setPickupAssignedTo] = useState("");
  const [status, setStatus] = useState<RentalStatus>("tentative");
  const [priceNotes, setPriceNotes] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<SelectedOption[]>(() => (editing ? [] : parseOptionsParam(sp.get("options"))));
  const [pricing, setPricing] = useState<PricingState>({ zoneId: "", hasInsurance: false, turnaround: "", override: "", overrideReason: "", postalCode: "", deliveryNote: "", quoteId: "", overrides: {}, baseline: {} });
  const loadedOv = useRef("");
  const insTouched = useRef(false);
  const patchPricing = (p: Partial<PricingState>) => {
    if (p.hasInsurance !== undefined) insTouched.current = true;
    setPricing((x) => ({ ...x, ...p }));
  };
  const can = useCan();
  const customerFull = useQuery({
    queryKey: ["customers", "one", customer?.id], queryFn: () => api.customers.get(customer!.id),
    enabled: !editing && !!customer && can("customers", "view"),
  });
  useEffect(() => {
    if (!editing && !insTouched.current && customerFull.data) setPricing((x) => ({ ...x, hasInsurance: !!customerFull.data.insuranceValid }));
  }, [editing, customerFull.data]);
  const touched = useRef({ deliveryAt: false, pickupAt: false });
  // Prefill delivery (postal code, address, insurance, options) from the booking request / its quote.
  const prefilled = useRef(false);
  useEffect(() => {
    const r = fromRequest.data;
    if (!r || editing || prefilled.current) return;
    prefilled.current = true;
    const qi = (r.quote?.inputs ?? {}) as { postalCode?: string | null; address?: string; hasInsuranceProof?: boolean };
    const postal = (r.deliveryPostalCode || qi.postalCode || "").trim();
    const address = qi.address || r.deliveryAddress || "";
    insTouched.current = true;
    setPricing((x) => ({ ...x, postalCode: postal, deliveryNote: postal ? address : "", hasInsurance: qi.hasInsuranceProof ?? (r.hasOwnInsurance || !!r.insuranceFileId) }));
    setDeliveryAddress((a) => a || r.deliveryAddress || "");
    setOptions((o) => (o.length ? o : keepOptions(r.options ?? [])));
  }, [fromRequest.data, editing]);
  // prefill the customer from ?customerId= (new rental only)
  const prefillCustomerId = editing ? null : sp.get("customerId");
  const prefillCustomer = useQuery({
    queryKey: ["customers", "one", prefillCustomerId], queryFn: () => api.customers.get(prefillCustomerId!),
    enabled: !!prefillCustomerId && can("customers", "view"),
  });
  useEffect(() => {
    if (prefillCustomer.data) setCustomer((c) => c ?? { id: prefillCustomer.data.id, label: prefillCustomer.data.company });
  }, [prefillCustomer.data]);
  const loaded = useRef(false);

  useEffect(() => {
    const r = existing.data;
    if (!r || loaded.current) return;
    loaded.current = true;
    touched.current = { deliveryAt: true, pickupAt: true };
    setCustomer({ id: r.customerId, label: r.customerCompany ?? "" });
    setTrailerId(r.trailerId);
    setStart(toLocalInput(r.startAt));
    setEnd(toLocalInput(r.endAt));
    setDeliveryAddress(r.deliveryAddress ?? "");
    setDeliveryAt(toLocalInput(r.deliveryAt));
    setDeliveryAssignedTo(r.deliveryAssignedTo ?? "");
    setPickupAt(toLocalInput(r.pickupAt));
    setPickupAssignedTo(r.pickupAssignedTo ?? "");
    setStatus(r.status);
    setPriceNotes(r.priceNotes ?? "");
    setNotes(r.notes ?? "");
    insTouched.current = true;
    setOptions(keepOptions(r.options ?? []));
    setPricing({
      zoneId: r.zoneId ?? "", hasInsurance: !!r.hasInsuranceProof, turnaround: r.turnaroundHours == null ? "" : String(r.turnaroundHours),
      override: r.totalOverride == null ? "" : String(r.totalOverride), overrideReason: r.totalOverrideReason ?? "",
      postalCode: "", deliveryNote: "", quoteId: "",
      overrides: r.priceOverrides ?? {},
      baseline: Object.fromEntries((r.pricing?.lines ?? []).filter((l) => l.overridden).map((l) => [l.kind === "option" ? `option:${l.optionId ?? ""}` : l.kind, l.computedAmount ?? 0])),
    });
    loadedOv.current = JSON.stringify(r.priceOverrides ?? {});
  }, [existing.data]);

  const onStart = (v: string) => {
    setStart(v);
    if (!touched.current.deliveryAt) setDeliveryAt(at10(v));
  };
  const onEnd = (v: string) => {
    setEnd(v);
    if (!touched.current.pickupAt) setPickupAt(at10(v));
  };

  const locked = editing && (status === "cancelled" || status === "closed");
  const s = start ? fromLocalInput(start) : "";
  const e = end ? fromLocalInput(end) : "";
  const rangeOk = !!s && !!e && e > s;

  // live conflict check (same rules as the server) and availability labels
  const wide = 3 * 86400000 + bufferHours * 3600_000;
  const periods = useQuery({
    queryKey: ["periods", "form", trailerId, s, e],
    queryFn: () => api.periods.list({ start: new Date(new Date(s).getTime() - wide).toISOString(), end: new Date(new Date(e).getTime() + wide).toISOString(), trailerId }),
    enabled: !!trailerId && rangeOk,
  });
  const conflicts = useMemo(
    () => (periods.data && rangeOk ? localConflicts(periods.data, s, e, bufferHours, id) : []),
    [periods.data, rangeOk, s, e, bufferHours, id],
  );
  const avail = useQuery({ queryKey: ["availability", "form", s, e], queryFn: () => api.availability({ start: s, end: e }), enabled: rangeOk });
  const availIds = useMemo(() => new Set((avail.data ?? []).map((x) => x.id)), [avail.data]);

  const trailerOptions = (trailers.data ?? []).filter((x) => x.status !== "out_of_service" || x.id === trailerId);

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (!customer) return setError(t("rental.form.requiredCustomer"));
    if (!trailerId) return setError(t("rental.form.requiredTrailer"));
    if (!start || !end) return setError(t("rental.form.requiredDates"));
    if (!rangeOk) return setError(t("rental.form.invalidRange"));
    const overrideStr = pricing.override.trim();
    const overrideNum = overrideStr === "" ? null : Number(overrideStr.replace(",", "."));
    if (overrideNum !== null && (!isFinite(overrideNum) || overrideNum < 0)) return setError(t("pay.amountInvalid"));
    if (overrideNum !== null && !pricing.overrideReason.trim()) return setError(t("price.overrideReasonRequired"));
    const tr = pricing.turnaround.trim();
    // Empty values are omitted on create; on update null is kept only where it clears a stored value.
    const zone = pricing.postalCode.trim() ? null : pricing.zoneId || null;
    const turn = tr === "" ? null : Math.max(0, Math.min(720, Math.round(Number(tr))));
    const pricingBody = {
      ...(zone !== null || editing ? { zoneId: zone } : {}), ...(pricing.quoteId ? { quoteId: pricing.quoteId } : {}), hasInsuranceProof: pricing.hasInsurance,
      ...(turn !== null || editing ? { turnaroundHours: turn } : {}),
      ...(can("rentals", "edit") && (editing ? JSON.stringify(pricing.overrides) !== loadedOv.current : Object.keys(pricing.overrides).length > 0) ? { priceOverrides: pricing.overrides } : {}),
      ...(can("rentals", "edit")
        ? overrideNum !== null
          ? { totalOverride: overrideNum, totalOverrideReason: pricing.overrideReason.trim() }
          : editing ? { totalOverride: null } : {}
        : {}),
    };
    const body = {
      ...pricingBody,
      customerId: customer.id, trailerId, startAt: s, endAt: e, options: keepOptions(options),
      deliveryAddress, deliveryAt: deliveryAt ? fromLocalInput(deliveryAt) : null,
      pickupAddress: deliveryAddress, pickupAt: pickupAt ? fromLocalInput(pickupAt) : null,
      deliveryAssignedTo, pickupAssignedTo, priceNotes, notes,
    };
    void guard.run(
      (force) => (editing
        ? api.rentals.update(id!, locked ? { ...body, customerId: undefined, trailerId: undefined, startAt: undefined, endAt: undefined, force } : { ...body, force })
        : api.rentals.create({ ...body, status: status === "confirmed" ? "confirmed" : "tentative", force } as RentalInput)),
      (r) => {
        toast.success(t("rental.form.saved"));
        invalidate();
        if (requestId && !editing) {
          void api.bookingRequests.patch(requestId, { rentalId: r.id }).catch(() => undefined).finally(() => void qc.invalidateQueries({ queryKey: ["booking-requests"] }));
        }
        navigate(`/rentals/${r.id}`);
      },
    );
  };

  if (editing && existing.isLoading) return <Skeleton className="h-96 w-full" />;
  if (editing && existing.isError) return <ErrorBox message={errorMessage(existing.error, t) || t("rental.loadError")} onRetry={() => void existing.refetch()} />;

  return (
    <form onSubmit={submit} className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex items-center gap-3">
        <Button type="button" variant="ghost" size="icon-sm" asChild aria-label={t("common.back")}>
          <Link to={editing ? `/rentals/${id}` : "/calendar"}><ArrowLeft /></Link>
        </Button>
        <h1 className="text-2xl">{editing ? t("pages.rentalsEdit") : t("pages.rentalsNew")}</h1>
      </div>

      {requestId && fromRequest.data ? (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
          <Info className="size-4 shrink-0" />
          {t("booking.form.fromRequest", { company: fromRequest.data.company })}
          <Link className="text-primary underline" to={`/booking-requests/${requestId}`}>{t("booking.form.viewRequest")}</Link>
        </p>
      ) : null}

      {locked ? <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">{t("rental.form.locked")}</p> : null}

      <section className="flex flex-col gap-4 rounded-lg border bg-card p-4">
        <Field label={t("rental.form.customer")}><CustomerPicker value={customer} onChange={setCustomer} disabled={locked} /></Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_1fr]">
          <Field label={t("rental.form.trailer")}>
            <NativeSelect value={trailerId} onChange={(ev) => setTrailerId(ev.target.value)} disabled={locked} required>
              <option value="">{t("rental.form.selectTrailer")}</option>
              {trailerOptions.map((x) => {
                const busy = rangeOk && avail.data && !availIds.has(x.id) && !(editing && x.id === existing.data?.trailerId && conflicts.length === 0);
                return <option key={x.id} value={x.id}>{x.unitNumber}{x.modelName ? ` · ${x.modelName}` : ""}{busy ? ` (${t("rental.form.unavailable")})` : ""}</option>;
              })}
            </NativeSelect>
          </Field>
          <Field label={t("rental.form.start")}><Input type="datetime-local" value={start} onChange={(ev) => onStart(ev.target.value)} disabled={locked} required /></Field>
          <Field label={t("rental.form.end")}><Input type="datetime-local" value={end} onChange={(ev) => onEnd(ev.target.value)} disabled={locked} required /></Field>
        </div>

        {trailerId && rangeOk && !locked ? (
          periods.isLoading ? (
            <p className="text-sm text-muted-foreground">{t("cal.conflict.checking")}</p>
          ) : conflicts.length ? (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3">
              <p className="mb-2 flex items-center gap-2 text-sm font-medium text-destructive"><AlertTriangle className="size-4" />{t("cal.conflict.liveTitle")}</p>
              <ConflictList conflicts={conflicts} />
              <p className="mt-2 text-xs text-muted-foreground">{t("cal.conflict.withBuffer", { hours: bufferHours })}</p>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="size-4" />{t("cal.conflict.ok")}</p>
          )
        ) : null}
        {rangeOk === false && start && end ? <p role="alert" className="text-sm text-destructive">{t("rental.form.invalidRange")}</p> : null}
      </section>

      <div className="grid gap-5 md:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <h2 className="text-base">{t("rental.form.delivery")}</h2>
          <Field label={t("rental.form.address")}>
            <Input value={deliveryAddress} maxLength={500} onChange={(ev) => { setDeliveryAddress(ev.target.value); }} />
          </Field>
          <Field label={t("rental.form.deliveryAt")}><Input type="datetime-local" value={deliveryAt} onChange={(ev) => { touched.current.deliveryAt = true; setDeliveryAt(ev.target.value); }} /></Field>
          <Field label={t("rental.form.assignedTo")}><Input value={deliveryAssignedTo} maxLength={200} onChange={(ev) => setDeliveryAssignedTo(ev.target.value)} /></Field>
        </section>
        <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <h2 className="text-base">{t("rental.form.pickup")}</h2>
          <p className="text-sm text-muted-foreground">{t("rental.form.sameAsDelivery")}</p>
          <Field label={t("rental.form.deliveryAt")}><Input type="datetime-local" value={pickupAt} onChange={(ev) => { touched.current.pickupAt = true; setPickupAt(ev.target.value); }} /></Field>
          <Field label={t("rental.form.assignedTo")}><Input value={pickupAssignedTo} maxLength={200} onChange={(ev) => setPickupAssignedTo(ev.target.value)} /></Field>
        </section>
      </div>

      <PricingFields
        value={pricing} onChange={patchPricing} options={options} onOptions={setOptions} trailerId={trailerId} startIso={s} endIso={e}
        globalTurnaround={bufferHours} canOverride={can("rentals", "edit")} locked={locked} modelId={prefillModelId ?? undefined}
      />

      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <Field label={t("rental.form.status")} hint={editing ? t("rental.form.statusLocked") : undefined}>
          {editing ? (
            <div><RentalStatusBadge status={status} /></div>
          ) : (
            <NativeSelect value={status} onChange={(ev) => setStatus(ev.target.value as RentalStatus)} className="max-w-56">
              <option value="tentative">{t("rental.status.tentative")}</option>
              <option value="confirmed">{t("rental.status.confirmed")}</option>
            </NativeSelect>
          )}
        </Field>
        <Field label={t("rental.form.priceNotes")}><Textarea rows={2} value={priceNotes} maxLength={5000} onChange={(ev) => setPriceNotes(ev.target.value)} /></Field>
        <Field label={t("rental.form.notes")}><Textarea rows={3} value={notes} maxLength={5000} onChange={(ev) => setNotes(ev.target.value)} /></Field>
      </section>

      <RentalDocActions rentalId={editing ? id : undefined} unsaved={editing} />

      {error ? <p role="alert" className="flex items-center gap-2 text-sm text-destructive"><X className="size-4" />{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild><Link to={editing ? `/rentals/${id}` : "/calendar"}>{t("common.cancel")}</Link></Button>
        <Button type="submit" disabled={guard.busy}>{t("common.save")}</Button>
      </div>
      {guard.dialog}
    </form>
  );
}
