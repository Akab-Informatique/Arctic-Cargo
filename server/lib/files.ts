import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { HttpError } from "./http.ts";

export const MAX_FILE = 15 * 1024 * 1024;
export const MAX_PHOTO = 10 * 1024 * 1024;

type Kind = "image" | "image_or_pdf";
const EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "application/pdf": ".pdf" };

/** Detects the real type from magic bytes (the client-supplied type is never trusted). */
export function sniff(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 6 && b.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (b.length > 5 && b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  return null;
}

export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/^\.+/, "").trim().slice(0, 120);
  return cleaned || "fichier";
}

export async function saveUpload(
  value: unknown,
  kind: Kind,
  owner: { type: "trailer" | "model" | "document" | "customer" | "rental" | "booking_request"; id: string },
  userId: string | null,
  sortOrder = 0,
) {
  if (!(value instanceof File)) throw new HttpError(400, "Fichier manquant (champ `file`)", "file_required");
  const limit = kind === "image" ? MAX_PHOTO : MAX_FILE;
  if (value.size === 0) throw new HttpError(400, "Fichier vide", "file_empty");
  if (value.size > limit) throw new HttpError(413, `Fichier trop volumineux (max ${limit / 1024 / 1024} Mo)`, "file_too_large");
  const bytes = Buffer.from(await value.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime || (kind === "image" && mime === "application/pdf")) {
    throw new HttpError(400, kind === "image" ? "Image JPEG, PNG, WebP ou GIF requise" : "Image ou PDF requis", "file_type");
  }
  const storagePath = `${crypto.randomBytes(16).toString("hex")}${EXT[mime]}`;
  await fs.mkdir(config.uploadsDir, { recursive: true });
  await fs.writeFile(path.join(config.uploadsDir, storagePath), bytes, { flag: "wx" });
  try {
    const [row] = await db().insert(schema.files).values({
      ownerType: owner.type, ownerId: owner.id, originalName: cleanName(value.name), mime, size: bytes.length, storagePath, sortOrder, uploadedBy: userId,
    }).returning();
    return row;
  } catch (e) {
    await fs.rm(path.join(config.uploadsDir, storagePath), { force: true });
    throw e;
  }
}

function absPath(storagePath: string) {
  const p = path.resolve(config.uploadsDir, path.basename(storagePath));
  if (!p.startsWith(path.resolve(config.uploadsDir) + path.sep)) throw new HttpError(400, "Chemin invalide");
  return p;
}

export async function readFileBytes(storagePath: string): Promise<Buffer> {
  return fs.readFile(absPath(storagePath));
}

export async function removeFileRow(fileId: string | null | undefined) {
  if (!fileId) return;
  const [f] = await db().select().from(schema.files).where(eq(schema.files.id, fileId));
  if (!f) return;
  await db().delete(schema.files).where(eq(schema.files.id, fileId));
  await fs.rm(absPath(f.storagePath), { force: true });
}

export const fileMeta = (f: typeof schema.files.$inferSelect) => ({
  id: f.id, originalName: f.originalName, mime: f.mime, size: f.size, sortOrder: f.sortOrder, createdAt: f.createdAt,
});
