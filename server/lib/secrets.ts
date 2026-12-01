import crypto from "node:crypto";
import { config } from "../config.ts";
import { HttpError } from "./http.ts";

/**
 * Integration secrets at rest: AES-256-GCM with the key from APP_ENCRYPTION_KEY (32 bytes, base64).
 * Outside production, a key derived from APP_SECRET is used when the variable is empty.
 */
function encryptionKey(): Buffer {
  const raw = (process.env.APP_ENCRYPTION_KEY ?? "").trim();
  if (raw) {
    const buf = Buffer.from(raw, "base64");
    if (buf.length !== 32) throw new HttpError(500, "APP_ENCRYPTION_KEY doit contenir 32 octets en base64", "encryption_key_invalid");
    return buf;
  }
  if (config.production) throw new HttpError(500, "APP_ENCRYPTION_KEY manquant (openssl rand -base64 32)", "encryption_key_missing");
  return crypto.createHash("sha256").update(`arctic-integrations:${config.secret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `e1.${Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url")}`;
}

export function decryptSecret(sealed: string | null | undefined): string | null {
  if (!sealed?.startsWith("e1.")) return null;
  try {
    const raw = Buffer.from(sealed.slice(3), "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** "••••1234" for display (never the secret itself). */
export const maskSecret = (plain: string | null) => (plain ? `••••${plain.slice(-4)}` : null);
