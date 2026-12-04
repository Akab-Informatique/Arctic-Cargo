import type { ReactNode } from "react";
import { Download, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { fileUrl } from "@/lib/api";
import { formatBytes, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import type { BookingRequestDetail } from "@/lib/types";
import { Button } from "@/components/ui/button";
import "./i18n";
import { useOptionLabels } from "@/features/calendar/RentalOptions";
import "@/features/calendar/i18n.options";

function Row({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children || "—"}</dd>
    </div>
  );
}

const maps = (a: string) =>
  a ? <a className="text-primary underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`}>{a}</a> : "";

/** Compact list of every submitted field (used in the calendar side panel). */
export function RequestInfo({ r }: { r: BookingRequestDetail }) {
  const { t, i18n } = useTranslation();
  const optionLabels = useOptionLabels(r.options, i18n.language === "en" ? "en" : "fr");
  const d = "booking.detail.";
  return (
    <dl className="flex flex-col gap-3">
      <Row label={t(`${d}model`)}>{r.modelName}</Row>
      <Row label={t("hold.unit")}>{r.trailerUnitNumber}</Row>
      <Row label={t(`${d}start`)}>{formatDate(r.startDate)}</Row>
      <Row label={t(`${d}end`)}>{formatDate(r.endDate)}</Row>
      <Row label={t(`${d}company`)}>{r.company}</Row>
      <Row label={t(`${d}contactName`)}>{r.contactName}</Row>
      <Row label={t(`${d}email`)}>{r.email ? <a className="text-primary underline" href={`mailto:${r.email}`}>{r.email}</a> : ""}</Row>
      <Row label={t(`${d}phone`)}>{r.phone ? <a className="text-primary underline" href={`tel:${r.phone}`}>{r.phone}</a> : ""}</Row>
      <Row label={t(`${d}billingAddress`)}>{r.billingAddress}</Row>
      <Row label={t(`${d}deliveryAddress`)}>{maps(r.deliveryAddress)}</Row>
      <Row label={t(`${d}deliveryTime`)}>{r.deliveryTime}</Row>
      <Row label={t(`${d}pickupAddress`)}>{t(`${d}sameAsDelivery`)}</Row>
      <Row label={t(`${d}insurance`)}>
        <span>{r.hasOwnInsurance ? t("common.yes") : t("common.no")}</span>
        {r.insuranceFile ? (
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <span className="truncate">{r.insuranceFile.originalName}</span>
            <span className="text-xs text-muted-foreground">{formatBytes(r.insuranceFile.size)}</span>
            <Button asChild size="xs" variant="outline"><a href={fileUrl(r.insuranceFile.id)} target="_blank" rel="noreferrer"><ExternalLink />{t(`${d}view`)}</a></Button>
            <Button asChild size="xs" variant="outline"><a href={fileUrl(r.insuranceFile.id)} download={r.insuranceFile.originalName}><Download />{t(`${d}download`)}</a></Button>
          </span>
        ) : null}
      </Row>
      {optionLabels.length ? <Row label={t("rentalOptions.title")}>{optionLabels.join(", ")}</Row> : null}
      <Row label={t(`${d}notes`)}>{r.notes ? <span className="whitespace-pre-wrap">{r.notes}</span> : ""}</Row>
      <Row label={t(`${d}estimate`)}>{r.priceEstimate && r.priceEstimate.total != null ? `${formatMoney(r.priceEstimate.total)} · ${t(`${d}days`, { count: r.priceEstimate.days })}` : ""}</Row>
      <Row label={t(`${d}receivedAt`)}>{formatDateTime(r.createdAt)}</Row>
    </dl>
  );
}
