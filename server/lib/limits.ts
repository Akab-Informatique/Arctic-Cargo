// Abuse limits on public-triggered actions: open holds and customer-facing emails.
import { and, count, eq, gt, ilike, ne, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { addDaysKey, torontoDateKey } from "./scheduling.ts";

const BR = schema.bookingRequests;

export const MAX_HOLDS_PER_CONTACT = 2;
export const MAX_HOLD_MODEL_SHARE = 0.5;
export const DEFAULT_MAX_WINDOW_DAYS = 120;
export const MAX_CUSTOMER_EMAILS_PER_RECIPIENT_DAY = 3;
export const MAX_CUSTOMER_EMAILS_PER_DAY = 200;

export function maxWindowDays(settings: Record<string, string>): number {
  const n = Number(settings.public_max_window_days);
  return Number.isFinite(n) && n >= 1 && n <= 3650 ? Math.floor(n) : DEFAULT_MAX_WINDOW_DAYS;
}

/**
 * True when a public visitor must NOT get a hold (the caller then falls back to a callback request, never an "unavailable" answer):
 * rental starts too far ahead, too many open holds for this email / phone, or too many open holds on this model.
 */
export async function holdCapReached(
  v: { email: string; phone: string; modelId: string; startDate: string },
  settings: Record<string, string>,
): Promise<boolean> {
  if (v.startDate > addDaysKey(torontoDateKey(new Date()), maxWindowDays(settings))) return true;
  const open = and(eq(BR.type, "booking"), eq(BR.status, "new"), gt(BR.holdExpiresAt, new Date()));
  const digits = v.phone.replace(/\D/g, "");
  const [byEmail] = await db().select({ n: count() }).from(BR).where(and(open, eq(BR.email, v.email.toLowerCase())));
  if (byEmail.n >= MAX_HOLDS_PER_CONTACT) return true;
  if (digits) {
    const [byPhone] = await db().select({ n: count() }).from(BR).where(and(open, sql`regexp_replace(${BR.phone}, '\\D', '', 'g') = ${digits}`));
    if (byPhone.n >= MAX_HOLDS_PER_CONTACT) return true;
  }
  const T = schema.trailers;
  const [fleet] = await db().select({ n: count() }).from(T)
    .where(and(eq(T.modelId, v.modelId), eq(T.archived, false), ne(T.status, "out_of_service")));
  const cap = Math.max(1, Math.floor(fleet.n * MAX_HOLD_MODEL_SHARE));
  const [held] = await db().select({ n: count() }).from(BR).where(and(open, eq(BR.modelId, v.modelId)));
  return held.n >= cap;
}

const CUSTOMER_CONTEXTS = [ilike(schema.emailLog.context, "quote:%"), ilike(schema.emailLog.context, "booking_request_customer:%"), ilike(schema.emailLog.context, "rental_deposit:%")];

/** Per-recipient and global daily caps (counted in email_log) for emails a public visitor can trigger. */
export async function publicEmailAllowed(recipient: string): Promise<boolean> {
  const L = schema.emailLog;
  const since = new Date(Date.now() - 24 * 3600_000);
  const base = and(gt(L.at, since), or(...CUSTOMER_CONTEXTS));
  const [perRecipient] = await db().select({ n: count() }).from(L).where(and(base, eq(L.to, recipient.toLowerCase())));
  if (perRecipient.n >= MAX_CUSTOMER_EMAILS_PER_RECIPIENT_DAY) return false;
  const [total] = await db().select({ n: count() }).from(L).where(base);
  return total.n < MAX_CUSTOMER_EMAILS_PER_DAY;
}
