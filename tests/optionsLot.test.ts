import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { sql } from "drizzle-orm";
import { ADMIN, boot, publishBigZone } from "./helpers.ts";
import { DEFAULT_PRICING_CONFIG, optionsOf } from "../shared/pricingConfig.ts";
import { computePrice, paymentSummary } from "../server/lib/pricing.ts";
import { MAX_OPTION_QUANTITY, computeQuote, quotePdf, resolveOptions, rulesForConfig, saveQuote } from "../server/lib/quotes.ts";
import { linkAmount } from "../server/lib/stripe.ts";

const cfg = { ...DEFAULT_PRICING_CONFIG, rates: { ...DEFAULT_PRICING_CONFIG.rates, cardFeePct: 0 } };
const start = new Date("2035-03-05T15:00:00Z");
const end = (d: number) => new Date(start.getTime() + d * 86_400_000);

function pdfText(bytes: Buffer): string {
  const out: string[] = [];
  for (const m of bytes.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let s: string;
    try { s = zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { continue; }
    for (const line of s.split("\n")) if (/TJ|Tj/.test(line)) out.push([...line.matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join(""));
  }
  return out.join("\n");
}

describe("options catalog: extension cords and padlock", () => {
  it("ships the padlock at 8.95 $ per rental (0 or 1) after the extension cord", () => {
    const o = optionsOf(cfg);
    const padlock = o.find((x) => x.id === "padlock")!;
    expect(padlock).toMatchObject({ price: 8.95, billing: "flat", maxQuantity: 1, active: true });
    expect(padlock.sortOrder).toBeGreaterThan(o.find((x) => x.id === "extra-cable")!.sortOrder);
  });
  it("extension cords have no maximum quantity; the padlock stays at 1", () => {
    expect(resolveOptions(cfg, [{ id: "extra-cable", quantity: 40 }])[0]).toMatchObject({ quantity: 40, unitPrice: 100 });
    expect(() => resolveOptions(cfg, [{ id: "extra-cable", quantity: MAX_OPTION_QUANTITY + 1 }])).toThrow();
    expect(() => resolveOptions(cfg, [{ id: "padlock", quantity: 2 }])).toThrow();
    expect(resolveOptions(cfg, [{ id: "padlock", quantity: 1 }])[0].unitPrice).toBe(8.95);
  });
  it("quantities multiply in the engine, deposit and balance (the Stripe amounts)", () => {
    const rules = { ...rulesForConfig(cfg), cardFeePct: 0 };
    const sel = resolveOptions(cfg, [{ id: "extra-cable", quantity: 5 }, { id: "padlock", quantity: 1 }]);
    const none = computePrice({ startAt: start, endAt: end(3), rules });
    const p = computePrice({ startAt: start, endAt: end(3), rules, options: sel });
    const cord = p.lines.find((l) => l.optionId === "extra-cable")!;
    expect(cord).toMatchObject({ quantity: 5, unitAmount: 100, amount: 500 });
    expect(p.lines.find((l) => l.optionId === "padlock")!.amount).toBe(8.95);
    expect(p.optionsTotal).toBeCloseTo(508.95, 2);
    expect(p.subtotal).toBeCloseTo(none.subtotal + 508.95, 2);
    const fin = paymentSummary({ total: p.total, depositPct: rules.depositPct, startAt: start, balanceHoursBeforeStart: rules.balanceHoursBeforeStart, payments: [] });
    expect(linkAmount("deposit", fin)).toBeCloseTo(p.total * 0.25, 2);
    expect(linkAmount("balance", fin)).toBeCloseTo(p.total, 2);
  });
});

describe("options end to end (quote, public summary, PDF) and migration", () => {
  let t: Awaited<ReturnType<typeof boot>>;
  beforeAll(async () => {
    t = await boot();
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await t.db.insert(t.schema.users).values({ email: ADMIN.email, name: "Admin", roleId: await t.roleId("Administrateur"), passwordHash: await hashPassword(ADMIN.password) });
    await publishBigZone(await t.loggedIn(ADMIN.email, ADMIN.password));
  });
  it("quote, public summary and PDF carry the multiplied cord price", async () => {
    const req = { startAt: start, endAt: end(3), options: [{ id: "extra-cable", quantity: 3 }, { id: "padlock", quantity: 1 }] };
    const r = await computeQuote(req);
    if (r.outcome !== "priced") throw new Error("not priced");
    expect(r.breakdown.lines.find((l) => l.optionId === "extra-cable")).toMatchObject({ quantity: 3, amount: 300 });
    const row = await saveQuote(req, r, { source: "internal", language: "fr" });
    expect((row.inputs as { options: { id: string; quantity: number }[] }).options).toEqual(expect.arrayContaining([{ id: "extra-cable", quantity: 3 }]));
    const text = pdfText(await quotePdf(row, "fr", r.config));
    expect(text).toMatch(/Rallonge supplémentaire/);
    expect(text).toMatch(/300,00/);
    expect(text).toMatch(/Cadenas/);
  });
  it("public options are listed with the padlock after the cord", async () => {
    const r = await new t.Client().call("GET", "/public/options");
    const ids = (r.body as { id: string; maxQuantity: number }[]).map((o) => o.id);
    expect(ids.indexOf("padlock")).toBeGreaterThan(ids.indexOf("extra-cable"));
    expect((r.body as { id: string; maxQuantity: number }[]).find((o) => o.id === "extra-cable")!.maxQuantity).toBe(0);
  });
  it("migration 0023 moves the generator to the end, unlimits cords and adds the padlock to a legacy version", async () => {
    const file = fs.readFileSync(path.join(process.cwd(), "drizzle", "0023_options_padlock_cord_unlimited.sql"), "utf8");
    const legacy = { ...cfg, options: [
      { id: "generator", name: { fr: "Génératrice", en: "Generator" }, description: { fr: "", en: "" }, price: 75, billing: "flat", maxQuantity: 1, taxable: true, active: true, sortOrder: 5 },
      { id: "extra-cable", name: { fr: "Rallonge", en: "Cord" }, description: { fr: "", en: "" }, price: 100, billing: "flat", maxQuantity: 2, taxable: true, active: true, sortOrder: 20 },
    ] };
    await t.db.insert(t.schema.pricingVersions).values({ status: "draft", data: legacy as never, notes: "legacy" });
    for (const stmt of file.split("--> statement-breakpoint")) await t.db.execute(sql.raw(stmt));
    const [d] = await t.db.select().from(t.schema.pricingVersions).where(sql`status = 'draft'`);
    const opts = optionsOf(d.data);
    expect(opts.find((o) => o.id === "extra-cable")!.maxQuantity).toBe(0);
    expect(opts.find((o) => o.id === "padlock")).toMatchObject({ price: 8.95, maxQuantity: 1 });
    const sorted = [...opts].sort((a, b) => a.sortOrder - b.sortOrder).map((o) => o.id);
    expect(sorted[sorted.length - 1]).toBe("generator");
    // idempotent: running it again adds nothing
    for (const stmt of file.split("--> statement-breakpoint")) await t.db.execute(sql.raw(stmt));
    const [d2] = await t.db.select().from(t.schema.pricingVersions).where(sql`status = 'draft'`);
    expect(optionsOf(d2.data).filter((o) => o.id === "padlock")).toHaveLength(1);
  });
});
