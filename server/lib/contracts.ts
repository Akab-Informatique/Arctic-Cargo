import { asUnitKind, withUnitWording } from "../../shared/unitKind.ts";
// In-portal e-signature of rental contracts + the hold / confirmation workflow.
// Strict owner rule: NOTHING here (nor any timer) ever releases or cancels a held rental by itself.
// The alerts below only raise badges and send reminder emails; only a staff action (releaseHold) frees the trailer.
import { loadCompany } from "./company.ts";
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import PDFDocument from "pdfkit";
import { PDFDocument as PdfLib } from "pdf-lib";
import { db, schema } from "../db/index.ts";
import { HttpError } from "./http.ts";
import { appUrl, markRequestAccepted } from "./booking.ts";
import { financeFor, readAllSettings } from "./finance.ts";
import { deliverEmail, parseRecipients, sendEmail } from "./mailer.ts";
import { requestCalendarSync } from "./calendarSync.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { contractSnapshotData, renderContractPdf, rentalDocContext, type ContractSnapshot } from "./rentalDocs.ts";

type Rental = typeof schema.rentals.$inferSelect;
type Sig = typeof schema.contractSignatures.$inferSelect;
const R = schema.rentals;
const S = schema.contractSignatures;
const E = schema.contractSignatureEvents;

export const SIGN_DEFAULT_DAYS = 7;
export const CODE_TTL_MS = 10 * 60_000;
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_MAX_SENDS = 5;
export const CODE_MIN_GAP_MS = 30_000;
export const PROOF_TTL_MS = 60 * 60_000;
export const MAX_SIGNATURE_BYTES = 200_000;
export const DEFAULT_HOLD_ALERT_HOURS = 48;
const DAY = 86400_000;

export type Ctx = { ip: string; ua: string };
const TZ = "America/Toronto";

// ── Helpers ──────────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const stamp = (d: Date, lang: string) => new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { dateStyle: "long", timeStyle: "medium", timeZone: TZ }).format(d);
const sigUrl = (lang: string, token: string) => `${appUrl()}/${lang === "en" ? "sign" : "signer"}/${token}`;
const codeHashOf = (sigId: string, code: string) => sha256(`${sigId}:${code}`);
const mailHtml = (paras: string[], button?: { href: string; label: string }) =>
  `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0D1C2C;max-width:560px">${paras.map((p) => `<p>${esc(p)}</p>`).join("")}${
    button ? `<p><a href="${esc(button.href)}" style="background:#0D1C2C;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">${esc(button.label)}</a></p><p style="font-size:12px;color:#666">${esc(button.href)}</p>` : ""}<p>Arctic Cargo</p></div>`;

export async function staffRecipients(): Promise<string[]> {
  return parseRecipients((await readAllSettings())["notify_new_rental_emails"]);
}

/** Audit entry written outside of a request (public signing, webhook, timers). */
export async function auditSystem(action: string, entity: string, entityId: string, detail: Record<string, unknown>, email = "system", ip = "") {
  try {
    await db().insert(schema.auditLog).values({ userId: null, userEmail: email, action, entity, entityId, detail, ip });
  } catch (e) {
    console.error("[audit] écriture impossible :", e instanceof Error ? e.message : e);
  }
}

export async function logEvent(signatureId: string, event: string, ctx: Ctx, detail: Record<string, unknown> = {}) {
  await db().insert(E).values({ signatureId, event, ip: ctx.ip.slice(0, 64), userAgent: ctx.ua.slice(0, 300), detail });
}

export function holdAlertHours(settings: Record<string, string>): number {
  const n = Number(settings.hold_alert_hours);
  return Number.isFinite(n) && n >= 1 && n <= 720 ? n : DEFAULT_HOLD_ALERT_HOURS;
}

// ── Send / resend / cancel ───────────────────────────────────────────────────
export type ContractBlock = "zero_total" | "cancelled" | "not_provisional" | "no_email";

export async function contractSendStatus(rentalId: string) {
  const c = await rentalDocContext(rentalId);
  const email = (c.customer?.email ?? "").trim();
  let reason: ContractBlock | null = null;
  if (c.rental.status === "cancelled") reason = "cancelled";
  else if (c.rental.status !== "tentative") reason = "not_provisional";
  else if (c.total <= 0) reason = "zero_total";
  else if (!email) reason = "no_email";
  return { canSend: reason === null, reason, email, language: c.lang, total: c.total };
}

const BLOCK_MESSAGE: Record<ContractBlock, string> = {
  zero_total: "Le total est de 0 $ : saisissez les prix avant d'envoyer le contrat",
  cancelled: "Location annulée",
  not_provisional: "Seule une location provisoire peut recevoir un contrat à signer",
  no_email: "Le client n'a pas de courriel",
};

/** Cancels every pending signature request of the rental (the links stop working). */
export async function cancelPendingSignatures(rentalId: string, ctx: Ctx, reason: string): Promise<number> {
  const rows = await db().update(S).set({ status: "cancelled" }).where(and(eq(S.rentalId, rentalId), eq(S.status, "pending"))).returning({ id: S.id });
  for (const r of rows) await logEvent(r.id, "cancelled", ctx, { reason });
  return rows.length;
}

/**
 * Creates a signature request (cancelling a previous pending one, which makes "resend" a rotation of the link):
 * frozen contract snapshot + PDF + SHA-256, single-use token (only its hash is stored), email to the customer.
 */
export async function sendContractForSignature(rentalId: string, userId: string, ctx: Ctx, opts: { resend?: boolean } = {}) {
  const st = await contractSendStatus(rentalId);
  if (st.reason) throw new HttpError(409, BLOCK_MESSAGE[st.reason], st.reason);
  const snap = await contractSnapshotData(rentalId);
  const { pdf } = await renderContractPdf(snap, (await loadCompany()).name);
  const token = randomToken(32);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SIGN_DEFAULT_DAYS * DAY);
  await cancelPendingSignatures(rentalId, ctx, opts.resend ? "resent" : "replaced");
  const [row] = await db().insert(S).values({
    rentalId, tokenHash: sha256(token), lang: snap.lang, recipientEmail: st.email, expiresAt, createdBy: userId,
    snapshot: snap as unknown as Record<string, unknown>, snapshotPdf: pdf, snapshotSha256: sha256Buf(pdf),
  }).returning();
  await db().update(R).set({ contractSentAt: now, heldAt: sql`coalesce(${R.heldAt}, ${now})`, updatedAt: now }).where(eq(R.id, rentalId));
  await logEvent(row.id, opts.resend ? "resent" : "sent", ctx, { to: st.email, expiresAt: expiresAt.toISOString(), snapshotSha256: row.snapshotSha256 });
  const fr = snap.lang !== "en";
  const url = sigUrl(snap.lang, token);
  const lines = fr
    ? [`Bonjour ${snap.customer.contactName || snap.customer.company},`, `Votre contrat de location Arctic Cargo (${snap.number}) est prêt. Lisez-le puis signez-le en ligne en quelques minutes : un code de vérification vous sera envoyé par courriel.`, `Ce lien est valide jusqu'au ${stamp(expiresAt, "fr")} et ne peut servir qu'une fois.`]
    : [`Hello ${snap.customer.contactName || snap.customer.company},`, `Your Arctic Cargo rental agreement (${snap.number}) is ready. Please read it and sign it online in a few minutes: a verification code will be emailed to you.`, `This link is valid until ${stamp(expiresAt, "en")} and can only be used once.`];
  const label = fr ? "Lire et signer le contrat" : "Review and sign the agreement";
  const mail = await deliverEmail({
    to: [st.email], subject: fr ? `Contrat de location à signer - ${snap.number}` : `Rental agreement to sign - ${snap.number}`,
    text: `${lines.join("\n\n")}\n\n${url}\n\nArctic Cargo`, html: mailHtml(lines, { href: url, label }), context: `contract_sign:${rentalId}`, footer: true, lang: snap.lang,
  });
  if (mail.status === "failed") {
    await cancelPendingSignatures(rentalId, ctx, "mail_failed");
    throw new HttpError(409, "L'envoi du courriel a échoué", "mail_failed");
  }
  return { signatureId: row.id, sentTo: st.email, expiresAt, resend: !!opts.resend, mail: mail.status };
}

const sha256Buf = (b: Buffer | Uint8Array) => crypto.createHash("sha256").update(b).digest("hex");

// ── Public side ──────────────────────────────────────────────────────────────
export async function findByToken(token: string): Promise<Sig | null> {
  if (!/^[A-Za-z0-9_-]{40,128}$/.test(token)) return null;
  const h = sha256(token);
  const [row] = await db().select().from(S).where(eq(S.tokenHash, h));
  return row && safeEqual(row.tokenHash, h) ? row : null;
}

export const effectiveStatus = (s: Pick<Sig, "status" | "expiresAt">): "pending" | "signed" | "cancelled" | "expired" =>
  s.status === "pending" && s.expiresAt.getTime() <= Date.now() ? "expired" : s.status;

/** The link as the customer sees it: never contains hashes, codes or signature images. */
export function publicView(s: Sig) {
  const snap = s.snapshot as unknown as ContractSnapshot;
  return {
    status: effectiveStatus(s), lang: s.lang, number: snap.number, title: snap.title, expiresAt: s.expiresAt, signedAt: s.signedAt, signatureId: s.signatureId,
    emailHint: maskEmail(s.recipientEmail), verified: !!s.verifiedAt && !!s.proofHash && s.status === "pending",
    codeSent: !!s.codeHash && !!s.codeExpiresAt && s.codeExpiresAt.getTime() > Date.now(), codeLocked: s.codeAttempts >= CODE_MAX_ATTEMPTS && !!s.codeHash,
    contract: { sections: snap.sections, blocks: snap.blocks, insurance: snap.insurance, customer: { company: snap.customer.company, contactName: snap.customer.contactName } },
    snapshotSha256: s.snapshotSha256,
  };
}

const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, (_m, a: string, b: string) => `${a}***${b}`);

/** Throws when the link cannot be used any more (expired, cancelled, already signed). */
export function assertOpen(s: Sig) {
  const st = effectiveStatus(s);
  if (st === "signed") throw new HttpError(409, "Ce contrat est déjà signé", "already_signed");
  if (st === "cancelled") throw new HttpError(410, "Ce lien n'est plus valide", "cancelled");
  if (st === "expired") throw new HttpError(410, "Ce lien a expiré", "expired");
}

export async function sendCode(s: Sig, ctx: Ctx) {
  assertOpen(s);
  const now = Date.now();
  if (s.codeSends >= CODE_MAX_SENDS) throw new HttpError(429, "Nombre maximal de codes atteint : demandez un nouveau lien à Arctic Cargo", "code_cap");
  if (s.codeSentAt && now - s.codeSentAt.getTime() < CODE_MIN_GAP_MS) throw new HttpError(429, "Patientez quelques secondes avant de demander un nouveau code", "code_too_soon");
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await db().update(S).set({ codeHash: codeHashOf(s.id, code), codeExpiresAt: new Date(now + CODE_TTL_MS), codeAttempts: 0, codeSends: s.codeSends + 1, codeSentAt: new Date(now), proofHash: null, verifiedAt: null }).where(eq(S.id, s.id));
  const fr = s.lang !== "en";
  const lines = fr
    ? [`Votre code de vérification pour signer le contrat ${(s.snapshot as unknown as ContractSnapshot).number} : ${code}`, "Il est valide 10 minutes. Si vous n'avez pas demandé ce code, ignorez ce courriel."]
    : [`Your verification code to sign agreement ${(s.snapshot as unknown as ContractSnapshot).number}: ${code}`, "It is valid for 10 minutes. If you did not request this code, ignore this email."];
  const r = await deliverEmail({ to: [s.recipientEmail], subject: fr ? "Code de vérification - signature du contrat" : "Verification code - agreement signature", text: lines.join("\n\n"), html: mailHtml(lines), context: `contract_code:${s.rentalId}`, footer: true, lang: s.lang });
  await logEvent(s.id, "code_sent", ctx, { mail: r.status, sends: s.codeSends + 1 });
  if (r.status === "failed") throw new HttpError(502, "Le courriel n'a pas pu être envoyé, réessayez dans un instant", "mail_failed");
  return { sent: true, sendsLeft: CODE_MAX_SENDS - (s.codeSends + 1), expiresInSeconds: CODE_TTL_MS / 1000 };
}

/** Checks the 6-digit code (max 5 tries per code; single use). Returns the proof the signing request must carry. */
export async function verifyCode(s: Sig, code: string, ctx: Ctx) {
  assertOpen(s);
  if (!s.codeHash || !s.codeExpiresAt) throw new HttpError(409, "Demandez d'abord un code", "no_code");
  if (s.codeExpiresAt.getTime() <= Date.now()) throw new HttpError(410, "Ce code a expiré, demandez-en un nouveau", "code_expired");
  if (s.codeAttempts >= CODE_MAX_ATTEMPTS) throw new HttpError(423, "Trop d'essais : demandez un nouveau code", "code_locked");
  // Count the attempt first (atomically) so parallel guesses cannot exceed the cap.
  const [upd] = await db().update(S).set({ codeAttempts: sql`${S.codeAttempts} + 1` }).where(and(eq(S.id, s.id), sql`${S.codeAttempts} < ${CODE_MAX_ATTEMPTS}`)).returning({ n: S.codeAttempts });
  if (!upd) throw new HttpError(423, "Trop d'essais : demandez un nouveau code", "code_locked");
  if (!safeEqual(codeHashOf(s.id, code), s.codeHash)) {
    await logEvent(s.id, "code_failed", ctx, { attempt: upd.n });
    throw new HttpError(400, "Code invalide", "bad_code", { attemptsLeft: Math.max(0, CODE_MAX_ATTEMPTS - upd.n) });
  }
  const proof = randomToken(32);
  await db().update(S).set({ codeHash: null, proofHash: sha256(proof), verifiedAt: new Date() }).where(eq(S.id, s.id));
  await logEvent(s.id, "code_verified", ctx, {});
  return { proof };
}

export type SignInput = {
  proof: string; name: string; company: string; title: string; authorized: boolean; consent: boolean; insuranceAck: boolean;
  kind: "drawn" | "typed"; signaturePng?: string;
};

/** Decodes a `data:image/png;base64,` URL: PNG only, at most ~200 KB, sane dimensions. */
export function decodeSignaturePng(dataUrl: string): Buffer {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m || m[1].length > Math.ceil(MAX_SIGNATURE_BYTES * 4 / 3) + 8) throw new HttpError(400, "Signature invalide ou trop volumineuse (PNG, 200 Ko maximum)", "bad_signature_image");
  const buf = Buffer.from(m[1], "base64");
  const png = buf.length > 33 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!png || buf.length > MAX_SIGNATURE_BYTES) throw new HttpError(400, "Signature invalide ou trop volumineuse (PNG, 200 Ko maximum)", "bad_signature_image");
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (!w || !h || w > 2000 || h > 1000) throw new HttpError(400, "Dimensions de signature invalides", "bad_signature_image");
  return buf;
}

export async function signContract(s: Sig, input: SignInput, ctx: Ctx) {
  assertOpen(s);
  const snap = s.snapshot as unknown as ContractSnapshot;
  if (!s.proofHash || !s.verifiedAt || !safeEqual(sha256(input.proof), s.proofHash)) throw new HttpError(403, "Vérifiez d'abord votre identité avec le code reçu par courriel", "not_verified");
  if (Date.now() - s.verifiedAt.getTime() > PROOF_TTL_MS) throw new HttpError(403, "La vérification a expiré, demandez un nouveau code", "verification_expired");
  if (!input.consent) throw new HttpError(400, "Le consentement à signer électroniquement est requis", "consent_required");
  if (!input.insuranceAck) throw new HttpError(400, "Vous devez accuser réception du choix d'assurance", "insurance_ack_required");
  if (input.company.trim() && !input.authorized) throw new HttpError(400, "Vous devez confirmer être autorisé(e) à signer pour cette entreprise", "authority_required");
  const png = input.kind === "drawn" ? decodeSignaturePng(input.signaturePng ?? "") : null;

  const signatureId = `SIG-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const signedAt = new Date();
  const events = await db().select().from(E).where(eq(E.signatureId, s.id)).orderBy(asc(E.at));
  let signedPdf: Buffer;
  try {
    signedPdf = await buildSignedPdf(s, snap, { ...input, name: input.name.trim(), company: input.company.trim(), title: input.title.trim() }, png, { signatureId, signedAt, ctx, events });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("[contrat] PDF signé impossible :", e instanceof Error ? e.message : e);
    throw new HttpError(400, "Signature illisible : redessinez-la ou utilisez la signature tapée", "bad_signature_image");
  }
  // Single use: only the request that flips pending -> signed wins.
  const [won] = await db().update(S).set({
    status: "signed", signatureId, signedAt, signerName: input.name.trim(), signerCompany: input.company.trim(), signerTitle: input.title.trim(), signatureKind: input.kind,
    signaturePng: png, signIp: ctx.ip, signUserAgent: ctx.ua.slice(0, 300), signedPdf, signedPdfSha256: sha256Buf(signedPdf), proofHash: null,
  }).where(and(eq(S.id, s.id), eq(S.status, "pending"))).returning({ id: S.id });
  if (!won) throw new HttpError(409, "Ce contrat est déjà signé", "already_signed");
  await logEvent(s.id, "signed", ctx, { signatureId, kind: input.kind, signedPdfSha256: sha256Buf(signedPdf) });
  await db().update(R).set({ contractSignedAt: signedAt, updatedAt: signedAt }).where(eq(R.id, s.rentalId));
  await auditSystem("contract_signed", "rental", s.rentalId, { signatureId, signer: input.name.trim(), ip: ctx.ip, signedPdfSha256: sha256Buf(signedPdf) }, `signataire:${s.recipientEmail}`, ctx.ip);

  const fr = s.lang !== "en";
  const filename = `${fr ? "Contrat-signe" : "Signed-agreement"}-${snap.number}.pdf`;
  const attach = [{ filename, content: signedPdf, contentType: "application/pdf" }];
  const custLines = fr
    ? [`Merci ${input.name.trim()}, votre contrat ${snap.number} est signé.`, `Vous trouverez en pièce jointe la copie signée (identifiant de signature ${signatureId}).`]
    : [`Thank you ${input.name.trim()}, your agreement ${snap.number} is signed.`, `Attached is the signed copy (signature ID ${signatureId}).`];
  await deliverEmail({ to: [s.recipientEmail], subject: fr ? `Contrat signé - ${snap.number}` : `Signed agreement - ${snap.number}`, text: custLines.join("\n\n"), html: mailHtml(custLines), attachments: attach, context: `contract_signed:${s.rentalId}`, footer: true, lang: snap.lang }).catch(() => undefined);
  const staff = await staffRecipients();
  if (staff.length) {
    await sendEmail({
      to: staff, subject: `Contrat signé : ${snap.customer.company} - ${snap.number}`, attachments: attach, context: `contract_signed_staff:${s.rentalId}`,
      text: [`Le contrat ${snap.number} a été signé par ${input.name.trim()} (${input.company.trim() || snap.customer.company}).`, `Identifiant : ${signatureId}`, `Location : ${appUrl()}/rentals/${s.rentalId}`].join("\n"),
    }).catch(() => undefined);
  }
  await evaluateConfirmation(s.rentalId, { email: "signature", source: "contract_signed" });
  return { signed: true, signatureId, signedAt };
}

export async function buildSignedPdf(
  s: Sig, snap: ContractSnapshot, i: SignInput, png: Buffer | null,
  m: { signatureId: string; signedAt: Date; ctx: Ctx; events: (typeof E.$inferSelect)[] },
): Promise<Buffer> {
  const fr = snap.lang !== "en";
  const t = (a: string, b: string) => (fr ? a : b);
  const page = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 50, info: { Title: `${t("Page de signature", "Signature page")} ${snap.number}`, Author: "Arctic Cargo" } });
    const chunks: Buffer[] = [];
    doc.on("data", (x: Buffer) => chunks.push(x));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const kv = (k: string, v: string) => {
      const y = doc.y;
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#333").text(k, 50, y, { width: 150 });
      const ya = doc.y;
      doc.font("Helvetica").text(v || "-", 205, y, { width: 357 });
      doc.y = Math.max(doc.y, ya);
      doc.moveDown(0.35);
    };
    doc.fillColor("#0D1C2C").font("Helvetica-Bold").fontSize(20).text("Arctic Cargo");
    doc.font("Helvetica").fontSize(14).text(t("Page de signature électronique", "Electronic signature page"));
    doc.fontSize(10).fillColor("#555").text(`${t("Contrat", "Agreement")} ${snap.number}`).moveDown(1);
    doc.font("Helvetica-Bold").fontSize(11).fillColor("#0D1C2C").text(t("Signature du locataire", "Lessee's signature")).moveDown(0.4);
    const boxY = doc.y;
    doc.rect(50, boxY, 300, 90).strokeColor("#999").lineWidth(0.6).stroke();
    if (png) doc.image(png, 55, boxY + 5, { fit: [290, 80], align: "center", valign: "center" });
    else doc.font("Times-Italic").fontSize(26).fillColor("#111").text(i.name, 58, boxY + 30, { width: 284, lineBreak: false });
    doc.y = boxY + 100;
    doc.font("Helvetica").fontSize(9).fillColor("#333");
    kv(t("Nom légal complet", "Full legal name"), i.name);
    kv(t("Entreprise", "Company"), i.company);
    kv(t("Titre", "Title"), i.title);
    if (i.company) kv(t("Autorité", "Authority"), t("Déclare être autorisé(e) à signer pour cette entreprise.", "States being authorized to sign for this company."));
    kv(t("Consentement", "Consent"), t("Consent à signer électroniquement ce contrat.", "Consents to sign this agreement electronically."));
    kv(t("Assurance", "Insurance"), snap.insurance.kind === "own_proof" ? t("Preuve d'assurance du locataire (reçu et accusé).", "Lessee's own proof of insurance (acknowledged).") : t(`Exonération de ${snap.insurance.pct} % (reçu et accusé).`, `${snap.insurance.pct}% waiver (acknowledged).`));
    kv(t("Date et heure", "Date and time"), `${stamp(m.signedAt, snap.lang)} (${TZ})`);
    kv(t("Adresse IP", "IP address"), m.ctx.ip || "-");
    kv(t("Agent utilisateur", "User agent"), m.ctx.ua.slice(0, 200));
    kv(t("Vérification d'identité", "Identity verification"), t(`Code courriel vérifié (${maskEmail(s.recipientEmail)})`, `Email code verified (${maskEmail(s.recipientEmail)})`));
    kv(t("Type de signature", "Signature type"), i.kind === "drawn" ? t("Dessinée", "Drawn") : t("Nom tapé", "Typed name"));
    kv(t("Empreinte du contrat (SHA-256)", "Agreement hash (SHA-256)"), s.snapshotSha256);
    kv(t("Identifiant de signature", "Signature ID"), m.signatureId);
    doc.moveDown(0.8).font("Helvetica-Bold").fontSize(10).fillColor("#0D1C2C").text(t("Journal des événements", "Event log")).moveDown(0.3);
    const label: Record<string, string> = fr
      ? { sent: "Contrat envoyé", resent: "Contrat renvoyé", opened: "Lien ouvert", code_sent: "Code envoyé", code_verified: "Code vérifié", code_failed: "Code erroné" }
      : { sent: "Agreement sent", resent: "Agreement resent", opened: "Link opened", code_sent: "Code sent", code_verified: "Code verified", code_failed: "Wrong code" };
    for (const e of m.events.slice(-25)) kv(label[e.event] ?? e.event, `${stamp(e.at, snap.lang)}${e.ip ? ` - ${e.ip}` : ""}`);
    kv(t("Contrat signé", "Agreement signed"), `${stamp(m.signedAt, snap.lang)} - ${m.ctx.ip || "-"}`);
    doc.end();
  });
  const merged = await PdfLib.load(s.snapshotPdf);
  const extra = await PdfLib.load(page);
  for (const p of await merged.copyPages(extra, extra.getPageIndices())) merged.addPage(p);
  return Buffer.from(await merged.save());
}

/** Refuses to serve a PDF whose bytes no longer match the SHA-256 recorded when it was frozen / signed. */
function assertIntact(pdf: Buffer, expected: string | null) {
  if (!expected || sha256Buf(pdf) !== expected) {
    console.error("[contrat] intégrité du PDF compromise");
    throw new HttpError(500, "Intégrité du document compromise", "integrity");
  }
}

export async function downloadFor(s: Sig, ctx: Ctx): Promise<{ pdf: Buffer; filename: string }> {
  const st = effectiveStatus(s);
  if (st === "expired" || st === "cancelled") throw new HttpError(410, "Ce lien n'est plus valide", st);
  const snap = s.snapshot as unknown as ContractSnapshot;
  await logEvent(s.id, "downloaded", ctx, { signed: st === "signed" });
  if (st === "signed" && s.signedPdf) assertIntact(s.signedPdf, s.signedPdfSha256);
  else assertIntact(s.snapshotPdf, s.snapshotSha256);
  if (st === "signed" && s.signedPdf) return { pdf: s.signedPdf, filename: `${s.lang === "en" ? "Signed-agreement" : "Contrat-signe"}-${snap.number}.pdf` };
  return { pdf: s.snapshotPdf, filename: `${s.lang === "en" ? "Agreement" : "Contrat"}-${snap.number}.pdf` };
}

// ── Staff view ───────────────────────────────────────────────────────────────
export async function contractOverview(rentalId: string) {
  const [rental] = await db().select().from(R).where(eq(R.id, rentalId));
  if (!rental) throw new HttpError(404, "Introuvable", "not_found");
  const cols = {
    id: S.id, status: S.status, lang: S.lang, recipientEmail: S.recipientEmail, expiresAt: S.expiresAt, createdAt: S.createdAt, snapshotSha256: S.snapshotSha256,
    signatureId: S.signatureId, signedAt: S.signedAt, signerName: S.signerName, signerCompany: S.signerCompany, signerTitle: S.signerTitle, signatureKind: S.signatureKind,
    signedPdfSha256: S.signedPdfSha256, signIp: S.signIp,
  };
  const sigs = await db().select(cols).from(S).where(eq(S.rentalId, rentalId)).orderBy(desc(S.createdAt)).limit(10);
  const latest = sigs[0] ?? null;
  const events = latest ? await db().select().from(E).where(eq(E.signatureId, latest.id)).orderBy(asc(E.at)) : [];
  const settings = await readAllSettings();
  const alert = holdAlertOf(rental, holdAlertHours(settings));
  const send = await contractSendStatus(rentalId);
  return {
    heldAt: rental.heldAt, contractSentAt: rental.contractSentAt, contractSignedAt: rental.contractSignedAt, depositPaidAt: rental.depositPaidAt, holdExtendedAt: rental.holdExtendedAt,
    confirmed: rental.status !== "tentative" && rental.status !== "cancelled", status: rental.status,
    latest: latest ? { ...latest, status: effectiveStatus(latest) } : null,
    events: events.map((e) => ({ id: e.id, at: e.at, event: e.event, ip: e.ip, userAgent: e.userAgent })),
    alert, alertHours: holdAlertHours(settings), send,
  };
}

export async function signedPdfOf(rentalId: string) {
  const [row] = await db().select({ pdf: S.signedPdf, snap: S.snapshot, sha: S.signedPdfSha256 }).from(S).where(and(eq(S.rentalId, rentalId), eq(S.status, "signed"))).orderBy(desc(S.signedAt)).limit(1);
  if (!row?.pdf) throw new HttpError(404, "Aucun contrat signé", "not_found");
  assertIntact(row.pdf, row.sha);
  return { pdf: row.pdf, filename: `Contrat-signe-${(row.snap as unknown as ContractSnapshot).number}.pdf` };
}

// ── Hold alerts (never a release) ────────────────────────────────────────────
export type HoldAlert = { contractUnsignedHours: number | null; depositUnpaidHours: number | null };

/** Badge data for a held rental that is still missing the signature and/or the deposit past `thresholdHours`. null = nothing to flag. */
export function holdAlertOf(r: Pick<Rental, "status" | "heldAt" | "contractSentAt" | "contractSignedAt" | "depositPaidAt" | "holdExtendedAt">, thresholdHours: number, now = new Date()): HoldAlert | null {
  if (r.status !== "tentative" || !r.heldAt) return null;
  const ext = r.holdExtendedAt?.getTime() ?? 0;
  const hours = (from: Date) => Math.floor((now.getTime() - Math.max(from.getTime(), ext)) / 3600_000);
  const contract = !r.contractSignedAt ? hours(r.contractSentAt ?? r.heldAt) : null;
  const deposit = !r.depositPaidAt ? hours(r.heldAt) : null;
  const out = { contractUnsignedHours: contract != null && contract >= thresholdHours ? contract : null, depositUnpaidHours: deposit != null && deposit >= thresholdHours ? deposit : null };
  return out.contractUnsignedHours == null && out.depositUnpaidHours == null ? null : out;
}

export async function heldRentalAlerts(now = new Date()) {
  const threshold = holdAlertHours(await readAllSettings());
  const rows = await db().select({ r: R, company: schema.customers.company, unit: schema.trailers.unitNumber, kind: schema.trailerModels.kind }).from(R)
    .innerJoin(schema.customers, eq(schema.customers.id, R.customerId)).innerJoin(schema.trailers, eq(schema.trailers.id, R.trailerId))
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId))
    .where(and(eq(R.status, "tentative"), isNotNull(R.heldAt))).orderBy(asc(R.heldAt));
  return rows.flatMap((x) => {
    const a = holdAlertOf(x.r, threshold, now);
    return a ? [{ rentalId: x.r.id, company: x.company, unit: x.unit, kind: asUnitKind(x.kind), startAt: x.r.startAt, ...a }] : [];
  });
}

/**
 * Raises the staff reminder email (at most once a day per rental). It ONLY emails and stamps `holdAlertSentAt`:
 * it never changes a rental status, never touches trailer periods and never deletes anything.
 */
export async function sendHoldAlertReminders(now = new Date()): Promise<{ checked: number; alerted: number }> {
  const alerts = await heldRentalAlerts(now);
  const to = await staffRecipients();
  let alerted = 0;
  for (const a of alerts) {
    const [r] = await db().select({ at: R.holdAlertSentAt }).from(R).where(eq(R.id, a.rentalId));
    if (r?.at && now.getTime() - r.at.getTime() < DAY) continue;
    const w = (s: string) => withUnitWording(s, a.kind, "fr");
    const lines = [w(`Une location retenue attend toujours une action du client (la remorque reste retenue : rien n'est libéré automatiquement).`), "",
      `Client : ${a.company}`, w(`Remorque : ${a.unit}`),
      a.contractUnsignedHours != null ? `Contrat non signé depuis ${a.contractUnsignedHours} h` : "", a.depositUnpaidHours != null ? `Dépôt non payé depuis ${a.depositUnpaidHours} h` : "",
      "", `Location : ${appUrl()}/rentals/${a.rentalId}`, w(`Actions possibles : relancer le client, prolonger ou libérer la remorque.`)].filter((l, i, arr) => l !== "" || arr[i - 1] !== "");
    if (to.length) await sendEmail({ to, subject: `Retenue en attente : ${a.company} - ${a.unit}`, text: lines.join("\n"), context: `hold_alert:${a.rentalId}` });
    await db().update(R).set({ holdAlertSentAt: now }).where(eq(R.id, a.rentalId));
    alerted++;
  }
  return { checked: alerts.length, alerted };
}

let alertTimer: NodeJS.Timeout | undefined;
export function startHoldAlerts() {
  if (alertTimer) return;
  const run = () => sendHoldAlertReminders().catch((e) => console.error("[retenues] rappels :", e));
  setTimeout(run, 90_000).unref();
  alertTimer = setInterval(run, 3600_000);
  alertTimer.unref();
}

// ── Staff hold actions ───────────────────────────────────────────────────────
/** Prolonger: restarts the alert clock (and re-opens the signing window of a pending request). */
export async function extendHold(rentalId: string) {
  const [r] = await db().select().from(R).where(eq(R.id, rentalId));
  if (!r) throw new HttpError(404, "Introuvable", "not_found");
  if (r.status !== "tentative") throw new HttpError(409, "Seule une retenue (location provisoire) peut être prolongée", "not_held");
  const now = new Date();
  await db().update(R).set({ holdExtendedAt: now, holdAlertSentAt: null, heldAt: sql`coalesce(${R.heldAt}, ${now})`, updatedAt: now }).where(eq(R.id, rentalId));
  await db().update(S).set({ expiresAt: new Date(now.getTime() + SIGN_DEFAULT_DAYS * DAY) }).where(and(eq(S.rentalId, rentalId), eq(S.status, "pending")));
  return { extendedAt: now };
}

/** Libérer la remorque: the ONLY way a held rental is cancelled. Always initiated by a staff member, with a reason. */
export async function releaseHold(rentalId: string, reason: string, ctx: Ctx) {
  const why = reason.trim();
  if (!why) throw new HttpError(400, "Une raison est requise pour libérer la remorque", "reason_required");
  const [r] = await db().select().from(R).where(eq(R.id, rentalId));
  if (!r) throw new HttpError(404, "Introuvable", "not_found");
  if (r.status !== "tentative") throw new HttpError(409, "Seule une retenue (location provisoire) peut être libérée", "not_held");
  const now = new Date();
  await db().transaction(async (tx) => {
    await tx.update(R).set({ status: "cancelled", notes: `${r.notes ? `${r.notes}\n` : ""}Retenue libérée le ${now.toISOString().slice(0, 10)} : ${why}`, updatedAt: now }).where(and(eq(R.id, rentalId), eq(R.status, "tentative")));
    await tx.delete(schema.trailerPeriods).where(eq(schema.trailerPeriods.rentalId, rentalId));
  });
  await cancelPendingSignatures(rentalId, ctx, "hold_released");
  void requestCalendarSync(rentalId);
  return { releasedAt: now };
}

// ── Held / deposit / confirmation ────────────────────────────────────────────
/** Marks a rental as held ("Retenue") when it is created from a booking request. No-op once set or when not provisional. */
export async function markHeld(rentalId: string) {
  await db().update(R).set({ heldAt: new Date() }).where(and(eq(R.id, rentalId), eq(R.status, "tentative"), sql`${R.heldAt} is null`));
}

/** Keeps `depositPaidAt` in step with the recorded payments (Stripe webhook and manual payments), then tries to confirm. */
export async function syncDepositPaid(rentalId: string, paidAt?: Date) {
  const [r] = await db().select().from(R).where(eq(R.id, rentalId));
  if (!r) return;
  const fin = (await financeFor([r])).get(rentalId);
  const covered = !!fin && (fin.paymentStatus === "deposit_paid" || fin.paymentStatus === "paid");
  if (covered && !r.depositPaidAt) await db().update(R).set({ depositPaidAt: paidAt ?? new Date(), updatedAt: new Date() }).where(eq(R.id, rentalId));
  else if (!covered && r.depositPaidAt && r.status === "tentative") await db().update(R).set({ depositPaidAt: null, updatedAt: new Date() }).where(eq(R.id, rentalId));
  if (covered) await evaluateConfirmation(rentalId, { email: "stripe", source: "deposit_paid" });
}

/**
 * Both `contractSignedAt` and `depositPaidAt` set on a provisional rental -> Confirmée (either order).
 * The linked booking request becomes `accepted`, staff are notified and the audit log is written.
 */
export async function evaluateConfirmation(rentalId: string, actor: { email: string; source: string }): Promise<boolean> {
  const [done] = await db().update(R).set({ status: "confirmed", updatedAt: new Date() })
    .where(and(eq(R.id, rentalId), eq(R.status, "tentative"), isNotNull(R.contractSignedAt), isNotNull(R.depositPaidAt))).returning();
  if (!done) return false;
  const [req] = await db().select().from(schema.bookingRequests).where(and(eq(schema.bookingRequests.rentalId, rentalId), inArray(schema.bookingRequests.status, ["new", "expired"])));
  if (req) await markRequestAccepted(req.id, null);
  await auditSystem("status", "rental", rentalId, { from: "tentative", to: "confirmed", via: "contract_signed_and_deposit_paid", trigger: actor.source }, actor.email);
  void requestCalendarSync(rentalId); // delivery + pickup events, in the background
  try {
    const to = await staffRecipients();
    if (to.length) {
      const [c] = await db().select({ company: schema.customers.company }).from(schema.customers).where(eq(schema.customers.id, done.customerId));
      await sendEmail({
        to, subject: `Location confirmée : ${c?.company ?? ""} (contrat signé et dépôt payé)`, context: `rental_confirmed:${rentalId}`,
        text: [`La location est confirmée : le contrat est signé et le dépôt est payé.`, "", `Client : ${c?.company ?? ""}`, `Location : ${appUrl()}/rentals/${rentalId}`].join("\n"),
      });
    }
  } catch (e) {
    console.error("[contrat] notification de confirmation impossible :", e instanceof Error ? e.message : e);
  }
  return true;
}

