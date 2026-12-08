import type { SupabaseClient } from "@supabase/supabase-js";
import { nightsBetween } from "./dates";

export interface StayRequest {
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  infants: number;
}

export interface PropertyLimits {
  /** properties.max_guests. null/0 = no limit configured. Counts adults + children (infants are free). */
  maxGuests: number | null;
  /**
   * Minimum nights per stay. There is no column for this in the schema yet, so callers pass it in.
   * null/0 = no minimum.
   */
  minNights: number | null;
}

export type RuleViolation =
  | { code: "too_many_guests"; guests: number; maxGuests: number }
  | { code: "below_min_nights"; nights: number; minNights: number };

export interface RuleCheck {
  ok: boolean;
  nights: number;
  /** adults + children: the number compared to max_guests. */
  countedGuests: number;
  violations: RuleViolation[];
}

/** Checks a stay against the property's guest capacity and minimum nights. Pure. */
export function checkBookingRules(stay: StayRequest, limits: PropertyLimits): RuleCheck {
  const nights = nightsBetween(stay.checkIn, stay.checkOut).length;
  const countedGuests = stay.adults + stay.children;
  const violations: RuleViolation[] = [];

  if (limits.maxGuests && limits.maxGuests > 0 && countedGuests > limits.maxGuests) {
    violations.push({ code: "too_many_guests", guests: countedGuests, maxGuests: limits.maxGuests });
  }
  if (limits.minNights && limits.minNights > 0 && nights < limits.minNights) {
    violations.push({ code: "below_min_nights", nights, minNights: limits.minNights });
  }

  return { ok: violations.length === 0, nights, countedGuests, violations };
}

/** Reads properties.max_guests. Returns null when the property does not exist. */
export async function loadMaxGuests(db: SupabaseClient, propertyId: string): Promise<{ maxGuests: number | null } | null> {
  const { data, error } = await db.from("properties").select("max_guests").eq("id", propertyId).maybeSingle();
  if (error) throw new Error(`Failed to load property: ${error.message}`);
  if (!data) return null;
  const n = Number((data as { max_guests: unknown }).max_guests);
  return { maxGuests: Number.isFinite(n) && n > 0 ? n : null };
}
