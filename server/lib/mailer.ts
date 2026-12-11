import { withUnitWording } from "../../shared/unitKind.ts";
import { kindOfTrailer } from "./unitKind.ts";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { footerHtml, footerText, loadCompany } from "./company.ts";
import {
  activeProvider, loadMailjet, sendViaMailjet, sendViaSmtp, smtpConfigured,
  type Mail, type ProviderName, type SendResult,
} from "./mailProviders.ts";

export { smtpConfigured, type Mail };

const retryDelayMs = () => Number(process.env.MAIL_RETRY_DELAY_MS) || 30_000;

async function attempt(provider: ProviderName, m: Mail): Promise<SendResult> {
  if (provider === "mailjet") {
    const mj = await loadMailjet();
    if (!mj) return { ok: false, error: "Mailjet n'est pas configuré" };
    return sendViaMailjet(mj.creds, m);
  }
  if (provider === "smtp") return sendViaSmtp(m);
  // Never log the body in production: it carries verification codes and signing / payment links.
  const body = process.env.NODE_ENV === "production" ? "" : `\n${m.text}`;
  if (process.env.NODE_ENV !== "test") console.log(`[mail] aucun fournisseur — courriel journalisé\nÀ : ${m.to.join(", ")}\nObjet : ${m.subject}${body}`);
  return { ok: true };
}

export type DeliveryResult = { status: "sent" | "logged" | "failed"; provider: ProviderName; messageId: string; error: string };

/**
 * Sends through the active provider (or `opts.provider`) and records the attempt in `email_log`.
 * A network/5xx failure is retried once after 30 s in the background (the log row is updated). Never throws.
 */
export async function deliverEmail(m0: Mail, opts: { provider?: ProviderName; retry?: boolean } = {}): Promise<DeliveryResult> {
  let m = m0;
  if (m0.footer) {
    const co = await loadCompany();
    const lang = m0.lang ?? (/[àéèêç]|Bonjour|Votre|Merci/.test(m0.text) ? "fr" : "en");
    m = { ...m0, text: `${m0.text}

${footerText(co, lang)}`, html: m0.html ? (/<\/div>\s*$/.test(m0.html) ? m0.html.replace(/<\/div>\s*$/, `${footerHtml(co, lang)}</div>`) : m0.html + footerHtml(co, lang)) : undefined };
  }
  const provider = opts.provider ?? (await activeProvider().catch(() => "log" as ProviderName));
  const r = await attempt(provider, m);
  const status = provider === "log" ? "logged" : r.ok ? "sent" : "failed";
  if (status === "failed") console.error(`[mail] échec d'envoi (${provider}) :`, r.error);
  let logId: string | null = null;
  try {
    const [row] = await db().insert(schema.emailLog).values({
      to: m.to.join(", "), subject: m.subject,
      body: m.attachments?.length ? `${m.text}\n\n[Pièces jointes : ${m.attachments.map((a) => a.filename).join(", ")}]` : m.text,
      status, error: r.error ?? "", context: m.context ?? "", provider, providerMessageId: r.messageId ?? "", attempts: 1,
    }).returning({ id: schema.emailLog.id });
    logId = row.id;
  } catch (e) {
    console.error("[mail] journal impossible :", e);
  }
  if (status === "failed" && r.retryable && opts.retry !== false) {
    const timer = setTimeout(async () => {
      const r2 = await attempt(provider, m).catch((e): SendResult => ({ ok: false, error: String(e) }));
      if (!logId) return;
      await db().update(schema.emailLog).set({
        status: r2.ok ? "sent" : "failed", error: r2.ok ? "" : (r2.error ?? ""), providerMessageId: r2.messageId ?? "", attempts: 2,
      }).where(eq(schema.emailLog.id, logId)).catch((e) => console.error("[mail] journal impossible :", e));
    }, retryDelayMs());
    timer.unref();
  }
  return { status, provider, messageId: r.messageId ?? "", error: r.error ?? "" };
}

/** Backwards-compatible entry point used by every caller. Never throws. */
export async function sendEmail(m: Mail): Promise<"sent" | "logged" | "failed"> {
  if (!m.to.length) return "logged";
  return (await deliverEmail(m)).status;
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
        `Client : ${company}`, withUnitWording(`Remorque : ${unit}`, await kindOfTrailer(r.trailerId), "fr"),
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
