import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ExternalLink, Pencil, Trash2, Truck, PackageCheck } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { Period, Rental } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmDialog, RentalStatusBadge, useConflictGuard } from "./shared";
import { NEXT_STATUSES, mapsUrl, useInvalidateSchedule } from "./lib";
import "./i18n";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function PeriodPanel({ period, rental, onClose, onEdit }: {
  period: Period | null; rental: Rental | null; onClose: () => void; onEdit: (p: Period) => void;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const invalidate = useInvalidateSchedule();
  const guard = useConflictGuard();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const isRental = period?.kind === "rental";
  const status = rental?.status ?? period?.rental?.status;
  const rentalId = period?.rentalId ?? null;

  const setStatus = (s: Parameters<typeof api.rentals.setStatus>[1]) => {
    if (!rentalId) return;
    void guard.run((force) => api.rentals.setStatus(rentalId, s, force), () => {
      toast.success(t("rental.statusUpdated"));
      invalidate();
      if (s === "cancelled") onClose();
    });
  };

  const remove = async () => {
    if (!period) return;
    setDeleting(true);
    try {
      if (isRental && rentalId) await api.rentals.remove(rentalId);
      else await api.periods.remove(period.id);
      toast.success(t("cal.panel.deleted"));
      invalidate();
      setConfirmDelete(false);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e, t));
    } finally {
      setDeleting(false);
    }
  };

  const canDeleteRental = can("rentals", "delete");
  const canEditRental = can("rentals", "edit");
  const canEditPeriod = can("calendar", "edit");

  return (
    <>
      <Sheet open={!!period} onOpenChange={(o) => !o && onClose()}>
        <SheetContent className="overflow-y-auto sm:max-w-md">
          {period ? (
            <>
              <SheetHeader>
                <SheetTitle className="pr-8">{period.trailerUnitNumber}</SheetTitle>
                <SheetDescription className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{t(`cal.kind.${period.kind}`)}</Badge>
                  {isRental && status ? <RentalStatusBadge status={status} /> : null}
                </SheetDescription>
              </SheetHeader>
              <dl className="flex flex-col gap-3 px-4">
                {isRental ? (
                  <Row label={t("cal.panel.customer")}>{rental?.customerCompany ?? period.rental?.customerCompany ?? period.title}</Row>
                ) : (
                  <Row label={t("cal.quick.titleField")}>{period.title || "—"}</Row>
                )}
                <Row label={t("cal.panel.dates")}>{formatDateTime(period.startAt)}<br />→ {formatDateTime(period.endAt)}</Row>
                {rental && (rental.deliveryAt || rental.deliveryAddress) ? (
                  <Row label={t("cal.panel.delivery")}>
                    <span className="inline-flex items-center gap-1"><Truck className="size-3.5" />{formatDateTime(rental.deliveryAt) || "—"}</span>
                    {rental.deliveryAddress ? <a className="block text-primary underline" target="_blank" rel="noreferrer" href={mapsUrl(rental.deliveryAddress)}>{rental.deliveryAddress}</a> : null}
                    {rental.deliveryAssignedTo ? <span className="block text-muted-foreground">{rental.deliveryAssignedTo}</span> : null}
                  </Row>
                ) : null}
                {rental && (rental.pickupAt || rental.pickupAddress) ? (
                  <Row label={t("cal.panel.pickup")}>
                    <span className="inline-flex items-center gap-1"><PackageCheck className="size-3.5" />{formatDateTime(rental.pickupAt) || "—"}</span>
                    {rental.pickupAddress ? <a className="block text-primary underline" target="_blank" rel="noreferrer" href={mapsUrl(rental.pickupAddress)}>{rental.pickupAddress}</a> : null}
                    {rental.pickupAssignedTo ? <span className="block text-muted-foreground">{rental.pickupAssignedTo}</span> : null}
                  </Row>
                ) : null}
                {(isRental ? rental?.notes : period.notes) ? <Row label={t("cal.panel.notes")}>{isRental ? rental?.notes : period.notes}</Row> : null}
              </dl>

              <div className="mt-auto flex flex-col gap-2 border-t p-4">
                {isRental && rentalId ? (
                  <>
                    <Button asChild variant="outline"><Link to={`/rentals/${rentalId}`}><ExternalLink />{t("cal.panel.openRental")}</Link></Button>
                    {canEditRental ? (
                      <Button asChild variant="outline"><Link to={`/rentals/${rentalId}/edit`}><Pencil />{t("common.edit")}</Link></Button>
                    ) : null}
                    {canEditRental && status && NEXT_STATUSES[status].length ? (
                      <div className="flex flex-wrap gap-2" aria-label={t("cal.panel.changeStatus")}>
                        {NEXT_STATUSES[status].map((s) => (
                          <Button
                            key={s} size="sm" variant={s === "cancelled" ? "outline" : "default"} disabled={guard.busy}
                            onClick={() => (s === "cancelled" ? setConfirmCancel(true) : setStatus(s))}
                          >
                            {t(`rental.action.${s}`)}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    {canDeleteRental ? (
                      <Button variant="destructive" onClick={() => setConfirmDelete(true)}><Trash2 />{t("common.delete")}</Button>
                    ) : null}
                  </>
                ) : canEditPeriod ? (
                  <>
                    <Button variant="outline" onClick={() => onEdit(period)}><Pencil />{t("common.edit")}</Button>
                    <Button variant="destructive" onClick={() => setConfirmDelete(true)}><Trash2 />{t("common.delete")}</Button>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={confirmDelete} onOpenChange={setConfirmDelete} busy={deleting}
        title={isRental ? t("cal.panel.deleteRentalTitle") : t("cal.panel.deleteTitle")} description={t("cal.panel.deleteBody")}
        confirmLabel={t("common.delete")} onConfirm={() => void remove()}
      />
      <ConfirmDialog
        open={confirmCancel} onOpenChange={setConfirmCancel} busy={guard.busy}
        title={t("rental.detail.cancelTitle")} description={t("rental.detail.cancelBody")}
        confirmLabel={t("rental.action.cancelled")} onConfirm={() => { setConfirmCancel(false); setStatus("cancelled"); }}
      />
      {guard.dialog}
    </>
  );
}
