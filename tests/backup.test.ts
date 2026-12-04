import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, PASSWORD, boot } from "./helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let adminId: string;
let customerId: string;
let rentalId: string;
let uploadsDir: string;
const storagePath = "abc123.pdf";

const importJson = (backup: unknown, confirm: unknown = "REMPLACER") => admin.post("/admin/backup/import", { confirm, backup });
const exported = async () => (await admin.get("/admin/backup/export")).body;
const count = async (table: any) => (await t.db.select().from(table)).length;

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  const { config } = await import("../server/config.ts");
  uploadsDir = config.uploadsDir;
  const s = t.schema;
  const [u] = await t.db.insert(s.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  }).returning();
  adminId = u.id;
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);

  const [model] = await t.db.insert(s.trailerModels).values({ name: "53 pi" }).returning();
  const [trailer] = await t.db.insert(s.trailers).values({ unitNumber: "AC-1", modelId: model.id, depot: "lanoraie" }).returning();
  const [c] = await t.db.insert(s.customers).values({ company: "Boréal" }).returning();
  customerId = c.id;
  const [r] = await t.db.insert(s.rentals).values({
    customerId, trailerId: trailer.id, startAt: new Date("2026-06-01T10:00:00Z"), endAt: new Date("2026-06-08T10:00:00Z"), createdBy: adminId, pricing: { total: 1 },
  }).returning();
  rentalId = r.id;
  await t.db.insert(s.trailerPeriods).values({ trailerId: trailer.id, kind: "hold", startAt: new Date("2026-07-01T00:00:00Z"), endAt: new Date("2026-07-02T00:00:00Z"), expiresAt: new Date("2026-07-01T00:00:00Z") });
  await t.db.insert(s.rentalPayments).values({ rentalId, kind: "deposit", amount: "250.50" });
  await t.db.insert(s.settings).values({ key: "custom_key", value: "x" });
  await t.db.insert(s.integrations).values({ provider: "mailjet", secrets: { apiKey: "sealed" } });
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, storagePath), "%PDF-1.4 test");
  await t.db.insert(s.files).values({ ownerType: "customer", ownerId: customerId, originalName: "a.pdf", mime: "application/pdf", size: 13, storagePath });
});
afterAll(async () => { await t.closeDb(); });

describe("backup export / import", () => {
  it("export has the documented shape, no sensitive tables, and downloads as a dated file", async () => {
    const res = await admin.get("/admin/backup/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/arctic-cargo-\d{4}-\d{2}-\d{2}\.json/);
    const b = res.body;
    expect(b.format).toBe("arctic-cargo-backup");
    expect(b.version).toBe(1);
    expect(b.schemaVersion).toMatch(/^\d{4}_/);
    for (const n of ["users", "roles", "sessions", "user_permissions", "integrations", "api_keys", "api_request_log", "oauth_clients", "oauth_codes", "oauth_tokens"]) {
      expect(b.tables[n]).toBeUndefined();
    }
    expect(JSON.stringify(b)).not.toContain("sealed");
    expect(b.tables.rentals).toHaveLength(1);
    expect(b.tables.trailer_periods[0].kind).toBe("hold");
    expect(Buffer.from(b.uploads[storagePath], "base64").toString()).toContain("%PDF");
  });

  it("round trip reproduces data and leaves excluded tables untouched", async () => {
    const before = await exported();
    const usersBefore = await t.db.select().from(t.schema.users);
    await t.db.insert(t.schema.customers).values({ company: "Extra" });
    await t.db.update(t.schema.settings).set({ value: "changed" }).where(eq(t.schema.settings.key, "custom_key"));
    await t.db.delete(t.schema.rentalPayments);
    fs.rmSync(path.join(uploadsDir, storagePath));

    const r = await importJson(before);
    expect(r.status).toBe(200);
    expect(r.body.counts.rentals).toBe(1);
    expect(r.body.counts.customers).toBe(1);
    expect(r.body.autoBackup).toMatch(/^auto-avant-import-.*\.json$/);

    const after = await exported();
    for (const n of Object.keys(before.tables)) {
      if (n === "audit_log") continue; // the import itself writes an audit entry
      const key = (x: any) => x.id ?? x.key ?? "";
      const sort = (rows: any[]) => [...rows].sort((a, b) => key(a).localeCompare(key(b)));
      expect(sort(after.tables[n]), n).toEqual(sort(before.tables[n]));
    }
    expect(after.uploads[storagePath]).toBe(before.uploads[storagePath]);
    expect(await t.db.select().from(t.schema.users)).toEqual(usersBefore);
    const integ = await t.db.select().from(t.schema.integrations);
    expect(integ).toHaveLength(1);
    expect(integ[0].secrets).toEqual({ apiKey: "sealed" });
    const audits = await t.db.select().from(t.schema.auditLog).where(eq(t.schema.auditLog.action, "import"));
    expect(audits.length).toBeGreaterThan(0);
    expect((audits[0].detail as any).source).toBe("import");
    const info = await admin.get("/admin/backup/info");
    expect(info.body.backups[0].name).toBe(r.body.autoBackup);
    const dl = await admin.get(`/admin/backup/backups/${r.body.autoBackup}`);
    expect(dl.status).toBe(200);
    expect(dl.body.format).toBe("arctic-cargo-backup");
    expect((await admin.get("/admin/backup/backups/..%2F..%2Fpackage.json")).status).toBe(404);
  });

  it("accepts a multipart upload", async () => {
    const b = await exported();
    const form = new FormData();
    form.append("confirm", "REMPLACER");
    form.append("file", new File([JSON.stringify(b)], "b.json", { type: "application/json" }));
    const r = await admin.call("POST", "/admin/backup/import", form);
    expect(r.status).toBe(200);
  });

  it("nulls user foreign keys whose user does not exist in the target", async () => {
    const b = await exported();
    b.tables.rentals[0].createdBy = "11111111-1111-4111-8111-111111111111";
    expect((await importJson(b)).status).toBe(200);
    expect((await t.db.select().from(t.schema.rentals))[0].createdBy).toBeNull();
    const b2 = await exported();
    b2.tables.rentals[0].createdBy = adminId;
    await importJson(b2);
    expect((await t.db.select().from(t.schema.rentals))[0].createdBy).toBe(adminId);
  });

  it("refuses a wrong confirmation, format, version and schemaVersion", async () => {
    const b = await exported();
    const n = await count(t.schema.customers);
    expect((await importJson(b, "remplacer")).status).toBe(400);
    expect((await importJson(b, null)).body.code).toBe("confirmation_required");
    expect((await importJson({ ...b, format: "other" })).body.code).toBe("invalid_format");
    expect((await importJson({ ...b, version: 2 })).body.code).toBe("unsupported_version");
    const mismatch = await importJson({ ...b, schemaVersion: "0000_old" });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.code).toBe("schema_mismatch");
    expect((await importJson({ ...b, tables: { ...b.tables, users: [] } })).status).toBe(400);
    expect(await count(t.schema.customers)).toBe(n);
  });

  it("rolls back fully when a row fails", async () => {
    const before = await exported();
    const bad = structuredClone(before);
    bad.tables.customers.push({ id: "22222222-2222-4222-8222-222222222222", company: "Nouveau" });
    bad.tables.rentals[0].trailerId = "33333333-3333-4333-8333-333333333333"; // FK violation, after customers were inserted
    const r = await importJson(bad);
    expect(r.status).toBe(500);
    expect(r.body.code).toBe("import_failed");
    const after = await exported();
    expect(after.tables.customers).toEqual(before.tables.customers);
    expect(after.tables.rentals).toEqual(before.tables.rentals);
  });

  it("is admin-only", async () => {
    await t.makeUser("Répartiteur", "disp@test.local");
    await t.makeUser("Lecture seule", "ro@test.local");
    for (const email of ["disp@test.local", "ro@test.local"]) {
      const c = await t.loggedIn(email, PASSWORD);
      expect((await c.get("/admin/backup/export")).status).toBe(403);
      expect((await c.get("/admin/backup/info")).status).toBe(403);
      expect((await c.post("/admin/backup/import", { confirm: "REMPLACER", backup: await exported() })).status).toBe(403);
    }
    const anon = new t.Client();
    expect((await anon.get("/admin/backup/export")).status).toBe(401);
  });
});
