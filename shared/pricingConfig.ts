// Pricing configuration shared by the API and the UI. One published version = the single source of truth for every price.
import type { Geometry } from "geojson";

export type ZoneGeometry = Extract<Geometry, { type: "Polygon" | "MultiPolygon" }>;

export type DeliveryMode = "zone" | "km" | "zone_plus_km" | "max_of_zone_and_km";
export const DELIVERY_MODES: DeliveryMode[] = ["zone", "km", "zone_plus_km", "max_of_zone_and_km"];

/** Rounding applied to the rental amount and delivery fee (before taxes). */
export type RoundingRule = "none" | "dollar" | "five" | "ten";
export const ROUNDING_RULES: RoundingRule[] = ["none", "dollar", "five", "ten"];

export type Rates = {
  weeklyMin: number; // $ for 1..7 days
  extraDay: number; // $ per day after 7 days
  month: number; // first month (30 days)
  extraMonth: number; // each additional month
  cleaning: number;
  insurancePct: number; // % of the rental amount, waived with proof of insurance
  depositPct: number;
  balanceHoursBeforeStart: number;
  taxesEnabled: boolean;
  tpsPct: number;
  tvqPct: number;
  rounding: RoundingRule;
  quoteValidDays: number;
  /** INTERNAL: card-fee markup (%) included in every computed price, never shown to customers. Missing on older versions = 3. */
  cardFeePct?: number;
};

export type ModelOverride = Partial<Pick<Rates, "weeklyMin" | "extraDay" | "month" | "extraMonth" | "cleaning">>;
export const MODEL_OVERRIDE_KEYS = ["weeklyMin", "extraDay", "month", "extraMonth", "cleaning"] as const;

export type SeasonRange = {
  id: string;
  name: string;
  /** recurring = every year, dates are "MM-DD" (may wrap over New Year); otherwise full "YYYY-MM-DD". Both ends inclusive. */
  recurring: boolean;
  start: string;
  end: string;
  /** % added to the rental amount for the days inside the range (negative = discount). */
  pct: number;
};

export type Depot = { id: string; name: string; lat: number; lng: number };

export type DeliveryZone = {
  id: string; // = legacy delivery_zones.id for migrated zones
  name: string;
  color: string; // #RRGGBB
  fee: number; // $ (covers the round trip when roundTrip is on)
  priority: number; // higher wins when zones overlap
  active: boolean;
  notes: string;
  geometry: ZoneGeometry | null; // null = "à dessiner" (ignored by the engine)
};

export type DeliveryConfig = {
  mode: DeliveryMode;
  perKmRate: number; // $ per km
  roundTrip: boolean; // km billed twice
  minFee: number; // minimum delivery fee in km modes
  roadFactor: number; // haversine x factor when Google routes are not available
  fsaBoundaryKm: number; // FSA precision + within N km of a zone boundary => callback
  maxRadiusKm: number; // service radius around the depots (km modes) and map circle
  depots: Depot[];
  zones: DeliveryZone[];
};

/** Paid add-on ("option") of a rental, part of the versioned pricing configuration. */
export type OptionBilling = "flat" | "per_day";
export const OPTION_BILLINGS: OptionBilling[] = ["flat", "per_day"];
export type PricingOption = {
  id: string;
  name: { fr: string; en: string };
  description: { fr: string; en: string };
  price: number; // $ per unit (per rental, or per day)
  billing: OptionBilling; // flat = once per rental, per_day = x billable days
  maxQuantity: number; // 1 = checkbox, > 1 = quantity stepper with a maximum, 0 = quantity stepper without maximum
  taxable: boolean;
  active: boolean;
  sortOrder: number;
};
/** What a client / staff member selects: only ids and quantities, prices are always recomputed by the server. */
export type SelectedOption = { id: string; quantity: number };

export const DEFAULT_OPTIONS: PricingOption[] = [
  {
    id: "extra-cable",
    name: { fr: "Rallonge supplémentaire (20 pi)", en: "Extra extension cord (20 ft)" },
    description: {
      fr: "Une rallonge est incluse avec la remorque. Ajoutez une rallonge de 20 pi si la prise est plus loin.",
      en: "One extension cord is included with the trailer. Add a 20 ft extension cord if the outlet is farther away.",
    },
    price: 100, billing: "flat", maxQuantity: 0, taxable: true, active: true, sortOrder: 20,
  },
  {
    id: "padlock",
    name: { fr: "Cadenas", en: "Padlock" },
    description: {
      fr: "Cadenas pour verrouiller la porte pendant la location.",
      en: "Padlock to lock the door during the rental.",
    },
    price: 8.95, billing: "flat", maxQuantity: 1, taxable: true, active: true, sortOrder: 30,
  },
];

/** Default card-fee markup (%) when a stored version predates the setting. */
export const DEFAULT_CARD_FEE_PCT = 3;
/** Price the customer actually pays for an entered (base) amount: markup included, rounded to the cent. Single source for the engine and every screen. */
export const withCardFee = (amount: number, feePct: number | undefined = DEFAULT_CARD_FEE_PCT): number => {
  const c = Math.round(amount * 100);
  return (feePct ? Math.round((c * (100 + feePct)) / 100) : c) / 100;
};

export type PricingConfig = {
  rates: Rates;
  modelOverrides: Record<string, ModelOverride>; // by trailer model id
  highSeason: { enabled: boolean; ranges: SeasonRange[] };
  delivery: DeliveryConfig;
  disclaimer: { fr: string; en: string };
  /** Optional on data stored before options existed: always read through `optionsOf`. */
  options?: PricingOption[];
};

export const optionsOf = (c: Pick<PricingConfig, "options">): PricingOption[] => c.options ?? [];

export const DEFAULT_DISCLAIMER = {
  fr: "Cette soumission est fournie à titre indicatif seulement et ne constitue pas un engagement de la part d'Arctic Cargo. Les prix, la disponibilité et les frais de livraison peuvent changer sans préavis et sont confirmés uniquement lors de la validation de votre réservation par notre équipe. Taxes applicables en sus, sauf indication contraire.",
  en: "This quote is provided for information only and does not constitute a commitment by Arctic Cargo. Prices, availability and delivery fees are subject to change without notice and are confirmed only when our team validates your booking. Applicable taxes extra unless otherwise stated.",
};

export const DEFAULT_DEPOTS: Depot[] = [
  { id: "depot-saint-jerome", name: "Saint-Jérôme", lat: 45.7804, lng: -74.0036 },
  { id: "depot-lanoraie", name: "Lanoraie", lat: 45.9592, lng: -73.2139 },
];

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  rates: {
    weeklyMin: 700, extraDay: 100, month: 1700, extraMonth: 1500, cleaning: 60, insurancePct: 16, depositPct: 25,
    balanceHoursBeforeStart: 48, taxesEnabled: true, tpsPct: 5, tvqPct: 9.975, rounding: "none", quoteValidDays: 7, cardFeePct: 3,
  },
  modelOverrides: {},
  highSeason: { enabled: false, ranges: [] },
  delivery: {
    mode: "zone", perKmRate: 2, roundTrip: true, minFee: 0, roadFactor: 1.25, fsaBoundaryKm: 5, maxRadiusKm: 150,
    depots: DEFAULT_DEPOTS, zones: [],
  },
  disclaimer: DEFAULT_DISCLAIMER,
  options: DEFAULT_OPTIONS,
};

export type PricingVersionStatus = "draft" | "published" | "archived";
export type PricingVersion = {
  id: string;
  status: PricingVersionStatus;
  data: PricingConfig;
  notes: string;
  createdBy: string | null;
  createdByName: string | null;
  publishedBy: string | null;
  publishedByName: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type GeoPrecision = "address" | "postal" | "fsa";
export type GeoResult = {
  ok: boolean;
  postalCode: string | null; // normalised A1A 1A1
  lat: number | null;
  lng: number | null;
  precision: GeoPrecision | null;
  source: "cache" | "google" | "fsa" | null;
  label?: string;
  reason?: string; // when !ok
};

export type DeliveryOutcome =
  | { outcome: "priced"; fee: number; mode: DeliveryMode; zoneId: string | null; zoneName: string | null; km: number | null; kmSource: "google" | "estimate" | null; depot: string | null; precision: GeoPrecision | null }
  | { outcome: "callback"; reason: "geocode_failed" | "outside_zones" | "near_boundary" | "no_zones_drawn" | "outside_radius" | "bad_postal_code"; km?: number | null };

/** Disclaimer text for a language. */
export const disclaimerFor = (c: Pick<PricingConfig, "disclaimer">, lang: string) => (lang === "en" ? c.disclaimer.en : c.disclaimer.fr);
