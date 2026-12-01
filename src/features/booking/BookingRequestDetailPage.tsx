import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowLeft, Download, ExternalLink } from "lucide-react";
import { api, ApiError, fileUrl } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatBytes, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import type { BookingRequestStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ErrorBox, Field } from "@/features/calendar/shared";
import { RequestStatusBadge, RequestTypeBadge } from "./shared";
import { DeclineDialog } from "./DeclineDialog";
import { countdown, useNow } from "./countdown";
import { rentalParams } from "./requestActions";
import "./i18n";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 className="text-base">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-muted-foreground sm:w-44">{label}</dt>
      <dd className="min-w-0 break-words">{children || "—"}</dd>
    </div>
  );
}

export default function BookingRequestDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const can = useCan();
  const canEdit = can("booking_requests", "edit");
  const [declining, setDeclining] = useState(false);
  const now = useNow();

  const q = useQuery({ queryKey: ["booking-requests", "one", id], queryFn: () => api.bookingRequests.get(id) });
  const done = (key: string) => {
    toast.success(t(key));
    void qc.invalidateQueries({ queryKey: ["booking-requests"] });
  };

  const accept = useMutation({
    mutationFn: () => api.bookingRequests.accept(id),
    onSuccess: ({ request, customerId, trailerId, modelId }) => {
      done("booking.detail.accepted");
      navigate(`/rentals/new?${rentalParams({ ...request, modelId }, customerId, trailerId)}`);
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const extend = useMutation({
    mutationFn: () => api.bookingRequests.extend(id),
    onSuccess: () => done("hold.extended"),
    onError: (e) => toast.error(
      e instanceof ApiError && e.code === "trailer_taken" ? t("hold.taken") : e instanceof ApiError && e.code === "no_hold" ? t("hold.noHold") : errorMessage(e, t),
    ),
  });
  const setStatus = useMutation({
    mutationFn: (status: BookingRequestStatus) => api.bookingRequests.patch(id, { status }),
    onSuccess: () => done("booking.detail.updated"),
    onError: (e) => toast.error(errorMessage(e, t)),
  });

  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (q.isError || !q.data) return <ErrorBox message={(q.error && errorMessage(q.error, t)) || t("booking.detail.loadError")} onRetry={() => void q.refetch()} />;
  const r = q.data;
  const busy = accept.isPending || extend.isPending || setStatus.isPending;
  const mapLink = (a: string) => (a ? <a className="text-primary underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`}>{a}</a> : "");

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="ghost" size="icon-sm" asChild aria-label={t("booking.detail.back")}>
          <Link to="/booking-requests"><ArrowLeft /></Link>
        </Button>
        <h1 className="text-2xl">{t("booking.detail.title")}</h1>
        <RequestTypeBadge type={r.type} />
        <RequestStatusBadge status={r.status} />
      </div>

      {r.hold ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-[#8B5CF6] bg-[#8B5CF6]/5 px-3 py-2 text-sm">
          <span className="font-medium">{t("hold.title")}</span>
          <span>{t("hold.unit")} : {r.trailerUnitNumber ?? "-"}</span>
          <span>{t("hold.expires")} : {formatDateTime(r.hold.expiresAt)}{countdown(t, r.hold.expiresAt, now) ? ` (${countdown(t, r.hold.expiresAt, now)!.text})` : ""}</span>
          {canEdit && (r.status === "new" || r.status === "expired") ? <Button size="sm" variant="outline" onClick={() => extend.mutate()} disabled={busy}>{t("hold.extend")}</Button> : null}
        </div>
      ) : r.status === "expired" && r.type === "booking" && canEdit ? (
        <div className="flex items-center gap-3 text-sm"><Button size="sm" variant="outline" onClick={() => extend.mutate()} disabled={busy}>{t("hold.extend")}</Button></div>
      ) : null}

      {r.handledAt ? <p className="text-sm text-muted-foreground">{t("booking.detail.handledAt", { date: formatDateTime(r.handledAt) })}</p> : null}

      {r.rentalId ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-3 py-2 text-sm">
          <span className="font-medium">{t("booking.detail.linkedRental")}</span>
          <Link className="text-primary underline" to={`/rentals/${r.rentalId}`}>{t("booking.detail.viewRental")}</Link>
        </div>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          {r.status === "new" ? (
            <>
              <Button onClick={() => accept.mutate()} disabled={busy}>{t("booking.detail.accept")}</Button>
              <Button variant="outline" onClick={() => setDeclining(true)} disabled={busy}>{t("booking.detail.decline")}</Button>
              <Button variant="ghost" onClick={() => setStatus.mutate("cancelled")} disabled={busy}>{t("booking.detail.markCancelled")}</Button>
            </>
          ) : (
            <>
              {r.status === "accepted" && !r.rentalId ? (
                <Button asChild variant="outline"><Link to={`/rentals/new?${rentalParams(r, r.matchedCustomerId, r.trailerId)}`}>{t("booking.detail.createRental")}</Link></Button>
              ) : null}
              <Button variant="ghost" onClick={() => setStatus.mutate("new")} disabled={busy}>{t("booking.detail.reopen")}</Button>
            </>
          )}
        </div>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title={t("booking.detail.request")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.model")}>{r.modelName}</Row>
            {r.trailerUnitNumber ? <Row label={t("hold.unit")}>{r.trailerUnitNumber}</Row> : null}
            <Row label={t("booking.detail.start")}>{formatDate(r.startDate)}</Row>
            <Row label={t("booking.detail.end")}>{formatDate(r.endDate)}</Row>
            <Row label={t("booking.detail.receivedAt")}>{formatDateTime(r.createdAt)}</Row>
            <Row label={t("booking.detail.language")}>{t(`booking.detail.languages.${r.language}`)}</Row>
            <Row label={t("booking.detail.notes")}>{r.notes ? <span className="whitespace-pre-wrap">{r.notes}</span> : t("booking.detail.noNotes")}</Row>
          </dl>
        </Card>

        <Card title={t("booking.detail.customer")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.company")}>{r.company}</Row>
            <Row label={t("booking.detail.contactName")}>{r.contactName}</Row>
            <Row label={t("booking.detail.email")}>{r.email ? <a className="text-primary underline" href={`mailto:${r.email}`}>{r.email}</a> : ""}</Row>
            <Row label={t("booking.detail.phone")}>{r.phone ? <a className="text-primary underline" href={`tel:${r.phone}`}>{r.phone}</a> : ""}</Row>
            <Row label={t("booking.detail.billingAddress")}>{r.billingAddress}</Row>
          </dl>
          <p className="rounded-md bg-secondary/50 px-3 py-2 text-sm">
            {r.matchedCustomerId ? t("booking.detail.matched") : t("booking.detail.notMatched")}
            {r.matchedCustomerId ? <> <Link className="text-primary underline" to={`/customers/${r.matchedCustomerId}`}>{t("booking.detail.viewCustomer")}</Link></> : null}
          </p>
        </Card>

        <Card title={t("booking.detail.delivery")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.deliveryAddress")}>{mapLink(r.deliveryAddress)}</Row>
            <Row label={t("booking.detail.deliveryTime")}>{r.deliveryTime}</Row>
            <Row label={t("booking.detail.pickupAddress")}>{r.pickupAddress && r.pickupAddress !== r.deliveryAddress ? mapLink(r.pickupAddress) : t("booking.detail.sameAsDelivery")}</Row>
          </dl>
        </Card>

        <Card title={t("booking.detail.insurance")}>
          <p className="text-sm">{r.hasOwnInsurance ? t("booking.detail.ownInsurance") : t("booking.detail.noOwnInsurance")}</p>
          {r.insuranceFile ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 truncate font-medium">{r.insuranceFile.originalName}</span>
              <span className="text-muted-foreground">{formatBytes(r.insuranceFile.size)}</span>
              <Button asChild size="sm" variant="outline"><a href={fileUrl(r.insuranceFile.id)} target="_blank" rel="noreferrer"><ExternalLink />{t("booking.detail.view")}</a></Button>
              <Button asChild size="sm" variant="outline"><a href={fileUrl(r.insuranceFile.id)} download={r.insuranceFile.originalName}><Download />{t("booking.detail.download")}</a></Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("booking.detail.noInsuranceFile")}</p>
          )}
        </Card>

        <Card title={t("booking.detail.estimate")}>
          {r.priceEstimate ? (
            <dl className="flex flex-col gap-2">
              <Row label={t("booking.detail.duration")}>{t("booking.detail.days", { count: r.priceEstimate.days })}</Row>
              <Row label={t("booking.detail.subtotal")}>{formatMoney(r.priceEstimate.subtotal)}</Row>
              <Row label={t("booking.detail.total")}><span className="font-medium">{formatMoney(r.priceEstimate.total)}</span></Row>
              <p className="text-xs text-muted-foreground">{t("booking.detail.taxesNote")}</p>
            </dl>
          ) : <p className="text-sm text-muted-foreground">{t("booking.detail.noEstimate")}</p>}
        </Card>

        <Card title={t("booking.detail.technical")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.ip")}>{r.ip}</Row>
            <Row label={t("booking.detail.userAgent")}>{r.userAgent}</Row>
          </dl>
        </Card>
      </div>

      <DeclineDialog id={id} open={declining} onOpenChange={setDeclining} onDone={() => void qc.invalidateQueries({ queryKey: ["booking-requests"] })} />
    </div>
  );
}

export default function BookingRequestDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const can = useCan();
  const canEdit = can("booking_requests", "edit");
  const [declining, setDeclining] = useState(false);
  const now = useNow();

  const q = useQuery({ queryKey: ["booking-requests", "one", id], queryFn: () => api.bookingRequests.get(id) });
  const done = (key: string) => {
    toast.success(t(key));
    void qc.invalidateQueries({ queryKey: ["booking-requests"] });
  };

  const accept = useMutation({
    mutationFn: () => api.bookingRequests.accept(id),
    onSuccess: ({ request, customerId, trailerId, modelId }) => {
      done("booking.detail.accepted");
      navigate(`/rentals/new?${rentalParams({ ...request, modelId }, customerId, trailerId)}`);
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const extend = useMutation({
    mutationFn: () => api.bookingRequests.extend(id),
    onSuccess: () => done("hold.extended"),
    onError: (e) => toast.error(
      e instanceof ApiError && e.code === "trailer_taken" ? t("hold.taken") : e instanceof ApiError && e.code === "no_hold" ? t("hold.noHold") : errorMessage(e, t),
    ),
  });
  const setStatus = useMutation({
    mutationFn: (status: BookingRequestStatus) => api.bookingRequests.patch(id, { status }),
    onSuccess: () => done("booking.detail.updated"),
    onError: (e) => toast.error(errorMessage(e, t)),
  });

  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (q.isError || !q.data) return <ErrorBox message={(q.error && errorMessage(q.error, t)) || t("booking.detail.loadError")} onRetry={() => void q.refetch()} />;
  const r = q.data;
  const busy = accept.isPending || extend.isPending || setStatus.isPending;
  const mapLink = (a: string) => (a ? <a className="text-primary underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`}>{a}</a> : "");

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="ghost" size="icon-sm" asChild aria-label={t("booking.detail.back")}>
          <Link to="/booking-requests"><ArrowLeft /></Link>
        </Button>
        <h1 className="text-2xl">{t("booking.detail.title")}</h1>
        <RequestStatusBadge status={r.status} />
      </div>

      {r.handledAt ? <p className="text-sm text-muted-foreground">{t("booking.detail.handledAt", { date: formatDateTime(r.handledAt) })}</p> : null}

      {r.rentalId ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-3 py-2 text-sm">
          <span className="font-medium">{t("booking.detail.linkedRental")}</span>
          <Link className="text-primary underline" to={`/rentals/${r.rentalId}`}>{t("booking.detail.viewRental")}</Link>
        </div>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          {r.status === "new" ? (
            <>
              <Button onClick={() => accept.mutate()} disabled={busy}>{t("booking.detail.accept")}</Button>
              <Button variant="outline" onClick={() => setDeclining(true)} disabled={busy}>{t("booking.detail.decline")}</Button>
              <Button variant="ghost" onClick={() => setStatus.mutate("cancelled")} disabled={busy}>{t("booking.detail.markCancelled")}</Button>
            </>
          ) : (
            <>
              {r.status === "accepted" && !r.rentalId ? (
                <Button asChild variant="outline"><Link to={`/rentals/new?${rentalParams(r, r.matchedCustomerId, r.trailerId)}`}>{t("booking.detail.createRental")}</Link></Button>
              ) : null}
              <Button variant="ghost" onClick={() => setStatus.mutate("new")} disabled={busy}>{t("booking.detail.reopen")}</Button>
            </>
          )}
        </div>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title={t("booking.detail.request")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.model")}>{r.modelName}</Row>
            <Row label={t("booking.detail.start")}>{formatDate(r.startDate)}</Row>
            <Row label={t("booking.detail.end")}>{formatDate(r.endDate)}</Row>
            <Row label={t("booking.detail.receivedAt")}>{formatDateTime(r.createdAt)}</Row>
            <Row label={t("booking.detail.language")}>{t(`booking.detail.languages.${r.language}`)}</Row>
            <Row label={t("booking.detail.notes")}>{r.notes ? <span className="whitespace-pre-wrap">{r.notes}</span> : t("booking.detail.noNotes")}</Row>
          </dl>
        </Card>

        <Card title={t("booking.detail.customer")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.company")}>{r.company}</Row>
            <Row label={t("booking.detail.contactName")}>{r.contactName}</Row>
            <Row label={t("booking.detail.email")}>{r.email ? <a className="text-primary underline" href={`mailto:${r.email}`}>{r.email}</a> : ""}</Row>
            <Row label={t("booking.detail.phone")}>{r.phone ? <a className="text-primary underline" href={`tel:${r.phone}`}>{r.phone}</a> : ""}</Row>
            <Row label={t("booking.detail.billingAddress")}>{r.billingAddress}</Row>
          </dl>
          <p className="rounded-md bg-secondary/50 px-3 py-2 text-sm">
            {r.matchedCustomerId ? t("booking.detail.matched") : t("booking.detail.notMatched")}
            {r.matchedCustomerId ? <> <Link className="text-primary underline" to={`/customers/${r.matchedCustomerId}`}>{t("booking.detail.viewCustomer")}</Link></> : null}
          </p>
        </Card>

        <Card title={t("booking.detail.delivery")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.deliveryAddress")}>{mapLink(r.deliveryAddress)}</Row>
            <Row label={t("booking.detail.deliveryTime")}>{r.deliveryTime}</Row>
            <Row label={t("booking.detail.pickupAddress")}>{r.pickupAddress && r.pickupAddress !== r.deliveryAddress ? mapLink(r.pickupAddress) : t("booking.detail.sameAsDelivery")}</Row>
          </dl>
        </Card>

        <Card title={t("booking.detail.insurance")}>
          <p className="text-sm">{r.hasOwnInsurance ? t("booking.detail.ownInsurance") : t("booking.detail.noOwnInsurance")}</p>
          {r.insuranceFile ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 truncate font-medium">{r.insuranceFile.originalName}</span>
              <span className="text-muted-foreground">{formatBytes(r.insuranceFile.size)}</span>
              <Button asChild size="sm" variant="outline"><a href={fileUrl(r.insuranceFile.id)} target="_blank" rel="noreferrer"><ExternalLink />{t("booking.detail.view")}</a></Button>
              <Button asChild size="sm" variant="outline"><a href={fileUrl(r.insuranceFile.id)} download={r.insuranceFile.originalName}><Download />{t("booking.detail.download")}</a></Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("booking.detail.noInsuranceFile")}</p>
          )}
        </Card>

        <Card title={t("booking.detail.estimate")}>
          {r.priceEstimate ? (
            <dl className="flex flex-col gap-2">
              <Row label={t("booking.detail.duration")}>{t("booking.detail.days", { count: r.priceEstimate.days })}</Row>
              <Row label={t("booking.detail.subtotal")}>{formatMoney(r.priceEstimate.subtotal)}</Row>
              <Row label={t("booking.detail.total")}><span className="font-medium">{formatMoney(r.priceEstimate.total)}</span></Row>
              <p className="text-xs text-muted-foreground">{t("booking.detail.taxesNote")}</p>
            </dl>
          ) : <p className="text-sm text-muted-foreground">{t("booking.detail.noEstimate")}</p>}
        </Card>

        <Card title={t("booking.detail.technical")}>
          <dl className="flex flex-col gap-2">
            <Row label={t("booking.detail.ip")}>{r.ip}</Row>
            <Row label={t("booking.detail.userAgent")}>{r.userAgent}</Row>
          </dl>
        </Card>
      </div>

      <Dialog open={declining} onOpenChange={(o) => { if (!decline.isPending) setDeclining(o); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("booking.detail.declineTitle")}</DialogTitle>
            <DialogDescription>{t("booking.detail.declineText")}</DialogDescription>
          </DialogHeader>
          <Field label={t("booking.detail.declineMessage")} hint={t("booking.detail.declineHint")}>
            <Textarea rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeclining(false)} disabled={decline.isPending}>{t("common.cancel")}</Button>
            <Button variant="destructive" onClick={() => decline.mutate()} disabled={decline.isPending}>{t("booking.detail.declineConfirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
