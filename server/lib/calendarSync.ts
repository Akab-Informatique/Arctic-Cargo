// Calendar events for delivery and pickup of confirmed rentals.
// Channel 1 (preferred): Microsoft 365 through Microsoft Graph (event created in a shared mailbox, patched on change, deleted on cancel).
// Channel 2 (fallback, only when Microsoft 365 is not configured): .ics invitation by email (METHOD:REQUEST / CANCEL, stable UID, SEQUENCE+1).
// Everything runs in the background after the user request (requestCalendarSync) and never throws into it.
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { asUnitKind, unitWord } from "../../shared/unitKind.ts";
import { optionsOf } from "../../shared/pricingConfig.ts";
import { publishedConfig } from "./pricingVersions.ts";
import { appUrl } from "./booking.ts";
import { loadCompany } from "./company.ts";
import { deliverEmail } from "./mailer.ts";
import { loadMailjet } from "./mailProviders.ts";
import { buildIcs } from "./ics.ts";
import { GraphError, createEvent, deleteEvent, loadMicrosoft365, updateEvent, type GraphConfig, type GraphEvent } from "./graph.ts";

export const CALENDAR_EMAIL_KEY = "calendar_invite_email";
export const DEFAULT_CALENDAR_EMAIL = ""; // empty on purpose: the .ics fallback is off until someone sets an address
const EVENT_MS = 3600_000; // delivery and pickup are shown as one-hour appointments
const R = schema.rentals;
const E = schema.rentalCalendarEvents;
export type Kind = "delivery" | "pickup";
export const KINDS: Kind[] = ["delivery", "pickup"];

let autoOn = process.env.NODE_ENV !== "test";
/** Tests turn the background sync on explicitly. */
export function setCalendarAuto(on: boolean) { autoOn = on; }
let retryDelays = [5_000, 30_000, 120_000]; // 3 retries after the first try, then it stops
export function setCalendarRetryDelays(d: number[]) { retryDelays = d; }

export const icsUid = (rentalId: string, kind: Kind) => `rental-${rentalId}-${kind}@arctic-cargo.com`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Local Toronto wall time "YYYY-MM-DDTHH:mm:ss" (what Graph wants together with the time zone name). */
export function torontoLocal(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

export type EventData = {
  kind: Kind; start: Date; end: Date; summary: string; location: string; description: string; url: string; bodyHtml: string; fingerprint: string;
};

/** What the calendar event of one kind should look like for this rental right now. */
export async function eventData(rentalId: string, kind: Kind): Promise<(EventData & { status: string }) | null> {
  const [x] = await db().select({ r: R, c: schema.customers, t: schema.trailers, kind: schema.trailerModels.kind }).from(R)
    .innerJoin(schema.customers, eq(schema.customers.id, R.customerId)).innerJoin(schema.trailers, eq(schema.trailers.id, R.trailerId))
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId)).where(eq(R.id, rentalId));
  if (!x) return null;
  const { r, c, t } = x;
  const cfg = await publishedConfig().then((p) => optionsOf(p.config)).catch(() => []);
  const options = r.options.filter((o) => o.quantity > 0).map((o) => {
    const name = cfg.find((p) => p.id === o.id)?.name.fr ?? o.id;
    return o.quantity > 1 ? `${name} × ${o.quantity}` : name;
  });
  const unit = `${unitWord(asUnitKind(x.kind), "fr", { capital: true })} ${t.unitNumber}`;
  const delivery = kind === "delivery";
  const start = delivery ? (r.deliveryAt ?? r.startAt) : (r.pickupAt ?? r.endAt);
  const address = (delivery ? r.deliveryAddress : r.pickupAddress || r.deliveryAddress).trim();
  const url = `${appUrl()}/rentals/${r.id}`;
  const summary = `${delivery ? "Livraison" : "Récupération"} — ${unit} — ${c.company}`;
  const lines = [
    `Client : ${c.company}${c.contactName ? ` (${c.contactName})` : ""}`,
    `Téléphone : ${c.phone || "—"}`,
    `Options : ${options.length ? options.join(", ") : "aucune"}`,
    `Location : ${url}`,
  ];
  const bodyHtml = `<p>${lines.slice(0, 3).map(esc).join("<br>")}<br>Location : <a href="${esc(url)}">${esc(url)}</a></p>`;
  const end = new Date(start.getTime() + EVENT_MS);
  const fingerprint = createHash("sha1").update(JSON.stringify([start.toISOString(), summary, address, lines])).digest("hex").slice(0, 20);
  return { kind, start, end, summary, location: address, description: lines.join("\n"), url, bodyHtml, fingerprint, status: r.status };
}

const graphEvent = (d: EventData, rentalId: string): GraphEvent => ({
  subject: d.summary, bodyHtml: d.bodyHtml, location: d.location, start: torontoLocal(d.start), end: torontoLocal(d.end), transactionId: `${rentalId}:${d.kind}`,
});

async function organizer(fallback: string): Promise<{ email: string; name: string }> {
  const mj = await loadMailjet().catch(() => null);
  const co = await loadCompany();
  const smtp = /<([^>]+)>/.exec(process.env.SMTP_FROM ?? "")?.[1] ?? (process.env.SMTP_FROM ?? "").trim();
  return { email: mj?.creds.senderEmail || smtp || co.email || fallback, name: mj?.creds.senderName || co.name };
}

async function icsRecipient(): Promise<string | null> {
  const [row] = await db().select().from(schema.settings).where(eq(schema.settings.key, CALENDAR_EMAIL_KEY));
  const v = (row ? row.value : DEFAULT_CALENDAR_EMAIL).trim();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? v : null;
}

async function sendIcs(rentalId: string, to: string, method: "REQUEST" | "CANCEL", sequence: number, d: EventData) {
  const org = await organizer(to);
  const content = buildIcs({
    method, uid: icsUid(rentalId, d.kind), sequence, start: d.start, end: d.end, summary: d.summary, location: d.location,
    description: d.description, url: d.url, organizer: org, attendee: to,
  });
  const res = await deliverEmail({
    to: [to], subject: `${method === "CANCEL" ? "Annulé : " : ""}${d.summary}`, text: `${d.description}\n`, lang: "fr",
    calendar: { method, content, filename: "invitation.ics" }, context: `calendar:${rentalId}:${d.kind}:${sequence}`,
  }, { retry: true });
  if (res.status === "failed") throw new GraphError(`Courriel d'invitation non envoyé : ${res.error}`, 0, true);
}

export type SyncReport = { channel: "graph" | "ics" | "off"; actions: string[]; errors: string[]; retryable: boolean };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

async function saveRow(rentalId: string, kind: Kind, v: Partial<typeof E.$inferInsert>) {
  const now = new Date();
  await db().insert(E).values({ rentalId, kind, ...v, updatedAt: now }).onConflictDoUpdate({ target: [E.rentalId, E.kind], set: { ...v, updatedAt: now } });
}

/**
 * Brings the calendar events of one rental in line with it, once per change:
 * confirmed / delivered -> create (first time) or update (fingerprint changed, SEQUENCE+1); cancelled -> delete / CANCEL. Other statuses: nothing.
 * Safe to call as often as you like: an unchanged rental produces no call at all.
 */
export async function syncRentalCalendar(rentalId: string): Promise<SyncReport> {
  const report: SyncReport = { channel: "off", actions: [], errors: [], retryable: false };
  const [r] = await db().select({ status: R.status }).from(R).where(eq(R.id, rentalId));
  if (!r) return report;
  const active = r.status === "confirmed" || r.status === "delivered";
  if (!active && r.status !== "cancelled") return report;
  const graphCfg = await loadMicrosoft365();
  const icsTo = graphCfg ? null : await icsRecipient();
  if (!graphCfg && !icsTo) return report;
  report.channel = graphCfg ? "graph" : "ics";
  const rows = await db().select().from(E).where(eq(E.rentalId, rentalId));
  for (const kind of KINDS) {
    const row = rows.find((x) => x.kind === kind);
    try {
      if (!active) {
        if (!row || row.state === "cancelled") continue;
        await cancelOne(rentalId, kind, row, graphCfg);
        report.actions.push(`cancel:${kind}`);
        continue;
      }
      const d = await eventData(rentalId, kind);
      if (!d) continue;
      if (row && row.state !== "failed" && row.state !== "cancelled" && row.fingerprint === d.fingerprint) continue; // nothing changed: no send
      const channel = row && (row.graphEventId || row.channel === "ics") && row.state !== "cancelled" ? row.channel : report.channel;
      if (channel === "graph") {
        if (!graphCfg) continue; // the event lives in Microsoft 365 but the integration is off now: leave it
        const exists = !!row?.graphEventId && row.state !== "cancelled";
        let id = row?.graphEventId ?? null;
        let created = !exists;
        if (exists) {
          try { await updateEvent(graphCfg, id!, graphEvent(d, rentalId)); } catch (e) {
            if (e instanceof GraphError && e.status === 404) created = true; else throw e; // deleted by hand in Outlook: create it again
          }
        }
        if (created) id = await createEvent(graphCfg, graphEvent(d, rentalId));
        await saveRow(rentalId, kind, {
          channel: "graph", graphEventId: id, target: graphCfg.mailbox, sequence: created ? 0 : (row?.sequence ?? 0) + 1,
          fingerprint: d.fingerprint, state: "synced", attempts: 0, lastError: "", syncedAt: new Date(),
        });
        report.actions.push(`${created ? "create" : "update"}:${kind}`);
      } else {
        const to = row?.target || icsTo;
        if (!to) continue;
        const neverSent = !row || (!row.fingerprint && row.state !== "cancelled");
        const first = neverSent || row!.state === "cancelled";
        const seq = neverSent ? 0 : row!.sequence + 1; // a re-sent UID always carries a higher SEQUENCE
        await sendIcs(rentalId, to, "REQUEST", seq, d);
        await saveRow(rentalId, kind, { channel: "ics", target: to, sequence: seq, fingerprint: d.fingerprint, state: "synced", attempts: 0, lastError: "", syncedAt: new Date() });
        report.actions.push(`${first ? "invite" : "update"}:${kind}`);
      }
    } catch (e) {
      const msg = errText(e);
      report.errors.push(`${kind}: ${msg}`);
      if (!(e instanceof GraphError) || e.retryable) report.retryable = true;
      await saveRow(rentalId, kind, { channel: report.channel, state: "failed", attempts: (row?.attempts ?? 0) + 1, lastError: msg, target: row?.target ?? (graphCfg?.mailbox ?? icsTo ?? "") }).catch(() => {});
    }
  }
  return report;
}

async function cancelOne(rentalId: string, kind: Kind, row: typeof E.$inferSelect, graphCfg: GraphConfig | null) {
  if (row.channel === "graph") {
    if (!graphCfg) return;
    if (row.graphEventId) await deleteEvent(graphCfg, row.graphEventId);
    await saveRow(rentalId, kind, { state: "cancelled", sequence: row.sequence + 1, attempts: 0, lastError: "", syncedAt: new Date() });
    return;
  }
  const d = await eventData(rentalId, kind);
  if (!d) return;
  const seq = row.sequence + 1;
  await sendIcs(rentalId, row.target, "CANCEL", seq, d);
  await saveRow(rentalId, kind, { state: "cancelled", sequence: seq, attempts: 0, lastError: "", syncedAt: new Date() });
}

// One worker chain per rental: two triggers (status change + contract signed) never run at the same time.
const chains = new Map<string, Promise<unknown>>();
async function run(rentalId: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let rep: SyncReport;
    try { rep = await syncRentalCalendar(rentalId); } catch (e) { rep = { channel: "off", actions: [], errors: [errText(e)], retryable: true }; }
    if (!rep.errors.length) return;
    // Log without any secret: only the error text built above (status, Graph code, short message).
    console.error(`[calendrier] location ${rentalId} : ${rep.errors.join(" | ")}${rep.retryable && attempt < retryDelays.length ? ` (nouvel essai dans ${Math.round(retryDelays[attempt] / 1000)} s)` : ""}`);
    if (!rep.retryable || attempt >= retryDelays.length) return;
    await new Promise((res) => { const tm = setTimeout(res, retryDelays[attempt]); tm.unref(); });
  }
}
/** Fire and forget: schedules the sync after the response; nothing is called when neither Microsoft 365 nor the .ics recipient is set. */
export function requestCalendarSync(rentalId: string): Promise<void> {
  if (!autoOn) return Promise.resolve();
  const next = (chains.get(rentalId) ?? Promise.resolve()).then(() => run(rentalId)).catch(() => {}).finally(() => { if (chains.get(rentalId) === next) chains.delete(rentalId); });
  chains.set(rentalId, next);
  return next;
}
export const calendarQueueIdle = () => Promise.all([...chains.values()]).then(() => undefined);

export async function calendarStatus(rentalId: string) {
  return db().select().from(E).where(and(eq(E.rentalId, rentalId)));
}
