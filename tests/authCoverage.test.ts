import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boot } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.closeDb(); });

/** Routes that are public on purpose (everything else under /api must answer 401 without a session). */
const PUBLIC = [
  /^GET \/api\/health$/, /^POST \/api\/auth\/(login|totp|logout)$/, /^GET \/api\/auth\/me$/,
  /^[A-Z]+ \/api\/public\//, /^[A-Z]+ \/api\/sign\//, /^POST \/api\/stripe\/webhook$/,
  /^POST \/api\/account\/(login-link|verify|logout)$/,
];
const UUID = "11111111-1111-4111-8111-111111111111";

describe("authentication coverage", () => {
  it("every non-public /api route refuses anonymous requests", async () => {
    const seen = new Set<string>();
    const open: string[] = [];
    for (const r of t.app.routes) {
      if (r.method === "ALL" || !r.path.startsWith("/api/")) continue;
      const path = r.path.replace(/:[A-Za-z]+(\{[^}]*\})?\??/g, UUID).replace(/\*/g, "x");
      const id = `${r.method} ${path}`;
      if (seen.has(id) || PUBLIC.some((p) => p.test(id))) continue;
      seen.add(id);
      const res = await t.app.request(path, { method: r.method, headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: r.method === "GET" ? undefined : "{}" });
      if (res.status !== 401) open.push(`${id} -> ${res.status}`);
    }
    expect(seen.size).toBeGreaterThan(80);
    expect(open).toEqual([]);
  });

  it("caps TOTP guesses per user, not only per session (re-login does not reset it)", async () => {
    const { ADMIN } = await import("./helpers.ts");
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    const c = await t.loggedIn(ADMIN.email, ADMIN.password);
    expect((await c.get("/auth/me")).status).toBe(200);
    let blocked = 0;
    for (let i = 0; i < 4; i++) {
      const c2 = new t.Client();
      expect((await c2.login(ADMIN.email, ADMIN.password)).status).toBe(200);
      for (let j = 0; j < 5; j++) if ((await c2.post("/auth/totp", { code: "000000" })).status === 429) blocked++;
    }
    expect(blocked).toBeGreaterThan(0);
  });
});
