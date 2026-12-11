import { describe, expect, it } from "vitest";
import { DEFAULT_PRICING_CONFIG, optionsOf, withCardFee } from "../shared/pricingConfig.ts";
import { applyOverrides, computePrice, paymentSummary, type PriceBreakdown } from "../server/lib/pricing.ts";
import { resolveOptions, rulesForConfig } from "../server/lib/quotes.ts";
import { linkAmount } from "../server/lib/stripe.ts";

// One price everywhere: the engine runs with the real default markup (cardFeePct = 3), unlike the legacy suites that set it to 0.
const cfg = DEFAULT_PRICING_CONFIG;
const rules = rulesForConfig(cfg);
const start = new Date("2035-03-05T15:00:00Z");
const end = (d: number) => new Date(start.getTime() + d * 86_400_000);
const c = (d: number) => Math.round(d * 100);
const amt = (b: PriceBreakdown, k: string) => b.lines.find((l) => l.kind === k)!.amount;

const price = (days: number, o: { delivery?: number; options?: { id: string; quantity: number }[]; ownInsurance?: boolean } = {}) =>
  computePrice({ startAt: start, endAt: end(days), rules, deliveryFee: o.delivery ?? 0, options: resolveOptions(cfg, o.options ?? []), hasInsuranceProof: !!o.ownInsurance, rounding: cfg.rates.rounding });

/** What every surface must satisfy: lines add up, taxes on the right base, deposit + balance = total, Stripe amounts = deposit / total. */
function invariants(b: PriceBreakdown) {
  const nonTax = b.lines.filter((l) => l.kind !== "tps" && l.kind !== "tvq");
  const sub = nonTax.reduce((s, l) => s + c(l.amount), 0);
  expect(sub).toBe(c(b.subtotal));
  expect(c(b.subtotal) + c(b.tps) + c(b.tvq)).toBe(c(b.total));
  expect(c(b.tps)).toBe(Math.round((c(b.subtotal) * 5) / 100));
  expect(c(b.tvq)).toBe(Math.round((c(b.subtotal) * 9.975) / 100));
  expect(c(b.deposit)).toBe(Math.round(c(b.total) * 0.25));
  expect(c(b.deposit) + c(b.balance)).toBe(c(b.total));
  for (const l of b.lines) if (l.kind !== "tps" && l.kind !== "tvq") expect(c(l.unitAmount) * l.quantity).toBe(c(l.amount)); // quantity x unit = amount
  const fin = paymentSummary({ total: b.total, depositPct: 25, startAt: start, balanceHoursBeforeStart: 48, payments: [] });
  expect(fin.depositAmount).toBe(b.deposit);
  expect(linkAmount("deposit", fin)).toBe(b.deposit);
  expect(linkAmount("balance", fin)).toBe(b.total); // the "balance" link collects the whole amount still outstanding
  const afterDeposit = paymentSummary({ total: b.total, depositPct: 25, startAt: start, balanceHoursBeforeStart: 48, payments: [{ kind: "deposit", amount: b.deposit }] });
  expect(afterDeposit.balanceDue).toBe(b.balance);
}

describe("price engine with the 3 % card markup (the real default)", () => {
  it("defaults to 3 %", () => {
    expect(cfg.rates.cardFeePct).toBe(3);
    expect(rules.cardFeePct).toBe(3);
  });

  it("case 1: 7' x 10', 3 days", () => {
    const b = price(3);
    expect([amt(b, "base"), amt(b, "cleaning"), amt(b, "insurance")]).toEqual([721, 61.8, 115.36]);
    expect([b.subtotal, b.tps, b.tvq, b.total, b.deposit, b.balance]).toEqual([898.16, 44.91, 89.59, 1032.66, 258.17, 774.49]);
    invariants(b);
  });

  it("case 2: 7' x 10', 7 days, delivery + 2 extension cords + padlock", () => {
    const b = price(7, { delivery: 150, options: [{ id: "extra-cable", quantity: 2 }, { id: "padlock", quantity: 1 }] });
    const cords = b.lines.find((l) => l.kind === "option" && l.optionId === "extra-cable")!;
    expect([cords.quantity, cords.unitAmount, cords.amount]).toEqual([2, 103, 206]);
    expect(b.lines.find((l) => l.optionId === "padlock")!.amount).toBe(9.22);
    expect([amt(b, "base"), amt(b, "cleaning"), amt(b, "insurance"), amt(b, "delivery")]).toEqual([721, 61.8, 115.36, 154.5]);
    expect([b.subtotal, b.tps, b.tvq, b.total, b.deposit, b.balance]).toEqual([1267.88, 63.39, 126.47, 1457.74, 364.44, 1093.3]);
    invariants(b);
  });

  it("case 3: 7' x 10' box, 1 day (same grid as the trailer of the same format)", () => {
    // A box resolves to the trailer's pricing overrides (pricingModelId), so the engine input is identical.
    const b = price(1);
    expect(amt(b, "base")).toBe(721);
    expect([b.subtotal, b.total, b.deposit, b.balance]).toEqual([898.16, 1032.66, 258.17, 774.49]);
    invariants(b);
  });

  it("the Tarifs figures (entered rate x markup) are exactly the amounts of the quote", () => {
    const r = cfg.rates;
    expect(withCardFee(r.weeklyMin, r.cardFeePct)).toBe(amt(price(3), "base"));
    expect(withCardFee(r.cleaning, r.cardFeePct)).toBe(amt(price(3), "cleaning"));
    expect(withCardFee(r.extraDay, r.cardFeePct) * 3).toBeCloseTo(amt(price(10), "extra_days"), 2);
    expect(withCardFee(r.month, r.cardFeePct)).toBe(amt(price(30), "month"));
    for (const o of optionsOf(cfg)) {
      const b = price(2, { options: [{ id: o.id, quantity: 1 }] });
      expect(b.lines.find((l) => l.optionId === o.id)!.unitAmount).toBe(withCardFee(o.price, r.cardFeePct));
    }
    expect(amt(price(1, { delivery: 150 }), "delivery")).toBe(withCardFee(150, r.cardFeePct));
  });

  it("withCardFee rounds to the cent and treats 0 as no markup", () => {
    expect(withCardFee(8.95, 3)).toBe(9.22);
    expect(withCardFee(100, 3)).toBe(103);
    expect(withCardFee(100, 0)).toBe(100);
    expect(withCardFee(0.1 + 0.2, 0)).toBe(0.3);
  });

  it("insurance is waived on the rental only: the 16 % goes, nothing else moves", () => {
    const withIns = price(3), without = price(3, { ownInsurance: true });
    expect(without.lines.some((l) => l.kind === "insurance")).toBe(false);
    expect(c(withIns.subtotal) - c(without.subtotal)).toBe(c(amt(withIns, "insurance")));
    expect(amt(without, "base")).toBe(amt(withIns, "base"));
    expect(amt(withIns, "insurance")).toBe(Math.round(c(amt(withIns, "base")) * 0.16) / 100); // 16 % of the marked-up rental, not of cleaning/delivery/options
    invariants(without);
  });

  it("insurance does not apply to options, delivery or cleaning", () => {
    const a = price(3, { delivery: 150, options: [{ id: "extra-cable", quantity: 5 }] });
    expect(amt(a, "insurance")).toBe(amt(price(3), "insurance"));
    invariants(a);
  });

  it("long rentals and many cords keep the lines equal to the total", () => {
    for (const days of [1, 2, 6, 7, 8, 14, 29, 30, 31, 45, 60, 91]) {
      invariants(price(days, { delivery: 187.35, options: [{ id: "extra-cable", quantity: 17 }, { id: "padlock", quantity: 1 }] }));
    }
  });

  it("manual overrides stay final prices: no 3 % on top, totals still consistent", () => {
    const b = applyOverrides(price(3), { lines: { base: 700 } });
    expect(amt(b, "base")).toBe(700);
    expect(amt(b, "cleaning")).toBe(61.8); // untouched computed lines keep their markup
    invariants(b);
  });
});
