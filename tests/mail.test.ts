import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;

const mailjetBody = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  config: { senderEmail: "no-reply@arctic.test", senderName: "Arctic Cargo", replyTo: "info@arctic.test" },
  secrets: { apiKey: "key-abcdef1234", secretKey: "secret-wxyz9876" },
  ...over,
});
const ok = (id = 111) => new Response(JSON.stringify({ Messages: [{ Status: "success", To: [{ Email: "a@b.c", MessageID: id }] }] }), { status: 200 });
const logOf = async (context: string) => (await t.db.select().from(t.schema.emailLog).where(eq(t.schema.emailLog.context, context)))[0];

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  });
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.SMTP_HOST; });
afterAll(async () => { await t.closeDb(); });

describe("integrations and secrets", () => {
  it("encrypts secrets at rest and never returns them", async () => {
    const r = await admin.put("/integrations/mailjet", mailjetBody());
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain("key-abcdef1234");
    expect(r.body.secrets).toEqual({ apiKey: "••••1234", secretKey: "••••9876" });
    const [row] = await t.db.select().from(t.schema.integrations).where(eq(t.schema.integrations.provider, "mailjet"));
    expect(JSON.stringify(row)).not.toContain("key-abcdef1234");
    expect(row.secrets.apiKey).not.toBe("key-abcdef1234");
    const { decryptSecret } = await import("../server/lib/secrets.ts");
    expect(decryptSecret(row.secrets.apiKey)).toBe("key-abcdef1234");
    const list = await admin.get("/integrations");
    expect(JSON.stringify(list.body)).not.toContain("secret-wxyz9876");
    // an update without secrets keeps the stored ones
    await admin.put("/integrations/mailjet", mailjetBody({ secrets: {} }));
    const [row2] = await t.db.select().from(t.schema.integrations);
    expect(decryptSecret(row2.secrets.secretKey)).toBe("secret-wxyz9876");
  });
});

describe("mail provider selection", () => {
  it("enabled Mailjet > SMTP > log", async () => {
    const { activeProvider } = await import("../server/lib/mailProviders.ts");
    await admin.put("/integrations/mailjet", mailjetBody({ enabled: false }));
    expect(await activeProvider()).toBe("log");
    process.env.SMTP_HOST = "smtp.test";
    expect(await activeProvider()).toBe("smtp");
    await admin.put("/integrations/mailjet", mailjetBody());
    expect(await activeProvider()).toBe("mailjet");
    expect((await admin.get("/integrations/mail-status")).body.provider).toBe("mailjet");
    await admin.put("/integrations/mailjet", mailjetBody({ enabled: false }));
    delete process.env.SMTP_HOST;
    expect((await admin.get("/integrations/mail-status")).body.provider).toBe("log");
  });

  it("log provider records status logged", async () => {
    const { sendEmail } = await import("../server/lib/mailer.ts");
    expect(await sendEmail({ to: ["x@y.z"], subject: "S", text: "T", context: "t:log" })).toBe("logged");
    expect(await logOf("t:log")).toMatchObject({ provider: "log", status: "logged", attempts: 1 });
  });
});

describe("Mailjet adapter", () => {
  const creds = { apiKey: "k", secretKey: "s", senderEmail: "from@x.test", senderName: "Arctic Cargo", replyTo: "" };

  it("posts to the v3.1 API and reads the message id", async () => {
    const { sendViaMailjet } = await import("../server/lib/mailProviders.ts");
    const f = vi.fn(async () => ok(42));
    const r = await sendViaMailjet(creds, {
      to: ["a@b.c"], subject: "Sujet", text: "Texte", html: "<p>x</p>", replyTo: "r@x.test",
      attachments: [{ filename: "a.txt", content: Buffer.from("hi"), contentType: "text/plain" }],
    }, f);
    expect(r).toEqual({ ok: true, messageId: "42" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.mailjet.com/v3.1/send");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("k:s").toString("base64")}`);
    const msg = JSON.parse(init.body as string).Messages[0];
    expect(msg).toMatchObject({ From: { Email: "from@x.test", Name: "Arctic Cargo" }, To: [{ Email: "a@b.c" }], ReplyTo: { Email: "r@x.test" }, Subject: "Sujet", TextPart: "Texte", HTMLPart: "<p>x</p>" });
    expect(msg.Attachments[0]).toEqual({ ContentType: "text/plain", Filename: "a.txt", Base64Content: Buffer.from("hi").toString("base64") });
  });

  it("reports failures; 4xx is not retryable, 5xx and network errors are", async () => {
    const { sendViaMailjet } = await import("../server/lib/mailProviders.ts");
    const m = { to: ["a@b.c"], subject: "S", text: "T" };
    const e400 = new Response(JSON.stringify({ Messages: [{ Status: "error", Errors: [{ ErrorMessage: "bad sender" }] }] }), { status: 400 });
    expect(await sendViaMailjet(creds, m, async () => e400)).toMatchObject({ ok: false, retryable: false, error: expect.stringContaining("bad sender") });
    expect(await sendViaMailjet(creds, m, async () => new Response("{}", { status: 503 }))).toMatchObject({ ok: false, retryable: true });
    expect(await sendViaMailjet(creds, m, async () => { throw new Error("ECONNRESET"); })).toMatchObject({ ok: false, retryable: true });
  });

  it("sendEmail via Mailjet logs the message id; a 5xx is retried once", async () => {
    process.env.MAIL_RETRY_DELAY_MS = "20";
    await admin.put("/integrations/mailjet", mailjetBody());
    const { sendEmail } = await import("../server/lib/mailer.ts");
    vi.stubGlobal("fetch", vi.fn(async () => ok(777)));
    expect(await sendEmail({ to: ["a@b.c"], subject: "S", text: "T", context: "t:mj-ok" })).toBe("sent");
    expect(await logOf("t:mj-ok")).toMatchObject({ provider: "mailjet", status: "sent", providerMessageId: "777", attempts: 1 });

    const f = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 502 })).mockResolvedValue(ok(888));
    vi.stubGlobal("fetch", f);
    expect(await sendEmail({ to: ["a@b.c"], subject: "S", text: "T", context: "t:mj-retry" })).toBe("failed");
    await vi.waitFor(async () => {
      expect(await logOf("t:mj-retry")).toMatchObject({ status: "sent", attempts: 2, providerMessageId: "888", error: "" });
    });
    expect(f).toHaveBeenCalledTimes(2);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ Messages: [{ Status: "error", Errors: [{ ErrorMessage: "nope" }] }] }), { status: 400 })));
    expect(await sendEmail({ to: ["a@b.c"], subject: "S", text: "T", context: "t:mj-fail" })).toBe("failed");
    const c = await logOf("t:mj-fail");
    expect(c).toMatchObject({ status: "failed", attempts: 1 });
    expect(c.error).toContain("nope");
  });

  it("test button sends to the current user and records the result", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(5)));
    const r = await admin.post("/integrations/mailjet/test");
    expect(r.body).toMatchObject({ ok: true, to: ADMIN.email });
    expect(r.body.integration.lastTestOk).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    const r2 = await admin.post("/integrations/mailjet/test");
    expect(r2.body.ok).toBe(false);
    expect(r2.body.integration.lastError).toContain("401");
  });
});
