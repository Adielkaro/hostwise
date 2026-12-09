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

/**
 * What a Google Sheet column holds. Real forms use free-text questions, so besides the exact
 * FIELD_TITLES this also matches by keywords the title contains:
 * - "dates": one column with the whole stay ("באילו תאריכים החופשה שלכם?")
 * - "guests": one column with the whole party ("כמה מבוגרים, ילדים ותינוקות תהיו?")
 * - "submitted_at": the form's timestamp column ("תאריך", "חותמת זמן"), never a stay date
 * - "question": "שאלה N" / "Question N", mapped to the property's Nth question
 * - "other": anything else (notes, email, source...), kept as a form answer
 */
export type ColumnKind =
  | { kind: "field"; field: LeadField }
  | { kind: "dates" }
  | { kind: "guests" }
  | { kind: "submitted_at" }
  | { kind: "question"; number: number }
  | { kind: "other" };

const SUBMITTED_AT_TITLES = new Set(["תאריך", "חותמת זמן", "תאריך שליחה", "timestamp", "date", "submitted at"]);

/** Keywords searched inside the normalized title (substring match). */
const KEYWORDS = {
  phone: ["פלאפון", "טלפון", "נייד", "phone", "mobile", "וואטסאפ", "whatsapp"],
  dates: ["תאריכי", "חופשה", "dates", "vacation"],
  check_in: ["כניסה", "check-in", "check in", "arrival"],
  check_out: ["יציאה", "check-out", "check out", "departure"],
  adults: ["מבוגרים", "adults"],
  children: ["ילדים", "children", "kids"],
  infants: ["תינוקות", "infants", "babies"],
  guests: ["אורחים", "נפשות", "guests"],
  lang: ["שפה", "language"],
};
/** Short words matched as whole words only ("שם" must not match inside another word). */
const NAME_WORDS = new Set(["שם", "name"]);

let exactLookup: Map<string, LeadField> | undefined;

export function classifyHeader(title: string): ColumnKind {
  const t = normalizeTitle(title).replace(/[?？!.]+$/, "").trim();
  if (!t) return { kind: "other" };

  exactLookup ??= buildTitleLookup();
  const exact = exactLookup.get(t);
  if (exact) return { kind: "field", field: exact };
  if (SUBMITTED_AT_TITLES.has(t)) return { kind: "submitted_at" };

  const question = t.match(/^(?:שאלה|question)\s*(?:מס'?|no\.?|#)?\s*(\d{1,3})$/);
  if (question) return { kind: "question", number: Number(question[1]) };

  const has = (words: readonly string[]) => words.some((w) => t.includes(w));
  if (has(KEYWORDS.phone)) return { kind: "field", field: "phone" };
  if (has(KEYWORDS.dates) || (has(KEYWORDS.check_in) && has(KEYWORDS.check_out))) return { kind: "dates" };
  if (has(KEYWORDS.check_in)) return { kind: "field", field: "check_in" };
  if (has(KEYWORDS.check_out)) return { kind: "field", field: "check_out" };

  const party = [has(KEYWORDS.adults), has(KEYWORDS.children), has(KEYWORDS.infants)].filter(Boolean).length;
  if (party >= 2 || has(KEYWORDS.guests)) return { kind: "guests" };
  if (has(KEYWORDS.adults)) return { kind: "field", field: "adults" };
  if (has(KEYWORDS.children)) return { kind: "field", field: "children" };
  if (has(KEYWORDS.infants)) return { kind: "field", field: "infants" };

  if (t.split(/[^a-zא-ת]+/).some((w) => NAME_WORDS.has(w))) return { kind: "field", field: "name" };
  if (has(KEYWORDS.lang)) return { kind: "field", field: "lang" };
  return { kind: "other" };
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
