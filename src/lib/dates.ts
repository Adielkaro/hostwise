/**
 * Date helpers for "YYYY-MM-DD" strings. All arithmetic is done in UTC so results
 * do not depend on the server's time zone.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDate(value: string): Date {
  if (!ISO_DATE.test(value)) throw new Error(`Invalid date (expected YYYY-MM-DD): ${value}`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid date: ${value}`);
  }
  return d;
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The nights of a stay, each identified by the date the night starts.
 * checkIn 2026-12-10, checkOut 2026-12-12 -> ["2026-12-10", "2026-12-11"].
 */
export function nightsBetween(checkIn: string, checkOut: string): string[] {
  const start = parseIsoDate(checkIn);
  const end = parseIsoDate(checkOut);
  if (end <= start) throw new Error("checkOut must be after checkIn");
  const nights: string[] = [];
  for (const d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    nights.push(toIsoDate(d));
  }
  return nights;
}

/** 0 = Sunday ... 6 = Saturday */
export function dayOfWeek(isoDate: string): number {
  return parseIsoDate(isoDate).getUTCDay();
}
