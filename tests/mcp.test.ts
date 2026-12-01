/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";

let t: Awaited<ReturnType<typeof boot>>;
let admin: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let meca: InstanceType<Awaited<ReturnType<typeof boot>>["Client"]>;
let adminId: string;
let clientId: string;
const REDIRECT = "http://localhost:8123/callback";
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

const b64 = (b: Buffer) => b.toString("base64url");
const pkce = () => {
  const verifier = b64(crypto.randomBytes(40));
  return { verifier, challenge: b64(crypto.createHash("sha256").update(verifier).digest()) };
};
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  t.app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const tokenReq = (params: Record<string, string>) =>
  t.app.request("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });

async function register(name = "Claude Test") {
  const r = await post("/oauth/register", { client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
  expect(r.status).toBe(201);
  return (await r.json()) as { client_id: string };
}

/** Runs consent as the given logged-in user and returns the authorization code. */
async function consent(user: typeof admin, cid: string, challenge: string, approve = true) {
  const body = { client_id: cid, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st-123", approve };
  const r = await user.post("/claude/consent", body);
  expect(r.status).toBe(200);
  const u = new URL(r.body.redirectTo);
  expect(u.searchParams.get("state")).toBe("st-123");
  return u.searchParams;
}

async function connect(user: typeof admin, cid = clientId) {
  const { verifier, challenge } = pkce();
  const code = (await consent(user, cid, challenge)).get("code")!;
  const r = await tokenReq({ grant_type: "authorization_code", code, client_id: cid, redirect_uri: REDIRECT, code_verifier: verifier });
  expect(r.status).toBe(200);
  return (await r.json()) as { access_token: string; refresh_token: string; expires_in: number; token_type: string };
}

let rpcId = 0;
async function rpc(token: string, method: string, params: unknown = {}) {
  const res = await t.app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await res.text();
  let json: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, headers: res.headers };
}
const call = (token: string, name: string, args: Record<string, unknown> = {}) => rpc(token, "tools/call", { name, arguments: args });

beforeAll(async () => {
  t = await boot();
  const { hashPassword } = await import("../server/lib/crypto.ts");
  const [u] = await t.db.insert(t.schema.users).values({
    email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password),
  }).returning();
  adminId = u.id;
  await t.makeUser("Mécanicien", "meca@test.local");
  admin = await t.loggedIn(ADMIN.email, ADMIN.password);
  meca = await t.loggedIn("meca@test.local");
  await publishBigZone(admin);
  const [m] = await t.db.insert(t.schema.trailerModels).values({ name: "Remorque 8x20", lengthFt: 20, widthFt: 8 }).returning();
  await t.db.insert(t.schema.trailers).values([
    { unitNumber: "U-001", modelId: m.id, depot: "saint-jerome" }, { unitNumber: "U-002", modelId: m.id, depot: "lanoraie" },
  ]);
  clientId = (await register()).client_id;
});
afterAll(async () => { await t.closeDb(); });
beforeEach(async () => {
  const { resetRateLimits } = await import("../server/lib/auth.ts");
  resetRateLimits();
});

describe("OAuth metadata and registration", () => {
  it("publishes protected-resource and authorization-server metadata", async () => {
    const pr = (await (await t.app.request("/.well-known/oauth-protected-resource")).json()) as any;
    expect(pr.resource).toBe("http://localhost:5173/mcp");
    expect(pr.authorization_servers).toEqual(["http://localhost:5173"]);
    const as = (await (await t.app.request("/.well-known/oauth-authorization-server")).json()) as any;
    expect(as).toMatchObject({
      issuer: "http://localhost:5173", authorization_endpoint: "http://localhost:5173/oauth/authorize", token_endpoint: "http://localhost:5173/oauth/token",
      registration_endpoint: "http://localhost:5173/oauth/register", code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    });
    expect((await t.app.request("/.well-known/oauth-protected-resource/mcp")).status).toBe(200);
  });

  it("rejects bad redirect URIs and confidential clients", async () => {
    for (const uri of ["http://evil.example/cb", "ftp://x.example/cb", "javascript:alert(1)", "https://ok.example/cb#frag", "not a url"]) {
      const r = await post("/oauth/register", { client_name: "X", redirect_uris: [uri] });
      expect(r.status, uri).toBe(400);
      expect(((await r.json()) as any).error).toBe("invalid_redirect_uri");
    }
    expect((await post("/oauth/register", { client_name: "X" })).status).toBe(400);
    expect((await post("/oauth/register", { client_name: "X", redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" })).status).toBe(400);
    for (const uri of ["https://claude.ai/api/mcp/auth_callback", "http://127.0.0.1:5555/cb", "http://localhost/cb"]) {
      expect((await post("/oauth/register", { client_name: "Ok", redirect_uris: [uri] })).status, uri).toBe(201);
    }
  });

  it("validates /oauth/authorize (PKCE S256 and state required) and hands over to the consent page", async () => {
    const { challenge } = pkce();
    const q = (o: Record<string, string>) => new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s", ...o }).toString();
    const ok = await t.app.request(`/oauth/authorize?${q({})}`);
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toMatch(/^\/autoriser-connexion\?.*client_id=/);
    const noPkce = await t.app.request(`/oauth/authorize?${q({ code_challenge_method: "plain" })}`);
    expect(noPkce.status).toBe(302);
    expect(new URL(noPkce.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
    expect(new URL((await t.app.request(`/oauth/authorize?${q({ state: "" })}`)).headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
    expect((await t.app.request(`/oauth/authorize?${q({ redirect_uri: "http://localhost:9/other" })}`)).status).toBe(400);
    expect((await t.app.request(`/oauth/authorize?${q({ client_id: "nope" })}`)).status).toBe(400);
  });
});

describe("authorization code + PKCE, tokens, MCP", () => {
  it("requires a session for the consent API and supports denial", async () => {
    const anon = new t.Client();
    expect((await anon.get(`/claude/consent?client_id=${clientId}`)).status).toBe(401);
    const { challenge } = pkce();
    const p = await consent(admin, clientId, challenge, false);
    expect(p.get("error")).toBe("access_denied");
    const info = await admin.get(`/claude/consent?client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${challenge}&code_challenge_method=S256&state=x`);
    expect(info.body).toMatchObject({ clientName: "Claude Test", redirectHost: "localhost:8123" });
  });

  it("rejects a wrong PKCE verifier and consumes the code (single use)", async () => {
    const { verifier, challenge } = pkce();
    const code = (await consent(admin, clientId, challenge)).get("code")!;
    const base = { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT };
    const bad = await tokenReq({ ...base, code_verifier: b64(crypto.randomBytes(40)) });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error).toBe("invalid_grant");
    const replay = await tokenReq({ ...base, code_verifier: verifier });
    expect(replay.status).toBe(400);
  });

  it("rejects an expired code", async () => {
    const { verifier, challenge } = pkce();
    const code = (await consent(admin, clientId, challenge)).get("code")!;
    const { sha256 } = await import("../server/lib/crypto.ts");
    await t.db.update(t.schema.oauthCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(t.schema.oauthCodes.codeHash, sha256(code)));
    expect((await tokenReq({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier })).status).toBe(400);
  });

  it("issues hashed tokens, lists tools and calls verifier_disponibilite", async () => {
    const tok = await connect(admin);
    expect(tok).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    const [row] = await t.db.select().from(t.schema.oauthTokens).where(eq(t.schema.oauthTokens.userId, adminId));
    expect(JSON.stringify(row)).not.toContain(tok.access_token);
    expect(JSON.stringify(row)).not.toContain(tok.refresh_token);
    expect(row.refreshExpiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 86400_000);

    const init = await rpc(tok.access_token, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.json.result.serverInfo.name).toBe("arctic-cargo");
    expect(init.json.result.instructions).toContain("America/Toronto");
    const list = await rpc(tok.access_token, "tools/list");
    const tools = list.json.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((x) => x.name).sort()).toEqual(["agenda_livraisons", "calculer_soumission", "demandes_reservation", "etat_flotte", "locations", "prochaine_disponibilite", "verifier_disponibilite"]);
    expect(tools.find((x) => x.name === "verifier_disponibilite")!.annotations.readOnlyHint).toBe(true);

    const r = await call(tok.access_token, "verifier_disponibilite", { debut: addDays(20), fin: addDays(25), modele: "8x20" });
    expect(r.json.result.isError).toBeFalsy();
    expect(r.json.result.content[0].text).toContain("Remorques entièrement libres : 2");
    expect(r.json.result.structuredContent.free.map((x: { unit: string }) => x.unit)).toEqual(["U-001", "U-002"]);
    const dep = await call(tok.access_token, "verifier_disponibilite", { debut: addDays(20), fin: addDays(25), depot: "lanoraie" });
    expect(dep.json.result.structuredContent.free).toHaveLength(1);
    const fleet = await call(tok.access_token, "etat_flotte");
    expect(fleet.json.result.content[0].text).toContain("Flotte active : 2");
    const next = await call(tok.access_token, "prochaine_disponibilite", { nombre_jours: 5 });
    expect(next.json.result.structuredContent.results[0].options[0].units).toContain("U-001");
    // audit trail
    const logs = await t.db.select().from(t.schema.auditLog).where(eq(t.schema.auditLog.action, "mcp_tool"));
    expect(logs.some((l) => l.entityId === "verifier_disponibilite" && l.userEmail === ADMIN.email)).toBe(true);
  });

  it("rotates refresh tokens: the old one is invalid and re-use revokes the grant", async () => {
    const tok = await connect(admin);
    const r1 = await tokenReq({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: clientId });
    expect(r1.status).toBe(200);
    const t1 = (await r1.json()) as any;
    expect(t1.refresh_token).not.toBe(tok.refresh_token);
    expect((await rpc(t1.access_token, "tools/list")).status).toBe(200);
    expect((await rpc(tok.access_token, "tools/list")).status).toBe(401); // old access token replaced
    const old = await tokenReq({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: clientId });
    expect(old.status).toBe(400);
    expect(((await old.json()) as any).error).toBe("invalid_grant");
    expect((await rpc(t1.access_token, "tools/list")).status).toBe(401); // reuse detected -> grant revoked
  });

  it("revoked grants and bad tokens get 401 with WWW-Authenticate", async () => {
    const tok = await connect(admin);
    const list = await admin.get("/claude/connections");
    const mine = list.body.find((g: { status: string }) => g.status === "active");
    expect(mine).toMatchObject({ clientName: "Claude Test", userEmail: ADMIN.email });
    expect((await admin.post(`/claude/connections/${mine.id}/revoke`)).status).toBe(200);
    for (const token of [tok.access_token, "garbage"]) {
      const r = await rpc(token, "tools/list");
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toBe('Bearer resource_metadata="http://localhost:5173/.well-known/oauth-protected-resource"');
    }
    const none = await t.app.request("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("lets users revoke only their own connections", async () => {
    await connect(admin);
    const mTok = await connect(meca);
    const all = await meca.get("/claude/connections?scope=all");
    expect(all.status).toBe(403);
    const adminGrant = (await admin.get("/claude/connections?scope=all")).body.find((g: { userEmail: string; status: string }) => g.userEmail === ADMIN.email && g.status === "active");
    expect((await meca.post(`/claude/connections/${adminGrant.id}/revoke`)).status).toBe(404);
    expect((await rpc(mTok.access_token, "tools/list")).status).toBe(200);
  });
});

describe("API keys, permissions and quotes", () => {
  it("accepts an ac_live_ API key on /mcp", async () => {
    const k = await admin.post("/api-keys", { name: "mcp", userId: adminId });
    const r = await rpc(k.body.secret, "tools/list");
    expect(r.status).toBe(200);
    expect(r.json.result.tools).toHaveLength(7);
    expect((await rpc("ac_live_wrong", "tools/list")).status).toBe(401);
  });

  it("denies tools the employee has no permission for", async () => {
    const tok = await connect(meca); // Mécanicien: no booking_requests.view nor pricing.view
    const a = await call(tok.access_token, "demandes_reservation", {});
    expect(a.json.result.isError).toBe(true);
    expect(a.json.result.content[0].text).toContain("booking_requests.view");
    const b = await call(tok.access_token, "calculer_soumission", { debut: addDays(30), fin: addDays(33), modele: "8x20", code_postal: "J7Y 2K1" });
    expect(b.json.result.isError).toBe(true);
    expect(b.json.result.content[0].text).toContain("pricing.view");
    expect((await call(tok.access_token, "etat_flotte")).json.result.isError).toBeFalsy();
    const logs = await t.db.select().from(t.schema.auditLog).where(eq(t.schema.auditLog.action, "mcp_tool"));
    expect(logs.some((l) => (l.detail as { outcome: string }).outcome.startsWith("denied:"))).toBe(true);
  });

  it("calculer_soumission prices with the quote engine, stores a mcp quote and includes the disclaimer", async () => {
    const tok = await connect(admin);
    const r = await call(tok.access_token, "calculer_soumission", { debut: addDays(30), fin: addDays(51), modele: "8x20", code_postal: "J7Y 2K1" });
    expect(r.json.result.isError).toBeFalsy();
    const text = r.json.result.content[0].text as string;
    const disclaimer = (await admin.get("/pricing/config")).body.published.data.disclaimer.fr;
    expect(text).toContain(disclaimer);
    expect(text).toMatch(/Total : \d[\d ]*,\d\d \$/);
    const num = r.json.result.structuredContent.quoteNumber;
    const [q] = await t.db.select().from(t.schema.quotes).where(eq(t.schema.quotes.number, num));
    expect(q.source).toBe("mcp");
    expect(q.createdBy).toBe(adminId);
    expect(Number(q.total)).toBe(r.json.result.structuredContent.total);
    const bad = await call(tok.access_token, "calculer_soumission", { debut: addDays(30), fin: addDays(33), modele: "8x20" });
    expect(bad.json.result.isError).toBe(true);
  });

  it("locations, agenda and booking requests answer for an authorised user", async () => {
    const tok = await connect(admin);
    for (const [name, args] of [["locations", { debut: addDays(0), fin: addDays(30) }], ["agenda_livraisons", { debut: addDays(0), fin: addDays(7) }], ["demandes_reservation", {}]] as const) {
      const r = await call(tok.access_token, name, args);
      expect(r.json.result.isError, name).toBeFalsy();
      expect(r.json.result.structuredContent).toBeTruthy();
    }
  });
});
