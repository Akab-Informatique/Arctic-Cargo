import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { Period } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DeclineDialog } from "./DeclineDialog";
import { RequestInfo } from "./RequestInfo";
import { countdown, useNow } from "./countdown";
import { rentalParams } from "./requestActions";
import "./i18n";

/** Calendar side panel for a "hold" period (pending customer booking request). */
export function HoldPanel({ period, onClose }: { period: Period | null; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const now = useNow();
  const [declining, setDeclining] = useState(false);
  const br = period?.bookingRequest ?? null;
  const canView = can("booking_requests", "view");
  const canEdit = can("booking_requests", "edit");
  const q = useQuery({ queryKey: ["booking-requests", "one", br?.id], queryFn: () => api.bookingRequests.get(br!.id), enabled: !!br && canView });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["booking-requests"] });
    void qc.invalidateQueries({ queryKey: ["periods"] });
    void qc.invalidateQueries({ queryKey: ["availability"] });
  };
  const accept = useMutation({
    mutationFn: () => api.bookingRequests.accept(br!.id),
    onSuccess: (res) => {
      toast.success(t("booking.detail.accepted"));
      refresh();
      navigate(`/rentals/new?${rentalParams(res.request, res.customerId, res.trailerId)}`);
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const extend = useMutation({
    mutationFn: () => api.bookingRequests.extend(br!.id),
    onSuccess: () => { toast.success(t("hold.extended")); refresh(); },
    onError: (e) => toast.error(
      e instanceof ApiError && e.code === "trailer_taken" ? t("hold.taken") : e instanceof ApiError && e.code === "no_hold" ? t("hold.noHold") : errorMessage(e, t),
    ),
  });

  const cd = countdown(t, period?.expiresAt ?? br?.expiresAt, now);
  const busy = accept.isPending || extend.isPending;
  const active = !q.data || q.data.status === "new";

  return (
    <>
      <Sheet open={!!period} onOpenChange={(o) => !o && onClose()}>
        <SheetContent className="overflow-y-auto sm:max-w-md">
          {period ? (
            <>
              <SheetHeader>
                <SheetTitle className="pr-8">{period.trailerUnitNumber}</SheetTitle>
                <SheetDescription className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="border border-dashed border-[#8B5CF6] bg-[#8B5CF6]/10 text-[#6d3fd6]">{t("cal.kind.hold")}</Badge>
                  {cd ? <span className={cn("text-xs", cd.urgent && "font-medium text-destructive")}>{cd.text}</span> : null}
                </SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-3 px-4">
                <p className="text-sm">{formatDateTime(period.startAt)} → {formatDateTime(period.endAt)}</p>
                {canView ? (
                  q.isLoading ? <Skeleton className="h-64 w-full" /> : q.data ? <RequestInfo r={q.data} /> : <p role="alert" className="text-sm text-destructive">{errorMessage(q.error, t)}</p>
                ) : (
                  <>
                    <p className="text-sm font-medium">{br?.company ?? period.title}</p>
                    <p className="text-xs text-muted-foreground">{t("hold.limited")}</p>
                  </>
                )}
              </div>
              <div className="mt-auto flex flex-col gap-2 border-t p-4">
                {canView && br ? (
                  <Button asChild variant="outline"><Link to={`/booking-requests/${br.id}`}><ExternalLink />{t("hold.viewRequest")}</Link></Button>
                ) : null}
                {canEdit && br && active ? (
                  <>
                    <Button onClick={() => accept.mutate()} disabled={busy}>{t("booking.detail.accept")}</Button>
                    <Button variant="outline" onClick={() => extend.mutate()} disabled={busy}>{t("hold.extend")}</Button>
                    <Button variant="outline" onClick={() => setDeclining(true)} disabled={busy}>{t("booking.detail.decline")}</Button>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
      {br ? <DeclineDialog id={br.id} open={declining} onOpenChange={setDeclining} onDone={() => { refresh(); onClose(); }} /> : null}
    </>
  );
}
