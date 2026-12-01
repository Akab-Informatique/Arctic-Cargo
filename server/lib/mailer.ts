import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { db, schema } from "../db/index.ts";

const env = (k: string) => (process.env[k] ?? "").trim();

export const smtpConfigured = () => !!env("SMTP_HOST");

export type Mail = {
  to: string[]; subject: string; text: string; html?: string; replyTo?: string; context?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
};

/**
 * Sends an email with nodemailer when SMTP_HOST is configured; otherwise logs it to the console.
 * Every message is recorded in `email_log` (status sent | logged | failed). Never throws.
 */
export async function sendEmail(m: Mail): Promise<"sent" | "logged" | "failed"> {
  if (!m.to.length) return "logged";
  let status: "sent" | "logged" | "failed" = "logged";
  let error = "";
  if (smtpConfigured()) {
    try {
      const port = Number(env("SMTP_PORT") || 587);
      const transport = nodemailer.createTransport({
        host: env("SMTP_HOST"), port, secure: port === 465,
        auth: env("SMTP_USER") ? { user: env("SMTP_USER"), pass: env("SMTP_PASS") } : undefined,
      });
      await transport.sendMail({ from: env("SMTP_FROM") || env("SMTP_USER"), to: m.to.join(", "), subject: m.subject, text: m.text,
        ...(m.html ? { html: m.html } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      });
      status = "sent";
    } catch (e) {
      status = "failed";
      error = e instanceof Error ? e.message : String(e);
      console.error("[mail] échec d'envoi :", error);
    }
  } else if (process.env.NODE_ENV !== "test") {
    console.log(`[mail] SMTP non configuré — courriel journalisé\nÀ : ${m.to.join(", ")}\nObjet : ${m.subject}\n${m.text}`);
  }
  try {
    await db().insert(schema.emailLog).values({ to: m.to.join(", "), subject: m.subject, body: m.attachments?.length ? `${m.text}

[Pièces jointes : ${m.attachments.map((a) => a.filename).join(", ")}]` : m.text, status, error, context: m.context ?? "" });
  } catch (e) {
    console.error("[mail] journal impossible :", e);
  }
  return status;
}

export function parseRecipients(raw: string | undefined): string[] {
  return (raw ?? "").split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
}

const money = (n: number) => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(n);
const when = (d: Date) => new Intl.DateTimeFormat("fr-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto" }).format(d);

export async function notifyNewRental(r: typeof schema.rentals.$inferSelect, company: string, unit: string, total: number): Promise<void> {
  try {
    const [row] = await db().select().from(schema.settings).where(eq(schema.settings.key, "notify_new_rental_emails"));
    const to = parseRecipients(row?.value);
    if (!to.length) return;
    await sendEmail({
      to,
      subject: `Nouvelle location : ${company} — ${unit}`,
      text: [
        `Une nouvelle location a été créée.`, ``,
        `Client : ${company}`, `Remorque : ${unit}`,
        `Du ${when(r.startAt)} au ${when(r.endAt)}`,
        `Statut : ${r.status}`,
        `Total : ${money(total)}`,
        r.deliveryAddress ? `Livraison : ${r.deliveryAddress}` : "",
      ].filter(Boolean).join("\n"),
      context: `new_rental:${r.id}`,
    });
  } catch (e) {
    console.error("[mail] notification de nouvelle location impossible :", e);
  }
}
