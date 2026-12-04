import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { BookingRequestStatus, BookingRequestType } from "@/lib/types";
import "./i18n";

export const STATUSES: BookingRequestStatus[] = ["new", "accepted", "declined", "cancelled", "expired"];

const CLASS: Record<BookingRequestStatus, string> = {
  expired: "bg-[#ede9f6] text-[#4b3a7a] border-[#a594d0]",
  new: "bg-primary/15 text-brand-deep border-primary/60",
  accepted: "bg-success/10 text-success border-success/40",
  declined: "bg-destructive/10 text-[#9b2c2c] border-destructive/50",
  cancelled: "bg-[#c9d3dc] text-[#333] border-[#b0bdc9]",
};

export function RequestStatusBadge({ status }: { status: BookingRequestStatus }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn("border", CLASS[status])}>{t(`booking.status.${status}`)}</Badge>;
}

export function RequestTypeBadge({ type, requestOnly }: { type: BookingRequestType; requestOnly?: boolean }) {
  const { t } = useTranslation();
  if (type !== "callback") return null;
  return <Badge variant="outline" className="border border-[#F2B33D] bg-[#fff4d6] text-[#7a5200]">{requestOnly ? t("booking.type.requestOnly") : t("booking.type.callback")}</Badge>;
}
