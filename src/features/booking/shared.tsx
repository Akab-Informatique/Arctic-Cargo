import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { BookingRequestStatus, BookingRequestType } from "@/lib/types";
import "./i18n";

export const STATUSES: BookingRequestStatus[] = ["new", "accepted", "declined", "cancelled", "expired"];

const CLASS: Record<BookingRequestStatus, string> = {
  expired: "bg-[#ede9f6] text-[#4b3a7a] border-[#a594d0]",
  new: "bg-[#e6f2fb] text-[#1b4d73] border-[#67B1E2]",
  accepted: "bg-[#e3f4e8] text-[#1e6b3a] border-[#4caf73]",
  declined: "bg-[#fbe4e4] text-[#9b2c2c] border-[#d13b3b]",
  cancelled: "bg-[#c9d3dc] text-[#333] border-[#b0bdc9]",
  expired: "bg-[#c9d3dc] text-[#333] border-[#b0bdc9]",
};

export function RequestStatusBadge({ status }: { status: BookingRequestStatus }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn("border", CLASS[status])}>{t(`booking.status.${status}`)}</Badge>;
}

export function RequestTypeBadge({ type }: { type: BookingRequestType }) {
  const { t } = useTranslation();
  if (type !== "callback") return null;
  return <Badge variant="outline" className="border border-[#F2B33D] bg-[#fff4d6] text-[#7a5200]">{t("booking.type.callback")}</Badge>;
}
