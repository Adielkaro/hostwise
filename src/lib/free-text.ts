/**
 * Parsers for free-text form answers (Google Forms "short answer" fields): stay dates and party size.
 * Pure functions, no I/O. They return null when the text cannot be read with confidence, so the
 * caller can keep the raw answer and let the bot ask the guest.
 * Input is untrusted guest text: it is only matched against patterns, never evaluated.
 */
import { parseIsoDate } from "./dates";

export interface DateRange {
  check_in: string;
  check_out: string;
}

export interface GuestCounts {
  adults: number;
  children: number;
  infants: number;
}

const MONTHS: Record<string, number> = {
  ינואר: 1, פברואר: 2, מרץ: 3, מרס: 3, אפריל: 4, מאי: 5, יוני: 6,
  יולי: 7, אוגוסט: 8, ספטמבר: 9, אוקטובר: 10, נובמבר: 11, דצמבר: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Month name -> 1..12. Accepts a Hebrew "ב"/"ל" prefix (באוגוסט, לאוגוסט). */
function monthFromName(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (MONTHS[w]) return MONTHS[w];
  if (/^[בל]/.test(w) && MONTHS[w.slice(1)]) return MONTHS[w.slice(1)];
  return null;
}

/** Direction marks, BOM, and dash variants (en/em dash, Hebrew maqaf) normalized. */
function cleanText(text: string): string {
  return text
    .replace(/[‎‏‪-‮﻿]/g, "")
    .replace(/[‐-―־]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

interface DatePart {
  day: number;
  month?: number;
  year?: number;
}

function toYear(y: string | undefined): number | undefined {
  if (!y) return undefined;
  const n = Number(y);
  return y.length === 2 ? 2000 + n : n;
}

/** One side of a range: "18", "18.8", "18/8/2027", "18.8.26", "18 באוגוסט", "august 18", "18th". */
function parseDatePart(raw: string): DatePart | null {
  const s = raw
    .trim()
    .replace(/[.,]$/, "")
    .replace(/(\d)(st|nd|rd|th)\b/g, "$1")
    .replace(/^(?:from|מה|מ|ה)-?\s*(?=\d)/, "")
    .trim();

  let m = s.match(/^(\d{1,2})(?:[./](\d{1,2})(?:[./](\d{4}|\d{2}))?)?$/);
  if (m) return { day: Number(m[1]), month: m[2] ? Number(m[2]) : undefined, year: toYear(m[3]) };

  m = s.match(/^(\d{1,2})\s*(?:of\s+)?([a-zא-ת]+\.?)(?:\s*,?\s*(\d{4}|\d{2}))?$/);
  if (m) {
    const month = monthFromName(m[2]);
    return month ? { day: Number(m[1]), month, year: toYear(m[3]) } : null;
  }

  m = s.match(/^([a-zא-ת]+\.?)\s*(\d{1,2})(?:\s*,?\s*(\d{4}))?$/);
  if (m) {
    const month = monthFromName(m[1]);
    return month ? { day: Number(m[2]), month, year: toYear(m[3]) } : null;
  }
  return null;
}

function isoOrNull(year: number, month: number, day: number): string | null {
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  try {
    parseIsoDate(iso);
    return iso;
  } catch {
    return null;
  }
}

/**
 * Free-text stay dates -> { check_in, check_out } (YYYY-MM-DD), or null.
 *
 * Understands ranges such as 18-20.8, 18.8-20.8, 18/8-20/8, 18-20/8/2027, 18.8.26 - 20.8.26,
 * "18 עד 20 באוגוסט", "בין 18 ל-20 באוגוסט", "August 18-20", "18 to 20 Aug", and full dates
 * (15/12/2026, 15-12-2026, 2026-12-15) on both sides. Day comes before month.
 *
 * Missing month on one side is taken from the other side. Missing year: the first year in which
 * check-in is not before `reference` (the form's submission date, else today in Israel).
 * A check-out that falls before check-in in the calendar rolls into the next year (30.12-2.1).
 */
export function parseDateRange(text: string | null | undefined, reference: string): DateRange | null {
  if (!text) return null;
  let s = cleanText(text)
    // Full dates with dashes would collide with the range dash: rewrite them with dots first.
    .replace(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g, "$3.$2.$1")
    .replace(/(?<!\d)(\d{1,2})-(\d{1,2})-(\d{4})(?!\d)/g, "$1.$2.$3")
    // "מ-18.8 עד 20.8": the prefix dash is not the range dash.
    .replace(/^(?:מה|מ|from)\s*-?\s*(?=\d)/, "");

  const between = s.match(/^(?:בין|between)\s+(.+?)\s+(?:ל-?|and)\s*(.+)$/);
  if (between) s = `${between[1]} - ${between[2]}`;
  s = s.replace(/\s+(?:עד|to|until|till|through)\s+/g, " - ");

  const sides = s.split(/\s*-\s*/);
  if (sides.length !== 2) return null;
  const left = parseDatePart(sides[0]);
  const right = parseDatePart(sides[1]);
  if (!left || !right) return null;

  const inMonth = left.month ?? right.month;
  const outMonth = right.month ?? left.month;
  if (!inMonth || !outMonth) return null;
  // Check-out in the next calendar year (30.12-2.1). Same month reversed (20-18.8) is just invalid.
  const wraps = outMonth < inMonth;

  let inYear: number;
  let outYear: number;
  if (left.year !== undefined) {
    inYear = left.year;
    outYear = right.year ?? (wraps ? inYear + 1 : inYear);
  } else if (right.year !== undefined) {
    outYear = right.year;
    inYear = wraps ? outYear - 1 : outYear;
  } else {
    const refYear = Number(reference.slice(0, 4));
    inYear = refYear;
    const first = isoOrNull(refYear, inMonth, left.day);
    if (first === null || first < reference) inYear = refYear + 1;
    outYear = wraps ? inYear + 1 : inYear;
  }

  const checkIn = isoOrNull(inYear, inMonth, left.day);
  const checkOut = isoOrNull(outYear, outMonth, right.day);
  if (!checkIn || !checkOut || checkOut <= checkIn) return null;
  return { check_in: checkIn, check_out: checkOut };
}

/**
 * Form submission timestamp -> YYYY-MM-DD in Israel, or null.
 * Accepts ISO timestamps (2026-06-04T13:10:30.000Z), plain YYYY-MM-DD, and Google Forms'
 * Israeli-locale "4/6/2026 13:10:30" (day first).
 */
export function parseSubmittedAt(text: string | null | undefined): string | null {
  const s = (text ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(d);
  }
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return isoOrNull(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:[ ,T]|$)/);
  if (m) return isoOrNull(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

// --- Guests ---------------------------------------------------------------------------------

const HE = "א-ת";
const NUMBER_WORDS: Record<string, number> = {
  אחד: 1, אחת: 1, שניים: 2, שנים: 2, שני: 2, שתיים: 2, שתי: 2, שלושה: 3, שלוש: 3,
  ארבעה: 4, ארבע: 4, חמישה: 5, חמש: 5, שישה: 6, שש: 6,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
};

type GuestKind = "adults" | "children" | "infants" | "total";
const WORDS: Record<GuestKind, string> = {
  adults: "מבוגרים|מבוגרות|מבוגר|מבוגרת|adults|adult|grown-ups|grownups",
  children: "ילדים|ילדות|ילדה|ילד|children|child|kids|kid",
  infants: "תינוקות|תינוקת|תינוק|infants|infant|babies|baby",
  total: "אנשים|אורחים|נפשות|people|persons|guests",
};
/** Singular words that mean "one" on their own: "2 מבוגרים וילד". */
const SINGULAR: Partial<Record<GuestKind, string>> = {
  adults: "מבוגר|מבוגרת",
  children: "ילד|ילדה",
  infants: "תינוק|תינוקת",
};

/** A word not glued to other Hebrew/Latin letters; allows the Hebrew prefix ו ("and"). */
const word = (alts: string) => `(?<![${HE}a-z])ו?(?:${alts})(?![${HE}a-z])`;

/**
 * Free-text party size -> { adults, children, infants }, or null.
 * "2 מבוגרים 4 ילדים" = 2/4/0; "מבוגרים: 2, ילדים: 1"; "זוג + 2 ילדים"; "2 adults, 1 infant";
 * "2+4+0" or "2+4" (adults+children+infants); a bare number = adults; "5 אנשים" = 5 adults.
 * Returns null when no adult count can be found (e.g. only "4 ילדים").
 */
export function parseGuests(text: string | null | undefined): GuestCounts | null {
  if (!text) return null;
  let s = cleanText(text);

  const plus = s.match(/^(\d{1,3})\s*\+\s*(\d{1,3})(?:\s*\+\s*(\d{1,3}))?$/);
  if (plus) return { adults: Number(plus[1]), children: Number(plus[2]), infants: Number(plus[3] ?? 0) };
  if (/^\d{1,3}$/.test(s)) return { adults: Number(s), children: 0, infants: 0 };

  s = s.replace(new RegExp(word(Object.keys(NUMBER_WORDS).join("|")), "g"), (w) => {
    const bare = w.startsWith("ו") && !NUMBER_WORDS[w] ? w.slice(1) : w;
    return ` ${NUMBER_WORDS[bare]} `;
  });

  const kinds: GuestKind[] = ["adults", "children", "infants", "total"];
  const before = (k: GuestKind) => s.match(new RegExp(`(\\d{1,3})\\s*-?\\s*(?:${word(WORDS[k])})`));
  const after = (k: GuestKind) => s.match(new RegExp(`(?:${word(WORDS[k])})\\s*[:=-]?\\s*(\\d{1,3})(?!\\d)`));

  // One style for the whole answer, chosen by what comes first (a number or a word), so
  // "2 מבוגרים 4 ילדים" never reads as adults=4 and "מבוגרים 2 ילדים 1" never as children=2.
  const firstDigit = s.search(/\d/);
  const firstWord = s.search(new RegExp(kinds.map((k) => word(WORDS[k])).join("|")));
  const numberFirst = firstWord === -1 || (firstDigit !== -1 && firstDigit < firstWord);
  const found: Partial<Record<GuestKind, number>> = {};
  for (const k of kinds) {
    const m = numberFirst ? before(k) : after(k);
    if (m) found[k] = Number(m[1]);
  }
  for (const k of ["adults", "children", "infants"] as const) {
    const singular = SINGULAR[k];
    if (found[k] === undefined && singular && new RegExp(`(?<!\\d\\s*)${word(singular)}`).test(s)) found[k] = 1;
  }
  if (found.adults === undefined && new RegExp(word("זוג|couple")).test(s)) found.adults = 2;
  if (found.adults === undefined && found.children === undefined && found.infants === undefined) {
    found.adults = found.total;
  }

  if (found.adults === undefined) return null;
  return { adults: found.adults, children: found.children ?? 0, infants: found.infants ?? 0 };
}
