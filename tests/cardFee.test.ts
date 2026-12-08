import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, applyOverrides, computePrice, type ResolvedOption } from "../server/lib/pricing.ts";

// Hidden card-fee markup: included in every computed amount before taxes, never exposed.
const start = new Date("2027-03-01T14:00:00Z");
const end = new Date(start.getTime() + 7 * 86400_000);
const opt: ResolvedOption = { id: "o", name: { fr: "O", en: "O" }, unitPrice: 50, billing: "flat", quantity: 2, taxable: true };
const at = (fee: number, extra = {}) => computePrice({ startAt: start, endAt: end, rules: { ...DEFAULT_RULES, cardFeePct: fee }, deliveryFee: 150, options: [opt], ...extra });
const amt = (b: ReturnType<typeof at>, k: string) => b.lines.find((l) => l.kind === k)!.amount;

describe("card fee markup", () => {
  it("0 % gives the old prices", () => {
    const b = at(0);
    expect([amt(b, "base"), amt(b, "cleaning"), amt(b, "insurance"), amt(b, "delivery"), amt(b, "option")]).toEqual([700, 60, 112, 150, 100]);
  });
  it("3 % applies to rental, cleaning, delivery and options; insurance follows the marked-up rental", () => {
    const b = at(3);
    expect(amt(b, "base")).toBe(721);
    expect(amt(b, "cleaning")).toBe(61.8);
    expect(amt(b, "delivery")).toBe(154.5);
    expect(amt(b, "option")).toBe(103);
    expect(b.lines.find((l) => l.kind === "option")!.unitAmount).toBe(51.5);
    expect(amt(b, "insurance")).toBe(115.36);
    expect(b.rentalBase).toBe(721);
    expect(b.subtotal).toBeCloseTo(721 + 61.8 + 115.36 + 154.5 + 103, 2);
  });
  it("applies to months and season, and never leaks in the breakdown rules", () => {
    const m = computePrice({ startAt: start, endAt: new Date(start.getTime() + 30 * 86400_000), rules: DEFAULT_RULES });
    expect(amt(m, "month")).toBe(1751);
    expect(JSON.stringify(m)).not.toMatch(/cardFee/i);
    const s = at(3, { seasonPct: 10 });
    expect(amt(s, "season")).toBe(72.1);
  });
  it("manual overrides are final prices (no markup added)", () => {
    const b = applyOverrides(at(3), { lines: { base: 700, delivery: 150 } });
    expect(amt(b, "base")).toBe(700);
    expect(amt(b, "delivery")).toBe(150);
    expect(amt(b, "cleaning")).toBe(61.8);
  });
});
