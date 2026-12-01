import { fromLocalInput } from "@/lib/format";
import type { BookingRequest } from "@/lib/types";

/** Query string that prefills the rental form from a request (trailerId only when known). */
export function rentalParams(
  r: Pick<BookingRequest, "id" | "modelId" | "startDate" | "endDate" | "deliveryTime" | "deliveryAddress" | "pickupAddress">,
  customerId: string | null,
  trailerId?: string | null,
): string {
  const p = new URLSearchParams({
    modelId: r.modelId,
    start: fromLocalInput(`${r.startDate}T${r.deliveryTime || "10:00"}`),
    end: fromLocalInput(`${r.endDate}T10:00`),
    deliveryAddress: r.deliveryAddress,
    pickupAddress: r.pickupAddress || r.deliveryAddress,
    requestId: r.id,
  });
  if (customerId) p.set("customerId", customerId);
  if (trailerId) p.set("trailerId", trailerId);
  return p.toString();
}
