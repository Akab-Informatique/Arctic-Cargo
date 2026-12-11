export interface PublicModel {
  id: string;
  name: string;
  description: string;
  kind?: "trailer" | "box";
  lengthFt: number;
  widthFt: number;
  photoUrl: string | null;
  priceHidden?: boolean;
}
export type DayState = "available" | "few";
export interface DailyAvailability {
  days: { date: string; models: Record<string, DayState> }[];
}
export interface ModelQuote {
  modelId: string;
  available: boolean;
  priceHidden?: boolean;
  priceFrom: number | null;
  priceWithOwnInsurance: number | null;
}
export interface RangeAvailability {
  start: string;
  end: string;
  days: number;
  showPrices: boolean;
  models: ModelQuote[];
}
export interface BookingResponse {
  ok: true;
  outcome: "held" | "callback";
  priceHidden?: boolean;
  holdHours: number | null;
  reference: string;
  quote?: { number: string } | null;
  accountLinkSent?: boolean;
  payment?: { method: "card" | "transfer"; transfer: { deposit: number; total: number; balance: number; dueAt: string | null; balanceDueAt: string | null; feeRemoved: boolean; bankConfigured: boolean; bankDetails: string } | null };
  request: { modelName: string; startDate: string; endDate: string; days: number; company: string; contactName: string; email: string };
}
export interface QuoteLine {
  kind: "base" | "extra_days" | "month" | "extra_months" | "season" | "cleaning" | "insurance" | "delivery" | "option" | "tps" | "tvq";
  optionId?: string;
  name?: { fr: string; en: string };
  quantity: number;
  unitAmount: number;
  amount: number;
  note?: string;
}
export interface PublicQuote {
  number: string;
  token: string;
  validUntil: string;
  validDays: number;
  days: number;
  modelName: string;
  startDate: string;
  endDate: string;
  postalCode: string;
  lines: QuoteLine[];
  insuranceWaived: boolean;
  subtotal: number;
  tps: number;
  tvq: number;
  total: number;
  deposit: number;
  balance: number;
  balanceDueAt: string | null;
}
export type PublicQuoteResponse = { outcome: "priced"; quote: PublicQuote; disclaimer: string } | { outcome: "callback" };
export interface QuoteInput {
  modelId: string;
  startDate: string;
  endDate: string;
  deliveryTime?: string;
  firstName: string;
  lastName: string;
  phone: string;
  company?: string;
  postalCode: string;
  street: string;
  city: string;
  province: string;
  country: string;
  hasOwnInsurance: boolean;
  options?: { id: string; quantity: number }[];
  language: "fr" | "en";
}
export interface PublicOption {
  id: string;
  name: { fr: string; en: string };
  description: { fr: string; en: string };
  price: number;
  billing: "flat" | "per_day";
  maxQuantity: number;
}
export interface Issue {
  path: (string | number)[];
  message: string;
}

export class PublicApiError extends Error {
  status: number;
  code: string;
  issues: Issue[];
  constructor(status: number, code: string, message: string, issues: Issue[] = []) {
    super(message);
    this.name = "PublicApiError";
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/public${path}`, { ...init, headers: { Accept: "application/json", ...((init?.headers as Record<string, string> | undefined) ?? {}) }, credentials: "omit" });
  } catch {
    throw new PublicApiError(0, "network", "network");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data && typeof data === "object" ? data : {}) as { error?: string; code?: string; issues?: Issue[] };
    const code = d.code ?? (res.status === 413 ? "file_too_large" : res.status === 429 ? "rate_limited" : "error");
    throw new PublicApiError(res.status, code, d.error ?? res.statusText, d.issues ?? []);
  }
  return data as T;
}

export interface PublicConfig {
  turnstile: { enabled: boolean; siteKey: string };
}

const tsHeader = (token?: string | null): Record<string, string> => (token ? { "X-Turnstile-Token": token } : {});

export interface ConditionBlock { kind: "h1" | "h2" | "p" | "li" | "quote" | "rule"; text: string }

export const publicApi = {
  conditions: (lang: "fr" | "en") => req<{ lang: string; blocks: ConditionBlock[] }>(`/conditions?lang=${lang}`),
  config: () => req<PublicConfig>("/config"),
  options: () => req<PublicOption[]>("/options"),
  models: () => req<PublicModel[]>("/models"),
  daily: (start: string, end: string) => req<DailyAvailability>(`/availability/daily?start=${start}&end=${end}`),
  availability: (start: string, end: string) => req<RangeAvailability>(`/availability?start=${start}&end=${end}`),
  quote: (body: QuoteInput, turnstileToken?: string | null) =>
    req<PublicQuoteResponse>("/quote", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...tsHeader(turnstileToken) } }),
  emailQuote: (number: string, body: { token: string; email: string; language: "fr" | "en" }, turnstileToken?: string | null) =>
    req<{ ok: true }>(`/quote/${encodeURIComponent(number)}/email`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...tsHeader(turnstileToken) } }),
  submit: (form: FormData, turnstileToken?: string | null) => req<BookingResponse>("/booking-requests", { method: "POST", body: form, headers: tsHeader(turnstileToken) }),
};
