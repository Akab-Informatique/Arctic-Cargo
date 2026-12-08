import { beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { boot } from "./helpers.ts";

const OUT = process.env.CONTRACT_PDF_OUT;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const hasPdftotext = spawnSync("pdftotext", ["-v"]).error === undefined;

function pageTexts(pdf: Buffer, pages: number): string[] {
  const tmp = path.join(os.tmpdir(), `ctr-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  fs.writeFileSync(tmp, pdf);
  try {
    return Array.from({ length: pages }, (_, i) => execFileSync("pdftotext", ["-f", String(i + 1), "-l", String(i + 1), "-layout", "-enc", "UTF-8", tmp, "-"], { encoding: "utf8" }));
  } finally { fs.rmSync(tmp, { force: true }); }
}

async function snapshot(lang: "fr" | "en") {
  const { contractBlocks } = await import("../server/lib/rentalDocs.ts");
  const t = (fr: string, e: string) => (lang === "en" ? e : fr);
  const rows = (...r: [string, string][]) => r.map(([k, v]) => ({ k, v }));
  return {
    v: 1 as const, lang, number: "LOC-ABCD1234", title: t("Contrat de location", "Rental agreement"), createdAt: new Date().toISOString(),
    sections: [
      { title: "Parties", rows: rows([t("Locateur", "Lessor"), "ARCTIC CARGO - 514-416-4500"], [t("Locataire", "Lessee"), "Sample Co"], ["Contact", "Jeanne Sample"], ["Email", "j@example.com"]) },
      { title: t("Remorque et période", "Trailer and period"), rows: rows([t("Remorque", "Trailer"), "53 pi - T-101"], [t("Début", "Start"), "2034-01-01"], [t("Fin", "End"), "2034-01-08"], [t("Adresse de livraison", "Delivery address"), "1 rue Test, Laval"]) },
      { title: t("Prix", "Price"), rows: rows(["Total", "1 000,00 $"], [t("Dépôt", "Deposit"), "300,00 $"]) },
      { title: t("Exonération et assurance", "Waiver and insurance"), rows: [], note: t("Exonération de 16 %.", "Waiver of 16%.") },
    ],
    blocks: contractBlocks(lang),
    insurance: { kind: "waiver" as const, pct: 16, amount: "160,00 $" },
    customer: { company: "Sample Co", contactName: "Jeanne Sample", email: "j@example.com" }, total: 1000,
  };
}

describe("contract PDF layout", () => {
  beforeAll(async () => { await boot(); });

  for (const lang of ["fr", "en"] as const) {
    it(`${lang}: compact, no blank page, details first, page numbers`, async () => {
      const { renderContractPdf } = await import("../server/lib/rentalDocs.ts");
      const { buildSignedPdf } = await import("../server/lib/contracts.ts");
      const snap = await snapshot(lang);
      const { pdf } = await renderContractPdf(snap);
      const signed = await buildSignedPdf(
        { snapshotPdf: pdf, snapshotSha256: "a".repeat(64), recipientEmail: "j@example.com" } as never, snap,
        { name: "Jeanne Signataire", company: "Sample Co", title: "Presidente", kind: "drawn" } as never, PNG,
        { signatureId: "SIG-TEST", signedAt: new Date(), ctx: { ip: "127.0.0.1", ua: "vitest" }, events: [] } as never,
      );
      if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, `contract-${lang}.pdf`), pdf); fs.writeFileSync(path.join(OUT, `contract-${lang}-signed.pdf`), signed); }
      const n = (await PDFDocument.load(pdf)).getPageCount();
      const ns = (await PDFDocument.load(signed)).getPageCount();
      console.log(`[contract ${lang}] pages=${n} signed=${ns}`);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(8);
      expect(ns).toBe(n + 1);
      if (!hasPdftotext) return;
      const texts = pageTexts(pdf, n);
      texts.forEach((p, i) => expect(p.replace(/Page \d+ (de|of) \d+/g, "").trim().length, `page ${i + 1} blank`).toBeGreaterThan(100));
      expect(texts[0]).toContain(lang === "fr" ? "Détails de la location" : "Rental details");
      expect(texts[n - 1]).toContain("Signature");
      texts.forEach((p, i) => expect(p).toContain(`Page ${i + 1} ${lang === "fr" ? "de" : "of"} ${n}`));
      pageTexts(signed, ns).forEach((p, i) => expect(p.trim().length, `signed page ${i + 1} blank`).toBeGreaterThan(100));
    });
  }
});
