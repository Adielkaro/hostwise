import { describe, expect, it } from "vitest";
import { dayOfWeek } from "./dates";
import { applyDiscount, buildQuote, quotePrice, type PricingRow, type PromotionRow } from "./pricing";
import { fakeSupabase } from "./test-utils/fake-supabase";

// 2026-12-10 is a Thursday.
const THU = "2026-12-10";
const FRI = "2026-12-11";
const SAT = "2026-12-12";
const SUN = "2026-12-13";
const MON = "2026-12-14";
const TUE = "2026-12-15";

const PRICING: PricingRow[] = [
  { type: "weekday", amount: 1000 },
  { type: "weekend", amount: 1500 },
  { type: "extra", amount: 200 },
  { type: "min_weekday", amount: 800 },
  { type: "min_weekend", amount: 1300 },
];

function quote(checkIn: string, checkOut: string, pricing = PRICING, promotions: PromotionRow[] = []) {
  return buildQuote({ propertyId: "p1", checkIn, checkOut, guests: 2, pricing, promotions });
}

describe("test dates", () => {
  it("uses the expected weekdays", () => {
    expect([THU, FRI, SAT, SUN].map(dayOfWeek)).toEqual([4, 5, 6, 0]);
  });
});

describe("buildQuote: weekend nights", () => {
  it("charges Thursday and Friday nights at the weekend rate", () => {
    const q = quote(THU, SUN); // Thu, Fri, Sat nights
    expect(q.nights.map((n) => [n.date, n.weekend, n.listPrice])).toEqual([
      [THU, true, 1500],
      [FRI, true, 1500],
      [SAT, false, 1000],
    ]);
    expect(q.listTotal).toBe(4000);
    expect(q.total).toBe(4000);
    expect(q.minTotal).toBe(1300 + 1300 + 800);
    expect(q.appliedPromotions).toEqual([]);
  });

  it("charges weekday nights at the weekday rate", () => {
    const q = quote(SUN, TUE); // Sun, Mon nights
    expect(q.nights.every((n) => !n.weekend)).toBe(true);
    expect(q.total).toBe(2000);
    expect(q.minTotal).toBe(1600);
  });

  it("does not charge the check-out day", () => {
    expect(quote(THU, FRI).nights.map((n) => n.date)).toEqual([THU]);
  });

  it("supports a custom set of weekend nights", () => {
    const q = buildQuote({
      propertyId: "p1", checkIn: FRI, checkOut: SUN, guests: 2, pricing: PRICING, promotions: [],
      weekendNights: [5, 6], // Fri + Sat
    });
    expect(q.nights.map((n) => n.weekend)).toEqual([true, true]);
  });

  it("falls back to the weekday rate when no weekend rate is set", () => {
    const q = quote(THU, FRI, [{ type: "weekday", amount: 900 }]);
    expect(q.nights[0].listPrice).toBe(900);
  });

  it("ignores the extra field", () => {
    const withExtra = quote(THU, SUN);
    const withoutExtra = quote(THU, SUN, PRICING.filter((p) => p.type !== "extra"));
    expect(withExtra.total).toBe(withoutExtra.total);
  });

  it("parses amounts that come back as strings", () => {
    const q = quote(MON, TUE, [{ type: "weekday", amount: "750" }]);
    expect(q.total).toBe(750);
  });
});

describe("buildQuote: minimum price", () => {
  it("falls back to final_* when min_* is missing", () => {
    const q = quote(THU, SUN, [
      { type: "weekday", amount: 1000 },
      { type: "weekend", amount: 1500 },
      { type: "final_weekday", amount: 900 },
      { type: "final_weekend", amount: 1400 },
    ]);
    expect(q.minTotal).toBe(1400 + 1400 + 900);
  });

  it("allows no discount when neither min_* nor final_* is set", () => {
    const q = quote(THU, SUN, [
      { type: "weekday", amount: 1000 },
      { type: "weekend", amount: 1500 },
    ]);
    expect(q.minTotal).toBe(q.total);
  });

  it("treats a zero minimum as not set", () => {
    const q = quote(MON, TUE, [
      { type: "weekday", amount: 1000 },
      { type: "min_weekday", amount: 0 },
      { type: "final_weekday", amount: 950 },
    ]);
    expect(q.minTotal).toBe(950);
  });

  it("caps the minimum at the night's price", () => {
    const q = quote(MON, TUE, [
      { type: "weekday", amount: 1000 },
      { type: "min_weekday", amount: 1200 },
    ]);
    expect(q.minTotal).toBe(1000);
  });
});

describe("buildQuote: promotions", () => {
  it("applies a fixed nightly price from the price field", () => {
    const promo: PromotionRow = { id: "promo1", name: "חנוכה", start_date: FRI, end_date: SAT, price: 1100 };
    const q = quote(THU, SUN, PRICING, [promo]);
    expect(q.nights.map((n) => n.price)).toEqual([1500, 1100, 1000]);
    expect(q.nights[1].promotion).toEqual({ id: "promo1", name: "חנוכה", kind: "fixed_price", value: 1100 });
    expect(q.listTotal).toBe(4000);
    expect(q.total).toBe(3600);
    expect(q.appliedPromotions).toHaveLength(1);
  });

  it("applies a percent discount from the discount field", () => {
    const promo: PromotionRow = { id: "promo2", name: "חורף", start_date: THU, end_date: SAT, discount: 10 };
    const q = quote(THU, SUN, PRICING, [promo]);
    expect(q.nights.map((n) => n.price)).toEqual([1350, 1350, 900]);
    expect(q.total).toBe(3600);
    expect(q.appliedPromotions[0]).toMatchObject({ kind: "percent", value: 10 });
  });

  it("prefers price over discount when both are set", () => {
    const promo: PromotionRow = { start_date: MON, end_date: MON, price: 700, discount: 50 };
    expect(quote(MON, TUE, PRICING, [promo]).total).toBe(700);
  });

  it("lowers the minimum to the promotion price when the promotion goes below it", () => {
    const promo: PromotionRow = { name: "flash", start_date: MON, end_date: MON, price: 600 };
    const q = quote(MON, TUE, PRICING, [promo]); // min_weekday is 800
    expect(q.total).toBe(600);
    expect(q.minTotal).toBe(600);
  });

  it("keeps the configured minimum when the promotion stays above it", () => {
    const promo: PromotionRow = { start_date: MON, end_date: MON, price: 900 };
    expect(quote(MON, TUE, PRICING, [promo]).minTotal).toBe(800);
  });

  it("picks the cheapest promotion when several overlap", () => {
    const promos: PromotionRow[] = [
      { id: "a", name: "a", start_date: MON, end_date: MON, price: 950 },
      { id: "b", name: "b", start_date: MON, end_date: MON, discount: 20 }, // 800
    ];
    const q = quote(MON, TUE, PRICING, promos);
    expect(q.total).toBe(800);
    expect(q.appliedPromotions.map((p) => p.id)).toEqual(["b"]);
  });

  it("does not apply a promotion that would raise the price", () => {
    const promo: PromotionRow = { start_date: MON, end_date: MON, price: 2000 };
    const q = quote(MON, TUE, PRICING, [promo]);
    expect(q.total).toBe(1000);
    expect(q.appliedPromotions).toEqual([]);
  });

  it("ignores promotions outside the stay or with no value", () => {
    const promos: PromotionRow[] = [
      { start_date: "2026-11-01", end_date: "2026-11-30", price: 100 },
      { start_date: MON, end_date: MON, price: 0, discount: null },
      { start_date: null, end_date: null, price: 100 },
    ];
    expect(quote(MON, TUE, PRICING, promos).total).toBe(1000);
  });
});

describe("buildQuote: validation", () => {
  it("rejects check-out on or before check-in", () => {
    expect(() => quote(MON, MON)).toThrow();
    expect(() => quote(TUE, MON)).toThrow();
  });

  it("rejects malformed dates", () => {
    expect(() => quote("2026-02-30", "2026-03-02")).toThrow();
    expect(() => quote("10/12/2026", TUE)).toThrow();
  });

  it("rejects a property with no weekday price", () => {
    expect(() => quote(MON, TUE, [{ type: "weekend", amount: 1500 }])).toThrow(/weekday/);
  });

  it("rejects invalid guest counts", () => {
    expect(() => buildQuote({ propertyId: "p1", checkIn: MON, checkOut: TUE, guests: 0, pricing: PRICING, promotions: [] })).toThrow();
  });
});

describe("applyDiscount", () => {
  const q = quote(THU, SUN); // total 4000, min 3400

  it("accepts a request between the minimum and the total", () => {
    expect(applyDiscount(q, 3700)).toBe(3700);
  });

  it("never goes below the minimum", () => {
    expect(applyDiscount(q, 3000)).toBe(3400);
    expect(applyDiscount(q, 0)).toBe(3400);
    expect(applyDiscount(q, -500)).toBe(3400);
  });

  it("accepts exactly the minimum", () => {
    expect(applyDiscount(q, 3400)).toBe(3400);
  });

  it("never goes above the quoted total", () => {
    expect(applyDiscount(q, 5000)).toBe(4000);
  });

  it("returns the total for non-numeric input", () => {
    expect(applyDiscount(q, Number.NaN)).toBe(4000);
  });

  it("respects a minimum lowered by a promotion", () => {
    const promoQuote = quote(MON, TUE, PRICING, [{ start_date: MON, end_date: MON, price: 600 }]);
    expect(applyDiscount(promoQuote, 500)).toBe(600);
  });
});

describe("quotePrice", () => {
  it("loads pricing and overlapping promotions for the property", async () => {
    const { db, queries } = fakeSupabase({
      property_pricing: { data: PRICING, error: null },
      property_promotions: { data: [{ id: "x", name: "x", start_date: FRI, end_date: FRI, discount: 20 }], error: null },
    });
    const q = await quotePrice("p1", THU, SUN, 3, db);
    expect(q.total).toBe(1500 + 1200 + 1000);
    expect(q.guests).toBe(3);

    const promoQuery = queries.find((x) => x.table === "property_promotions")!;
    expect(promoQuery.calls).toContainEqual(["eq", "property_id", "p1"]);
    expect(promoQuery.calls).toContainEqual(["lte", "start_date", SUN]);
    expect(promoQuery.calls).toContainEqual(["gte", "end_date", THU]);
    expect(queries.find((x) => x.table === "property_pricing")!.calls).toContainEqual(["eq", "property_id", "p1"]);
  });

  it("throws on a database error", async () => {
    const { db } = fakeSupabase({ property_pricing: { data: null, error: { message: "boom" } } });
    await expect(quotePrice("p1", THU, SUN, 2, db)).rejects.toThrow(/boom/);
  });
});
