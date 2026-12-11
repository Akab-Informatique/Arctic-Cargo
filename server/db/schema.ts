import { sql } from "drizzle-orm";
import {
  boolean, customType, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uuid, uniqueIndex, numeric,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (v) => v,
  fromDriver: (v) => Buffer.from(v),
});

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

// ── Access ───────────────────────────────────────────────────────────────────
export const roles = pgTable("roles", {
  id: id(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  permissions: jsonb("permissions").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  requireTotp: boolean("require_totp").notNull().default(false),
  system: boolean("system").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const customers = pgTable("customers", {
  id: id(),
  company: text("company").notNull(),
  contactName: text("contact_name").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  address: text("address").notNull().default(""),
  notes: text("notes").notNull().default(""),
  /** Proof of insurance (file owned by this customer) and its expiry (YYYY-MM-DD, null = no expiry). */
  insuranceFileId: uuid("insurance_file_id"),
  insuranceExpiresAt: text("insurance_expires_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(), // stored lower-case
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  roleId: uuid("role_id").references(() => roles.id),
  /** staff = employee; client = future customer-portal user (linked to customerId). Portal not built yet. */
  kind: text("kind", { enum: ["staff", "client"] }).notNull().default("staff"),
  customerId: uuid("customer_id").references(() => customers.id),
  active: boolean("active").notNull().default(true),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  passwordChangedAt: ts("password_changed_at"),
  totpSecret: text("totp_secret"), // sealed with APP_SECRET
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Optional per-user overrides on top of the role. */
export const userPermissions = pgTable("user_permissions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  permission: text("permission").notNull(),
  effect: text("effect", { enum: ["grant", "deny"] }).notNull(),
}, (t) => [uniqueIndex("user_permissions_uq").on(t.userId, t.permission)]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mfaVerified: boolean("mfa_verified").notNull().default(false),
  ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  createdAt: createdAt(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)]);

/**
 * Customer accounts (client portal): a user type SEPARATE from staff `users` (own tables, own cookie, never accepted by staff routes).
 * The account is created the first time its email is confirmed (magic link); it sees the data whose email matches that confirmed email.
 */
export const customerAccounts = pgTable("customer_accounts", {
  id: id(),
  email: text("email").notNull(), // stored lower-case
  name: text("name").notNull().default(""),
  language: text("language").notNull().default("fr"),
  /** Optional marketing consent (unchecked by default). */
  marketingConsent: boolean("marketing_consent").notNull().default(false),
  marketingConsentAt: ts("marketing_consent_at"),
  lastLoginAt: ts("last_login_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("customer_accounts_email_uq").on(t.email)]);

export const customerSessions = pgTable("customer_sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  accountId: uuid("account_id").notNull().references(() => customerAccounts.id, { onDelete: "cascade" }),
  ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  createdAt: createdAt(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("customer_sessions_account_idx").on(t.accountId), index("customer_sessions_expires_idx").on(t.expiresAt)]);

/** Magic-link tokens: only the SHA-256 is stored; single use; short expiry. */
export const customerLoginTokens = pgTable("customer_login_tokens", {
  id: id(),
  tokenHash: text("token_hash").notNull(),
  email: text("email").notNull(),
  language: text("language").notNull().default("fr"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  ip: text("ip").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("customer_login_tokens_hash_uq").on(t.tokenHash), index("customer_login_tokens_email_idx").on(t.email, t.createdAt)]);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: updatedAt(),
});

export const auditLog = pgTable("audit_log", {
  id: id(),
  at: createdAt(),
  userId: uuid("user_id"),
  userEmail: text("user_email").notNull().default(""),
  action: text("action").notNull(), // login, login_failed, logout, create, update, delete, ...
  entity: text("entity").notNull().default(""), // trailer, rental, user ...
  entityId: text("entity_id").notNull().default(""),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  ip: text("ip").notNull().default(""),
}, (t) => [index("audit_at_idx").on(t.at), index("audit_entity_idx").on(t.entity, t.entityId)]);

// ── Fleet ────────────────────────────────────────────────────────────────────
export const trailerModels = pgTable("trailer_models", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  lengthFt: doublePrecision("length_ft"),
  widthFt: doublePrecision("width_ft"),
  tempMinC: doublePrecision("temp_min_c"),
  tempMaxC: doublePrecision("temp_max_c"),
  capacityNotes: text("capacity_notes").notNull().default(""),
  /** trailer = on wheels; box = same cold room set directly on the ground (priced like the trailer of the same format). */
  kind: text("kind", { enum: ["trailer", "box"] }).notNull().default("trailer"),
  /** false = hidden from the public page (staff screens and MCP still see it). */
  publicVisible: boolean("public_visible").notNull().default(true),
  /** bookable = normal availability and price; request_only = listed publicly but every request becomes a callback. */
  publicMode: text("public_mode", { enum: ["bookable", "request_only"] }).notNull().default("bookable"),
  /** Internal note for staff (never exposed publicly). */
  staffNote: text("staff_note").notNull().default(""),
  /** Optional per-model pricing overrides (partial PricingRules in dollars); missing keys use the global settings. */
  pricing: jsonb("pricing").$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const trailers = pgTable("trailers", {
  id: id(),
  unitNumber: text("unit_number").notNull().unique(),
  modelId: uuid("model_id").references(() => trailerModels.id),
  vin: text("vin").notNull().default(""),
  plate: text("plate").notNull().default(""),
  year: integer("year"),
  reeferBrand: text("reefer_brand").notNull().default(""),
  reeferModel: text("reefer_model").notNull().default(""),
  reeferSerial: text("reefer_serial").notNull().default(""),
  reeferEngineHours: integer("reefer_engine_hours"),
  status: text("status", { enum: ["available", "rented", "maintenance", "out_of_service"] }).notNull().default("available"),
  homeLocation: text("home_location").notNull().default(""),
  /** Depot the trailer leaves from (null = not set; homeLocation stays as free text). */
  depot: text("depot", { enum: ["saint-jerome", "lanoraie"] }),
  notes: text("notes").notNull().default(""),
  archived: boolean("archived").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Generic uploaded files (photos and documents). Bytes live in DATA_DIR/uploads/<storagePath>. */
export const files = pgTable("files", {
  id: id(),
  ownerType: text("owner_type", { enum: ["trailer", "model", "document", "customer", "rental", "booking_request"] }).notNull(),
  ownerId: uuid("owner_id").notNull(),
  originalName: text("original_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  storagePath: text("storage_path").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("files_owner_idx").on(t.ownerType, t.ownerId)]);

export const documents = pgTable("documents", {
  id: id(),
  trailerId: uuid("trailer_id").notNull().references(() => trailers.id, { onDelete: "cascade" }),
  type: text("type", { enum: ["registration", "insurance", "inspection_certificate", "other"] }).notNull().default("other"),
  title: text("title").notNull(),
  fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
  issuedAt: text("issued_at"), // YYYY-MM-DD
  expiresAt: text("expires_at"), // YYYY-MM-DD
  createdAt: createdAt(),
});

export const maintenanceRecords = pgTable("maintenance_records", {
  id: id(),
  trailerId: uuid("trailer_id").notNull().references(() => trailers.id, { onDelete: "cascade" }),
  performedAt: text("performed_at").notNull(), // YYYY-MM-DD
  type: text("type").notNull().default(""),
  description: text("description").notNull().default(""),
  cost: numeric("cost", { precision: 12, scale: 2 }),
  engineHours: integer("engine_hours"),
  performedBy: text("performed_by").notNull().default(""),
  createdAt: createdAt(),
});

export const maintenanceDue = pgTable("maintenance_due", {
  id: id(),
  trailerId: uuid("trailer_id").notNull().references(() => trailers.id, { onDelete: "cascade" }),
  type: text("type", { enum: ["annual_inspection_saaq", "reefer_service", "tires_brakes", "other"] }).notNull().default("other"),
  title: text("title").notNull().default(""),
  dueDate: text("due_date"), // YYYY-MM-DD
  dueEngineHours: integer("due_engine_hours"),
  completedAt: ts("completed_at"),
  createdAt: createdAt(),
});

// ── Pricing, payments, notifications ─────────────────────────────────────────
export const deliveryZones = pgTable("delivery_zones", {
  id: id(),
  name: text("name").notNull(),
  depot: text("depot").notNull().default(""), // "Saint-Jérôme", "Lanoraie" or free text
  fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
  travelMinutes: integer("travel_minutes").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ── Rentals & availability ───────────────────────────────────────────────────
export const rentals = pgTable("rentals", {
  id: id(),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  trailerId: uuid("trailer_id").notNull().references(() => trailers.id),
  startAt: ts("start_at").notNull(),
  endAt: ts("end_at").notNull(),
  status: text("status", { enum: ["tentative", "confirmed", "delivered", "picked_up", "closed", "cancelled"] }).notNull().default("tentative"),
  deliveryAddress: text("delivery_address").notNull().default(""),
  deliveryAt: ts("delivery_at"),
  pickupAddress: text("pickup_address").notNull().default(""),
  pickupAt: ts("pickup_at"),
  deliveryAssignedTo: text("delivery_assigned_to").notNull().default(""),
  pickupAssignedTo: text("pickup_assigned_to").notNull().default(""),
  priceNotes: text("price_notes").notNull().default(""),
  notes: text("notes").notNull().default(""),
  zoneId: uuid("zone_id").references(() => deliveryZones.id),
  hasInsuranceProof: boolean("has_insurance_proof").notNull().default(false),
  insuranceFileId: uuid("insurance_file_id"),
  quoteId: uuid("quote_id"),
  /** Selected paid options [{ id, quantity }]; prices come from the pricing version at pricing time. */
  options: jsonb("options").$type<{ id: string; quantity: number }[]>().notNull().default(sql`'[]'::jsonb`),
  /** Computed price breakdown (see server/lib/pricing.ts), frozen when the pricing inputs last changed. */
  pricing: jsonb("pricing").$type<Record<string, unknown> | null>(),
  totalOverride: numeric("total_override", { precision: 12, scale: 2 }),
  totalOverrideReason: text("total_override_reason").notNull().default(""),
  /** Staff price overrides { lines, adjustment, subtotalOverride, reason }; already applied to `pricing`. */
  priceOverrides: jsonb("price_overrides").$type<{ lines?: Record<string, number>; adjustment?: number | null; subtotalOverride?: number | null; reason?: string } | null>(),
  /** Last "Envoyer le lien de dépôt" (email with deposit link + quote and contract PDFs). */
  depositLinkSentAt: ts("deposit_link_sent_at"),
  depositLinkSentTo: text("deposit_link_sent_to"),
  /** Hours of cleaning/transit buffer after this rental; null = global setting. */
  turnaroundHours: integer("turnaround_hours"),
  /** "Retenue": set when the contract is sent or the rental is created from a request. The trailer stays blocked; never released automatically. */
  heldAt: ts("held_at"),
  contractSentAt: ts("contract_sent_at"),
  contractSignedAt: ts("contract_signed_at"),
  depositPaidAt: ts("deposit_paid_at"),
  /** Cached geocoding of the delivery address (fleet map). `geoSource` adresse|gps leaves room for a future GPS tracker. */
  geoLat: doublePrecision("geo_lat"),
  geoLng: doublePrecision("geo_lng"),
  geoSource: text("geo_source", { enum: ["adresse", "gps"] }),
  /** Who answered: google | nominatim | fsa (postal-area centroid, approximate). */
  geoProvider: text("geo_provider"),
  geoCity: text("geo_city"),
  geocodedAt: ts("geocoded_at"),
  /** Fingerprint of the address that was geocoded: a different address means the cache is stale. */
  geoFingerprint: text("geo_fingerprint"),
  /** Last "Prolonger": restarts the alert clock. */
  holdExtendedAt: ts("hold_extended_at"),
  holdAlertSentAt: ts("hold_alert_sent_at"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("rentals_trailer_period_idx").on(t.trailerId, t.startAt, t.endAt),
  index("rentals_start_idx").on(t.startAt),
  index("rentals_customer_idx").on(t.customerId),
  index("rentals_status_idx").on(t.status),
]);

/** In-portal e-signature of a rental contract. Only the SHA-256 of the link token is stored. */
export const contractSignatures = pgTable("contract_signatures", {
  id: id(),
  rentalId: uuid("rental_id").notNull().references(() => rentals.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  status: text("status", { enum: ["pending", "signed", "cancelled"] }).notNull().default("pending"),
  lang: text("lang").notNull().default("fr"),
  recipientEmail: text("recipient_email").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  /** Frozen contract: displayable content + the generated PDF and its hash. */
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  snapshotPdf: bytea("snapshot_pdf").notNull(),
  snapshotSha256: text("snapshot_sha256").notNull(),
  codeHash: text("code_hash"),
  codeExpiresAt: ts("code_expires_at"),
  codeAttempts: integer("code_attempts").notNull().default(0),
  codeSends: integer("code_sends").notNull().default(0),
  codeSentAt: ts("code_sent_at"),
  proofHash: text("proof_hash"),
  verifiedAt: ts("verified_at"),
  signatureId: text("signature_id"),
  signedAt: ts("signed_at"),
  signerName: text("signer_name"),
  signerCompany: text("signer_company"),
  signerTitle: text("signer_title"),
  signatureKind: text("signature_kind", { enum: ["drawn", "typed"] }),
  signaturePng: bytea("signature_png"),
  signIp: text("sign_ip"),
  signUserAgent: text("sign_user_agent"),
  signedPdf: bytea("signed_pdf"),
  signedPdfSha256: text("signed_pdf_sha256"),
}, (t) => [uniqueIndex("contract_signatures_token_uq").on(t.tokenHash), index("contract_signatures_rental_idx").on(t.rentalId)]);

export const contractSignatureEvents = pgTable("contract_signature_events", {
  id: id(),
  signatureId: uuid("signature_id").notNull().references(() => contractSignatures.id, { onDelete: "cascade" }),
  at: ts("at").notNull().defaultNow(),
  event: text("event").notNull(),
  ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
}, (t) => [index("contract_signature_events_sig_idx").on(t.signatureId, t.at)]);

/** CENTRAL availability table used by the calendar: rentals, maintenance and blocks. */
export const trailerPeriods = pgTable("trailer_periods", {
  id: id(),
  trailerId: uuid("trailer_id").notNull().references(() => trailers.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["rental", "maintenance", "block", "hold"] }).notNull(),
  /** hold = temporary reservation created by a public booking request. */
  bookingRequestId: uuid("booking_request_id"),
  expiresAt: ts("expires_at"),
  startAt: ts("start_at").notNull(),
  endAt: ts("end_at").notNull(),
  title: text("title").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdBy: uuid("created_by").references(() => users.id),
  rentalId: uuid("rental_id").references(() => rentals.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("periods_trailer_idx").on(t.trailerId, t.startAt)]);

export const rentalPayments = pgTable("rental_payments", {
  id: id(),
  rentalId: uuid("rental_id").notNull().references(() => rentals.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["deposit", "balance", "refund", "other"] }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  method: text("method", { enum: ["cash", "cheque", "transfer", "card", "stripe", "other"] }).notNull().default("other"),
  paidAt: ts("paid_at").notNull().defaultNow(),
  reference: text("reference").notNull().default(""),
  notes: text("notes").notNull().default(""),
  recordedBy: uuid("recorded_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("rental_payments_rental_idx").on(t.rentalId),
  /** A Stripe payment intent is recorded once (webhook idempotency). */
  uniqueIndex("rental_payments_stripe_ref_uq").on(t.reference).where(sql`method = 'stripe' and reference <> ''`),
]);

export const emailLog = pgTable("email_log", {
  id: id(),
  at: createdAt(),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status", { enum: ["sent", "logged", "failed"] }).notNull(),
  error: text("error").notNull().default(""),
  context: text("context").notNull().default(""), // e.g. "new_rental:<id>"
  provider: text("provider").notNull().default(""), // mailjet | smtp | log
  providerMessageId: text("provider_message_id").notNull().default(""),
  attempts: integer("attempts").notNull().default(1),
});

/** Keys for the external API (`Authorization: Bearer ac_live_...`). Only a SHA-256 hash is stored. */
export const apiKeys = pgTable("api_keys", {
  id: id(),
  name: text("name").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyHash: text("key_hash").notNull().unique(),
  last4: text("last4").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  expiresAt: ts("expires_at"),
  revokedAt: ts("revoked_at"),
  lastUsedAt: ts("last_used_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const apiRequestLog = pgTable("api_request_log", {
  id: id(),
  keyId: uuid("key_id").references(() => apiKeys.id, { onDelete: "set null" }),
  method: text("method").notNull(),
  path: text("path").notNull(),
  status: integer("status").notNull(),
  ms: integer("ms").notNull(),
  ip: text("ip").notNull().default(""),
  at: ts("at").notNull().defaultNow(),
}, (t) => [index("api_request_log_at_idx").on(t.at), index("api_request_log_key_idx").on(t.keyId)]);

/** Third-party integrations. `secrets` holds AES-256-GCM sealed values (name -> sealed string). */
export const integrations = pgTable("integrations", {
  id: id(),
  provider: text("provider").notNull().unique(),
  config: jsonb("config").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  secrets: jsonb("secrets").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  enabled: boolean("enabled").notNull().default(false),
  lastTestAt: ts("last_test_at"),
  lastTestOk: boolean("last_test_ok"),
  lastError: text("last_error").notNull().default(""),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Public booking requests (type booking = trailer held for a while; callback = no trailer free, staff calls back). */
export const bookingRequests = pgTable("booking_requests", {
  id: id(),
  type: text("type", { enum: ["booking", "callback"] }).notNull().default("booking"),
  status: text("status", { enum: ["new", "accepted", "declined", "cancelled", "expired"] }).notNull().default("new"),
  modelId: uuid("model_id").references(() => trailerModels.id),
  /** Trailer held for this request (internal only, never exposed publicly). */
  trailerId: uuid("trailer_id").references(() => trailers.id),
  startDate: text("start_date").notNull(), // YYYY-MM-DD
  endDate: text("end_date").notNull(),
  company: text("company").notNull().default(""),
  contactName: text("contact_name").notNull().default(""),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  billingAddress: text("billing_address").notNull().default(""),
  deliveryAddress: text("delivery_address").notNull().default(""),
  deliveryTime: text("delivery_time").notNull().default("10:00"),
  pickupAddress: text("pickup_address").notNull().default(""),
  hasOwnInsurance: boolean("has_own_insurance").notNull().default(false),
  insuranceFileId: uuid("insurance_file_id"),
  notes: text("notes").notNull().default(""),
  language: text("language").notNull().default("fr"),
  priceEstimate: jsonb("price_estimate").$type<Record<string, unknown> | null>(),
  /** Paid options chosen by the visitor [{ id, quantity }]. */
  options: jsonb("options").$type<{ id: string; quantity: number }[]>().notNull().default(sql`'[]'::jsonb`),
  quoteId: uuid("quote_id"),
  deliveryPostalCode: text("delivery_postal_code").notNull().default(""),
  deliveryStreet: text("delivery_street").notNull().default(""),
  deliveryCity: text("delivery_city").notNull().default(""),
  deliveryProvince: text("delivery_province").notNull().default(""),
  deliveryCountry: text("delivery_country").notNull().default(""),
  billingStreet: text("billing_street").notNull().default(""),
  billingCity: text("billing_city").notNull().default(""),
  billingPostalCode: text("billing_postal_code").notNull().default(""),
  billingProvince: text("billing_province").notNull().default(""),
  billingCountry: text("billing_country").notNull().default(""),
  ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  holdExpiresAt: ts("hold_expires_at"),
  /** How the visitor chose to pay the deposit; "transfer" = bank transfer (instructions emailed, staff record "Virement reçu"). */
  paymentMethod: text("payment_method", { enum: ["card", "transfer"] }).notNull().default("card"),
  /** Amounts announced for a transfer { deposit, total, balance, dueAt, balanceDueAt, feeRemoved }. */
  transferInfo: jsonb("transfer_info").$type<Record<string, unknown> | null>(),
  /** Optional marketing consent (unchecked by default). */
  marketingConsent: boolean("marketing_consent").notNull().default(false),
  createdAt: createdAt(),
  handledBy: uuid("handled_by").references(() => users.id),
  handledAt: ts("handled_at"),
  rentalId: uuid("rental_id"),
}, (t) => [index("booking_requests_status_idx").on(t.status, t.createdAt)]);

// ── Versioned pricing, geocoding, quotes ─────────────────────────────────────
/** One row per pricing configuration. The engine always uses the single `published` version. */
export const pricingVersions = pgTable("pricing_versions", {
  id: id(),
  status: text("status", { enum: ["draft", "published", "archived"] }).notNull().default("draft"),
  data: jsonb("data").$type<import("../../shared/pricingConfig.ts").PricingConfig>().notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  publishedBy: uuid("published_by").references(() => users.id, { onDelete: "set null" }),
  publishedAt: ts("published_at"),
  notes: text("notes").notNull().default(""),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("pricing_versions_status_idx").on(t.status)]);

/** Cache of external (Google) geocoding results, keyed by normalised query. */
export const geocodeCache = pgTable("geocode_cache", {
  key: text("key").primaryKey(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  precision: text("precision").notNull(),
  source: text("source").notNull().default("google"),
  label: text("label").notNull().default(""),
  createdAt: createdAt(),
});

export const quotes = pgTable("quotes", {
  id: id(),
  number: text("number").notNull().unique(), // S-2026-000123
  accessToken: text("access_token").notNull(),
  pricingVersionId: uuid("pricing_version_id").references(() => pricingVersions.id),
  source: text("source", { enum: ["public", "internal", "mcp"] }).notNull(),
  outcome: text("outcome", { enum: ["priced", "callback"] }).notNull().default("priced"),
  inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull(),
  geo: jsonb("geo").$type<Record<string, unknown> | null>(),
  delivery: jsonb("delivery").$type<Record<string, unknown> | null>(),
  breakdown: jsonb("breakdown").$type<Record<string, unknown> | null>(),
  total: numeric("total", { precision: 12, scale: 2 }),
  deposit: numeric("deposit", { precision: 12, scale: 2 }),
  validUntil: ts("valid_until"),
  language: text("language").notNull().default("fr"),
  bookingRequestId: uuid("booking_request_id"),
  rentalId: uuid("rental_id"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  emailSends: integer("email_sends").notNull().default(0),
  /** Lead contact captured before the price is shown (public quotes and callbacks). Never returned publicly. */
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  phone: text("phone").notNull().default(""),
  company: text("company").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [index("quotes_created_idx").on(t.createdAt)]);

// ── OAuth 2.1 (MCP connectors) ───────────────────────────────────────────────
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(), // client_id
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: createdAt(),
});

export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  resource: text("resource").notNull().default(""),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

/** One row per grant (user + client). Access/refresh tokens are rotated in place; only hashes are stored. */
export const oauthTokens = pgTable("oauth_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  accessHash: text("access_hash").notNull().unique(),
  accessExpiresAt: ts("access_expires_at").notNull(),
  refreshHash: text("refresh_hash").notNull().unique(),
  prevRefreshHash: text("prev_refresh_hash"),
  refreshExpiresAt: ts("refresh_expires_at").notNull(),
  createdAt: createdAt(),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
}, (t) => [index("oauth_tokens_user_idx").on(t.userId)]);

// ── Stripe online payments ───────────────────────────────────────────────────
/** One Stripe Checkout Session (payment link) sent to a customer for a rental. */
export const stripeCheckoutSessions = pgTable("stripe_checkout_sessions", {
  id: id(),
  rentalId: uuid("rental_id").notNull().references(() => rentals.id, { onDelete: "cascade" }),
  bookingRequestId: uuid("booking_request_id"),
  stripeSessionId: text("stripe_session_id").notNull().unique(),
  kind: text("kind", { enum: ["deposit", "balance", "other"] }).notNull(),
  source: text("source", { enum: ["staff", "accept", "auto", "customer"] }).notNull().default("staff"),
  status: text("status", { enum: ["open", "completed", "expired"] }).notNull().default("open"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("cad"),
  url: text("url").notNull().default(""),
  mode: text("mode").notNull().default("test"), // test | live
  customerEmail: text("customer_email").notNull().default(""),
  language: text("language").notNull().default("fr"),
  paymentIntentId: text("payment_intent_id").notNull().default(""),
  expiresAt: ts("expires_at"),
  paidAt: ts("paid_at"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("stripe_sessions_rental_idx").on(t.rentalId)]);

/** Webhook event ids already processed (idempotency). */
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  processedAt: ts("processed_at").notNull().defaultNow(),
});

// ── Annual re-booking email (marketing, CASL / LCAP) ──────────────────────────
/**
 * One row per rental and anniversary year: the unique index guarantees a single email per rental and year.
 * `status` sending -> sent | failed (a failed row may be retried). `renewUses` counts the openings of the "book again" link.
 */
export const marketingSends = pgTable("marketing_sends", {
  id: id(),
  rentalId: uuid("rental_id").notNull(),
  year: integer("year").notNull(),
  anniversary: text("anniversary").notNull(),
  email: text("email").notNull(),
  language: text("language").notNull().default("fr"),
  basis: text("basis", { enum: ["express", "implied"] }).notNull().default("implied"),
  status: text("status", { enum: ["sending", "sent", "failed", "skipped"] }).notNull().default("sending"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error").notNull().default(""),
  renewUses: integer("renew_uses").notNull().default(0),
  sentAt: ts("sent_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("marketing_sends_rental_year_uq").on(t.rentalId, t.year), index("marketing_sends_email_idx").on(t.email)]);

/** Suppression list: normalised (lower-case) emails that never receive marketing again. Not part of the business backup on purpose. */
export const marketingSuppressions = pgTable("marketing_suppressions", {
  id: id(),
  email: text("email").notNull(),
  source: text("source", { enum: ["link", "one_click", "account", "manual"] }).notNull().default("link"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("marketing_suppressions_email_uq").on(t.email)]);

// ── Calendar events of confirmed rentals (delivery + pickup), Microsoft 365 or .ics fallback ──
/** One row per rental and kind. `sequence` is the ICS SEQUENCE (+1 for each change sent); `fingerprint` is what was last synced. */
export const rentalCalendarEvents = pgTable("rental_calendar_events", {
  id: id(),
  rentalId: uuid("rental_id").notNull().references(() => rentals.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["delivery", "pickup"] }).notNull(),
  channel: text("channel", { enum: ["graph", "ics"] }).notNull().default("graph"),
  /** Microsoft Graph event id (channel graph). */
  graphEventId: text("graph_event_id"),
  /** Mailbox (graph) or recipient (ics) the event was created for. */
  target: text("target").notNull().default(""),
  sequence: integer("sequence").notNull().default(0),
  fingerprint: text("fingerprint").notNull().default(""),
  state: text("state", { enum: ["synced", "cancelled", "failed"] }).notNull().default("synced"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  syncedAt: ts("synced_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("rental_calendar_events_rental_kind_uq").on(t.rentalId, t.kind)]);
