import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { db, schema } from "../db/index.ts";
import { decryptSecret } from "./secrets.ts";

const env = (k: string) => (process.env[k] ?? "").trim();

export type Mail = {
  to: string[]; subject: string; text: string; html?: string; replyTo?: string; context?: string;
  /** Customer-facing mail: deliverEmail appends the company footer (Coordonnées de l'entreprise) when true. */
  footer?: boolean; lang?: string;
  /** Extra headers (e.g. List-Unsubscribe on marketing mail). */
  headers?: Record<string, string>;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
  /** Calendar invitation (.ics): SMTP sends it as the text/calendar alternative part (Outlook shows an invitation); Mailjet as a text/calendar attachment. */
  calendar?: { method: "REQUEST" | "CANCEL"; content: string; filename?: string };
};
export type ProviderName = "mailjet" | "smtp" | "log";
export type SendResult = { ok: boolean; messageId?: string; error?: string; retryable?: boolean };
export type MailjetCreds = { apiKey: string; secretKey: string; senderEmail: string; senderName: string; replyTo: string };

export const smtpConfigured = () => !!env("SMTP_HOST");
export const MAILJET_URL = "https://api.mailjet.com/v3.1/send";

/** Credentials of the Mailjet integration (decrypted), or null when incomplete. `enabled` reflects the toggle. */
export async function loadMailjet(): Promise<{ creds: MailjetCreds; enabled: boolean } | null> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "mailjet"));
  if (!row) return null;
  const apiKey = decryptSecret(row.secrets.apiKey);
  const secretKey = decryptSecret(row.secrets.secretKey);
  const senderEmail = row.config.senderEmail ?? "";
  if (!apiKey || !secretKey || !senderEmail) return null;
  return { creds: { apiKey, secretKey, senderEmail, senderName: row.config.senderName || "Arctic Cargo", replyTo: row.config.replyTo ?? "" }, enabled: row.enabled };
}

/** The enabled Mailjet integration wins; else SMTP when configured by env; else log only. */
export async function activeProvider(): Promise<ProviderName> {
  const mj = await loadMailjet().catch(() => null);
  if (mj?.enabled) return "mailjet";
  return smtpConfigured() ? "smtp" : "log";
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Mailjet Send API v3.1. Success = Messages[0].Status === "success". Network errors and 5xx are retryable. */
export async function sendViaMailjet(creds: MailjetCreds, m: Mail, fetchImpl: FetchLike = (u, i) => globalThis.fetch(u, i)): Promise<SendResult> {
  const replyTo = m.replyTo || creds.replyTo;
  const message = {
    From: { Email: creds.senderEmail, Name: creds.senderName },
    To: m.to.map((Email) => ({ Email })),
    ...(replyTo ? { ReplyTo: { Email: replyTo } } : {}),
    Subject: m.subject,
    TextPart: m.text,
    ...(m.html ? { HTMLPart: m.html } : {}),
    ...(m.headers && Object.keys(m.headers).length ? { Headers: m.headers } : {}),
    ...(m.attachments?.length || m.calendar ? {
      Attachments: [
        ...(m.attachments ?? []).map((a) => ({ ContentType: a.contentType || "application/octet-stream", Filename: a.filename, Base64Content: a.content.toString("base64") })),
        // Mailjet has no alternative-part field: a text/calendar attachment with the method is what Outlook turns into an invitation.
        ...(m.calendar ? [{ ContentType: `text/calendar; method=${m.calendar.method}; charset=UTF-8`, Filename: m.calendar.filename ?? "invitation.ics", Base64Content: Buffer.from(m.calendar.content, "utf8").toString("base64") }] : []),
      ],
    } : {}),
  };
  let res: Response;
  try {
    res = await fetchImpl(MAILJET_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${creds.apiKey}:${creds.secretKey}`).toString("base64")}`,
      },
      body: JSON.stringify({ Messages: [message] }),
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), retryable: true };
  }
  const data = (await res.json().catch(() => null)) as {
    Messages?: { Status?: string; To?: { MessageID?: number | string }[]; Errors?: { ErrorMessage?: string }[] }[]; ErrorMessage?: string;
  } | null;
  const first = data?.Messages?.[0];
  if (res.ok && first?.Status === "success") {
    const id = first.To?.[0]?.MessageID;
    return { ok: true, messageId: id === undefined ? "" : String(id) };
  }
  const detail = first?.Errors?.map((e) => e.ErrorMessage).filter(Boolean).join("; ") || data?.ErrorMessage || "";
  return { ok: false, error: `Mailjet ${res.status}${detail ? ` : ${detail}` : ""}`, retryable: res.status >= 500 };
}

export async function sendViaSmtp(m: Mail): Promise<SendResult> {
  try {
    const port = Number(env("SMTP_PORT") || 587);
    const transport = nodemailer.createTransport({
      host: env("SMTP_HOST"), port, secure: port === 465,
      auth: env("SMTP_USER") ? { user: env("SMTP_USER"), pass: env("SMTP_PASS") } : undefined,
    });
    const info = await transport.sendMail({
      from: env("SMTP_FROM") || env("SMTP_USER"), to: m.to.join(", "), subject: m.subject, text: m.text,
      ...(m.html ? { html: m.html } : {}), ...(m.headers ? { headers: m.headers } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      ...(m.calendar ? { icalEvent: { method: m.calendar.method, filename: m.calendar.filename ?? "invitation.ics", content: m.calendar.content } } : {}),
    });
    return { ok: true, messageId: String((info as { messageId?: string }).messageId ?? "") };
  } catch (e) {
    const x = e as { message?: string; code?: string; responseCode?: number };
    const retryable = x.responseCode ? x.responseCode >= 400 && x.responseCode < 500 : ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ECONNRESET", "EDNS"].includes(x.code ?? "");
    return { ok: false, error: x.message ?? String(e), retryable };
  }
}
