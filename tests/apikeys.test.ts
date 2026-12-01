import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let adminId: string;

const bearer = (key: string, path: string, method = "GET") =>
  t.app.request(`/api${path}`, { method, headers: { authorization: `Bearer ${key}` } });

async function makeKey(body: Record<string, unknown> = {}) {
  const r = await admin.post("/api-keys", { name: "Test", userId: adminId, ...body });
  expect(r.status).toBe(201);
  return r.body as { key: { id: string; last4: string; status: string }; secret: string };
}

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  const [u] = await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  }).returning();
  adminId = u.id;
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
});
afterAll(async () => { await t.closeDb(); });

describe("API keys", () => {
  it("shows the secret once, stores only a hash, and authenticates", async () => {
    const { key, secret } = await makeKey();
    expect(secret).toMatch(/^ac_live_[A-Za-z0-9_-]{43}$/);
    const list = await admin.get("/api-keys");
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(list.body[0].keyHash).toBeUndefined();
    const [row] = await t.db.select().from(t.schema.apiKeys).where(eq(t.schema.apiKeys.id, key.id));
    expect(row.keyHash).not.toBe(secret);
    expect(row.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.last4).toBe(secret.slice(-4));
    const res = await bearer(secret, "/customers");
    expect(res.status).toBe(200);
    const [after] = await t.db.select().from(t.schema.apiKeys).where(eq(t.schema.apiKeys.id, key.id));
    expect(after.lastUsedAt).not.toBeNull();
  });

  it("logs every call made with a key", async () => {
    const { key, secret } = await makeKey();
    await bearer(secret, "/trailers");
    await bearer(secret, "/does-not-exist");
    const log = await admin.get(`/api-log?keyId=${key.id}`);
    expect(log.body.total).toBe(2);
    expect(log.body.items.map((i: { status: number }) => i.status).sort()).toEqual([200, 404]);
    expect(log.body.items[0]).toMatchObject({ method: "GET", keyName: "Test" });
    expect((await admin.get(`/api-log?keyId=${key.id}&status=4xx`)).body.total).toBe(1);
    expect((await admin.get(`/api-log?keyId=${key.id}&path=trailers`)).body.total).toBe(1);
  });

  it("rejects revoked, expired and unknown keys with 401", async () => {
    const a = await makeKey();
    expect((await admin.post(`/api-keys/${a.key.id}/revoke`)).status).toBe(200);
    expect((await bearer(a.secret, "/customers")).status).toBe(401);
    const b = await makeKey({ expiresAt: new Date(Date.now() + 86400_000).toISOString() });
    await t.db.update(t.schema.apiKeys).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(t.schema.apiKeys.id, b.key.id));
    expect((await bearer(b.secret, "/customers")).status).toBe(401);
    expect((await bearer("ac_live_nope", "/customers")).status).toBe(401);
  });

  it("restricts by scope and never grants the api module", async () => {
    const { secret } = await makeKey({ scopes: ["customers.view"] });
    expect((await bearer(secret, "/customers")).status).toBe(200);
    expect((await bearer(secret, "/trailers")).status).toBe(403);
    expect((await bearer(secret, "/customers", "POST")).status).toBe(403);
    const open = await makeKey();
    expect((await bearer(open.secret, "/api-keys")).status).toBe(403);
    expect((await admin.post("/api-keys", { name: "x", userId: adminId, scopes: ["api.edit"] })).status).toBe(400);
  });

  it("is limited by the permissions of the owner", async () => {
    const ro = await t.makeUser("Lecture seule", "ro@test.local");
    const { secret } = await makeKey({ userId: ro.id });
    expect((await bearer(secret, "/customers")).status).toBe(200);
    expect((await bearer(secret, "/customers", "POST")).status).toBe(403);
  });

  it("rate-limits per key (120/min)", async () => {
    const { secret } = await makeKey();
    const other = await makeKey();
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await bearer(secret, "/health")).status;
    expect(last).toBe(429);
    expect((await bearer(other.secret, "/health")).status).toBe(200);
  });

  it("is reserved to administrators", async () => {
    await t.makeUser("Répartiteur", "disp@test.local");
    const disp = await t.loggedIn("disp@test.local");
    expect((await disp.get("/api-keys")).status).toBe(403);
    expect((await disp.get("/integrations")).status).toBe(403);
    expect((await disp.get("/api-log")).status).toBe(403);
  });
});
