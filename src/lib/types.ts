import type { PermissionKey, PermissionOverride } from "@shared/permissions";

export type { PermissionKey, PermissionOverride };

/** ISO timestamp string */
export type ISODateTime = string;
/** YYYY-MM-DD */
export type ISODate = string;

// ---------- auth / users ----------
export interface MeUser {
  id: string;
  email: string;
  name: string;
  kind: string;
  roleId: string;
  roleName: string;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  requireTotp: boolean;
  lastLoginAt: ISODateTime | null;
}
export interface Me {
  user: MeUser;
  permissions: string[];
}
export interface TotpSetup {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  kind?: string;
  roleId: string;
  roleName?: string;
  active?: boolean;
  deactivatedAt?: ISODateTime | null;
  totpEnabled?: boolean;
  mustChangePassword?: boolean;
  lastLoginAt?: ISODateTime | null;
  overrides?: PermissionOverride[];
}
export interface UserInput {
  email: string;
  name: string;
  roleId: string;
}
export interface Role {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  requireTotp: boolean;
  system?: boolean;
  userCount?: number;
}
export interface RoleInput {
  name: string;
  description: string;
  permissions: string[];
  requireTotp: boolean;
}
export interface PermissionsCatalog {
  modules: string[];
  actions: string[];
  flags: string[];
}

// ---------- audit / settings ----------
export interface AuditItem {
  id: string;
  at: ISODateTime;
  userId: string | null;
  userEmail: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: unknown;
  ip: string | null;
}
export interface AuditFilters {
  limit?: number;
  offset?: number;
  userId?: string;
  entity?: string;
  action?: string;
  from?: string;
  to?: string;
}
export interface AuditPage {
  items: AuditItem[];
  total: number;
}
export type Settings = Record<string, string>;

// ---------- files ----------
export interface FileRecord {
  id: string;
  originalName: string;
  mime: string;
  size: number;
  createdAt: ISODateTime;
}

// ---------- fleet ----------
export interface ModelPricing {
  weeklyMin?: number;
  extraDay?: number;
  month?: number;
  extraMonth?: number;
  cleaning?: number;
}
export interface TrailerModelInput {
  name: string;
  description: string | null;
  lengthFt: number | null;
  widthFt: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  capacityNotes: string | null;
  publicVisible?: boolean;
  kind?: "trailer" | "box";
  publicMode?: "bookable" | "request_only";
  staffNote?: string;
  pricing?: ModelPricing | null;
}
export interface TrailerModel extends TrailerModelInput {
  id: string;
  photos?: FileRecord[];
}

export type Depot = "saint-jerome" | "lanoraie";
export const DEPOTS: Depot[] = ["saint-jerome", "lanoraie"];

export type TrailerStatus = "available" | "rented" | "maintenance" | "out_of_service";
export const TRAILER_STATUSES: TrailerStatus[] = ["available", "rented", "maintenance", "out_of_service"];

export interface TrailerInput {
  unitNumber: string;
  modelId: string | null;
  vin: string | null;
  plate: string | null;
  year: number | null;
  reeferBrand: string | null;
  reeferModel: string | null;
  reeferSerial: string | null;
  reeferEngineHours: number | null;
  status: TrailerStatus;
  homeLocation: string | null;
  depot?: Depot | null;
  notes: string | null;
  archived?: boolean;
}
export interface Trailer extends TrailerInput {
  id: string;
  archived: boolean;
  createdAt?: ISODateTime;
  updatedAt?: ISODateTime;
}
export interface TrailerRow extends Trailer {
  modelName: string | null;
  photoCount: number;
  firstPhotoId: string | null;
}
export interface TrailerDetail extends Trailer {
  model: TrailerModel | null;
  photos: FileRecord[];
  documents: TrailerDocument[];
  currentRental: Rental | null;
  nextRental: Rental | null;
}
export interface TrailerFilters {
  status?: TrailerStatus;
  modelId?: string;
  search?: string;
  archived?: boolean | "all";
}

// ---------- documents ----------
export type DocumentType = "registration" | "insurance" | "inspection_certificate" | "other";
export const DOCUMENT_TYPES: DocumentType[] = ["registration", "insurance", "inspection_certificate", "other"];
export interface TrailerDocument {
  id: string;
  trailerId: string;
  type: DocumentType;
  title: string;
  fileId: string;
  issuedAt: ISODate | null;
  expiresAt: ISODate | null;
}
export interface DocumentFilters {
  trailerId?: string;
  type?: DocumentType;
  expiringWithinDays?: number;
}
export interface DocumentUploadInput {
  file: File;
  type: DocumentType;
  title: string;
  issuedAt?: ISODate | null;
  expiresAt?: ISODate | null;
}
export type DocumentPatch = Partial<Pick<TrailerDocument, "type" | "title" | "issuedAt" | "expiresAt">>;

// ---------- maintenance ----------
export interface MaintenanceRecordInput {
  trailerId: string;
  performedAt: ISODate;
  type: string;
  description: string | null;
  cost: number | null;
  engineHours: number | null;
  performedBy: string | null;
}
export interface MaintenanceRecord extends MaintenanceRecordInput {
  id: string;
}

export type MaintenanceDueType = "annual_inspection_saaq" | "reefer_service" | "tires_brakes" | "other";
export const MAINTENANCE_DUE_TYPES: MaintenanceDueType[] = ["annual_inspection_saaq", "reefer_service", "tires_brakes", "other"];
export type MaintenanceDueStatus = "open" | "completed" | "overdue";
export interface MaintenanceDueInput {
  trailerId: string;
  type: MaintenanceDueType;
  title: string;
  dueDate: ISODate | null;
  dueEngineHours: number | null;
}
export interface MaintenanceDue extends MaintenanceDueInput {
  id: string;
  completedAt: ISODate | null;
}
export interface MaintenanceDueFilters {
  trailerId?: string;
  status?: MaintenanceDueStatus;
}
export interface CompleteDueInput {
  completedAt?: ISODate;
  createRecord?: boolean;
}

// ---------- customers ----------
export interface CustomerInput {
  company: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
}
export interface Customer extends CustomerInput {
  id: string;
  insuranceExpiresAt?: ISODate | null;
  insuranceFile?: FileRecord | null;
  insuranceValid?: boolean;
}
export interface CustomerHistoryRental {
  id: string;
  trailerId: string;
  trailerUnitNumber: string;
  startAt: ISODateTime;
  endAt: ISODateTime;
  status: RentalStatus;
  total: number;
  depositAmount: number;
  depositDue: number;
  amountPaid: number;
  balanceDue: number;
  balanceDueAt: ISODateTime | null;
  paymentStatus: PaymentStatus;
}
export interface CustomerHistory {
  rentals: CustomerHistoryRental[];
  totals: { count: number; revenue: number; paid: number; outstanding: number; cancelled: number };
}

// ---------- delivery zones / pricing ----------
export interface DeliveryZoneInput {
  name: string;
  depot: string;
  fee: number;
  travelMinutes: number;
  active: boolean;
}
export interface DeliveryZone extends DeliveryZoneInput {
  id: string;
}
export type QuoteLineKind = "base" | "extra_days" | "month" | "extra_months" | "season" | "cleaning" | "insurance" | "delivery" | "option" | "adjustment" | "manual" | "tps" | "tvq";
export interface QuoteLine {
  kind: QuoteLineKind;
  optionId?: string;
  name?: { fr: string; en: string };
  quantity: number;
  unitAmount: number;
  amount: number;
  note?: string;
  overridden?: boolean;
  computedAmount?: number;
}
/** Staff overrides (amounts in $, before taxes). */
export interface PriceOverrides {
  lines?: Record<string, number>;
  adjustment?: number | null;
  subtotalOverride?: number | null;
  reason?: string;
}
export interface Quote {
  days: number;
  lines: QuoteLine[];
  rentalBase: number;
  insuranceWaived: boolean;
  subtotal: number;
  tps: number;
  tvq: number;
  total: number;
  deposit: number;
  balance: number;
  balanceDueAt: ISODateTime | null;
  rules?: unknown;
  overrides?: PriceOverrides;
  computedSubtotal?: number;
  computedTotal?: number;
  manual?: boolean;
  overrideWarning?: string[];
}
export interface QuoteInput {
  modelId?: string;
  trailerId?: string;
  startAt: ISODateTime;
  endAt: ISODateTime;
  zoneId: string | null;
  hasInsuranceProof: boolean;
  options?: { id: string; quantity: number }[];
  priceOverrides?: PriceOverrides | null;
  manual?: boolean;
}

// ---------- payments ----------
export type PaymentStatus = "unpaid" | "deposit_paid" | "paid" | "overdue";
export type PaymentKind = "deposit" | "balance" | "refund" | "other";
export type PaymentMethod = "cash" | "cheque" | "transfer" | "card" | "stripe" | "other";
export const PAYMENT_KINDS: PaymentKind[] = ["deposit", "balance", "refund", "other"];
export const PAYMENT_METHODS: PaymentMethod[] = ["cash", "cheque", "transfer", "card", "stripe", "other"];
export interface Payment {
  id: string;
  kind: PaymentKind;
  amount: number;
  method: PaymentMethod;
  paidAt: ISODateTime;
  reference: string | null;
  notes: string | null;
  recordedBy: string | null;
}
export interface PaymentInput {
  kind: PaymentKind;
  amount: number;
  method: PaymentMethod;
  paidAt?: ISODateTime;
  reference: string;
  notes: string;
}
export interface RentalFinance {
  total: number;
  depositAmount: number;
  depositDue: number;
  amountPaid: number;
  balanceDue: number;
  balanceDueAt: ISODateTime | null;
  paymentStatus: PaymentStatus;
}
export interface RentalPayments {
  payments: Payment[];
  finance: RentalFinance;
  transfer?: { requested: boolean; bankConfigured: boolean; removeCardFee: boolean; info: { deposit?: number; feeRemoved?: boolean } | null };
}
export interface TransferInput { amount: number; paidAt?: ISODateTime; note: string; kind: "deposit" | "balance" | "other" }

// ---------- scheduling ----------
export type PeriodKind = "rental" | "maintenance" | "block" | "hold";
export interface Period {
  id: string;
  trailerId: string;
  trailerUnitNumber: string;
  kind: PeriodKind;
  startAt: ISODateTime;
  endAt: ISODateTime;
  title: string | null;
  notes: string | null;
  rentalId: string | null;
  rental?: { id: string; customerCompany: string; status: RentalStatus; turnaroundHours?: number | null; paymentStatus?: PaymentStatus; heldAt?: ISODateTime | null; contractSentAt?: ISODateTime | null; contractSignedAt?: ISODateTime | null; depositPaidAt?: ISODateTime | null } | null;
  /** Holds only (kind "hold"). */
  expiresAt?: ISODateTime | null;
  bookingRequest?: { id: string; company: string; contactName: string; status: BookingRequestStatus; expiresAt: ISODateTime | null } | null;
}
export interface PeriodInput {
  trailerId: string;
  kind: "maintenance" | "block";
  startAt: ISODateTime;
  endAt: ISODateTime;
  title: string | null;
  notes: string | null;
  force?: boolean;
}
export type PeriodPatch = Partial<PeriodInput>;
export interface PeriodRange {
  start: string;
  end: string;
  trailerId?: string;
}

export type RentalStatus = "tentative" | "confirmed" | "delivered" | "picked_up" | "closed" | "cancelled";
export const RENTAL_STATUSES: RentalStatus[] = ["tentative", "confirmed", "delivered", "picked_up", "closed", "cancelled"];
export interface RentalInput {
  customerId: string;
  trailerId: string;
  startAt: ISODateTime;
  endAt: ISODateTime;
  status: RentalStatus;
  deliveryAddress: string | null;
  deliveryAt: ISODateTime | null;
  pickupAddress: string | null;
  pickupAt: ISODateTime | null;
  deliveryAssignedTo: string | null;
  pickupAssignedTo: string | null;
  priceNotes: string | null;
  notes: string | null;
  zoneId?: string | null;
  hasInsuranceProof?: boolean;
  totalOverride?: number | null;
  totalOverrideReason?: string | null;
  priceOverrides?: PriceOverrides | null;
  turnaroundHours?: number | null;
  quoteId?: string | null;
  options?: { id: string; quantity: number }[];
  force?: boolean;
}
export type DepositSendBlock = "zero_total" | "stripe_not_configured" | "mail_not_configured" | "no_email" | "nothing_due" | "cancelled" | "amount_too_small";
export interface DepositLinkStatus {
  canSend: boolean; reason: DepositSendBlock | null; email: string; amount: number; language: "fr" | "en"; total: number;
  sentAt: ISODateTime | null; sentTo: string | null;
}
export interface Rental extends Omit<RentalInput, "force">, Partial<RentalFinance> {
  id: string;
  depositLinkSentAt?: ISODateTime | null;
  depositLinkSentTo?: string | null;
  heldAt?: ISODateTime | null;
  contractSentAt?: ISODateTime | null;
  contractSignedAt?: ISODateTime | null;
  depositPaidAt?: ISODateTime | null;
  customerCompany?: string;
  trailerUnitNumber?: string;
  insuranceFileId?: string | null;
  pricing?: Quote | null;
}
export interface RentalFilters {
  status?: RentalStatus;
  customerId?: string;
  trailerId?: string;
  start?: string;
  end?: string;
}

export interface Conflict {
  id: string;
  kind: PeriodKind;
  startAt: ISODateTime;
  endAt: ISODateTime;
  title: string | null;
  rentalId: string | null;
}

export interface AvailableTrailer extends Trailer {
  modelName: string | null;
}
export interface AvailabilityQuery {
  start: string;
  end: string;
  modelId?: string;
  depot?: Depot;
}
export interface DailyAvailability {
  date: string;
  available: number;
  total: number;
}
export interface PartialTrailer extends AvailableTrailer {
  freeDays: number;
  totalDays: number;
  conflicts: { id: string; kind: "rental" | "maintenance" | "block" | "hold"; startAt: ISODateTime; endAt: ISODateTime; title: string }[];
}

export type AgendaType = "delivery" | "pickup";
export interface AgendaEvent {
  type: AgendaType;
  at: ISODateTime;
  rentalId: string;
  rentalStatus: RentalStatus;
  customerId: string;
  customerCompany: string;
  customerContactName: string;
  customerPhone: string;
  trailerId: string;
  trailerUnitNumber: string;
  address: string | null;
  assignedTo: string | null;
  paymentStatus?: PaymentStatus;
}

export interface Dashboard {
  trailersByStatus: Record<TrailerStatus, number>;
  rentalsToday: number;
  rentalsThisWeek: number;
  upcoming: AgendaEvent[];
  maintenanceDue: (MaintenanceDue & { trailerUnitNumber: string; overdue: boolean })[];
  documentsExpiring: (TrailerDocument & { trailerUnitNumber: string })[];
  heldAlerts?: HeldAlert[];
}
export interface HeldAlert {
  rentalId: string; company: string; unit: string; startAt: ISODateTime;
  contractUnsignedHours: number | null; depositUnpaidHours: number | null;
}

// ---------- e-signature contract / hold ----------
export type ContractSendBlock = "zero_total" | "cancelled" | "not_provisional" | "no_email";
export type ContractEventType = "sent" | "resent" | "opened" | "code_sent" | "code_verified" | "code_failed" | "signed" | "downloaded" | "cancelled";
export interface ContractRequest {
  id: string; status: "pending" | "signed" | "cancelled" | "expired"; lang: "fr" | "en"; recipientEmail: string;
  expiresAt: ISODateTime; createdAt: ISODateTime; snapshotSha256: string;
  signatureId: string | null; signedAt: ISODateTime | null; signerName: string | null; signerCompany: string | null; signerTitle: string | null;
  signatureKind: "drawn" | "typed" | null; signedPdfSha256: string | null; signIp: string | null;
}
export interface RentalContractInfo {
  heldAt: ISODateTime | null; contractSentAt: ISODateTime | null; contractSignedAt: ISODateTime | null; depositPaidAt: ISODateTime | null; holdExtendedAt: ISODateTime | null;
  confirmed: boolean; status: RentalStatus;
  latest: ContractRequest | null;
  events: { id: string; at: ISODateTime; event: ContractEventType; ip: string | null; userAgent: string | null }[];
  alert: { contractUnsignedHours: number | null; depositUnpaidHours: number | null } | null;
  alertHours: number;
  send: { canSend: boolean; reason: ContractSendBlock | null; email: string; language: "fr" | "en"; total: number };
}

// ---------- booking requests (public customer requests) ----------
export type BookingRequestStatus = "new" | "accepted" | "declined" | "cancelled" | "expired";
export type BookingRequestType = "booking" | "callback";
export interface BookingRequest {
  id: string;
  quote?: StoredQuote | null;
  status: BookingRequestStatus;
  type: BookingRequestType;
  modelId: string;
  modelName?: string | null;
  trailerId: string | null;
  trailerUnitNumber: string | null;
  holdExpiresAt: ISODateTime | null;
  priceEstimate: { subtotal: number; total: number; days: number; callback?: string | null } | null;
  startDate: string;
  endDate: string;
  company: string;
  contactName: string;
  email: string;
  phone: string;
  billingAddress: string;
  deliveryAddress: string;
  deliveryPostalCode?: string;
  deliveryStreet?: string;
  deliveryCity?: string;
  deliveryProvince?: string;
  deliveryCountry?: string;
  deliveryTime: string;
  pickupAddress: string;
  hasOwnInsurance: boolean;
  options?: { id: string; quantity: number }[];
  insuranceFileId: string | null;
  notes: string;
  language: "fr" | "en";
  ip: string;
  userAgent: string;
  createdAt: ISODateTime;
  handledBy: string | null;
  handledAt: ISODateTime | null;
  rentalId: string | null;
}
export interface StoredQuote {
  id: string;
  number: string;
  source: "public" | "internal" | "mcp";
  outcome: "priced" | "callback";
  firstName?: string; lastName?: string; phone?: string; company?: string;
  versionId: string;
  inputs: Record<string, unknown>;
  geo: import("@shared/pricingConfig").GeoResult | null;
  delivery: import("@shared/pricingConfig").DeliveryOutcome | null;
  breakdown: Partial<Quote> | null;
  total: number | null;
  deposit: number | null;
  validUntil: ISODateTime | null;
  createdAt: ISODateTime;
  disclaimer: { fr: string; en: string } | null;
  bookingRequestId: string | null;
  rentalId: string | null;
}
export interface BookingRequestDetail extends BookingRequest {
  quote?: StoredQuote | null;
  insuranceFile: { id: string; originalName: string; mime: string; size: number } | null;
  matchedCustomerId: string | null;
  hold: { periodId: string; expiresAt: ISODateTime; active: boolean } | null;
}
export interface BookingRequestList { items: BookingRequest[]; total: number }
export interface BookingRequestFilters { status?: BookingRequestStatus; type?: BookingRequestType; limit?: number; offset?: number }

// ---------- API & integrations ----------
export interface ApiKeyRow {
  id: string;
  name: string;
  userId: string;
  ownerName: string | null;
  ownerEmail: string | null;
  last4: string;
  scopes: string[];
  expiresAt: ISODateTime | null;
  revokedAt: ISODateTime | null;
  lastUsedAt: ISODateTime | null;
  createdAt: ISODateTime;
  status: "active" | "revoked" | "expired";
}
export interface ApiKeyInput { name: string; userId: string; scopes: string[]; expiresAt?: string | null }
export interface ApiLogItem { id: string; keyId: string | null; keyName: string | null; method: string; path: string; status: number; ms: number; ip: string; at: ISODateTime }
export interface ApiLogPage { items: ApiLogItem[]; total: number }
export interface ApiLogFilters { keyId?: string; status?: string; path?: string; limit?: number; offset?: number }
export interface MailjetIntegration {
  provider: "mailjet";
  enabled: boolean;
  config: { senderEmail?: string; senderName?: string; replyTo?: string };
  secrets: { apiKey: string | null; secretKey: string | null };
  lastTestAt: ISODateTime | null;
  lastTestOk: boolean | null;
  lastError: string;
}
export interface MailjetInput {
  enabled: boolean;
  config: { senderEmail: string; senderName: string; replyTo: string };
  secrets: { apiKey?: string; secretKey?: string };
}
export interface MailStatus { provider: "mailjet" | "smtp" | "log"; mailjetConfigured: boolean; mailjetEnabled: boolean; smtpConfigured: boolean }

// ---------- pricing admin (Tarification) ----------
export interface PricingQuoteSimInput {
  modelId?: string; trailerId?: string; startAt: string; endAt: string; zoneId?: string; postalCode?: string; address?: string;
  hasInsuranceProof?: boolean; options?: { id: string; quantity: number }[]; version?: "published" | "draft"; save?: boolean;
  priceOverrides?: PriceOverrides | null; manual?: boolean;
}
export interface PricingSimPriced extends Quote {
  outcome: "priced";
  quote: { id: string; number: string; validUntil: ISODateTime } | null;
  delivery: import("@shared/pricingConfig").DeliveryOutcome | null;
  geo: import("@shared/pricingConfig").GeoResult | null;
  versionId: string; versionStatus: import("@shared/pricingConfig").PricingVersionStatus;
  disclaimer: { fr: string; en: string }; validDays: number;
}
export interface PricingSimCallback {
  outcome: "callback"; reason: string;
  delivery: import("@shared/pricingConfig").DeliveryOutcome;
  geo: import("@shared/pricingConfig").GeoResult | null;
  versionId: string; versionStatus: import("@shared/pricingConfig").PricingVersionStatus;
}
export type PricingSimResult = PricingSimPriced | PricingSimCallback;
export interface PricingQuoteListItem {
  id: string; number: string; source: "public" | "internal" | "mcp"; outcome: "priced" | "callback"; total: number | null;
  firstName: string; lastName: string; phone: string; company: string;
  validUntil: ISODateTime | null; createdAt: ISODateTime; postalCode: string | null; modelName: string | null; startAt: ISODateTime; endAt: ISODateTime;
}
export interface GoogleMapsIntegration {
  provider: "google_maps"; enabled: boolean; config: Record<string, never>;
  secrets: { apiKey: string | null };
  lastTestAt: ISODateTime | null; lastTestOk: boolean | null; lastError: string;
}
export interface StripeIntegration {
  provider: "stripe"; enabled: boolean; config: { mode?: "test" | "live" | "" };
  secrets: { secretKey: string | null; publishableKey: string | null; webhookSecret: string | null };
  webhookUrl: string;
  lastTestAt: ISODateTime | null; lastTestOk: boolean | null; lastError: string;
}
export interface TurnstileIntegration {
  provider: "turnstile"; enabled: boolean; config: { siteKey?: string };
  secrets: { secretKey: string | null };
  lastTestAt: ISODateTime | null; lastTestOk: boolean | null; lastError: string;
}
export interface Microsoft365Integration {
  provider: "microsoft365"; enabled: boolean; config: { tenantId?: string; clientId?: string; mailbox?: string };
  secrets: { clientSecret: string | null };
  lastTestAt: ISODateTime | null; lastTestOk: boolean | null; lastError: string;
}
export interface Microsoft365Input { enabled: boolean; config: { tenantId: string; clientId: string; mailbox: string }; secrets: { clientSecret?: string } }
export interface TurnstileInput { enabled: boolean; config: { siteKey: string }; secrets: { secretKey?: string } }
export interface StripeInput { enabled: boolean; secrets: { secretKey?: string; publishableKey?: string; webhookSecret?: string } }
export type StripeLinkKind = "deposit" | "balance" | "other";
export interface StripeLink {
  id: string; rentalId: string; kind: StripeLinkKind; source: "staff" | "accept" | "auto"; status: "open" | "completed" | "expired";
  amount: number; url: string; mode: string; customerEmail: string; expiresAt: ISODateTime | null; paidAt: ISODateTime | null; createdAt: ISODateTime;
}
export interface StripeStatus { enabled: boolean; mode: "test" | "live" | null; webhookUrl: string }
export interface GoogleMapsInput { enabled: boolean; secrets: { apiKey?: string } }

// ---------- Claude connector ----------
export interface ClaudeInfo { appUrl: string; mcpUrl: string }
export interface ClaudeConnection {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  clientName: string;
  createdAt: ISODateTime;
  lastUsedAt: ISODateTime | null;
  expiresAt: ISODateTime;
  revokedAt: ISODateTime | null;
  status: "active" | "revoked" | "expired";
}
export interface ClaudeConsentInfo { clientName: string; redirectHost: string }
export interface ClaudeConsentInput {
  client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; state: string;
  scope?: string; resource?: string; approve: boolean;
}
