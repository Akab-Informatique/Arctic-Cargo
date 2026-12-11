import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";
import { ADMIN, PASSWORD, boot } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let trailerA: string;
let trailerB: string;
let customerId: string;

const at = (s: string) => `${s}Z`;

beforeAll(async () => {
  t = await boot();
  // seeded admin comes from env in dev; tests create their own
  const { hashPassword } = await import("../server/lib/crypto.ts");
  const [u] = await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  }).returning();
  expect(u.id).toBeTruthy();
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
});
afterAll(async () => { await t.closeDb(); });

describe("auth", () => {
  it("logs in (case-insensitive email), returns me and permissions", async () => {
    const c = new t.Client();
    const r = await c.login("ADMIN@Test.local", ADMIN.password);
    expect(r.status).toBe(200);
    // The Administrateur role requires 2FA: the helper enrolled this admin, so a TOTP step follows.
    expect(r.body).toEqual({ mfaRequired: true });
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect((await c.post("/auth/totp", { code: await t.totpCode(ADMIN.email, 1) })).status).toBe(200);
    const me = await c.get("/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(ADMIN.email);
    expect(me.body.user.roleName).toBe("Administrateur");
    expect(me.body.permissions).toContain("users.edit");
    expect(me.body.user.lastLoginAt).toBeTruthy();
  });

  it("rejects bad password and unknown email with the same error", async () => {
    const a = await new t.Client().login(ADMIN.email, "nope-nope-nope");
    const b = await new t.Client().login("ghost@test.local", "nope-nope-nope");
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toBe(b.body.error);
    expect((await new t.Client().get("/auth/me")).status).toBe(401);
  });

  it("locks the account after 5 failed logins", async () => {
    await t.makeUser("Lecture seule", "lock@test.local");
    for (let i = 0; i < 5; i++) expect((await new t.Client().login("lock@test.local", "wrong-wrong")).status).toBe(401);
    const locked = await new t.Client().login("lock@test.local", PASSWORD);
    expect(locked.status).toBe(423);
    expect(locked.body.code).toBe("locked");
    const log = await admin.get("/audit?action=account_locked");
    expect(log.body.items.length).toBeGreaterThan(0);
  });

  it("requires a TOTP step when 2FA is enabled", async () => {
    await t.makeUser("Lecture seule", "totp@test.local");
    const c = await t.loggedIn("totp@test.local");
    const setup = await c.post("/auth/totp/setup");
    expect(setup.status).toBe(200);
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png/);
    const gen = (offset = 0) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.body.secret) }).generate({ timestamp: Date.now() + offset });
    expect((await c.post("/auth/totp/enable", { code: "000000" })).status).toBe(400);
    expect((await c.post("/auth/totp/enable", { code: gen() })).status).toBe(200);

    const c2 = new t.Client();
    const login = await c2.login("totp@test.local");
    expect(login.body).toEqual({ mfaRequired: true });
    expect((await c2.get("/auth/me")).status).toBe(401); // MFA pending
    expect((await c2.get("/trailers")).status).toBe(401);
    expect((await c2.post("/auth/totp", { code: "123456" })).status).toBe(401);
    expect((await c2.post("/auth/totp", { code: gen(30_000) })).status).toBe(200);
    expect((await c2.get("/auth/me")).status).toBe(200);
    expect((await c2.get("/trailers")).status).toBe(200);
    // role does not require TOTP: it can be disabled again
    expect((await c2.post("/auth/totp/disable", { password: PASSWORD })).status).toBe(200);
  });

  it("forces TOTP setup when the role requires it", async () => {
    const [role] = await t.db.insert(t.schema.roles).values({ name: "Strict", permissions: ["trailers.view"], requireTotp: true }).returning();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: "strict@test.local", name: "S", roleId: role.id, passwordHash: await hashPassword(PASSWORD) });
    const c = await t.loggedIn("strict@test.local", PASSWORD, { enroll: false });
    const r = await c.get("/trailers");
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("totp_setup_required");
    expect((await c.get("/auth/me")).body.user.requireTotp).toBe(true);
    expect((await c.post("/auth/totp/disable", { password: PASSWORD })).status).toBe(403);
  });

  it("logout ends the session", async () => {
    await t.makeUser("Lecture seule", "logout@test.local");
    const c = await t.loggedIn("logout@test.local");
    expect((await c.post("/auth/logout")).status).toBe(200);
    expect((await c.get("/auth/me")).status).toBe(401);
  });
});

describe("forced password change and deactivation", () => {
  it("blocks every business route until the temporary password is changed", async () => {
    const created = await admin.post("/users", { email: "New.Person@test.local", name: "New Person", roleId: await t.roleId("Répartiteur") });
    expect(created.status).toBe(201);
    const temp: string = created.body.temporaryPassword;
    expect(created.body.user.mustChangePassword).toBe(true);
    expect(created.body.user.passwordHash).toBeUndefined();

    const c = await t.loggedIn("new.person@test.local", temp);
    const me = await c.get("/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.mustChangePassword).toBe(true);
    const blocked = await c.get("/trailers");
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("must_change_password");
    expect((await c.get("/customers")).body.code).toBe("must_change_password");

    expect((await c.post("/auth/change-password", { currentPassword: temp, newPassword: "short" })).status).toBe(400);
    expect((await c.post("/auth/change-password", { currentPassword: "wrong-wrong-1", newPassword: PASSWORD })).status).toBe(400);
    expect((await c.post("/auth/change-password", { currentPassword: temp, newPassword: PASSWORD })).status).toBe(200);
    expect((await c.get("/trailers")).status).toBe(200);
    expect((await new t.Client().login("new.person@test.local", temp)).status).toBe(401);
  });

  it("deactivation blocks login and revokes sessions; last admin is protected", async () => {
    const u = await t.makeUser("Lecture seule", "gone@test.local");
    const c = await t.loggedIn("gone@test.local");
    expect((await c.get("/trailers")).status).toBe(200);
    expect((await admin.post(`/users/${u.id}/deactivate`)).status).toBe(200);
    expect((await c.get("/trailers")).status).toBe(401);
    expect((await new t.Client().login("gone@test.local")).status).toBe(401);
    expect((await admin.post(`/users/${u.id}/reactivate`)).status).toBe(200);
    expect((await new t.Client().login("gone@test.local")).status).toBe(200);

    const me = (await admin.get("/auth/me")).body.user;
    expect((await admin.post(`/users/${me.id}/deactivate`)).status).toBe(409);
    const lecture = await t.roleId("Lecture seule");
    const r = await admin.patch(`/users/${me.id}`, { roleId: lecture });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("last_admin");
  });

  it("admin reset-password revokes sessions and forces a change", async () => {
    const u = await t.makeUser("Lecture seule", "reset@test.local");
    const c = await t.loggedIn("reset@test.local");
    const r = await admin.post(`/users/${u.id}/reset-password`);
    expect(r.status).toBe(200);
    expect((await c.get("/trailers")).status).toBe(401);
    const c2 = await t.loggedIn("reset@test.local", r.body.temporaryPassword);
    expect((await c2.get("/trailers")).body.code).toBe("must_change_password");
  });
});

describe("permissions", () => {
  it("Lecture seule cannot write or see users; Répartiteur can rent but not create trailers", async () => {
    await t.makeUser("Lecture seule", "ro@test.local");
    await t.makeUser("Répartiteur", "disp@test.local");
    const ro = await t.loggedIn("ro@test.local");
    expect((await ro.get("/trailers")).status).toBe(200);
    const denied = await ro.post("/trailers", { unitNumber: "RO-1" });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("forbidden");
    expect((await ro.get("/users")).status).toBe(403);
    expect((await ro.get("/settings")).status).toBe(403);
    const pub = await ro.get("/public-settings");
    expect(pub.status).toBe(200);
    expect(typeof pub.body.turnaroundHours).toBe("number");
    expect((await ro.get("/audit")).status).toBe(403);

    const disp = await t.loggedIn("disp@test.local");
    expect((await disp.post("/trailers", { unitNumber: "DISP-1" })).status).toBe(403);
    const tr = await admin.post("/trailers", { unitNumber: "PERM-1" });
    const cu = await disp.post("/customers", { company: "Perm Co" });
    expect(cu.status).toBe(201);
    const r = await disp.post("/rentals", { customerId: cu.body.id, trailerId: tr.body.id, startAt: at("2031-01-01T08:00:00"), endAt: at("2031-01-03T08:00:00") });
    expect(r.status).toBe(201);
    expect((await disp.del(`/trailers/${tr.body.id}`)).status).toBe(403);
  });

  it("per-user overrides: deny wins over the role, grant adds", async () => {
    const u = await t.makeUser("Répartiteur", "ovr@test.local");
    const c = await t.loggedIn("ovr@test.local");
    expect((await c.get("/customers")).status).toBe(200);
    const put = await admin.put(`/users/${u.id}/overrides`, [{ permission: "customers.view", effect: "deny" }, { permission: "audit.view", effect: "grant" }]);
    expect(put.status).toBe(200);
    expect((await c.get("/customers")).status).toBe(403);
    expect((await c.get("/audit")).status).toBe(200);
    expect((await admin.put(`/users/${u.id}/overrides`, [{ permission: "nope.view", effect: "grant" }])).status).toBe(400);
  });

  it("every non-auth API route refuses anonymous callers", async () => {
    const app = t.app;
    const failures: string[] = [];
    const seen = new Set<string>();
    for (const r of app.routes) {
      if (r.method === "ALL" || !r.path.startsWith("/api/") || r.path.startsWith("/api/auth") || r.path.startsWith("/api/public/") || r.path.startsWith("/api/sign/") /* public, token-protected */ || /^\/api\/account\/(login-link|verify|logout)$/.test(r.path) /* public, customer sign-in */ || r.path === "/api/health" || r.path === "/api/stripe/webhook" /* public, signature-verified */) continue;
      const url = r.path.replace(/:\w+/g, "00000000-0000-4000-8000-000000000000");
      const key = `${r.method} ${url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const res = await app.request(url, { method: r.method, headers: { "content-type": "application/json" }, body: r.method === "GET" || r.method === "DELETE" ? undefined : "{}" });
      if (res.status !== 401) failures.push(`${key} -> ${res.status}`);
    }
    expect(seen.size).toBeGreaterThan(40);
    expect(failures).toEqual([]);
  });

  it("roles: system role is protected, in-use roles cannot be deleted", async () => {
    const roles = (await admin.get("/roles")).body as { id: string; name: string; system: boolean }[];
    const sys = roles.find((r) => r.name === "Administrateur")!;
    expect(sys.system).toBe(true);
    expect((await admin.patch(`/roles/${sys.id}`, { permissions: ["trailers.view"] })).status).toBe(409);
    expect((await admin.del(`/roles/${sys.id}`)).status).toBe(409);
    const lect = roles.find((r) => r.name === "Lecture seule")!;
    expect((await admin.del(`/roles/${lect.id}`)).body.code).toBe("role_in_use");
    const created = await admin.post("/roles", { name: "Temp", description: "", permissions: ["trailers.view"], requireTotp: false });
    expect(created.status).toBe(201);
    expect((await admin.del(`/roles/${created.body.id}`)).status).toBe(200);
    expect((await admin.get("/permissions")).body.modules).toContain("rentals");
  });
});

describe("fleet", () => {
  it("trailer CRUD, archive and delete rules", async () => {
    const model = await admin.post("/trailer-models", { name: "53ft reefer", lengthFt: 53 });
    expect(model.status).toBe(201);
    const created = await admin.post("/trailers", { unitNumber: "AC-900", modelId: model.body.id, year: 2022 });
    expect(created.status).toBe(201);
    expect((await admin.post("/trailers", { unitNumber: "AC-900" })).status).toBe(409);
    expect((await admin.post("/trailers", { unitNumber: "" })).body.issues).toBeTruthy();
    const id = created.body.id;
    expect((await admin.patch(`/trailers/${id}`, { notes: "ok", status: "maintenance" })).body.status).toBe("maintenance");
    const list = await admin.get("/trailers?search=ac-9");
    expect(list.body).toHaveLength(1);
    expect(list.body[0].modelName).toBe("53ft reefer");
    const detail = await admin.get(`/trailers/${id}`);
    expect(detail.body.model.name).toBe("53ft reefer");
    expect(detail.body.photos).toEqual([]);
    expect((await admin.del(`/trailer-models/${model.body.id}`)).status).toBe(409);
    expect((await admin.post(`/trailers/${id}/archive`)).body.archived).toBe(true);
    expect((await admin.get("/trailers?search=AC-900")).body).toHaveLength(0);
    expect((await admin.get("/trailers?search=AC-900&archived=all")).body).toHaveLength(1);
    expect((await admin.post(`/trailers/${id}/unarchive`)).body.archived).toBe(false);
    expect((await admin.del(`/trailers/${id}`)).status).toBe(200);
    expect((await admin.get(`/trailers/${id}`)).status).toBe(404);
    expect((await admin.get("/trailers/not-a-uuid")).status).toBe(404);
  });

  it("uploads and serves photos and documents, rejects fake files", async () => {
    const tr = await admin.post("/trailers", { unitNumber: "PH-1" });
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const form = new FormData();
    form.set("file", new File([png], "../../evil name.png", { type: "image/png" }));
    const up = await admin.call("POST", `/trailers/${tr.body.id}/photos`, form);
    expect(up.status).toBe(201);
    expect(up.body.originalName).toBe("evil name.png");
    const got = await admin.get(`/files/${up.body.id}`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect((await new t.Client().get(`/files/${up.body.id}`)).status).toBe(401);

    const fake = new FormData();
    fake.set("file", new File(["<script>alert(1)</script>"], "x.png", { type: "image/png" }));
    expect((await admin.call("POST", `/trailers/${tr.body.id}/photos`, fake)).status).toBe(400);

    const doc = new FormData();
    doc.set("file", new File([Buffer.from("%PDF-1.4 test")], "assurance.pdf", { type: "application/pdf" }));
    doc.set("type", "insurance"); doc.set("title", "Assurance 2030"); doc.set("expiresAt", "2020-01-31");
    const d = await admin.call("POST", `/trailers/${tr.body.id}/documents`, doc);
    expect(d.status).toBe(201);
    const exp = await admin.get("/documents?expiringWithinDays=30");
    expect(exp.body.some((x: { id: string }) => x.id === d.body.id)).toBe(true);
    const dash = await admin.get("/dashboard");
    expect(dash.body.documentsExpiring.some((x: { id: string; expired: boolean }) => x.id === d.body.id && x.expired)).toBe(true);
    expect((await admin.del(`/documents/${d.body.id}`)).status).toBe(200);
    expect((await admin.get(`/files/${d.body.fileId}`)).status).toBe(404);
    expect((await admin.del(`/trailers/${tr.body.id}/photos/${up.body.id}`)).status).toBe(200);
  });

  it("maintenance records bump engine hours; due items complete", async () => {
    const tr = await admin.post("/trailers", { unitNumber: "MT-1", reeferEngineHours: 100 });
    const rec = await admin.post("/maintenance-records", { trailerId: tr.body.id, performedAt: "2030-01-01", type: "reefer", cost: 120.5, engineHours: 250 });
    expect(rec.status).toBe(201);
    expect((await admin.get(`/trailers/${tr.body.id}`)).body.reeferEngineHours).toBe(250);
    const due = await admin.post("/maintenance-due", { trailerId: tr.body.id, type: "annual_inspection_saaq", title: "SAAQ", dueDate: "2020-01-01" });
    expect((await admin.get(`/maintenance-due?trailerId=${tr.body.id}&status=overdue`)).body).toHaveLength(1);
    const done = await admin.post(`/maintenance-due/${due.body.id}/complete`, { createRecord: true, engineHours: 300 });
    expect(done.status).toBe(200);
    expect(done.body.record.trailerId).toBe(tr.body.id);
    expect((await admin.get(`/maintenance-due?trailerId=${tr.body.id}&status=completed`)).body).toHaveLength(1);
    expect((await admin.get(`/maintenance-due?trailerId=${tr.body.id}&status=open`)).body).toHaveLength(0);
  });

  it("customers: search and delete guard", async () => {
    const cu = await admin.post("/customers", { company: "Zebra Logistique" });
    expect((await admin.get("/customers?search=zebra")).body).toHaveLength(1);
    const tr = await admin.post("/trailers", { unitNumber: "CU-1" });
    await admin.post("/rentals", { customerId: cu.body.id, trailerId: tr.body.id, startAt: at("2032-01-01T08:00:00"), endAt: at("2032-01-02T08:00:00") });
    expect((await admin.del(`/customers/${cu.body.id}`)).status).toBe(409);
    expect((await admin.del(`/trailers/${tr.body.id}`)).body.code).toBe("has_rentals");
  });
});

describe("scheduling", () => {
  beforeAll(async () => {
    trailerA = (await admin.post("/trailers", { unitNumber: "SCH-A" })).body.id;
    trailerB = (await admin.post("/trailers", { unitNumber: "SCH-B" })).body.id;
    customerId = (await admin.post("/customers", { company: "Acme Cold", contactName: "Jean", phone: "514-555-0100" })).body.id;
  });

  const mk = (trailerId: string, s: string, e: string, extra: object = {}) =>
    admin.post("/rentals", { customerId, trailerId, startAt: at(s), endAt: at(e), ...extra });

  it("ignores a client pickupAddress: pickup always equals delivery", async () => {
    const r = await mk(trailerB, "2033-03-01T08:00:00", "2033-03-02T08:00:00", { deliveryAddress: "1 rue A", pickupAddress: "2 rue B" });
    expect(r.status).toBe(201);
    expect(r.body.pickupAddress).toBe("1 rue A");
    const u = await admin.patch(`/rentals/${r.body.id}`, { pickupAddress: "3 rue C" });
    expect(u.body.pickupAddress).toBe("1 rue A");
    const u2 = await admin.patch(`/rentals/${r.body.id}`, { deliveryAddress: "4 rue D", pickupAddress: "5 rue E" });
    expect(u2.body.pickupAddress).toBe("4 rue D");
  });

  it("detects overlap and turnaround conflicts with a 409 body; force needs the permission", async () => {
    const base = await mk(trailerA, "2030-06-01T08:00:00", "2030-06-03T08:00:00");
    expect(base.status).toBe(201);
    expect(base.body.customerCompany).toBe("Acme Cold");

    const overlap = await mk(trailerA, "2030-06-02T08:00:00", "2030-06-04T08:00:00");
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe("conflict");
    expect(overlap.body.conflicts[0]).toMatchObject({ kind: "rental", rentalId: base.body.id, title: "Acme Cold" });

    // starts 12h after the previous one ends: inside the 24h turnaround
    expect((await mk(trailerA, "2030-06-03T20:00:00", "2030-06-05T08:00:00")).status).toBe(409);
    // buffer applies before an existing rental as well
    expect((await mk(trailerA, "2030-05-28T08:00:00", "2030-05-31T20:00:00")).status).toBe(409);
    // 25h after: fine
    const ok = await mk(trailerA, "2030-06-04T09:00:00", "2030-06-06T08:00:00");
    expect(ok.status).toBe(201);
    // other trailer is independent
    expect((await mk(trailerB, "2030-06-02T08:00:00", "2030-06-04T08:00:00")).status).toBe(201);

    // maintenance uses no buffer: right after the rental ends is fine, but overlapping is not
    const maint = (s: string, e: string, extra: object = {}) => admin.post("/periods", { trailerId: trailerA, kind: "maintenance", startAt: at(s), endAt: at(e), title: "Entretien", ...extra });
    expect((await maint("2030-06-03T09:00:00", "2030-06-03T18:00:00")).status).toBe(201);
    expect((await maint("2030-06-02T00:00:00", "2030-06-02T06:00:00")).status).toBe(409);

    // force: 403 without the flag, OK with it (and audited)
    const disp = await t.loggedIn("disp@test.local");
    const forbidden = await disp.post("/rentals", { customerId, trailerId: trailerA, startAt: at("2030-06-02T08:00:00"), endAt: at("2030-06-04T00:00:00"), force: true });
    expect(forbidden.status).toBe(403);
    const forced = await mk(trailerA, "2030-06-02T08:00:00", "2030-06-04T00:00:00", { force: true });
    expect(forced.status).toBe(201);
    const log = await admin.get("/audit?action=force_conflict&entity=rental");
    expect(log.body.items.some((i: { entityId: string }) => i.entityId === forced.body.id)).toBe(true);
  });

  it("cancelled rentals do not block; unavailable trailers are refused", async () => {
    const tr = (await admin.post("/trailers", { unitNumber: "SCH-C" })).body.id;
    const r = await mk(tr, "2030-07-01T08:00:00", "2030-07-03T08:00:00");
    expect((await mk(tr, "2030-07-02T08:00:00", "2030-07-03T00:00:00")).status).toBe(409);
    expect((await admin.post(`/rentals/${r.body.id}/status`, { status: "cancelled" })).status).toBe(200);
    expect((await mk(tr, "2030-07-02T08:00:00", "2030-07-03T00:00:00")).status).toBe(201);
    await admin.patch(`/trailers/${tr}`, { status: "out_of_service" });
    const un = await mk(tr, "2031-07-02T08:00:00", "2031-07-03T00:00:00");
    expect(un.status).toBe(409);
    expect(un.body.code).toBe("trailer_unavailable");
    await admin.patch(`/trailers/${tr}`, { status: "available" });
    await admin.post(`/trailers/${tr}/archive`);
    expect((await mk(tr, "2031-07-02T08:00:00", "2031-07-03T00:00:00")).body.code).toBe("trailer_unavailable");
  });

  it("availability honours turnaround, models, archived and out-of-service", async () => {
    const model = (await admin.post("/trailer-models", { name: "Avail model" })).body.id;
    const a = (await admin.post("/trailers", { unitNumber: "AV-1", modelId: model })).body.id;
    const b = (await admin.post("/trailers", { unitNumber: "AV-2", modelId: model })).body.id;
    const oos = (await admin.post("/trailers", { unitNumber: "AV-3", modelId: model, status: "out_of_service" })).body.id;
    await mk(a, "2030-09-01T08:00:00", "2030-09-03T08:00:00");
    const q = (s: string, e: string, extra = "") => admin.get(`/availability?start=${at(s)}&end=${at(e)}&modelId=${model}${extra}`);
    let r = await q("2030-09-02T00:00:00", "2030-09-02T12:00:00");
    expect(r.body.map((x: { id: string }) => x.id)).toEqual([b]);
    expect(r.body[0].modelName).toBe("Avail model");
    r = await q("2030-09-03T12:00:00", "2030-09-04T00:00:00"); // within 24h after
    expect(r.body.map((x: { id: string }) => x.id)).toEqual([b]);
    r = await q("2030-09-04T09:00:00", "2030-09-05T00:00:00");
    expect(r.body.map((x: { id: string }) => x.id).sort()).toEqual([a, b].sort());
    expect(r.body.some((x: { id: string }) => x.id === oos)).toBe(false);
    expect((await admin.get(`/availability?start=${at("2030-09-04T09:00:00")}&end=${at("2030-09-05T00:00:00")}&model_id=${model}`)).body).toHaveLength(2);
  });

  it("daily availability counts free trailers per Toronto day", async () => {
    const model = (await admin.post("/trailer-models", { name: "Daily model" })).body.id;
    const a = (await admin.post("/trailers", { unitNumber: "DY-1", modelId: model, depot: "lanoraie" })).body.id;
    await admin.post("/trailers", { unitNumber: "DY-2", modelId: model, depot: "saint-jerome" });
    await admin.post("/trailers", { unitNumber: "DY-3", modelId: model, status: "out_of_service" });
    // Toronto is UTC-4 in July: rental 2030-07-10 08:00 local .. 2030-07-12 08:00 local
    await mk(a, "2030-07-10T12:00:00", "2030-07-12T12:00:00");
    const d = await admin.get(`/availability/daily?start=2030-07-08&end=2030-07-15&modelId=${model}`);
    expect(d.status).toBe(200);
    expect(d.body).toHaveLength(8);
    expect(d.body[0].total).toBe(2);
    const m = Object.fromEntries(d.body.map((x: { date: string; available: number }) => [x.date, x.available]));
    expect(m["2030-07-08"]).toBe(2);
    expect(m["2030-07-10"]).toBe(1);
    expect(m["2030-07-11"]).toBe(1);
    expect(m["2030-07-12"]).toBe(1); // still busy at 08:00 + turnaround buffer
    expect(m["2030-07-15"]).toBe(2);
    const dep = await admin.get(`/availability/daily?start=2030-07-10&end=2030-07-10&modelId=${model}&depot=lanoraie`);
    expect(dep.body).toEqual([{ date: "2030-07-10", available: 0, total: 1 }]);
    expect((await admin.get("/availability/daily?start=2030-07-10&end=2030-01-01")).status).toBe(400);
    const part = await admin.get(`/availability/partial?start=${at("2030-07-07T14:00:00")}&end=${at("2030-07-10T14:00:00")}&modelId=${model}`);
    expect(part.body).toHaveLength(1);
    expect(part.body[0].unitNumber).toBe("DY-1");
    expect(part.body[0].freeDays).toBeGreaterThanOrEqual(1);
    expect(part.body[0].conflicts).toHaveLength(1);
  });

  it("keeps exactly one rental period in sync (create, dates, trailer, cancel, delete)", async () => {
    const tr1 = (await admin.post("/trailers", { unitNumber: "SYN-1" })).body.id;
    const tr2 = (await admin.post("/trailers", { unitNumber: "SYN-2" })).body.id;
    const range = `start=${at("2030-10-01T00:00:00")}&end=${at("2030-11-30T00:00:00")}`;
    const periods = async (extra = "") => (await admin.get(`/periods?${range}${extra}`)).body as { id: string; kind: string; trailerId: string; startAt: string; endAt: string; title: string; trailerUnitNumber: string; rental: { id: string; status: string } | null }[];

    const r = await mk(tr1, "2030-10-10T08:00:00", "2030-10-12T08:00:00");
    const id = r.body.id;
    let p = (await periods()).filter((x) => x.rental?.id === id);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ kind: "rental", trailerId: tr1, title: "Acme Cold", trailerUnitNumber: "SYN-1" });

    // change dates
    expect((await admin.patch(`/rentals/${id}`, { startAt: at("2030-10-11T08:00:00"), endAt: at("2030-10-14T08:00:00") })).status).toBe(200);
    p = (await periods()).filter((x) => x.rental?.id === id);
    expect(p).toHaveLength(1);
    expect(p[0].startAt).toBe("2030-10-11T08:00:00.000Z");
    expect(p[0].endAt).toBe("2030-10-14T08:00:00.000Z");

    // change trailer
    expect((await admin.patch(`/rentals/${id}`, { trailerId: tr2 })).status).toBe(200);
    p = (await periods()).filter((x) => x.rental?.id === id);
    expect(p).toHaveLength(1);
    expect(p[0].trailerId).toBe(tr2);

    // rental periods cannot be edited directly
    expect((await admin.patch(`/periods/${p[0].id}`, { title: "x" })).status).toBe(400);
    expect((await admin.del(`/periods/${p[0].id}`)).status).toBe(400);

    // status workflow and trailer status
    expect((await admin.post(`/rentals/${id}/status`, { status: "delivered" })).status).toBe(400); // tentative -> delivered not allowed
    expect((await admin.post(`/rentals/${id}/status`, { status: "confirmed" })).status).toBe(200);
    expect((await admin.post(`/rentals/${id}/status`, { status: "delivered" })).status).toBe(200);
    expect((await admin.get(`/trailers/${tr2}`)).body.status).toBe("rented");
    expect((await admin.get(`/trailers/${tr2}`)).body.currentRental.id).toBe(id);
    expect((await admin.post(`/rentals/${id}/status`, { status: "picked_up" })).status).toBe(200);
    expect((await admin.get(`/trailers/${tr2}`)).body.status).toBe("available");
    expect((await admin.post(`/rentals/${id}/status`, { status: "closed" })).status).toBe(200);
    expect((await periods()).filter((x) => x.rental?.id === id)).toHaveLength(1); // closed keeps the period
    expect((await admin.patch(`/rentals/${id}`, { trailerId: tr1 })).status).toBe(400);

    // cancel removes the period
    const r2 = await mk(tr1, "2030-10-20T08:00:00", "2030-10-21T08:00:00");
    expect((await periods()).filter((x) => x.rental?.id === r2.body.id)).toHaveLength(1);
    await admin.post(`/rentals/${r2.body.id}/status`, { status: "cancelled" });
    expect((await periods()).filter((x) => x.rental?.id === r2.body.id)).toHaveLength(0);
    expect((await admin.post(`/rentals/${r2.body.id}/status`, { status: "confirmed" })).status).toBe(400);

    // delete removes the period
    const r3 = await mk(tr1, "2030-10-25T08:00:00", "2030-10-26T08:00:00");
    expect((await admin.del(`/rentals/${r3.body.id}`)).status).toBe(200);
    expect((await periods()).filter((x) => x.rental?.id === r3.body.id)).toHaveLength(0);
    expect((await admin.get(`/rentals/${r3.body.id}`)).status).toBe(404);
    const all = await t.db.select().from(t.schema.trailerPeriods);
    const counts = new Map<string, number>();
    for (const x of all) if (x.rentalId) counts.set(x.rentalId, (counts.get(x.rentalId) ?? 0) + 1);
    expect([...counts.values()].every((n) => n === 1)).toBe(true);
  });

  it("agenda and dashboard", async () => {
    const tr = (await admin.post("/trailers", { unitNumber: "AG-1" })).body.id;
    const soon = new Date(Date.now() + 2 * 86400_000);
    const r = await admin.post("/rentals", {
      customerId, trailerId: tr, startAt: soon.toISOString(), endAt: new Date(soon.getTime() + 86400_000).toISOString(),
      deliveryAt: soon.toISOString(), deliveryAddress: "1 rue Test", deliveryAssignedTo: "Paul",
    });
    expect(r.status).toBe(201);
    const ag = await admin.get(`/agenda?start=${new Date(Date.now() - 86400_000).toISOString()}&end=${new Date(Date.now() + 5 * 86400_000).toISOString()}`);
    expect(ag.body).toHaveLength(1);
    expect(ag.body[0]).toMatchObject({ type: "delivery", rentalId: r.body.id, trailerUnitNumber: "AG-1", address: "1 rue Test", assignedTo: "Paul" });
    expect(ag.body[0].customerPhone).toBe("514-555-0100");
    expect(ag.body[0].customerContactName).toBe("Jean");
    const dash = await admin.get("/dashboard");
    expect(dash.status).toBe(200);
    expect(dash.body.trailersByStatus.available).toBeGreaterThan(0);
    expect(dash.body.upcoming.some((e: { rentalId: string }) => e.rentalId === r.body.id)).toBe(true);
    expect(typeof dash.body.rentalsThisWeek).toBe("number");
  });
});

describe("settings and audit", () => {
  it("validates turnaround_hours and changes the buffer", async () => {
    expect((await admin.get("/settings")).body.turnaround_hours).toBe("24");
    expect((await admin.put("/settings", { turnaround_hours: "abc" })).status).toBe(400);
    expect((await admin.put("/settings", { turnaround_hours: 721 })).status).toBe(400);
    expect((await admin.put("/settings", { turnaround_hours: 0 })).body.turnaround_hours).toBe("0");
    const tr = (await admin.post("/trailers", { unitNumber: "SET-1" })).body.id;
    const first = await admin.post("/rentals", { customerId, trailerId: tr, startAt: at("2033-01-01T08:00:00"), endAt: at("2033-01-02T08:00:00") });
    expect(first.status).toBe(201);
    const back = await admin.post("/rentals", { customerId, trailerId: tr, startAt: at("2033-01-02T08:00:00"), endAt: at("2033-01-03T08:00:00") });
    expect(back.status).toBe(201); // zero buffer: back-to-back allowed
    await admin.put("/settings", { turnaround_hours: 24 });
  });

  it("writes the audit log and exposes it to admins only", async () => {
    const log = await admin.get("/audit?limit=500");
    expect(log.status).toBe(200);
    const actions = new Set(log.body.items.map((i: { action: string }) => i.action));
    for (const a of ["login", "login_failed", "logout", "create", "update", "delete", "password_change", "totp_enable"]) expect(actions.has(a), a).toBe(true);
    expect(log.body.total).toBeGreaterThan(20);
    expect((await admin.get("/audit?entity=trailer&action=create&limit=2")).body.items).toHaveLength(2);
    const ro = await t.loggedIn("ro@test.local");
    expect((await ro.get("/audit")).status).toBe(403);
    expect(JSON.stringify(log.body)).not.toContain(PASSWORD);
  });
});
