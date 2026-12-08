import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.NODE_ENV = "test";
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "arctic-test-"));
process.env.ADMIN_EMAIL = "";
process.env.ADMIN_PASSWORD = "";

export const ADMIN = { email: "admin@test.local", password: "AdminPassw0rd!" };
export const PASSWORD = "CorrectHorse-9";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function boot() {
  const { initDb } = await import("../server/db/index.ts");
  const { runSeed } = await import("../server/db/seed.ts");
  const { createApp } = await import("../server/app.ts");
  await initDb({ memory: true });
  await runSeed();
  // Legacy price expectations in most tests: markup off here (the markup has its own tests, see cardFee.test.ts).
  if (!process.env.TEST_CARD_FEE) await (await import("../server/db/index.ts")).db().insert((await import("../server/db/index.ts")).schema.settings).values({ key: "price_card_fee_pct", value: "0" }).onConflictDoNothing();
  const app = createApp();
  const dbm = await import("../server/db/index.ts");
  const { hashPassword } = await import("../server/lib/crypto.ts");
  const { eq } = await import("drizzle-orm");

  async function roleId(name: string) {
    const [r] = await dbm.db().select().from(dbm.schema.roles).where(eq(dbm.schema.roles.name, name));
    return r.id;
  }

  async function makeUser(roleName: string, email: string, opts: { password?: string; mustChangePassword?: boolean } = {}) {
    const [u] = await dbm.db().insert(dbm.schema.users).values({
      email, name: email.split("@")[0], roleId: await roleId(roleName),
      passwordHash: await hashPassword(opts.password ?? PASSWORD), mustChangePassword: opts.mustChangePassword ?? false,
    }).returning();
    return u;
  }

  class Client {
    cookie = "";
    extraHeaders: Record<string, string> = {};
    async call(method: string, url: string, body?: unknown): Promise<{ status: number; body: Json; headers: Headers }> {
      const headers: Record<string, string> = { "sec-fetch-site": "same-origin", ...this.extraHeaders };
      if (this.cookie) headers.cookie = this.cookie;
      let payload: string | FormData | undefined;
      if (body instanceof FormData) payload = body;
      else if (body !== undefined) {
        headers["content-type"] = "application/json";
        payload = JSON.stringify(body);
      }
      const res = await app.request(`/api${url}`, { method, headers, body: payload });
      const set = res.headers.get("set-cookie");
      if (set) {
        const m = /arctic_session=([^;]*)/.exec(set);
        if (m) this.cookie = m[1] ? `arctic_session=${m[1]}` : "";
      }
      const text = await res.text();
      let parsed: Json = text;
      try { parsed = JSON.parse(text); } catch { /* binary or text */ }
      return { status: res.status, body: parsed, headers: res.headers };
    }
    get = (u: string) => this.call("GET", u);
    post = (u: string, b?: unknown) => this.call("POST", u, b ?? {});
    patch = (u: string, b: unknown) => this.call("PATCH", u, b);
    put = (u: string, b: unknown) => this.call("PUT", u, b);
    del = (u: string) => this.call("DELETE", u);
    async login(email: string, password = PASSWORD) {
      return this.post("/auth/login", { email, password });
    }
  }

  // Roles that require TOTP (Administrateur): enroll once per user (real setup/enable flow), then reuse that session
  // (a TOTP code can only be used once per 30 s step, so repeated logins would be refused).
  const enrolled = new Map<string, { cookie: string; secret: string }>();
  /** Code for an enrolled user, `steps` 30-second steps ahead (each step can only be used once). */
  async function totpCode(email: string, steps = 0) {
    const OTPAuth = await import("otpauth");
    return new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(enrolled.get(email.toLowerCase())!.secret) }).generate({ timestamp: Date.now() + steps * 30_000 });
  }
  async function loggedIn(email: string, password = PASSWORD, opts: { enroll?: boolean } = {}) {
    const key = email.toLowerCase();
    const known = enrolled.get(key);
    if (known) { const c = new Client(); c.cookie = known.cookie; return c; }
    const c = new Client();
    const r = await c.login(email, password);
    if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
    const me = await c.get("/auth/me");
    if (opts.enroll !== false && me.body?.user?.requireTotp && !me.body.user.totpEnabled) {
      const setup = await c.post("/auth/totp/setup");
      const OTPAuth = await import("otpauth");
      const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.body.secret) }).generate();
      const en = await c.post("/auth/totp/enable", { code });
      if (en.status !== 200) throw new Error(`totp enroll failed for ${email}: ${en.status}`);
      enrolled.set(key, { cookie: c.cookie, secret: setup.body.secret });
    }
    return c;
  }

  return { app, db: dbm.db(), schema: dbm.schema, makeUser, loggedIn, totpCode, Client, roleId, closeDb: dbm.closeDb };
}

export const iso = (s: string) => new Date(s).toISOString();

/** Publishes a pricing version with one big zone covering Quebec (fee 150) so quotes by postal code are priced. */
export async function publishBigZone(admin: { get: (u: string) => Promise<{ body: any }>; put: (u: string, b: unknown) => Promise<{ status: number }>; post: (u: string, b?: unknown) => Promise<{ status: number }> }, fee = 150) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const cur = (await admin.get("/pricing/config")).body.published.data;
  cur.delivery.zones = [{
    id: "zone-qc", name: "Québec", color: "#67B1E2", fee, priority: 1, active: true, notes: "",
    geometry: { type: "Polygon", coordinates: [[[-80, 44], [-66, 44], [-66, 52], [-80, 52], [-80, 44]]] },
  }];
  const s = await admin.put("/pricing/draft", { data: cur });
  if (s.status !== 200) throw new Error(`draft ${s.status}`);
  const p = await admin.post("/pricing/publish", {});
  if (p.status !== 200) throw new Error(`publish ${p.status}`);
}
