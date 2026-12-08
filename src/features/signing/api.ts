// Public e-signature endpoints (no auth, token in the path). Errors: JSON { error, code, attemptsLeft? }.
export type SignStatus = "pending" | "signed" | "cancelled" | "expired";
export interface ContractBlock { kind: "h1" | "h2" | "p" | "li" | "quote" | "rule"; text: string }
export interface ContractSection { title: string; rows: { k: string; v: string }[]; note?: string }
export interface SignInfo {
  status: SignStatus;
  lang: "fr" | "en";
  number: string;
  title: string;
  expiresAt: string | null;
  signedAt: string | null;
  signatureId: string | null;
  emailHint: string;
  verified: boolean;
  codeSent: boolean;
  codeLocked: boolean;
  contract: {
    sections: ContractSection[];
    blocks: ContractBlock[];
    insurance: { kind: "own_proof" | "waiver"; pct: number; amount: string | null };
    customer: { company: string; contactName: string };
  };
  snapshotSha256: string;
}
export interface SignBody {
  proof: string; name: string; company: string; title: string;
  authorized: boolean; consent: boolean; insuranceAck: boolean;
  kind: "drawn" | "typed"; signaturePng?: string;
}

export class SignApiError extends Error {
  status: number;
  code: string;
  attemptsLeft?: number;
  constructor(status: number, code: string, message: string, attemptsLeft?: number) {
    super(message);
    this.name = "SignApiError";
    this.status = status;
    this.code = code;
    this.attemptsLeft = attemptsLeft;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/sign${path}`, {
      ...init,
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
      credentials: "omit",
    });
  } catch {
    throw new SignApiError(0, "network", "network");
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const d = (data && typeof data === "object" ? data : {}) as { error?: string; code?: string; attemptsLeft?: number };
    throw new SignApiError(res.status, d.code ?? (res.status === 429 ? "rate_limited" : "error"), d.error ?? res.statusText, d.attemptsLeft);
  }
  return data as T;
}

const enc = encodeURIComponent;
export const signApi = {
  get: (token: string) => req<SignInfo>(`/${enc(token)}`),
  pdfUrl: (token: string) => `/api/sign/${enc(token)}/pdf`,
  sendCode: (token: string) => req<{ sent: boolean; sendsLeft: number; expiresInSeconds: number }>(`/${enc(token)}/code`, { method: "POST", body: "{}" }),
  verify: (token: string, code: string) => req<{ proof: string }>(`/${enc(token)}/verify`, { method: "POST", body: JSON.stringify({ code }) }),
  sign: (token: string, body: SignBody) => req<{ signed: true; signatureId: string; signedAt: string }>(`/${enc(token)}/sign`, { method: "POST", body: JSON.stringify(body) }),
};
