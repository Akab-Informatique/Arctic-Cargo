import type { Context } from "hono";
import { z } from "zod";

export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 423 | 429 | 500 | 502,
    message: string,
    public code?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const bad = (msg: string, code?: string) => new HttpError(400, msg, code);
export const notFound = (what = "Introuvable") => new HttpError(404, what, "not_found");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

/** Route parameter that must be a UUID; anything else is a 404 (never reaches SQL). */
export function param(c: Context, name = "id"): string {
  const v = c.req.param(name);
  if (!isUuid(v)) throw notFound();
  return v;
}

export async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const ct = (c.req.header("content-type") ?? "").toLowerCase();
  const text = await c.req.text().catch(() => "");
  // Browsers cannot send application/json cross-site without a CORS preflight: refuse other content types (CSRF hardening).
  if (!ct.startsWith("application/json") && !ct.startsWith("multipart/form-data") && text.trim() !== "") {
    throw new HttpError(400, "Content-Type application/json requis", "bad_content_type");
  }
  let raw: unknown = {};
  try { raw = text.trim() ? JSON.parse(text) : {}; } catch { raw = {}; }
  return schema.parse(raw);
}

/** Language of a public request: `lang` query param, else `lang`/`language` body field, else Accept-Language; French by default. */
export async function requestLang(c: Context): Promise<"fr" | "en"> {
  const norm = (v: unknown): "fr" | "en" | null => (typeof v === "string" && /^(fr|en)/i.test(v.trim()) ? (v.trim().toLowerCase().startsWith("en") ? "en" : "fr") : null);
  const q = norm(c.req.query("lang"));
  if (q) return q;
  try {
    const ct = (c.req.header("content-type") ?? "").toLowerCase();
    if (ct.startsWith("application/json")) {
      const b = JSON.parse(await c.req.text()) as Record<string, unknown>;
      const f = norm(b?.lang) ?? norm(b?.language);
      if (f) return f;
    } else if (ct.startsWith("multipart/form-data") || ct.startsWith("application/x-www-form-urlencoded")) {
      const b = await c.req.parseBody();
      const f = norm(b.lang) ?? norm(b.language);
      if (f) return f;
    }
  } catch { /* unreadable body: fall back to the header */ }
  const al = (c.req.header("accept-language") ?? "").split(",").map((x) => x.trim().split(";")[0].toLowerCase());
  return norm(al.find((x) => /^(fr|en)/.test(x))) ?? "fr";
}

export const invalidDataMessage = (lang: string) => (lang === "en" ? "Invalid data" : "Données invalides");

export function readQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
  return schema.parse(c.req.query());
}

export const uuidSchema = z.string().regex(UUID, "uuid invalide");
export const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "AAAA-MM-JJ attendu")
  .refine((s) => !isNaN(Date.parse(s)), "date invalide");
export const isoDate = z
  .string()
  .refine((s) => !isNaN(Date.parse(s)), "date invalide")
  .transform((s) => new Date(s));

export function dbErrorCode(e: unknown): string | undefined {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code ?? x?.cause?.code;
}

export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (isoDay: string, n: number) => {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
