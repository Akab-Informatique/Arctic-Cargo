import type { ZoneGeometry } from "../../../shared/pricingConfig";

export type UnitStatus = "rented" | "delivery_today" | "pickup_today" | "depot";
export type FleetUnit = {
  trailerId: string; unitNumber: string; kind: "trailer" | "box"; modelName: string; unitStatus: string; status: UnitStatus;
  located: boolean; lat: number | null; lng: number | null; source: "adresse" | "gps" | "depot" | null; overdue: boolean;
  rental: { id: string; company: string; city: string; address: string; startAt: string; endAt: string; deliveryAt: string | null; pickupAt: string | null } | null;
};
export type FleetMapData = {
  date: string; today: string; depot: { lat: number; lng: number; label: string }; units: FleetUnit[]; pendingGeocode: number;
  zones: { mode: string; radiusKm: number; depots: { id: string; name: string; lat: number; lng: number }[]; list: { id: string; name: string; color: string; geometry: ZoneGeometry }[] };
};
export const STATUS_COLOR: Record<UnitStatus, string> = { rented: "#2563eb", delivery_today: "#16a34a", pickup_today: "#d97706", depot: "#64748b" };
