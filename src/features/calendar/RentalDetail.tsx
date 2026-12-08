import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowLeft, Check, MapPin, PackageCheck, Pencil, Trash2, Truck, User } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { RentalStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PaymentStatusBadge, PriceBreakdown } from "./PriceBreakdown";
import { RentalPaymentsSection } from "./RentalPayments";
import { RentalDocActions } from "./RentalDocActions";
import { RentalContract, isHeld } from "./RentalContract";
import { Badge } from "@/components/ui/badge";
import { RentalInsuranceProof } from "./RentalInsuranceProof";
import { ConfirmDialog, ErrorBox, RentalStatusBadge, useConflictGuard } from "./shared";
import { NEXT_STATUSES, mapsUrl, useInvalidateSchedule } from "./lib";
import "./i18n";
import "./i18n.contract";

const FLOW: RentalStatus[] = ["tentative", "confirmed", "delivered", "picked_up", "closed"];

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2 className="text-base">{title}</h2>
      {children}
    </section>
  );
}

function Info({ icon, at, address, assignee }: { icon: React.ReactNode; at: string | null; address: string | null; assignee: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <div className="flex items-center gap-2 font-medium">{icon}{formatDateTime(at) || "—"}</div>
      <div className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        {address ? <a className="text-primary underline" target="_blank" rel="noreferrer" href={mapsUrl(address)} title={t("rental.detail.map")}>{address}</a> : <span className="text-muted-foreground">{t("rental.detail.noAddress")}</span>}
      </div>
      <div className="flex items-center gap-2 text-muted-foreground"><User className="size-4" />{assignee || t("rental.detail.unassigned")}</div>
    </div>
  );
}

export default function RentalDetail() {
  const { t } = useTranslation();
  const { id } = useParams() as { id: string };
  const navigate = useNavigate();
  const can = useCan();
  const invalidate = useInvalidateSchedule();
  const guard = useConflictGuard();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const rental = useQuery({ queryKey: ["rentals", "one", id], queryFn: () => api.rentals.get(id) });
  const r = rental.data;
  const customer = useQuery({
    queryKey: ["customers", "one", r?.customerId], queryFn: () => api.customers.get(r!.customerId),
    enabled: !!r && can("customers", "view"),
  });

  if (rental.isLoading) return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10 w-72" /><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></div>;
  if (rental.isError || !r) {
    const nf = rental.error instanceof ApiError && rental.error.status === 404;
    return <ErrorBox message={nf ? t("rental.notFound") : errorMessage(rental.error, t) || t("rental.loadError")} onRetry={nf ? undefined : () => void rental.refetch()} />;
  }

  const setStatus = (s: RentalStatus) =>
    void guard.run((force) => api.rentals.setStatus(id, s, force), () => {
      toast.success(t("rental.statusUpdated"));
      invalidate();
      void rental.refetch();
    });

  const remove = async () => {
    setDeleting(true);
    try {
      await api.rentals.remove(id);
      toast.success(t("cal.panel.deleted"));
      invalidate();
      navigate("/calendar");
    } catch (e) {
      toast.error(errorMessage(e, t));
      setDeleting(false);
    }
  };

  const canEdit = can("rentals", "edit");
  const idx = FLOW.indexOf(r.status);
  const cancelled = r.status === "cancelled";
  const c = customer.data;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon-sm" asChild aria-label={t("rental.detail.back")}><Link to="/calendar"><ArrowLeft /></Link></Button>
        <h1 className="text-2xl">{t("pages.rentalsDetail")} · {r.trailerUnitNumber}</h1>
        <RentalStatusBadge status={r.status} />
        {isHeld(r) ? <Badge variant="outline" className="border-[#8B5CF6]/60 bg-[#8B5CF6]/10 text-[#3b1d8f]">{t("held.badge")}</Badge> : null}
        {r.paymentStatus ? <PaymentStatusBadge status={r.paymentStatus} /> : null}
        <div className="ml-auto flex flex-wrap gap-2">
          {canEdit ? <Button asChild variant="outline" size="sm"><Link to={`/rentals/${id}/edit`}><Pencil />{t("common.edit")}</Link></Button> : null}
          {can("rentals", "delete") ? <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)}><Trash2 />{t("common.delete")}</Button> : null}
        </div>
      </div>

      <Card title={t("rental.detail.timeline")}>
        <ol className="flex flex-wrap items-center gap-2" aria-label={t("rental.detail.timeline")}>
          {FLOW.map((s, i) => {
            const done = !cancelled && i <= idx;
            return (
              <li key={s} className="flex items-center gap-2">
                <span className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs", done ? "border-primary bg-primary/20 font-medium" : "text-muted-foreground")} aria-current={i === idx && !cancelled ? "step" : undefined}>
                  {done ? <Check className="size-3" /> : null}{t(`rental.status.${s}`)}
                </span>
                {i < FLOW.length - 1 ? <span className="h-px w-4 bg-border" /> : null}
              </li>
            );
          })}
          {cancelled ? <li><RentalStatusBadge status="cancelled" /></li> : null}
        </ol>
        {canEdit && NEXT_STATUSES[r.status].length ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {NEXT_STATUSES[r.status].map((s) => (
              <Button key={s} size="sm" variant={s === "cancelled" ? "outline" : "default"} disabled={guard.busy} onClick={() => (s === "cancelled" ? setConfirmCancel(true) : setStatus(s))}>
                {t(`rental.action.${s}`)}
              </Button>
            ))}
          </div>
        ) : null}
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title={t("rental.detail.customer")}>
          <div className="text-sm">
            <div className="font-medium">{r.customerCompany}</div>
            {c ? (
              <div className="mt-1 flex flex-col text-muted-foreground">
                {c.contactName ? <span>{c.contactName}</span> : null}
                {c.phone ? <a className="text-primary underline" href={`tel:${c.phone}`}>{c.phone}</a> : null}
                {c.email ? <a className="text-primary underline" href={`mailto:${c.email}`}>{c.email}</a> : null}
              </div>
            ) : null}
          </div>
        </Card>
        <Card title={t("rental.detail.trailer")}>
          <div className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{r.trailerUnitNumber}</span>
            {can("trailers", "view") ? <Link className="text-primary underline" to={`/inventory/${r.trailerId}`}>{t("rental.detail.openTrailer")}</Link> : null}
          </div>
        </Card>
      </div>

      <Card title={t("rental.detail.rental")}>
        <p className="text-sm">{formatDateTime(r.startAt)} → {formatDateTime(r.endAt)}</p>
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title={t("rental.detail.delivery")}><Info icon={<Truck className="size-4 text-success" />} at={r.deliveryAt} address={r.deliveryAddress} assignee={r.deliveryAssignedTo} /></Card>
        <Card title={t("rental.detail.pickup")}><Info icon={<PackageCheck className="size-4 text-warning" />} at={r.pickupAt} address={r.pickupAddress} assignee={r.pickupAssignedTo} /></Card>
      </div>

      <Card title={t("price.title")}>
        {r.pricing ? <PriceBreakdown quote={r.pricing} override={r.totalOverride} overrideReason={r.totalOverrideReason} /> : <p className="text-sm text-muted-foreground">{r.total !== undefined ? `${t("price.total")} : ${formatMoney(r.total)}` : "-"}</p>}
      </Card>
      <RentalPaymentsSection rental={r} />
      <RentalInsuranceProof rental={r} />

      {r.priceNotes ? <Card title={t("rental.detail.priceNotes")}><p className="whitespace-pre-wrap text-sm">{r.priceNotes}</p></Card> : null}
      {r.notes ? <Card title={t("rental.detail.notes")}><p className="whitespace-pre-wrap text-sm">{r.notes}</p></Card> : null}

      <RentalContract rental={r} />
      <RentalDocActions rentalId={r.id} />

      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} busy={deleting} title={t("rental.detail.deleteTitle")} description={t("cal.panel.deleteBody")} confirmLabel={t("common.delete")} onConfirm={() => void remove()} />
      <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} busy={guard.busy} title={t("rental.detail.cancelTitle")} description={t("rental.detail.cancelBody")} confirmLabel={t("rental.action.cancelled")} onConfirm={() => { setConfirmCancel(false); setStatus("cancelled"); }} />
      {guard.dialog}
    </div>
  );
}
