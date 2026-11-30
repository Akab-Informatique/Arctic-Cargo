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
export interface TrailerModelInput {
  name: string;
  description: string | null;
  lengthFt: number | null;
  widthFt: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  capacityNotes: string | null;
}
export interface TrailerModel extends TrailerModelInput {
  id: string;
  photos?: FileRecord[];
}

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
}

// ---------- scheduling ----------
export type PeriodKind = "rental" | "maintenance" | "block";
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
  rental?: { id: string; customerCompany: string; status: RentalStatus } | null;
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
  force?: boolean;
}
export interface Rental extends Omit<RentalInput, "force"> {
  id: string;
  customerCompany?: string;
  trailerUnitNumber?: string;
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
}

export interface Dashboard {
  trailersByStatus: Record<TrailerStatus, number>;
  rentalsToday: number;
  rentalsThisWeek: number;
  upcoming: AgendaEvent[];
  maintenanceDue: (MaintenanceDue & { trailerUnitNumber: string; overdue: boolean })[];
  documentsExpiring: (TrailerDocument & { trailerUnitNumber: string })[];
}
