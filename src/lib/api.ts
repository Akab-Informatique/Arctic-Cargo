import type { PricingConfig, PricingOption, PricingVersion } from "@shared/pricingConfig";
import type {
  GoogleMapsInput, GoogleMapsIntegration, StripeInput, StripeIntegration, TurnstileInput, TurnstileIntegration, Microsoft365Input, Microsoft365Integration, StripeLink, StripeLinkKind, StripeStatus, PricingQuoteListItem, PricingQuoteSimInput, PricingSimResult,
  AgendaEvent, AuditFilters, BookingRequest, BookingRequestDetail, BookingRequestFilters, BookingRequestList, BookingRequestStatus, CustomerHistory, DeliveryZone, DeliveryZoneInput, PaymentInput, TransferInput, Quote, QuoteInput, RentalPayments, AuditPage, AvailabilityQuery, AvailableTrailer, DailyAvailability, PartialTrailer, CompleteDueInput, Conflict, Customer,
  CustomerInput, Dashboard, DocumentFilters, DocumentPatch, DocumentUploadInput, FileRecord, MaintenanceDue,
  MaintenanceDueFilters, MaintenanceDueInput, MaintenanceRecord, MaintenanceRecordInput, Me, PermissionsCatalog, Period,
  PeriodInput, PeriodPatch, PeriodRange, PermissionOverride, Rental, RentalFilters, RentalInput, RentalStatus, Role,
  RoleInput, Settings, TotpSetup, Trailer, TrailerDetail, TrailerDocument, TrailerFilters, TrailerInput, TrailerModel,
  TrailerModelInput, TrailerRow, UserInput, UserRow,
  DepositLinkStatus, RentalContractInfo, ISODateTime, ApiKeyInput, ApiKeyRow, ClaudeConnection, ClaudeConsentInfo, ClaudeConsentInput, ClaudeInfo, ApiLogFilters, ApiLogPage, MailjetInput, MailjetIntegration, MailStatus,
} from "./types";

import type { FleetMapData } from "@/features/fleetmap/types";
import type { MarketingLang, MarketingPreview, MarketingSent, MarketingStatus, MarketingSuppression, MarketingTemplate, MarketingUpcoming } from "@/features/marketing/types";

export class ApiError extends Error {
  status: number;
  code?: string;
  body: unknown;
  constructor(status: number, message: string, code?: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
  /** Conflicts of a 409 response (rentals / periods). */
  get conflicts(): Conflict[] {
    const b = this.body as { conflicts?: Conflict[] } | null;
    return b?.conflicts ?? [];
  }
}

/** Fired on any 401 outside the login flow; AuthProvider listens and shows the login page. */
export const UNAUTHORIZED_EVENT = "arctic:unauthorized";

type Query = Record<string, string | number | boolean | null | undefined>;

function qs(params?: Query): string {
  if (!params) return "";
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

async function request<T>(method: string, path: string, opts: { query?: Query; json?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs(opts.query)}`, { method, headers, body, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "network", "network");
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const d = (data && typeof data === "object" ? data : {}) as { error?: string; code?: string };
    if (res.status === 401 && !path.startsWith("/auth/login") && !path.startsWith("/auth/totp") && path !== "/auth/me") {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    throw new ApiError(res.status, d.error ?? res.statusText, d.code, data);
  }
  return data as T;
}

const get = <T>(path: string, query?: Query) => request<T>("GET", path, { query });
const post = <T>(path: string, json?: unknown) => request<T>("POST", path, { json: json ?? {} });
const patch = <T>(path: string, json: unknown) => request<T>("PATCH", path, { json });
const put = <T>(path: string, json: unknown) => request<T>("PUT", path, { json });
const del = <T = { ok: boolean }>(path: string) => request<T>("DELETE", path);
const upload = <T>(path: string, form: FormData) => request<T>("POST", path, { form });

/** URL of a stored file's bytes (images, downloads). */
export const fileUrl = (id: string) => `/api/files/${id}`;

function photoForm(file: File): FormData {
  const f = new FormData();
  f.append("file", file);
  return f;
}

function documentForm(i: DocumentUploadInput): FormData {
  const f = new FormData();
  f.append("file", i.file);
  f.append("type", i.type);
  f.append("title", i.title);
  if (i.issuedAt) f.append("issuedAt", i.issuedAt);
  if (i.expiresAt) f.append("expiresAt", i.expiresAt);
  return f;
}

export const api = {
  stripe: {
    status: () => get<StripeStatus>("/stripe/status"),
    links: (rentalId: string) => get<StripeLink[]>(`/stripe/rentals/${rentalId}/links`),
    createLink: (rentalId: string, b: { kind: StripeLinkKind; amount?: number; sendEmail?: boolean }) =>
      post<{ session: StripeLink; email: "sent" | "logged" | "failed" | "skipped" }>(`/stripe/rentals/${rentalId}/links`, b),
    sendPaymentLink: (rentalId: string, b: { type: "deposit" | "full"; email: string }) =>
      post<{ session: StripeLink; url: string; amount: number; email: "sent" | "logged" | "failed" | "skipped"; to: string; mailConfigured: boolean }>(`/stripe/rentals/${rentalId}/payment-link`, b),
    balanceReminders: () => post<{ checked: number; sent: number; skipped: number; errors: number }>("/stripe/balance-reminders"),
  },
  health: () => get<{ ok: boolean }>("/health"),

  auth: {
    login: (email: string, password: string) => post<{ mfaRequired: boolean }>("/auth/login", { email, password }),
    totp: (code: string) => post<{ ok: boolean }>("/auth/totp", { code }),
    logout: () => post<{ ok: boolean }>("/auth/logout"),
    me: () => get<Me>("/auth/me"),
    changePassword: (currentPassword: string, newPassword: string) =>
      post<{ ok: boolean }>("/auth/change-password", { currentPassword, newPassword }),
    totpSetup: () => post<TotpSetup>("/auth/totp/setup"),
    totpEnable: (code: string) => post<{ ok: boolean }>("/auth/totp/enable", { code }),
    totpDisable: (password: string) => post<{ ok: boolean }>("/auth/totp/disable", { password }),
  },

  users: {
    list: () => get<UserRow[]>("/users"),
    create: (i: UserInput) => post<{ user: UserRow; temporaryPassword: string }>("/users", i),
    update: (id: string, i: Partial<UserInput>) => patch<UserRow>(`/users/${id}`, i),
    deactivate: (id: string) => post<UserRow>(`/users/${id}/deactivate`),
    reactivate: (id: string) => post<UserRow>(`/users/${id}/reactivate`),
    resetTotp: (id: string) => post<UserRow>(`/users/${id}/reset-totp`),
    resetPassword: (id: string) => post<{ temporaryPassword: string }>(`/users/${id}/reset-password`),
    setOverrides: (id: string, overrides: PermissionOverride[]) => put<UserRow>(`/users/${id}/overrides`, overrides),
  },
  roles: {
    list: () => get<Role[]>("/roles"),
    create: (i: RoleInput) => post<Role>("/roles", i),
    update: (id: string, i: Partial<RoleInput>) => patch<Role>(`/roles/${id}`, i),
    remove: (id: string) => del(`/roles/${id}`),
  },
  permissions: () => get<PermissionsCatalog>("/permissions"),

  audit: {
    list: (f: AuditFilters = {}) => get<AuditPage>("/audit", f as Query),
  },
  apiKeys: {
    list: () => get<ApiKeyRow[]>("/api-keys"),
    create: (i: ApiKeyInput) => post<{ key: ApiKeyRow; secret: string }>("/api-keys", i),
    revoke: (id: string) => post<ApiKeyRow>(`/api-keys/${id}/revoke`),
  },
  claude: {
    info: () => get<ClaudeInfo>("/claude/info"),
    connections: (scope: "mine" | "all" = "mine") => get<ClaudeConnection[]>("/claude/connections", { scope }),
    revoke: (id: string) => post<{ ok: true }>(`/claude/connections/${id}/revoke`),
    consentInfo: (params: Record<string, string>) => get<ClaudeConsentInfo>("/claude/consent", params),
    consent: (i: ClaudeConsentInput) => post<{ redirectTo: string }>("/claude/consent", i),
  },
  apiLog: (f: ApiLogFilters = {}) => get<ApiLogPage>("/api-log", f as Query),
  integrations: {
    list: () => get<(MailjetIntegration | GoogleMapsIntegration | StripeIntegration | TurnstileIntegration | Microsoft365Integration)[]>("/integrations"),
    mailStatus: () => get<MailStatus>("/integrations/mail-status"),
    saveMailjet: (i: MailjetInput) => put<MailjetIntegration>("/integrations/mailjet", i),
    saveGoogleMaps: (i: GoogleMapsInput) => put<GoogleMapsIntegration>("/integrations/google_maps", i),
    saveStripe: (i: StripeInput) => put<StripeIntegration>("/integrations/stripe", i),
    saveMicrosoft365: (i: Microsoft365Input) => put<Microsoft365Integration>("/integrations/microsoft365", i),
    testMicrosoft365: () => post<{ ok: boolean; error: string; integration: Microsoft365Integration }>("/integrations/microsoft365/test"),
    saveTurnstile: (i: TurnstileInput) => put<TurnstileIntegration>("/integrations/turnstile", i),
    testTurnstile: () => post<{ ok: boolean; error: string; integration: TurnstileIntegration }>("/integrations/turnstile/test"),
    testStripe: () => post<{ ok: boolean; error: string; mode: string; integration: StripeIntegration }>("/integrations/stripe/test"),
    testGoogleMaps: () => post<{ ok: boolean; error: string; integration: GoogleMapsIntegration }>("/integrations/google_maps/test"),
    testMailjet: () => post<{ ok: boolean; to: string; error: string; integration: MailjetIntegration }>("/integrations/mailjet/test"),
  },
  publicSettings: () => get<{ turnaroundHours: number }>("/public-settings"),
  settings: {
    get: () => get<Settings>("/settings"),
    update: (s: Settings) => put<Settings>("/settings", s),
  },

  models: {
    list: () => get<TrailerModel[]>("/trailer-models"),
    get: (id: string) => get<TrailerModel>(`/trailer-models/${id}`),
    create: (i: TrailerModelInput) => post<TrailerModel>("/trailer-models", i),
    update: (id: string, i: Partial<TrailerModelInput>) => patch<TrailerModel>(`/trailer-models/${id}`, i),
    remove: (id: string) => del(`/trailer-models/${id}`),
    addPhoto: (id: string, file: File) => upload<FileRecord>(`/trailer-models/${id}/photos`, photoForm(file)),
    removePhoto: (id: string, fileId: string) => del(`/trailer-models/${id}/photos/${fileId}`),
  },
  trailers: {
    list: (f: TrailerFilters = {}) => get<TrailerRow[]>("/trailers", f as Query),
    get: (id: string) => get<TrailerDetail>(`/trailers/${id}`),
    create: (i: TrailerInput) => post<Trailer>("/trailers", i),
    update: (id: string, i: Partial<TrailerInput>) => patch<Trailer>(`/trailers/${id}`, i),
    remove: (id: string) => del(`/trailers/${id}`),
    archive: (id: string) => post<Trailer>(`/trailers/${id}/archive`),
    unarchive: (id: string) => post<Trailer>(`/trailers/${id}/unarchive`),
    addPhoto: (id: string, file: File) => upload<FileRecord>(`/trailers/${id}/photos`, photoForm(file)),
    removePhoto: (id: string, fileId: string) => del(`/trailers/${id}/photos/${fileId}`),
  },

  documents: {
    list: (f: DocumentFilters = {}) => get<TrailerDocument[]>("/documents", f as Query),
    listForTrailer: (trailerId: string) => get<TrailerDocument[]>(`/trailers/${trailerId}/documents`),
    upload: (trailerId: string, i: DocumentUploadInput) => upload<TrailerDocument>(`/trailers/${trailerId}/documents`, documentForm(i)),
    update: (id: string, i: DocumentPatch) => patch<TrailerDocument>(`/documents/${id}`, i),
    remove: (id: string) => del(`/documents/${id}`),
  },

  maintenanceRecords: {
    list: (trailerId?: string) => get<MaintenanceRecord[]>("/maintenance-records", { trailerId }),
    create: (i: MaintenanceRecordInput) => post<MaintenanceRecord>("/maintenance-records", i),
    update: (id: string, i: Partial<MaintenanceRecordInput>) => patch<MaintenanceRecord>(`/maintenance-records/${id}`, i),
    remove: (id: string) => del(`/maintenance-records/${id}`),
  },
  maintenanceDue: {
    list: (f: MaintenanceDueFilters = {}) => get<MaintenanceDue[]>("/maintenance-due", f as Query),
    create: (i: MaintenanceDueInput) => post<MaintenanceDue>("/maintenance-due", i),
    update: (id: string, i: Partial<MaintenanceDueInput>) => patch<MaintenanceDue>(`/maintenance-due/${id}`, i),
    remove: (id: string) => del(`/maintenance-due/${id}`),
    complete: (id: string, i: CompleteDueInput = {}) => post<MaintenanceDue>(`/maintenance-due/${id}/complete`, i),
  },

  fleetMap: {
    get: (date: string) => get<FleetMapData>("/fleet-map", { date }),
  },
  marketing: {
    status: () => get<MarketingStatus>("/marketing/status"),
    upcoming: (days = 30) => get<MarketingUpcoming[]>("/marketing/upcoming", { days }),
    sent: () => get<MarketingSent[]>("/marketing/sent"),
    setPaused: (paused: boolean) => put<{ paused: boolean }>("/marketing/pause", { paused }),
    templates: () => get<Record<MarketingLang, MarketingTemplate>>("/marketing/template"),
    saveTemplate: (language: MarketingLang, t: MarketingTemplate) => put<Record<MarketingLang, MarketingTemplate>>("/marketing/template", { language, ...t }),
    preview: (language: MarketingLang, t?: Partial<MarketingTemplate>) => post<MarketingPreview>("/marketing/preview", { language, ...t }),
    suppressions: () => get<MarketingSuppression[]>("/marketing/suppressions"),
    addSuppression: (email: string) => post<{ ok: true }>("/marketing/suppressions", { email }),
  },
  bookingRequests: {
    list: (f: BookingRequestFilters = {}) => get<BookingRequestList>("/booking-requests", f as Query),
    newCount: () => get<{ count: number; bookingCount: number; callbackCount: number }>("/booking-requests/new-count"),
    get: (id: string) => get<BookingRequestDetail>(`/booking-requests/${id}`),
    accept: (id: string) => post<{ request: BookingRequest; customerId: string; trailerId: string | null; modelId: string }>(`/booking-requests/${id}/accept`),
    extend: (id: string) => post<{ request: BookingRequest }>(`/booking-requests/${id}/extend`),
    decline: (id: string, message?: string) => post<{ request: BookingRequest }>(`/booking-requests/${id}/decline`, { message }),
    remove: (id: string) => del(`/booking-requests/${id}`),
    patch: (id: string, i: { status?: BookingRequestStatus; rentalId?: string | null }) => patch<{ request: BookingRequest }>(`/booking-requests/${id}`, i),
  },
  customers: {
    list: (search?: string) => get<Customer[]>("/customers", { search }),
    get: (id: string) => get<Customer>(`/customers/${id}`),
    create: (i: CustomerInput) => post<Customer>("/customers", i),
    update: (id: string, i: Partial<CustomerInput>) => patch<Customer>(`/customers/${id}`, i),
    remove: (id: string) => del(`/customers/${id}`),
    history: (id: string) => get<CustomerHistory>(`/customers/${id}/history`),
    uploadInsurance: (id: string, file: File, expiresAt?: string | null) => {
      const f = photoForm(file);
      if (expiresAt) f.append("expiresAt", expiresAt);
      return upload<Customer>(`/customers/${id}/insurance`, f);
    },
    removeInsurance: (id: string) => del<Customer>(`/customers/${id}/insurance`),
  },

  deliveryZones: {
    list: (active?: boolean) => get<DeliveryZone[]>("/delivery-zones", { active }),
    create: (i: DeliveryZoneInput) => post<DeliveryZone>("/delivery-zones", i),
    update: (id: string, i: Partial<DeliveryZoneInput>) => patch<DeliveryZone>(`/delivery-zones/${id}`, i),
    remove: (id: string) => del(`/delivery-zones/${id}`),
  },
  pricing: {
    quote: (b: QuoteInput) => post<Quote>("/pricing/quote", b),
    optionsCatalog: () => get<(PricingOption & { finalPrice: number })[]>("/pricing/options-catalog"),
    config: () => get<{ published: PricingVersion; draft: PricingVersion | null }>("/pricing/config"),
    saveDraft: (data: PricingConfig, notes?: string) => put<PricingVersion>("/pricing/draft", { data, notes }),
    discardDraft: () => del("/pricing/draft"),
    publish: (notes?: string) => post<{ published: PricingVersion }>("/pricing/publish", { notes }),
    versions: () => get<PricingVersion[]>("/pricing/versions"),
    restore: (id: string) => post<PricingVersion>(`/pricing/versions/${id}/restore`),
    simulate: (b: PricingQuoteSimInput) => post<PricingSimResult>("/pricing/quote", b),
    quotes: (limit = 50) => get<{ items: PricingQuoteListItem[] }>("/pricing/quotes", { limit }),
    quoteById: (id: string) => get<unknown>(`/pricing/quotes/${id}`),
  },

  periods: {
    list: (r: PeriodRange) => get<Period[]>("/periods", r as unknown as Query),
    create: (i: PeriodInput) => post<Period>("/periods", i),
    update: (id: string, i: PeriodPatch) => patch<Period>(`/periods/${id}`, i),
    remove: (id: string) => del(`/periods/${id}`),
  },
  rentals: {
    list: (f: RentalFilters = {}) => get<Rental[]>("/rentals", f as Query),
    get: (id: string) => get<Rental>(`/rentals/${id}`),
    create: (i: RentalInput) => post<Rental>("/rentals", i),
    update: (id: string, i: Partial<RentalInput>) => patch<Rental>(`/rentals/${id}`, i),
    remove: (id: string) => del(`/rentals/${id}`),
    setStatus: (id: string, status: RentalStatus, force?: boolean) => post<Rental>(`/rentals/${id}/status`, { status, force }),
    payments: (id: string) => get<RentalPayments>(`/rentals/${id}/payments`),
    transferReceived: (id: string, i: TransferInput) => post<RentalPayments>(`/rentals/${id}/transfer-received`, i),
    addPayment: (id: string, i: PaymentInput) => post<RentalPayments>(`/rentals/${id}/payments`, i),
    removePayment: (id: string, paymentId: string) => del<RentalPayments>(`/rentals/${id}/payments/${paymentId}`),
    uploadInsuranceProof: (id: string, file: File) => upload<Rental>(`/rentals/${id}/insurance-proof`, photoForm(file)),
    removeInsuranceProof: (id: string) => del<Rental>(`/rentals/${id}/insurance-proof`),
    contract: (id: string) => get<RentalContractInfo>(`/rentals/${id}/contract`),
    sendContract: (id: string) => post<unknown>(`/rentals/${id}/contract/send`),
    resendContract: (id: string) => post<unknown>(`/rentals/${id}/contract/resend`),
    cancelContract: (id: string) => post<unknown>(`/rentals/${id}/contract/cancel`),
    extendHold: (id: string) => post<unknown>(`/rentals/${id}/hold/extend`),
    releaseHold: (id: string, reason: string) => post<unknown>(`/rentals/${id}/hold/release`, { reason }),
    depositLinkStatus: (id: string) => get<DepositLinkStatus>(`/rentals/${id}/deposit-link`),
    sendDepositLink: (id: string) => post<{ sentAt: ISODateTime; sentTo: string; amount: number; reused: boolean; mail: string }>(`/rentals/${id}/deposit-link`),
  },
  availability: (q: AvailabilityQuery) => get<AvailableTrailer[]>("/availability", q as unknown as Query),
  availabilityPartial: (q: AvailabilityQuery) => get<PartialTrailer[]>("/availability/partial", q as unknown as Query),
  availabilityDaily: (q: { start: string; end: string; modelId?: string; depot?: string }) => get<DailyAvailability[]>("/availability/daily", q),
  agenda: (start: string, end: string) => get<AgendaEvent[]>("/agenda", { start, end }),
  dashboard: () => get<Dashboard>("/dashboard"),
};

/** Translation key suffix for common API failures. */
export function errorKey(e: unknown): "network" | "unauthorized" | "forbidden" | "rateLimited" | "conflict" | null {
  if (!(e instanceof ApiError)) return null;
  if (e.status === 0) return "network";
  if (e.status === 401) return "unauthorized";
  if (e.status === 403) return "forbidden";
  if (e.status === 429) return "rateLimited";
  if (e.status === 409) return "conflict";
  return null;
}
