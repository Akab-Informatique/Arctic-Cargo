// Customer-space API (/api/account). Its own session cookie (arctic_client), never the staff one.
export class AccountApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = "AccountApiError";
  }
}

export interface AccountPrefill {
  firstName: string; lastName: string; phone: string; company: string;
  street: string; city: string; postalCode: string; province: string; country: string; ownInsurance: boolean;
}
export interface AccountMe { email: string; language: "fr" | "en"; prefill: AccountPrefill | null; marketingConsent: boolean }
export interface AccountRenew extends AccountReorder { language: "fr" | "en"; startDate: string; endDate: string }
export type RentalPhase = "upcoming" | "current" | "past" | "cancelled";
export interface AccountRental {
  kind: "rental"; id: string; status: "tentative" | "confirmed" | "delivered" | "picked_up" | "closed" | "cancelled"; phase: RentalPhase;
  startAt: string; endAt: string; address: string; unit: string; modelName: string; unitKind: "trailer" | "box";
  total: number; amountPaid: number; balanceDue: number; depositDue: number; paymentStatus: string; contractSigned: boolean;
  awaitingTransfer?: boolean;
  canPay: { online: boolean; deposit: boolean; balance: boolean };
  documents: { quote: boolean; contract: boolean };
}
export interface AccountRequest { kind: "request"; id: string; reference: string; startDate: string; endDate: string; address: string; hasQuote: boolean; paymentMethod?: "card" | "transfer" }
export interface AccountReorder { modelId: string | null; prefill: AccountPrefill; options: { id: string; quantity: number }[]; days: number }

async function req<T>(path: string, init?: RequestInit, turnstile?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/account${path}`, {
      ...init, credentials: "same-origin",
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(turnstile ? { "X-Turnstile-Token": turnstile } : {}) },
    });
  } catch {
    throw new AccountApiError(0, "network", "network");
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const d = (data && typeof data === "object" ? data : {}) as { error?: string; code?: string };
    throw new AccountApiError(res.status, d.code ?? (res.status === 429 ? "rate_limited" : "error"), d.error ?? res.statusText);
  }
  return data as T;
}

export const accountApi = {
  me: () => req<AccountMe>("/me"),
  loginLink: (email: string, language: "fr" | "en", turnstile?: string | null) => req<{ ok: true }>("/login-link", { method: "POST", body: JSON.stringify({ email, language }) }, turnstile),
  verify: (token: string) => req<{ ok: true; email: string; language: "fr" | "en" }>("/verify", { method: "POST", body: JSON.stringify({ token }) }),
  logout: () => req<{ ok: true }>("/logout", { method: "POST", body: "{}" }),
  rentals: () => req<{ rentals: AccountRental[]; requests: AccountRequest[] }>("/rentals"),
  pay: (id: string, type: "deposit" | "full") => req<{ url: string; amount: number }>(`/rentals/${id}/pay`, { method: "POST", body: JSON.stringify({ type }) }),
  setMarketing: (consent: boolean) => req<{ marketingConsent: boolean }>("/marketing", { method: "PUT", body: JSON.stringify({ consent }) }),
  /** Annual re-booking email link: resolved on the server from the signed token (no sign-in needed). */
  renew: async (token: string): Promise<AccountRenew> => {
    const r = await fetch(`/api/public/marketing/renew?t=${encodeURIComponent(token)}`, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!r.ok) throw new AccountApiError(r.status, "renew_invalid", "invalid");
    return (await r.json()) as AccountRenew;
  },
  reorder: (id: string) => req<AccountReorder>(`/rentals/${id}/reorder`),
  quotePdfUrl: (id: string) => `/api/account/rentals/${id}/quote-pdf`,
  contractPdfUrl: (id: string) => `/api/account/rentals/${id}/contract-pdf`,
  requestQuotePdfUrl: (id: string) => `/api/account/requests/${id}/quote-pdf`,
};
