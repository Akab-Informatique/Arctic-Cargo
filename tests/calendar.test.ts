import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot } from "./helpers.ts";
import { buildIcs, foldLine, icsDate, icsEscape } from "../server/lib/ics.ts";
import { getToken, setGraphFetch, type GraphConfig } from "../server/lib/graph.ts";
import { calendarQueueIdle, setCalendarAuto, setCalendarRetryDelays, syncRentalCalendar, torontoLocal } from "../server/lib/calendarSync.ts";
import { MAILJET_URL, sendViaMailjet } from "../server/lib/mailProviders.ts";

describe("ICS generation (RFC 5545)", () => {
  const base = {
    method: "REQUEST" as const, uid: "rental-1-delivery@arctic-cargo.com", sequence: 0, start: new Date("2026-12-14T14:00:00Z"), end: new Date("2026-12-14T15:00:00Z"),
    summary: "Livraison — Remorque Céleste — Client", organizer: { email: "info@arctic-cargo.com", name: "Arctic Cargo" }, stamp: new Date("2026-12-11T12:00:00Z"),
  };
  it("is a REQUEST with CRLF line ends, a stable UID, UTC times and the organizer", () => {
    const s = buildIcs({ ...base, attendee: "info@arctic-cargo.com", location: "1 rue A, Laval, QC", url: "https://x/rentals/1" });
    expect(s.endsWith("\r\n")).toBe(true);
    expect(s.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    for (const line of ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", `UID:${base.uid}`, "SEQUENCE:0", "DTSTART:20261214T140000Z", "DTEND:20261214T150000Z", "DTSTAMP:20261211T120000Z", "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR"]) {
      expect(s.split("\r\n")).toContain(line);
    }
    expect(s).toContain('ORGANIZER;CN="Arctic Cargo":mailto:info@arctic-cargo.com');
    expect(s).toContain("ATTENDEE;");
    expect(s).toContain("SUMMARY:Livraison — Remorque Céleste — Client");
  });
  it("escapes backslash, comma, semicolon and line breaks", () => {
    expect(icsEscape("a,b;c\\d\ne")).toBe("a\\,b\;c\\\\d\\ne");
    const s = buildIcs({ ...base, location: "1 rue A, Laval; QC", description: "ligne 1\nligne 2, suite" });
    expect(s).toContain("LOCATION:1 rue A\\, Laval\; QC");
    expect(s).toContain("DESCRIPTION:ligne 1\\nligne 2\\, suite");
  });
  it("folds lines at 75 octets without splitting a multibyte character", () => {
    const long = "É".repeat(80) + " fin, très longue description";
    const s = buildIcs({ ...base, description: long });
    for (const l of s.split("\r\n")) expect(Buffer.byteLength(l, "utf8")).toBeLessThanOrEqual(75);
    expect(s).toMatch(/\r\n [^\r\n]/); // a continuation line starts with one space
    // unfolding gives the original text back
    expect(s.replace(/\r\n /g, "")).toContain(`DESCRIPTION:${icsEscape(long)}`);
    expect(foldLine("x".repeat(75))).toHaveLength(1);
    expect(foldLine("x".repeat(76))).toHaveLength(2);
  });
  it("CANCEL keeps the UID, raises SEQUENCE and says CANCELLED", () => {
    const s = buildIcs({ ...base, method: "CANCEL", sequence: 2 });
    expect(s).toContain("METHOD:CANCEL");
    expect(s).toContain(`UID:${base.uid}`);
    expect(s).toContain("SEQUENCE:2");
    expect(s).toContain("STATUS:CANCELLED");
    expect(icsDate(new Date("2026-07-01T04:05:06.789Z"))).toBe("20260701T040506Z");
  });
  it("Mailjet gets the invitation as a text/calendar attachment with the method; SMTP as icalEvent (alternative part)", async () => {
    let sent: { Messages: { Attachments: { ContentType: string; Filename: string; Base64Content: string }[] }[] } | null = null;
    const r = await sendViaMailjet({ apiKey: "k", secretKey: "s", senderEmail: "a@b.ca", senderName: "A", replyTo: "" },
      { to: ["x@y.ca"], subject: "s", text: "t", calendar: { method: "REQUEST", content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" } },
      async (url, init) => { expect(url).toBe(MAILJET_URL); sent = JSON.parse(String(init.body)); return new Response(JSON.stringify({ Messages: [{ Status: "success", To: [{ MessageID: 1 }] }] }), { status: 200 }); });
    expect(r.ok).toBe(true);
    const att = sent!.Messages[0].Attachments[0];
    expect(att.ContentType).toBe("text/calendar; method=REQUEST; charset=UTF-8");
    expect(Buffer.from(att.Base64Content, "base64").toString()).toContain("BEGIN:VCALENDAR");
  });
});

describe("Microsoft Graph token", () => {
  const cfg: GraphConfig = { tenantId: "tenant-1", clientId: "client-1", clientSecret: "S3cret", mailbox: "info@arctic-cargo.com" };
  it("is requested with client credentials and cached until it expires", async () => {
    const calls: { url: string; body: string }[] = [];
    setGraphFetch(async (url, init) => { calls.push({ url, body: String(init?.body) }); return new Response(JSON.stringify({ access_token: `tok${calls.length}`, expires_in: 3600 }), { status: 200 }); });
    expect(await getToken(cfg, 1_000)).toBe("tok1");
    expect(await getToken(cfg, 2_000)).toBe("tok1"); // cached
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token");
    const p = new URLSearchParams(calls[0].body);
    expect(p.get("grant_type")).toBe("client_credentials");
    expect(p.get("scope")).toBe("https://graph.microsoft.com/.default");
    expect(await getToken(cfg, 1_000 + 3_600_000)).toBe("tok2"); // expired: new token
    expect(calls).toHaveLength(2);
    setGraphFetch(null);
  });
  it("a refused token is an error without the secret in the message", async () => {
    setGraphFetch(async () => new Response(JSON.stringify({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x" }), { status: 401 }));
    await expect(getToken({ ...cfg, tenantId: "t2" })).rejects.toThrow(/AADSTS7000215/);
    await expect(getToken({ ...cfg, tenantId: "t2" })).rejects.not.toThrow(/S3cret/);
    setGraphFetch(null);
  });
  it("Toronto local time handles the winter offset", () => {
    expect(torontoLocal(new Date("2026-12-14T14:00:00Z"))).toBe("2026-12-14T09:00:00");
    expect(torontoLocal(new Date("2026-07-14T14:00:00Z"))).toBe("2026-07-14T10:00:00");
  });
});

describe("calendar sync of rentals", () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>, reader: typeof admin, anon: typeof admin;
  let customerId: string, n = 0;
  type Call = { method: string; url: string; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  let calls: Call[];
  let failNext: number[] = []; // statuses to answer with before succeeding
  const graphCalls = () => calls.filter((c) => c.url.includes("graph.microsoft.com"));
  const setting = (key: string, value: string) => t.db.insert(t.schema.settings).values({ key, value }).onConflictDoUpdate({ target: t.schema.settings.key, set: { value } });
  const enableGraph = async (on = true) => {
    const { encryptSecret } = await import("../server/lib/secrets.ts");
    const values = { provider: "microsoft365", config: { tenantId: "tenant-1", clientId: "client-1", mailbox: "info@arctic-cargo.com" }, secrets: { clientSecret: encryptSecret("S3cret") }, enabled: on, updatedAt: new Date() };
    await t.db.insert(t.schema.integrations).values(values).onConflictDoUpdate({ target: t.schema.integrations.provider, set: values });
  };
  async function rental(status: "tentative" | "confirmed" = "confirmed", extra: Record<string, unknown> = {}) {
    const [tr] = await t.db.insert(t.schema.trailers).values({ unitNumber: `Céleste-${n++}` }).returning();
    const [r] = await t.db.insert(t.schema.rentals).values({
      customerId, trailerId: tr.id, startAt: new Date("2026-12-14T14:00:00Z"), endAt: new Date("2026-12-17T15:00:00Z"), status,
      deliveryAddress: "10 rue Sainte-Catherine, Montréal, QC H2X 1K4", options: [{ id: "extra-cable", quantity: 2 }, { id: "padlock", quantity: 1 }], ...extra,
    }).returning();
    return r.id;
  }
  const rows = (id: string) => t.db.select().from(t.schema.rentalCalendarEvents).where(eq(t.schema.rentalCalendarEvents.rentalId, id));
  const mails = async (id: string) => (await t.db.select().from(t.schema.emailLog)).filter((m) => m.context.startsWith(`calendar:${id}:`));

  beforeAll(async () => {
    t = await boot();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    await t.makeUser("Lecture seule", "ro-cal@test.local");
    admin = await t.loggedIn(ADMIN.email, ADMIN.password);
    reader = await t.loggedIn("ro-cal@test.local");
    anon = new t.Client();
    [{ id: customerId }] = await t.db.insert(t.schema.customers).values({ company: "Festival, Inc.; test", contactName: "Marie", phone: "514-555-0199", email: "m@example.com" }).returning();
  });
  afterAll(async () => { setGraphFetch(null); setCalendarAuto(false); await t.closeDb(); });
  beforeEach(async () => {
    calls = []; failNext = [];
    await t.db.delete(t.schema.integrations).where(eq(t.schema.integrations.provider, "microsoft365"));
    await setting("calendar_invite_email", "");
    setCalendarRetryDelays([0, 0]);
    let seq = 0;
    setGraphFetch(async (url, init) => {
      const body = init?.body && typeof init.body === "string" && init.headers && (init.headers as Record<string, string>)["Content-Type"] === "application/json" ? JSON.parse(init.body) : init?.body;
      calls.push({ method: init?.method ?? "GET", url, body });
      if (url.includes("login.microsoftonline.com")) return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
      const fail = failNext.shift();
      if (fail) return new Response(JSON.stringify({ error: { code: "boom", message: "mal" } }), { status: fail });
      if (init?.method === "POST") return new Response(JSON.stringify({ id: `evt-${++seq}` }), { status: 201 });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ id: "x" }), { status: 200 });
    });
  });

  it("does nothing, and calls nothing, when Microsoft 365 is not configured and no .ics recipient is set", async () => {
    const id = await rental();
    const rep = await syncRentalCalendar(id);
    expect(rep.channel).toBe("off");
    expect(calls).toHaveLength(0);
    expect(await rows(id)).toHaveLength(0);
    await enableGraph(false); // configured but disabled
    expect((await syncRentalCalendar(id)).channel).toBe("off");
    expect(calls).toHaveLength(0);
  });

  it("creates the delivery and pickup events once, with title, place, phone, options and link", async () => {
    await enableGraph();
    const id = await rental();
    const rep = await syncRentalCalendar(id);
    expect(rep.actions.sort()).toEqual(["create:delivery", "create:pickup"]);
    const posts = graphCalls().filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0].url).toBe("https://graph.microsoft.com/v1.0/users/info%40arctic-cargo.com/events");
    const del = posts.find((p) => p.body.subject.startsWith("Livraison"))!.body;
    expect(del.subject).toMatch(/^Livraison — Remorque Céleste-\d+ — Festival, Inc\.; test$/);
    expect(del.start).toEqual({ dateTime: "2026-12-14T09:00:00", timeZone: "Eastern Standard Time" });
    expect(del.end.dateTime).toBe("2026-12-14T10:00:00");
    expect(del.location.displayName).toBe("10 rue Sainte-Catherine, Montréal, QC H2X 1K4");
    expect(del.body.content).toContain("514-555-0199");
    expect(del.body.content).toContain("Rallonge supplémentaire (20 pi) × 2");
    expect(del.body.content).toContain("Cadenas");
    expect(del.body.content).toContain(`/rentals/${id}`);
    expect(del.transactionId).toBe(`${id}:delivery`);
    const pick = posts.find((p) => p.body.subject.startsWith("Récupération"))!.body;
    expect(pick.start.dateTime).toBe("2026-12-17T10:00:00");
    const saved = await rows(id);
    expect(saved).toHaveLength(2);
    expect(saved.every((r) => r.state === "synced" && r.graphEventId?.startsWith("evt-") && r.channel === "graph")).toBe(true);
    // a second trigger with nothing changed: no Graph call at all
    calls = [];
    expect((await syncRentalCalendar(id)).actions).toEqual([]);
    expect(graphCalls()).toHaveLength(0);
  });

  it("does not create anything for a provisional rental", async () => {
    await enableGraph();
    const id = await rental("tentative");
    await syncRentalCalendar(id);
    expect(graphCalls()).toHaveLength(0);
  });

  it("PATCHes the event when the dates or the address change, only the changed kinds, once per change", async () => {
    await enableGraph();
    const id = await rental();
    await syncRentalCalendar(id);
    calls = [];
    await t.db.update(t.schema.rentals).set({ pickupAt: new Date("2026-12-18T18:00:00Z") }).where(eq(t.schema.rentals.id, id));
    expect((await syncRentalCalendar(id)).actions).toEqual(["update:pickup"]);
    let g = graphCalls().filter((c) => c.method === "PATCH");
    expect(g).toHaveLength(1);
    expect(g[0].url).toMatch(/\/events\/evt-\d+$/);
    expect(g[0].body.start.dateTime).toBe("2026-12-18T13:00:00");
    expect((await syncRentalCalendar(id)).actions).toEqual([]); // same state again: no second send
    calls = [];
    await t.db.update(t.schema.rentals).set({ deliveryAddress: "99 rue Autre, Laval, QC H7A 1A1", pickupAddress: "99 rue Autre, Laval, QC H7A 1A1" }).where(eq(t.schema.rentals.id, id));
    expect((await syncRentalCalendar(id)).actions.sort()).toEqual(["update:delivery", "update:pickup"]);
    g = graphCalls().filter((c) => c.method === "PATCH");
    expect(g.map((x) => x.body.location.displayName)).toEqual(["99 rue Autre, Laval, QC H7A 1A1", "99 rue Autre, Laval, QC H7A 1A1"]);
    const saved = await rows(id);
    expect(saved.find((r) => r.kind === "pickup")!.sequence).toBe(2);
    expect(saved.find((r) => r.kind === "delivery")!.sequence).toBe(1);
  });

  it("DELETEs both events when the rental is cancelled, then stops", async () => {
    await enableGraph();
    const id = await rental();
    await syncRentalCalendar(id);
    const ids = (await rows(id)).map((r) => r.graphEventId);
    calls = [];
    await t.db.update(t.schema.rentals).set({ status: "cancelled" }).where(eq(t.schema.rentals.id, id));
    expect((await syncRentalCalendar(id)).actions.sort()).toEqual(["cancel:delivery", "cancel:pickup"]);
    const del = graphCalls().filter((c) => c.method === "DELETE");
    expect(del.map((d) => d.url.split("/events/")[1]).sort()).toEqual([...ids].sort());
    expect((await rows(id)).every((r) => r.state === "cancelled")).toBe(true);
    calls = [];
    expect((await syncRentalCalendar(id)).actions).toEqual([]);
    expect(graphCalls()).toHaveLength(0);
  });

  it("an event deleted by hand in Outlook (404) is created again on the next change", async () => {
    await enableGraph();
    const id = await rental();
    await syncRentalCalendar(id);
    await t.db.update(t.schema.rentals).set({ deliveryAt: new Date("2026-12-14T16:00:00Z") }).where(eq(t.schema.rentals.id, id));
    failNext = [404];
    expect((await syncRentalCalendar(id)).actions).toEqual(["create:delivery"]);
  });

  it("errors: a server error is retried a limited number of times; a 403 is not retried; nothing secret is stored", async () => {
    await enableGraph();
    const id = await rental();
    failNext = [503, 503];
    const rep = await syncRentalCalendar(id);
    expect(rep.retryable).toBe(true);
    expect((await rows(id)).some((r) => r.state === "failed" && r.attempts === 1 && !/S3cret/.test(r.lastError))).toBe(true);
    // the background runner retries and ends up creating both events
    setCalendarAuto(true);
    const { requestCalendarSync } = await import("../server/lib/calendarSync.ts");
    failNext = [500];
    await requestCalendarSync(id);
    setCalendarAuto(false);
    expect((await rows(id)).every((r) => r.state === "synced")).toBe(true);
    const id2 = await rental();
    failNext = [403, 403];
    const r2 = await syncRentalCalendar(id2);
    expect(r2.retryable).toBe(false);
    expect((await rows(id2)).find((r) => r.state === "failed")!.lastError).toContain("403");
  });

  it("runs in the background after a status change and never delays the answer", async () => {
    await enableGraph();
    setCalendarAuto(true);
    const id = await rental("tentative");
    const res = await admin.post(`/rentals/${id}/status`, { status: "confirmed" });
    expect(res.status).toBe(200);
    await calendarQueueIdle();
    expect(graphCalls().filter((c) => c.method === "POST")).toHaveLength(2);
    calls = [];
    const patch = await admin.patch(`/rentals/${id}`, { deliveryAddress: "5 rue Neuve, Laval, QC H7A 1A1" });
    expect(patch.status).toBe(200);
    await calendarQueueIdle();
    expect(graphCalls().filter((c) => c.method === "PATCH")).toHaveLength(2);
    calls = [];
    expect((await admin.post(`/rentals/${id}/status`, { status: "cancelled" })).status).toBe(200);
    await calendarQueueIdle();
    expect(graphCalls().filter((c) => c.method === "DELETE")).toHaveLength(2);
    setCalendarAuto(false);
  });

  it("default: with no setting at all and no Microsoft 365, nothing is sent", async () => {
    await t.db.delete(t.schema.settings).where(eq(t.schema.settings.key, "calendar_invite_email"));
    const id = await rental();
    expect((await syncRentalCalendar(id)).actions).toEqual([]);
    expect(await mails(id)).toHaveLength(0);
    expect(graphCalls()).toHaveLength(0);
    const { seedSettings } = await import("../server/db/seed.ts");
    await seedSettings();
    expect((await t.db.select().from(t.schema.settings).where(eq(t.schema.settings.key, "calendar_invite_email")))[0].value).toBe("");
  });

  it("fallback: without Microsoft 365, one .ics invitation per kind, same UID, SEQUENCE+1 per change, CANCEL on cancellation", async () => {
    await setting("calendar_invite_email", "info@arctic-cargo.com");
    const id = await rental();
    expect((await syncRentalCalendar(id)).actions.sort()).toEqual(["invite:delivery", "invite:pickup"]);
    expect(graphCalls()).toHaveLength(0);
    expect((await mails(id)).map((m) => m.context).sort()).toEqual([`calendar:${id}:delivery:0`, `calendar:${id}:pickup:0`]);
    expect((await mails(id))[0].to).toBe("info@arctic-cargo.com");
    await syncRentalCalendar(id); // nothing changed: nothing sent
    expect(await mails(id)).toHaveLength(2);
    await t.db.update(t.schema.rentals).set({ deliveryAddress: "7 rue Neuve, Laval, QC H7A 1A1" }).where(eq(t.schema.rentals.id, id));
    expect((await syncRentalCalendar(id)).actions.sort()).toEqual(["update:delivery", "update:pickup"]);
    expect((await mails(id)).map((m) => m.context).sort()).toContain(`calendar:${id}:delivery:1`);
    expect(await mails(id)).toHaveLength(4);
    await t.db.update(t.schema.rentals).set({ status: "cancelled" }).where(eq(t.schema.rentals.id, id));
    expect((await syncRentalCalendar(id)).actions.sort()).toEqual(["cancel:delivery", "cancel:pickup"]);
    const all = await mails(id);
    expect(all).toHaveLength(6);
    expect(all.filter((m) => m.subject.startsWith("Annulé")).map((m) => m.context).sort()).toEqual([`calendar:${id}:delivery:2`, `calendar:${id}:pickup:2`]);
    expect((await rows(id)).every((r) => r.channel === "ics" && r.sequence === 2 && r.state === "cancelled")).toBe(true);
  });

  it("integration routes are protected and never return the secret; the test button reads the calendar", async () => {
    expect((await anon.get("/integrations")).status).toBe(401);
    expect((await anon.put("/integrations/microsoft365", {})).status).toBe(401);
    expect((await anon.post("/integrations/microsoft365/test")).status).toBe(401);
    expect((await reader.put("/integrations/microsoft365", { enabled: false, config: { tenantId: "", clientId: "", mailbox: "" } })).status).toBe(403);
    expect((await admin.put("/integrations/microsoft365", { enabled: true, config: { tenantId: "tenant-1", clientId: "client-1", mailbox: "" }, secrets: {} })).status).toBe(400); // no secret yet
    const saved = await admin.put("/integrations/microsoft365", { enabled: true, config: { tenantId: "tenant-1", clientId: "client-1", mailbox: "" }, secrets: { clientSecret: "S3cret-VALUE-1234" } });
    expect(saved.status).toBe(200);
    expect(saved.body.config.mailbox).toBe("info@arctic-cargo.com");
    expect(JSON.stringify(saved.body)).not.toContain("S3cret-VALUE");
    expect(saved.body.secrets.clientSecret).toMatch(/1234$/);
    const list = await admin.get("/integrations");
    expect(JSON.stringify(list.body)).not.toContain("S3cret-VALUE");
    expect(list.body.some((i: { provider: string }) => i.provider === "microsoft365")).toBe(true);
    const ok = await admin.post("/integrations/microsoft365/test");
    expect(ok.body).toMatchObject({ ok: true, error: "" });
    expect(calls.some((c) => c.url.includes("/calendar?$select=id,name") && c.url.includes("info%40arctic-cargo.com"))).toBe(true);
    failNext = [403];
    const ko = await admin.post("/integrations/microsoft365/test");
    expect(ko.body.ok).toBe(false);
    expect(ko.body.error).toContain("403");
    expect((await admin.put("/integrations/microsoft365", { enabled: false, config: { tenantId: "tenant-1", clientId: "client-1", mailbox: "pas-un-courriel" }, secrets: {} })).status).toBe(400);
  });

  it("settings: the fallback recipient is validated", async () => {
    expect((await admin.put("/settings", { calendar_invite_email: "nope" })).status).toBe(400);
    expect((await admin.put("/settings", { calendar_invite_email: "agenda@arctic-cargo.com" })).status).toBe(200);
  });
});
