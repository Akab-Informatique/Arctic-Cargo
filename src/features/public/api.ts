export interface PublicModel {
  id: string;
  name: string;
  description: string;
  lengthFt: number;
  widthFt: number;
  tempMinC: number;
  tempMaxC: number;
  photoUrl: string | null;
}
export type DayState = "available" | "few";
export interface DailyAvailability {
  days: { date: string; models: Record<string, DayState> }[];
}
export interface ModelQuote {
  modelId: string;
  available: boolean;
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
  holdHours: number | null;
  reference: string;
  request: { modelName: string; startDate: string; endDate: string; days: number; company: string; contactName: string; email: string };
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
    res = await fetch(`/api/public${path}`, { ...init, headers: { Accept: "application/json" }, credentials: "omit" });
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

export const publicApi = {
  models: () => req<PublicModel[]>("/models"),
  daily: (start: string, end: string) => req<DailyAvailability>(`/availability/daily?start=${start}&end=${end}`),
  availability: (start: string, end: string) => req<RangeAvailability>(`/availability?start=${start}&end=${end}`),
  submit: (form: FormData) => req<BookingResponse>("/booking-requests", { method: "POST", body: form }),
};
