/**
 * Shared vocabulary for lead forms: question / column titles per field, and the conversions
 * applied to raw answers. Used by the Google Sheets sync (src/lib/sheets.ts).
 *
 * docs/apps-script-leads.gs keeps a copy of FIELD_TITLES (Apps Script cannot import from the repo).
 * lead-fields.test.ts fails if the two drift apart, so edit both together.
 */

export type LeadField = "name" | "phone" | "check_in" | "check_out" | "adults" | "children" | "infants" | "lang";

/** Matching ignores case, surrounding spaces, "*" and ":" (see normalizeTitle). */
export const FIELD_TITLES: Record<LeadField, readonly string[]> = {
  name: ["שם", "שם מלא", "name", "full name"],
  phone: ["טלפון", "מספר טלפון", "נייד", "phone", "phone number"],
  check_in: ["תאריך כניסה", "כניסה", "check-in", "check in", "arrival"],
  check_out: ["תאריך יציאה", "יציאה", "check-out", "check out", "departure"],
  adults: ["מבוגרים", "מספר מבוגרים", "adults"],
  children: ["ילדים", "מספר ילדים", "children"],
  infants: ["תינוקות", "מספר תינוקות", "infants"],
  lang: ["שפה", "language"],
};

/**
 * Same rules as normalizeTitle_ in the Apps Script, plus: strips direction marks and the BOM
 * (common in Hebrew sheets) and collapses inner whitespace.
 */
export function normalizeTitle(title: string): string {
  return title
    .replace(/[‎‏‪-‮﻿]/g, "")
    .replace(/[*:]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Normalized title -> field. */
export function buildTitleLookup(titles: Record<LeadField, readonly string[]> = FIELD_TITLES): Map<string, LeadField> {
  const lookup = new Map<string, LeadField>();
  for (const field of Object.keys(titles) as LeadField[]) {
    for (const title of titles[field]) lookup.set(normalizeTitle(title), field);
  }
  return lookup;
}

function pad2(n: string): string {
  return n.padStart(2, "0");
}

/**
 * YYYY-MM-DD is kept. D/M/YYYY, D.M.YYYY and D-M-YYYY (Israeli order: day first) are converted.
 * Anything else is returned trimmed and unchanged, so validateLead rejects it with a clear error.
 * Does not check that the date exists (validateLead does).
 */
export function toIsoDate(value: string | null | undefined): string {
  if (!value) return "";
  const s = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
  return s;
}

/** Free-text language answer -> "he" | "en", else the fallback (default "he"). */
export function toLang(value: string | null | undefined, fallback: "he" | "en" = "he"): "he" | "en" {
  const s = (value ?? "").trim().toLowerCase();
  if (s === "en" || s === "english" || s === "אנגלית") return "en";
  if (s === "he" || s === "hebrew" || s === "עברית") return "he";
  return fallback;
}
