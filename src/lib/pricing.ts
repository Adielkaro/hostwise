import type { SupabaseClient } from "@supabase/supabase-js";
import { dayOfWeek, nightsBetween } from "./dates";
import { getServiceClient } from "./supabase-server";

/**
 * Nights charged at the weekend rate, by the weekday the night STARTS on
 * (0 = Sunday ... 6 = Saturday). Default: Thursday night and Friday night.
 */
export const WEEKEND_NIGHTS: readonly number[] = [4, 5];

/** A row of property_pricing. `amount` may come back from Postgres as a string. */
export interface PricingRow {
  type: string;
  amount: number | string | null;
}

/**
 * A row of property_promotions. Two pages write different fields:
 * - `price`: fixed price per night during the promotion (/owner/pricing, /bookings).
 * - `discount`: percent off the list price (/properties/[id]).
 * If both are set, `price` wins.
 */
export interface PromotionRow {
  id?: string;
  name?: string | null;
  start_date: string | null;
  end_date: string | null;
  price?: number | string | null;
  discount?: number | string | null;
}

export interface AppliedPromotion {
  id?: string;
  name: string;
  kind: "fixed_price" | "percent";
  value: number;
}

export interface NightQuote {
  /** Date the night starts on (YYYY-MM-DD). */
  date: string;
  weekend: boolean;
  /** Price from the rate card, before promotions. */
  listPrice: number;
  /** Price after the promotion (equals listPrice when none applies). */
  price: number;
  /** Lowest price allowed for this night when negotiating. */
  minPrice: number;
  promotion: AppliedPromotion | null;
}

export interface Quote {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  nights: NightQuote[];
  /** Sum of rate-card prices, before promotions. */
  listTotal: number;
  /** Price to offer the guest: listTotal with promotions applied. */
  total: number;
  /** Sum of per-night minimums. A negotiated price may never go below this. */
  minTotal: number;
  /** Distinct promotions applied to at least one night. */
  appliedPromotions: AppliedPromotion[];
}

export interface QuoteInput {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  pricing: PricingRow[];
  promotions: PromotionRow[];
  weekendNights?: readonly number[];
}

function toNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function rateMap(rows: PricingRow[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) map[row.type] = toNumber(row.amount);
  return map;
}

/** Positive value of the first key that has one, else `fallback`. */
function firstPositive(rates: Record<string, number>, keys: string[], fallback: number): number {
  for (const key of keys) {
    if (rates[key] > 0) return rates[key];
  }
  return fallback;
}

function promotionFor(promo: PromotionRow): AppliedPromotion | null {
  const price = toNumber(promo.price);
  const discount = toNumber(promo.discount);
  const name = promo.name ?? "";
  if (price > 0) return { id: promo.id, name, kind: "fixed_price", value: price };
  if (discount > 0 && discount <= 100) return { id: promo.id, name, kind: "percent", value: discount };
  return null;
}

function promoNightPrice(promo: AppliedPromotion, listPrice: number): number {
  return promo.kind === "fixed_price" ? promo.value : Math.round(listPrice * (1 - promo.value / 100));
}

function coversDate(promo: PromotionRow, date: string): boolean {
  // Dates are YYYY-MM-DD, so string comparison is date comparison. Both ends inclusive.
  if (!promo.start_date || !promo.end_date) return false;
  return promo.start_date <= date && date <= promo.end_date;
}

/**
 * Pure price calculation. No database access.
 *
 * Per night:
 * - list price: `weekend` rate on WEEKEND_NIGHTS (falls back to `weekday`), else `weekday`.
 * - promotion: of the promotions covering that night, the one giving the lowest price.
 *   A promotion is only applied if it lowers the price.
 * - minimum: `min_weekday`/`min_weekend`, else `final_weekday`/`final_weekend`, else the list price
 *   (no discount allowed). Never above the night's price, so a promotion also lowers the floor.
 * `extra` is ignored for now.
 */
export function buildQuote(input: QuoteInput): Quote {
  const { propertyId, checkIn, checkOut, guests, pricing, promotions } = input;
  const weekendNights = input.weekendNights ?? WEEKEND_NIGHTS;

  if (!Number.isInteger(guests) || guests < 1) throw new Error("guests must be a positive integer");

  const rates = rateMap(pricing);
  const weekdayRate = rates.weekday > 0 ? rates.weekday : 0;
  if (weekdayRate <= 0) throw new Error(`No weekday price configured for property ${propertyId}`);
  const weekendRate = rates.weekend > 0 ? rates.weekend : weekdayRate;

  const nights: NightQuote[] = nightsBetween(checkIn, checkOut).map((date) => {
    const weekend = weekendNights.includes(dayOfWeek(date));
    const listPrice = weekend ? weekendRate : weekdayRate;

    let price = listPrice;
    let promotion: AppliedPromotion | null = null;
    for (const row of promotions) {
      if (!coversDate(row, date)) continue;
      const promo = promotionFor(row);
      if (!promo) continue;
      const candidate = promoNightPrice(promo, listPrice);
      if (candidate < price) {
        price = candidate;
        promotion = promo;
      }
    }

    const configuredMin = weekend
      ? firstPositive(rates, ["min_weekend", "final_weekend"], listPrice)
      : firstPositive(rates, ["min_weekday", "final_weekday"], listPrice);
    const minPrice = Math.min(configuredMin, price);

    return { date, weekend, listPrice, price, minPrice, promotion };
  });

  const appliedPromotions: AppliedPromotion[] = [];
  const seen = new Set<string>();
  for (const night of nights) {
    if (!night.promotion) continue;
    const key = night.promotion.id ?? `${night.promotion.name}|${night.promotion.kind}|${night.promotion.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    appliedPromotions.push(night.promotion);
  }

  const sum = (pick: (n: NightQuote) => number) => nights.reduce((acc, n) => acc + pick(n), 0);

  return {
    propertyId,
    checkIn,
    checkOut,
    guests,
    nights,
    listTotal: sum((n) => n.listPrice),
    total: sum((n) => n.price),
    minTotal: sum((n) => n.minPrice),
    appliedPromotions,
  };
}

/**
 * Fetches pricing and promotions for a property and builds a quote.
 * Uses the service-role client by default: call from server code only.
 */
export async function quotePrice(
  propertyId: string,
  checkIn: string,
  checkOut: string,
  guests: number,
  db: SupabaseClient = getServiceClient(),
): Promise<Quote> {
  // Validate before hitting the database.
  nightsBetween(checkIn, checkOut);

  const [pricingRes, promoRes] = await Promise.all([
    db.from("property_pricing").select("type, amount").eq("property_id", propertyId),
    db
      .from("property_promotions")
      .select("*")
      .eq("property_id", propertyId)
      .lte("start_date", checkOut)
      .gte("end_date", checkIn),
  ]);
  if (pricingRes.error) throw new Error(`Failed to load pricing: ${pricingRes.error.message}`);
  if (promoRes.error) throw new Error(`Failed to load promotions: ${promoRes.error.message}`);

  return buildQuote({
    propertyId,
    checkIn,
    checkOut,
    guests,
    pricing: (pricingRes.data ?? []) as PricingRow[],
    promotions: (promoRes.data ?? []) as PromotionRow[],
  });
}

/**
 * The total to accept when a guest asks for `requestedTotal`.
 * Never below quote.minTotal and never above quote.total. Invalid input returns quote.total.
 */
export function applyDiscount(quote: Quote, requestedTotal: number): number {
  if (!Number.isFinite(requestedTotal)) return quote.total;
  const capped = Math.min(Math.round(requestedTotal), quote.total);
  return Math.max(capped, quote.minTotal);
}
