import { fromLocalInput } from "@/lib/format";
import type { BookingRequest } from "@/lib/types";

/** Never throws (a malformed date or time must not crash the page that renders the link). */
function safeIso(local: string): string {
  try { return fromLocalInput(local); } catch { return ""; }
}

/** Query string that prefills the rental form from a request (trailerId only when known). */
export function rentalParams(
  r: Pick<BookingRequest, "id" | "modelId" | "startDate" | "endDate" | "deliveryTime" | "deliveryAddress"> & { options?: { id: string; quantity: number }[] },
  customerId: string | null,
  trailerId?: string | null,
): string {
  const p = new URLSearchParams({
    modelId: r.modelId,
    start: safeIso(`${r.startDate}T${/^\d{1,2}:\d{2}/.test(r.deliveryTime ?? "") ? r.deliveryTime.slice(0, 5).padStart(5, "0") : "10:00"}`),
    end: safeIso(`${r.endDate}T10:00`),
    deliveryAddress: r.deliveryAddress,
    requestId: r.id,
  });
  const opts = (r.options ?? []).filter((o) => o.quantity > 0);
  if (opts.length) p.set("options", JSON.stringify(opts));
  if (customerId) p.set("customerId", customerId);
  if (trailerId) p.set("trailerId", trailerId);
  return p.toString();
}
