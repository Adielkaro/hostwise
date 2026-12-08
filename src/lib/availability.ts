import type { SupabaseClient } from "@supabase/supabase-js";
import { nightsBetween } from "./dates";
import { getServiceClient } from "./supabase-server";

/** A row of property_calendar. Statuses written by the app: available, booked, pending, maintenance. */
export interface CalendarRow {
  date: string;
  status: string | null;
}

export interface BlockedNight {
  date: string;
  status: string;
}

export interface Availability {
  available: boolean;
  /** Every night of the stay (date the night starts on). */
  nights: string[];
  /** Nights that are not free. */
  blockedNights: BlockedNight[];
}

/** A night is free if it has no calendar row or its status is "available". Anything else blocks it. */
export function isBlockingStatus(status: string | null | undefined): boolean {
  return !!status && status !== "available";
}

/** Pure availability check. No database access. */
export function findBlockedNights(checkIn: string, checkOut: string, calendar: CalendarRow[]): Availability {
  const nights = nightsBetween(checkIn, checkOut);
  const statusByDate = new Map<string, string | null>();
  for (const row of calendar) statusByDate.set(String(row.date).slice(0, 10), row.status);

  const blockedNights: BlockedNight[] = [];
  for (const date of nights) {
    const status = statusByDate.get(date);
    if (isBlockingStatus(status)) blockedNights.push({ date, status: status as string });
  }
  return { available: blockedNights.length === 0, nights, blockedNights };
}

/**
 * Checks property_calendar for the nights checkIn..checkOut-1. The check-out day itself is not a night.
 * Uses the service-role client by default: call from server code only.
 */
export async function checkAvailability(
  propertyId: string,
  checkIn: string,
  checkOut: string,
  db: SupabaseClient = getServiceClient(),
): Promise<Availability> {
  nightsBetween(checkIn, checkOut);

  const { data, error } = await db
    .from("property_calendar")
    .select("date, status")
    .eq("property_id", propertyId)
    .gte("date", checkIn)
    .lt("date", checkOut);
  if (error) throw new Error(`Failed to load calendar: ${error.message}`);

  return findBlockedNights(checkIn, checkOut, (data ?? []) as CalendarRow[]);
}
