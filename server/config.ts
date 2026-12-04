import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "..");
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile) && process.env.NODE_ENV !== "test") {
  try {
    process.loadEnvFile(envFile);
  } catch (e) {
    console.error("[config] .env illisible:", e instanceof Error ? e.message : e);
  }
}

const env = (k: string) => (process.env[k] ?? "").trim();
const bool = (k: string, dflt: boolean) => {
  const v = env(k).toLowerCase();
  return v ? v === "1" || v === "true" || v === "yes" : dflt;
};
const production = env("NODE_ENV") === "production";
const isPlaceholder = (v: string) => !v || /^change-?me/i.test(v);

const dataDir = path.resolve(ROOT, env("DATA_DIR") || ".data");

function appSecret(): string {
  const v = env("APP_SECRET");
  if (!isPlaceholder(v) && v.length >= 32) return v;
  if (production) throw new Error("APP_SECRET manquant ou trop court (openssl rand -hex 32)");
  const file = path.join(dataDir, "dev-secret");
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  return fs.readFileSync(file, "utf8").trim();
}

function dbConfig() {
  const url = env("DATABASE_URL");
  const host = env("POSTGRES_HOST");
  if (url || host) {
    const password = env("POSTGRES_PASSWORD");
    if (production && !url && isPlaceholder(password)) throw new Error("POSTGRES_PASSWORD manquant");
    return {
      kind: "postgres" as const,
      connection: url
        ? { connectionString: url }
        : { host, port: Number(env("POSTGRES_PORT") || 5432), database: env("POSTGRES_DB") || "arctic", user: env("POSTGRES_USER") || "arctic", password },
      pgliteDir: "",
    };
  }
  if (production) throw new Error("La production exige PostgreSQL (POSTGRES_HOST ou DATABASE_URL)");
  return { kind: "pglite" as const, connection: {}, pgliteDir: path.join(dataDir, "pglite") };
}

export const config = {
  root: ROOT,
  production,
  port: Number(env("PORT") || 3001),
  dataDir,
  uploadsDir: path.join(dataDir, "uploads"),
  /** Automatic pre-import backups (BACKUP_DIR, default DATA_DIR/backups). */
  backupDir: env("BACKUP_DIR") ? path.resolve(ROOT, env("BACKUP_DIR")) : path.join(dataDir, "backups"),
  backupMaxMb: Number(env("BACKUP_MAX_MB") || 100),
  distDir: path.join(ROOT, "dist"),
  secret: appSecret(),
  db: dbConfig(),
  cookieSecure: bool("COOKIE_SECURE", production),
  /** DEV_SKIP_TOTP=true: ignore the role 2FA requirement. Never honoured in production. */
  devSkipTotp: !production && bool("DEV_SKIP_TOTP", false),
  /** TRUST_PROXY: "false" (socket address), "cloudflare" (CF-Connecting-IP) or N (Nth X-Forwarded-For entry from the right). */
  trustProxy: env("TRUST_PROXY").toLowerCase() || "false",
  /** Origins allowed to embed the public booking pages in an iframe (CSP frame-ancestors). */
  embedOrigins: (env("PUBLIC_EMBED_ORIGINS") || "https://arctic-cargo.com https://www.arctic-cargo.com").split(/[\s,]+/).filter(Boolean),
  admin: {
    email: env("ADMIN_EMAIL"),
    name: env("ADMIN_NAME") || "Administrateur",
    password: env("ADMIN_PASSWORD"),
  },
};
