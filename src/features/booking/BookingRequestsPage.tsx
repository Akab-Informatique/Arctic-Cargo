import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatDateTime } from "@/lib/format";
import type { BookingRequest, BookingRequestStatus, BookingRequestType } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBox } from "@/features/calendar/shared";
import { RequestStatusBadge, RequestTypeBadge, STATUSES } from "./shared";
import { countdown, useNow } from "./countdown";
import "./i18n";

const PAGE = 25;

function HoldLine({ r, now }: { r: BookingRequest; now: number }) {
  const { t } = useTranslation();
  if (r.status !== "new" || !r.holdExpiresAt) return null;
  const c = countdown(t, r.holdExpiresAt, now);
  return c ? <span className={c.urgent ? "block text-xs font-medium text-destructive" : "block text-xs text-muted-foreground"}>{c.text}</span> : null;
}

export default function BookingRequestsPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<BookingRequestStatus | "all">("new");
  const [type, setType] = useState<BookingRequestType | "all">("all");
  const [offset, setOffset] = useState(0);
  const now = useNow();
  const q = useQuery({
    queryKey: ["booking-requests", "list", status, type, offset],
    queryFn: () => api.bookingRequests.list({ status: status === "all" ? undefined : status, type: type === "all" ? undefined : type, limit: PAGE, offset }),
    refetchInterval: 60_000,
  });
  const models = useQuery({ queryKey: ["models", "all"], queryFn: () => api.models.list(), staleTime: 5 * 60_000 });
  const modelName = (id: string) => models.data?.find((m) => m.id === id)?.name ?? "—";
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const pick = (s: BookingRequestStatus | "all") => { setStatus(s); setOffset(0); };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div>
        <h1 className="text-2xl">{t("booking.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("booking.subtitle")}</p>
      </div>

      <div role="group" aria-label={t("booking.filterStatus")} className="flex flex-wrap gap-2">
        {(["all", ...STATUSES] as const).map((s) => (
          <Button key={s} type="button" size="sm" variant={status === s ? "default" : "outline"} aria-pressed={status === s} onClick={() => pick(s)}>
            {s === "all" ? t("booking.all") : t(`booking.status.${s}`)}
          </Button>
        ))}
      </div>

      <div role="group" aria-label={t("booking.filterType")} className="flex flex-wrap gap-2">
        {(["all", "booking", "callback"] as const).map((k) => (
          <Button key={k} type="button" size="sm" variant={type === k ? "secondary" : "ghost"} aria-pressed={type === k} onClick={() => { setType(k); setOffset(0); }}>
            {k === "all" ? t("booking.allTypes") : t(`booking.type.${k}`)}
          </Button>
        ))}
      </div>

      {q.isLoading ? (
        <div className="flex flex-col gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
      ) : q.isError ? (
        <ErrorBox message={errorMessage(q.error, t) || t("booking.loadError")} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <p className="rounded-lg border bg-card p-8 text-center text-muted-foreground">{t("booking.empty")}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2 md:hidden">
            {items.map((r) => (
              <li key={r.id}>
                <Link to={`/booking-requests/${r.id}`} className="flex flex-col gap-1 rounded-lg border bg-card p-3 hover:bg-accent/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{r.company || r.contactName}</span>
                    <span className="flex items-center gap-1"><RequestTypeBadge type={r.type} requestOnly={r.priceEstimate?.callback === "request_only"} /><RequestStatusBadge status={r.status} /></span>
                  </div>
                  <span className="text-sm">{r.modelName ?? modelName(r.modelId)}{r.trailerUnitNumber ? ` · ${r.trailerUnitNumber}` : ""}{r.quote ? ` · ${r.quote.number}` : ""}</span>
                  <HoldLine r={r} now={now} />
                  <span className="text-sm text-muted-foreground">{formatDate(r.startDate)} → {formatDate(r.endDate)}</span>
                  <span className="text-xs text-muted-foreground">{t("booking.received")} {formatDateTime(r.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-left">
                <tr>
                  {["received", "company", "model", "dates"].map((k) => <th key={k} scope="col" className="px-3 py-2 font-medium">{t(`booking.${k}`)}</th>)}
                  <th scope="col" className="px-3 py-2 font-medium">{t("booking.statusCol")}</th>
                  <th scope="col" className="px-3 py-2"><span className="sr-only">{t("booking.open")}</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="border-t hover:bg-accent/30">
                    <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(r.createdAt)}</td>
                    <td className="px-3 py-2"><div className="font-medium">{r.company || r.contactName}</div><div className="text-xs text-muted-foreground">{r.company ? r.contactName : ""}{r.phone ? `${r.company ? " · " : ""}${r.phone}` : ""}</div></td>
                    <td className="px-3 py-2">{r.modelName ?? modelName(r.modelId)}{r.trailerUnitNumber ? <div className="text-xs text-muted-foreground">{t("booking.unit")} {r.trailerUnitNumber}</div> : null}{r.quote ? <div className="text-xs text-muted-foreground">{r.quote.number}</div> : null}<HoldLine r={r} now={now} /></td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.startDate)} → {formatDate(r.endDate)}</td>
                    <td className="px-3 py-2"><span className="flex flex-wrap items-center gap-1"><RequestTypeBadge type={r.type} requestOnly={r.priceEstimate?.callback === "request_only"} /><RequestStatusBadge status={r.status} /></span></td>
                    <td className="px-3 py-2 text-right"><Button asChild size="sm" variant="outline"><Link to={`/booking-requests/${r.id}`}>{t("booking.open")}</Link></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>{t("booking.count", { count: total })}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t("booking.prev")}</Button>
              <Button size="sm" variant="outline" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>{t("booking.next")}</Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
