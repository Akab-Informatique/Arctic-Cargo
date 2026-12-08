import { config } from "../config.ts";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import {
  audit, clientIp, createSession, destroyCurrentSession, loadSession, rateClear, rateHit, rateLimit, requireSession,
  revokeSessions, COOKIE, SESSION_ABSOLUTE_MS, type Env,
} from "../lib/auth.ts";
import {
  hashPassword, newTotpSecret, passwordProblem, seal, sha256, totpStep, totpUri, unseal, verifyPassword,
} from "../lib/crypto.ts";
import { HttpError, readJson } from "../lib/http.ts";
import { PASSWORD_MIN_LENGTH } from "../../shared/permissions.ts";

export const authRoutes = new Hono<Env>();

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
const lastTotpStep = new Map<string, number>();

const GENERIC = () => new HttpError(401, "Courriel ou mot de passe invalide", "invalid_credentials");

authRoutes.post("/login", async (c) => {
  const { email: rawEmail, password } = await readJson(c, z.object({ email: z.string().min(1).max(320), password: z.string().min(1).max(500) }));
  const email = rawEmail.trim().toLowerCase();
  const rlKey = `login:${clientIp(c)}|${email}`;
  if (!rateLimit(rlKey, 10, 15 * 60_000)) throw new HttpError(429, "Trop de tentatives, réessayez plus tard", "rate_limited");

  const [user] = await db().select().from(schema.users).where(eq(schema.users.email, email));
  if (!user || !user.active) {
    await verifyPassword(password, null);
    rateHit(rlKey);
    await audit(c, "login_failed", "user", user?.id ?? "", { reason: user ? "inactive" : "unknown_email" }, { userId: user?.id ?? null, email });
    throw GENERIC();
  }
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    await audit(c, "login_failed", "user", user.id, { reason: "locked" }, { userId: user.id, email });
    throw new HttpError(423, "Compte temporairement verrouillé, réessayez plus tard", "locked");
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    rateHit(rlKey);
    const fails = user.failedLogins + 1;
    if (fails >= MAX_FAILS) {
      await db().update(schema.users).set({ failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) }).where(eq(schema.users.id, user.id));
      await audit(c, "account_locked", "user", user.id, { minutes: LOCK_MS / 60_000 }, { userId: user.id, email });
    } else {
      await db().update(schema.users).set({ failedLogins: fails }).where(eq(schema.users.id, user.id));
    }
    await audit(c, "login_failed", "user", user.id, { reason: "bad_password" }, { userId: user.id, email });
    throw GENERIC();
  }
  rateClear(rlKey);
  await db().update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, user.id));
  const mfa = user.totpEnabled;
  await createSession(c, user.id, !mfa);
  if (!mfa) {
    await db().update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
    await audit(c, "login", "user", user.id, {}, { userId: user.id, email });
  }
  return c.json({ mfaRequired: mfa });
});

authRoutes.post("/totp", async (c) => {
  const { code } = await readJson(c, z.object({ code: z.string().min(1).max(20) }));
  const auth = await loadSession(c);
  if (!auth || auth.mfaVerified || !auth.user.totpEnabled) throw new HttpError(401, "Non authentifié", "unauthenticated");
  const key = `totp:${auth.sessionId}`;
  // Cap per user too: a fresh password login (which clears the login limiter) must not give 5 new guesses every time.
  const userKey = `totp-user:${auth.user.id}`;
  if (!rateLimit(userKey, 10, 15 * 60_000)) {
    await db().delete(schema.sessions).where(eq(schema.sessions.id, auth.sessionId));
    throw new HttpError(429, "Trop de tentatives", "rate_limited");
  }
  if (!rateLimit(key, 5, 10 * 60_000)) {
    await db().delete(schema.sessions).where(eq(schema.sessions.id, auth.sessionId));
    throw new HttpError(429, "Trop de tentatives", "rate_limited");
  }
  const secret = unseal(auth.user.totpSecret);
  const step = secret ? totpStep(secret, code) : null;
  const last = lastTotpStep.get(auth.user.id) ?? -1;
  if (step === null || step <= last) {
    rateHit(key);
    rateHit(userKey);
    await audit(c, "login_failed", "user", auth.user.id, { reason: "bad_totp" }, { userId: auth.user.id, email: auth.user.email });
    throw new HttpError(401, "Code invalide", "invalid_code");
  }
  lastTotpStep.set(auth.user.id, step);
  rateClear(key);
  rateClear(userKey);
  await db().update(schema.sessions).set({ mfaVerified: true, expiresAt: new Date(Date.now() + SESSION_ABSOLUTE_MS), lastSeenAt: new Date() }).where(eq(schema.sessions.id, auth.sessionId));
  await db().update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, auth.user.id));
  await audit(c, "login", "user", auth.user.id, { mfa: true }, { userId: auth.user.id, email: auth.user.email });
  return c.json({ ok: true });
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) {
    const [s] = await db().select().from(schema.sessions).where(eq(schema.sessions.id, sha256(token)));
    if (s) {
      const [u] = await db().select().from(schema.users).where(eq(schema.users.id, s.userId));
      await audit(c, "logout", "user", s.userId, {}, { userId: s.userId, email: u?.email ?? "" });
    }
  }
  await destroyCurrentSession(c);
  return c.json({ ok: true });
});

authRoutes.get("/me", async (c) => {
  const auth = await loadSession(c);
  if (!auth || !auth.mfaVerified) throw new HttpError(401, "Non authentifié", "unauthenticated");
  const { user, role } = auth;
  return c.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      kind: user.kind,
      roleId: user.roleId,
      roleName: role?.name ?? null,
      mustChangePassword: user.mustChangePassword,
      totpEnabled: user.totpEnabled,
      requireTotp: config.devSkipTotp ? false : role?.requireTotp ?? false,
      lastLoginAt: user.lastLoginAt,
    },
    permissions: auth.permissions,
  });
});

authRoutes.post("/change-password", requireSession, async (c) => {
  const auth = c.get("auth");
  const { currentPassword, newPassword } = await readJson(c, z.object({ currentPassword: z.string().max(500), newPassword: z.string().max(500) }));
  if (!(await verifyPassword(currentPassword, auth.user.passwordHash))) {
    throw new HttpError(400, "Mot de passe actuel invalide", "invalid_current_password");
  }
  if (passwordProblem(newPassword)) {
    throw new HttpError(400, `Le mot de passe doit contenir entre ${PASSWORD_MIN_LENGTH} et 200 caractères`, "weak_password");
  }
  if (newPassword === currentPassword) throw new HttpError(400, "Le nouveau mot de passe doit être différent", "same_password");
  await db().update(schema.users).set({
    passwordHash: await hashPassword(newPassword),
    mustChangePassword: false,
    passwordChangedAt: new Date(),
    updatedAt: new Date(),
  }).where(eq(schema.users.id, auth.user.id));
  await revokeSessions(auth.user.id, auth.sessionId);
  await audit(c, "password_change", "user", auth.user.id);
  return c.json({ ok: true });
});

authRoutes.post("/totp/setup", requireSession, async (c) => {
  const { user } = c.get("auth");
  if (user.totpEnabled) throw new HttpError(400, "L'authentification à deux facteurs est déjà activée", "totp_already_enabled");
  const secret = newTotpSecret();
  await db().update(schema.users).set({ totpSecret: seal(secret), updatedAt: new Date() }).where(eq(schema.users.id, user.id));
  const otpauthUrl = totpUri(secret, user.email);
  return c.json({ secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }) });
});

authRoutes.post("/totp/enable", requireSession, async (c) => {
  const { user } = c.get("auth");
  const { code } = await readJson(c, z.object({ code: z.string().min(1).max(20) }));
  const secret = unseal(user.totpSecret);
  if (!secret) throw new HttpError(400, "Lancez d'abord la configuration", "totp_not_setup");
  const step = totpStep(secret, code);
  if (step === null) throw new HttpError(400, "Code invalide", "invalid_code");
  lastTotpStep.set(user.id, step);
  await db().update(schema.users).set({ totpEnabled: true, updatedAt: new Date() }).where(eq(schema.users.id, user.id));
  await audit(c, "totp_enable", "user", user.id);
  return c.json({ ok: true });
});

authRoutes.post("/totp/disable", requireSession, async (c) => {
  const { user, role } = c.get("auth");
  const { password } = await readJson(c, z.object({ password: z.string().max(500) }));
  if (role?.requireTotp) throw new HttpError(403, "Votre rôle exige l'authentification à deux facteurs", "totp_required");
  if (!(await verifyPassword(password, user.passwordHash))) throw new HttpError(400, "Mot de passe invalide", "invalid_password");
  await db().update(schema.users).set({ totpEnabled: false, totpSecret: null, updatedAt: new Date() }).where(eq(schema.users.id, user.id));
  await audit(c, "totp_disable", "user", user.id);
  return c.json({ ok: true });
});
