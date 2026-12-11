import { Hono } from "hono";
import { COMPANY_KEYS } from "../lib/company.ts";
import { and, desc, eq, gte, lte, sql, count } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit, requireModule, requirePermission, revokeSessions, type Env } from "../lib/auth.ts";
import { parseRecipients } from "../lib/mailer.ts";
import { hashPassword, temporaryPassword } from "../lib/crypto.ts";
import { HttpError, bad, isoDate, notFound, param, readJson, readQuery, uuidSchema } from "../lib/http.ts";
import {
  ACTIONS, ALL_PERMISSIONS, FLAGS, MODULES, effectivePermissions, isPermissionKey, type PermissionOverride,
} from "../../shared/permissions.ts";

const ADMIN_KEYS = ["users.edit", "settings.edit"];

// ── Admin-capable accounting (never lock everybody out) ──────────────────────
type Sim = { role?: { id: string; permissions: string[] }; user?: { id: string; roleId?: string | null; active?: boolean; overrides?: PermissionOverride[] } };

async function adminCapableIds(sim: Sim = {}): Promise<string[]> {
  const users = await db().select().from(schema.users);
  const roles = await db().select().from(schema.roles);
  const ovr = await db().select().from(schema.userPermissions);
  const out: string[] = [];
  for (const u of users) {
    const s = sim.user?.id === u.id ? sim.user : undefined;
    const active = s?.active ?? u.active;
    if (!active) continue;
    const roleId = s?.roleId !== undefined ? s.roleId : u.roleId;
    const role = roles.find((r) => r.id === roleId);
    const rolePerms = sim.role && sim.role.id === roleId ? sim.role.permissions : (role?.permissions ?? []);
    const overrides: PermissionOverride[] = s?.overrides ?? ovr.filter((o) => o.userId === u.id).map((o) => ({ permission: o.permission as PermissionOverride["permission"], effect: o.effect }));
    const perms = effectivePermissions(rolePerms, overrides);
    if (ADMIN_KEYS.every((k) => perms.includes(k as never))) out.push(u.id);
  }
  return out;
}

async function assertNotLastAdmin(userId: string, sim: Sim) {
  const now = await adminCapableIds();
  if (!now.includes(userId)) return;
  if ((await adminCapableIds(sim)).length === 0) {
    throw new HttpError(409, "Opération refusée : il doit rester au moins un administrateur actif", "last_admin");
  }
}

function publicUser(u: typeof schema.users.$inferSelect) {
  const { passwordHash: _p, totpSecret: _t, ...rest } = u;
  return rest;
}

// ── Users ────────────────────────────────────────────────────────────────────
export const usersRoutes = new Hono<Env>();
usersRoutes.use("*", requireModule("users"));

usersRoutes.get("/", async (c) => {
  const users = await db().select().from(schema.users).orderBy(schema.users.name);
  const roles = await db().select().from(schema.roles);
  const ovr = await db().select().from(schema.userPermissions);
  return c.json(users.map((u) => ({
    ...publicUser(u),
    roleName: roles.find((r) => r.id === u.roleId)?.name ?? null,
    overrides: ovr.filter((o) => o.userId === u.id).map((o) => ({ permission: o.permission, effect: o.effect })),
  })));
});

const emailSchema = z.string().trim().toLowerCase().email().max(320);

usersRoutes.post("/", async (c) => {
  const b = await readJson(c, z.object({ email: emailSchema, name: z.string().trim().min(1).max(200), roleId: uuidSchema }));
  const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, b.roleId));
  if (!role) throw bad("Rôle inconnu");
  const [dup] = await db().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, b.email));
  if (dup) throw new HttpError(409, "Ce courriel est déjà utilisé", "email_taken");
  const temp = temporaryPassword();
  const [user] = await db().insert(schema.users).values({
    email: b.email, name: b.name, roleId: b.roleId, passwordHash: await hashPassword(temp), mustChangePassword: true,
  }).returning();
  await audit(c, "create", "user", user.id, { email: user.email, roleId: user.roleId });
  return c.json({ user: publicUser(user), temporaryPassword: temp }, 201);
});

usersRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, z.object({ name: z.string().trim().min(1).max(200).optional(), email: emailSchema.optional(), roleId: uuidSchema.optional() }));
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, id));
  if (!user) throw notFound();
  if (b.roleId && b.roleId !== user.roleId) {
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, b.roleId));
    if (!role) throw bad("Rôle inconnu");
    await assertNotLastAdmin(id, { user: { id, roleId: b.roleId } });
  }
  if (b.email && b.email !== user.email) {
    const [dup] = await db().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, b.email));
    if (dup) throw new HttpError(409, "Ce courriel est déjà utilisé", "email_taken");
  }
  const [row] = await db().update(schema.users).set({ ...b, updatedAt: new Date() }).where(eq(schema.users.id, id)).returning();
  await audit(c, "update", "user", id, { fields: Object.keys(b) });
  return c.json(publicUser(row));
});

usersRoutes.post("/:id/deactivate", async (c) => {
  const id = param(c);
  if (id === c.get("auth").user.id) throw new HttpError(409, "Vous ne pouvez pas désactiver votre propre compte", "self_deactivate");
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, id));
  if (!user) throw notFound();
  await assertNotLastAdmin(id, { user: { id, active: false } });
  await db().update(schema.users).set({ active: false, updatedAt: new Date() }).where(eq(schema.users.id, id));
  await revokeSessions(id);
  await audit(c, "deactivate", "user", id);
  return c.json({ ok: true });
});

usersRoutes.post("/:id/reactivate", async (c) => {
  const id = param(c);
  const [row] = await db().update(schema.users).set({ active: true, failedLogins: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(schema.users.id, id)).returning();
  if (!row) throw notFound();
  await audit(c, "reactivate", "user", id);
  return c.json({ ok: true });
});

usersRoutes.post("/:id/reset-password", async (c) => {
  const id = param(c);
  const temp = temporaryPassword();
  const [row] = await db().update(schema.users).set({
    passwordHash: await hashPassword(temp), mustChangePassword: true, failedLogins: 0, lockedUntil: null, updatedAt: new Date(),
  }).where(eq(schema.users.id, id)).returning();
  if (!row) throw notFound();
  await revokeSessions(id);
  await audit(c, "reset_password", "user", id);
  return c.json({ temporaryPassword: temp });
});

usersRoutes.post("/:id/reset-totp", async (c) => {
  const id = param(c);
  const [row] = await db().update(schema.users).set({ totpEnabled: false, totpSecret: null, updatedAt: new Date() }).where(eq(schema.users.id, id)).returning();
  if (!row) throw notFound();
  await revokeSessions(id);
  await audit(c, "reset_totp", "user", id);
  return c.json({ ok: true });
});

usersRoutes.put("/:id/overrides", async (c) => {
  const id = param(c);
  const list = await readJson(c, z.array(z.object({
    permission: z.string().refine(isPermissionKey, "permission inconnue"),
    effect: z.enum(["grant", "deny"]),
  })));
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, id));
  if (!user) throw notFound();
  const overrides = list as PermissionOverride[];
  await assertNotLastAdmin(id, { user: { id, overrides } });
  const dedup = new Map(overrides.map((o) => [o.permission, o]));
  await db().transaction(async (tx) => {
    await tx.delete(schema.userPermissions).where(eq(schema.userPermissions.userId, id));
    if (dedup.size) await tx.insert(schema.userPermissions).values([...dedup.values()].map((o) => ({ userId: id, permission: o.permission, effect: o.effect })));
  });
  await audit(c, "update", "user", id, { overrides: [...dedup.values()] });
  return c.json([...dedup.values()]);
});

// ── Roles ────────────────────────────────────────────────────────────────────
export const rolesRoutes = new Hono<Env>();
rolesRoutes.use("*", requireModule("users"));

const permList = z.array(z.string().refine(isPermissionKey, "permission inconnue")).transform((a) => [...new Set(a)]);
const roleBody = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).default(""),
  permissions: permList,
  requireTotp: z.boolean().default(false),
});

rolesRoutes.get("/", async (c) => {
  const roles = await db().select().from(schema.roles).orderBy(schema.roles.name);
  const counts = await db().select({ roleId: schema.users.roleId, n: count() }).from(schema.users).groupBy(schema.users.roleId);
  return c.json(roles.map((r) => ({ ...r, userCount: Number(counts.find((x) => x.roleId === r.id)?.n ?? 0) })));
});

rolesRoutes.post("/", async (c) => {
  const b = await readJson(c, roleBody);
  const [dup] = await db().select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, b.name));
  if (dup) throw new HttpError(409, "Un rôle porte déjà ce nom", "name_taken");
  const [row] = await db().insert(schema.roles).values(b).returning();
  await audit(c, "create", "role", row.id, { name: row.name });
  return c.json(row, 201);
});

rolesRoutes.patch("/:id", async (c) => {
  const id = param(c);
  const b = await readJson(c, roleBody.partial());
  const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, id));
  if (!role) throw notFound();
  if (role.system) {
    if (b.permissions && ALL_PERMISSIONS.some((p) => !b.permissions!.includes(p))) throw new HttpError(409, "Les permissions du rôle système ne peuvent pas être réduites", "system_role");
    if (b.name && b.name !== role.name) throw new HttpError(409, "Le rôle système ne peut pas être renommé", "system_role");
  }
  if (b.name && b.name !== role.name) {
    const [dup] = await db().select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, b.name));
    if (dup) throw new HttpError(409, "Un rôle porte déjà ce nom", "name_taken");
  }
  if (b.permissions && !role.system) {
    // would removing permissions leave no admin-capable user?
    const now = await adminCapableIds();
    const after = await adminCapableIds({ role: { id, permissions: b.permissions } });
    if (now.length > 0 && after.length === 0) throw new HttpError(409, "Opération refusée : il doit rester au moins un administrateur actif", "last_admin");
  }
  const [row] = await db().update(schema.roles).set({ ...b, updatedAt: new Date() }).where(eq(schema.roles.id, id)).returning();
  await audit(c, "update", "role", id, { fields: Object.keys(b) });
  return c.json(row);
});

rolesRoutes.delete("/:id", async (c) => {
  const id = param(c);
  const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, id));
  if (!role) throw notFound();
  if (role.system) throw new HttpError(409, "Le rôle système ne peut pas être supprimé", "system_role");
  const [{ n }] = await db().select({ n: count() }).from(schema.users).where(eq(schema.users.roleId, id));
  if (Number(n) > 0) throw new HttpError(409, "Des utilisateurs ont ce rôle", "role_in_use");
  await db().delete(schema.roles).where(eq(schema.roles.id, id));
  await audit(c, "delete", "role", id, { name: role.name });
  return c.json({ ok: true });
});

// ── Permissions catalogue ────────────────────────────────────────────────────
export const permissionsRoutes = new Hono<Env>();
permissionsRoutes.get("/", requireModule("users"), (c) => c.json({ modules: [...MODULES], actions: [...ACTIONS], flags: [...FLAGS] }));

// ── Settings ─────────────────────────────────────────────────────────────────
export const settingsRoutes = new Hono<Env>();
settingsRoutes.use("*", requireModule("settings"));

export async function readSettings(): Promise<Record<string, string>> {
  const rows = await db().select().from(schema.settings);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

settingsRoutes.get("/", async (c) => c.json(await readSettings()));

settingsRoutes.put("/", async (c) => {
  const body = await readJson(c, z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), z.union([z.string().max(500), z.number()]).transform(String)));
  if ("turnaround_hours" in body) {
    const n = Number(body.turnaround_hours);
    if (!/^\d+$/.test(body.turnaround_hours) || n < 0 || n > 720) throw bad("turnaround_hours doit être un entier entre 0 et 720");
  }
  const NUM_KEYS = ["price_weekly_min", "price_extra_day", "price_month", "price_extra_month", "price_cleaning", "price_insurance_pct", "price_deposit_pct", "tax_tps_pct", "tax_tvq_pct", "balance_hours_before_start"];
  for (const k of NUM_KEYS) {
    if (k in body && !(/^\d+(\.\d+)?$/.test(body[k]) && Number(body[k]) <= 1_000_000)) throw bad(`${k} doit être un nombre positif`);
  }
  for (const k of COMPANY_KEYS) {
    if (k in body) body[k] = body[k].trim();
  }
  if (body.company_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.company_email)) throw bad("company_email : adresse invalide");
  if (body.company_name !== undefined && !body.company_name) throw bad("company_name ne peut pas être vide");
  if ("taxes_enabled" in body && !["true", "false"].includes(body.taxes_enabled)) throw bad("taxes_enabled doit être true ou false");
  if ("notify_new_rental_emails" in body && body.notify_new_rental_emails.trim() && parseRecipients(body.notify_new_rental_emails).length !== body.notify_new_rental_emails.split(/[,;\s]+/).filter(Boolean).length) {
    throw bad("notify_new_rental_emails contient une adresse invalide");
  }
  if ("booking_request_emails" in body && body.booking_request_emails.trim() && parseRecipients(body.booking_request_emails).length !== body.booking_request_emails.split(/[,;\s]+/).filter(Boolean).length) {
    throw bad("booking_request_emails contient une adresse invalide");
  }
  if ("booking_hold_hours" in body && !(/^\d+$/.test(body.booking_hold_hours) && Number(body.booking_hold_hours) >= 1 && Number(body.booking_hold_hours) <= 720)) throw bad("booking_hold_hours doit être un entier entre 1 et 720");
  if ("public_max_window_days" in body && !(/^\d+$/.test(body.public_max_window_days) && Number(body.public_max_window_days) >= 1 && Number(body.public_max_window_days) <= 3650)) throw bad("public_max_window_days doit être un entier entre 1 et 3650");
  if ("hold_alert_hours" in body && !(/^\d+$/.test(body.hold_alert_hours) && Number(body.hold_alert_hours) >= 1 && Number(body.hold_alert_hours) <= 720)) throw bad("hold_alert_hours doit être un entier entre 1 et 720");
  if ("calendar_invite_email" in body && body.calendar_invite_email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.calendar_invite_email.trim())) throw bad("calendar_invite_email : adresse invalide");
  for (const k of ["fleet_depot_lat", "fleet_depot_lng"]) {
    if (k in body && body[k].trim() !== "") {
      const n = Number(body[k]);
      if (!Number.isFinite(n) || Math.abs(n) > (k === "fleet_depot_lat" ? 90 : 180)) throw bad(`${k} : coordonnée invalide`);
    }
  }
  if (("fleet_depot_lat" in body) !== ("fleet_depot_lng" in body)) throw bad("Latitude et longitude du dépôt vont ensemble");
  for (const k of ["public_show_prices", "public_show_few_left", "transfer_remove_card_fee"]) {
    if (k in body && !["true", "false"].includes(body[k])) throw bad(`${k} doit être true ou false`);
  }
  for (const [key, value] of Object.entries(body)) {
    await db().insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
  }
  await audit(c, "update", "settings", "", body);
  return c.json(await readSettings());
});

// ── Audit log ────────────────────────────────────────────────────────────────
export const auditRoutes = new Hono<Env>();

auditRoutes.get("/", requirePermission("audit.view"), async (c) => {
  const q = readQuery(c, z.object({
    limit: z.coerce.number().int().min(1).max(500).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    userId: uuidSchema.optional(),
    entity: z.string().max(100).optional(),
    action: z.string().max(100).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  }));
  const a = schema.auditLog;
  const where = and(
    q.userId ? eq(a.userId, q.userId) : undefined,
    q.entity ? eq(a.entity, q.entity) : undefined,
    q.action ? eq(a.action, q.action) : undefined,
    q.from ? gte(a.at, q.from) : undefined,
    q.to ? lte(a.at, q.to) : undefined,
  );
  const items = await db().select().from(a).where(where).orderBy(desc(a.at), desc(a.id)).limit(q.limit).offset(q.offset);
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(a).where(where);
  return c.json({ items, total });
});
