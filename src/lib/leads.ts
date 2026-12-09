import type { SupabaseClient } from "@supabase/supabase-js";
import { parseIsoDate } from "./dates";

export type Lang = "he" | "en";

export interface LeadInput {
  property_id: string;
  name: string | null;
  /** 972XXXXXXXXX (Israeli mobile, no plus sign). */
  phone: string;
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  infants: number;
  lang: Lang;
}

export type LeadValidation =
  | { ok: true; lead: LeadInput }
  | { ok: false; errors: string[] };

const MAX_GUESTS_PER_FIELD = 50;
const MAX_NAME_LENGTH = 200;

/**
 * Normalizes an Israeli mobile number to 972XXXXXXXXX.
 * Accepts 05XXXXXXXX, +9725XXXXXXXX, 9725XXXXXXXX and 009725XXXXXXXX, with spaces, dashes,
 * dots or parentheses. Returns null for anything else (landlines, foreign numbers, garbage).
 */
export function normalizeIsraeliPhone(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  let s = String(raw).trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  if (!/^\d+$/.test(s)) return null;
  if (s.startsWith("0")) s = `972${s.slice(1)}`;
  // Leading-zero typo after the country code: +972 05X...
  if (s.startsWith("9720")) s = `972${s.slice(4)}`;
  return /^9725\d{8}$/.test(s) ? s : null;
}

/** Today's date in Israel as YYYY-MM-DD. */
export function todayInIsrael(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Integer from a number or a numeric string (form answers arrive as strings). */
function toInteger(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  if (typeof value === "string" && /^\s*\d+\s*$/.test(value)) return Number(value.trim());
  return null;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    parseIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates and normalizes a lead payload. Pure: no I/O, `today` is passed in.
 * children / infants default to 0 and lang defaults to "he" when missing.
 */
export function validateLead(body: unknown, today: string): LeadValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: ["body must be a JSON object"] };
  }
  const b = body as Record<string, unknown>;
  const errors: string[] = [];

  const propertyId = typeof b.property_id === "string" ? b.property_id.trim() : "";
  if (!propertyId) errors.push("property_id is required");

  let name: string | null = null;
  if (b.name !== undefined && b.name !== null) {
    if (typeof b.name !== "string") errors.push("name must be a string");
    else {
      name = b.name.trim() || null;
      if (name && name.length > MAX_NAME_LENGTH) errors.push(`name is longer than ${MAX_NAME_LENGTH} characters`);
    }
  }

  const phone = normalizeIsraeliPhone(b.phone);
  if (!phone) errors.push("phone must be an Israeli mobile number (05X... or +9725...)");

  const checkInValid = isValidIsoDate(b.check_in);
  const checkOutValid = isValidIsoDate(b.check_out);
  if (!checkInValid) errors.push("check_in must be a valid date in YYYY-MM-DD format");
  if (!checkOutValid) errors.push("check_out must be a valid date in YYYY-MM-DD format");
  if (checkInValid && checkOutValid) {
    // YYYY-MM-DD strings compare correctly as strings.
    if ((b.check_out as string) <= (b.check_in as string)) errors.push("check_out must be after check_in");
  }
  if (checkInValid && (b.check_in as string) < today) errors.push("check_in is in the past");

  const counts: Record<"adults" | "children" | "infants", number> = { adults: 0, children: 0, infants: 0 };
  for (const field of ["adults", "children", "infants"] as const) {
    const raw = b[field];
    if ((raw === undefined || raw === null || raw === "") && field !== "adults") continue;
    const n = toInteger(raw);
    if (n === null || n < 0 || n > MAX_GUESTS_PER_FIELD) {
      errors.push(`${field} must be a whole number between 0 and ${MAX_GUESTS_PER_FIELD}`);
    } else {
      counts[field] = n;
    }
  }
  if (!errors.some((e) => e.startsWith("adults")) && counts.adults < 1) errors.push("adults must be at least 1");

  let lang: Lang = "he";
  if (b.lang !== undefined && b.lang !== null && b.lang !== "") {
    if (b.lang === "he" || b.lang === "en") lang = b.lang;
    else errors.push('lang must be "he" or "en"');
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    lead: {
      property_id: propertyId,
      name,
      phone: phone as string,
      check_in: b.check_in as string,
      check_out: b.check_out as string,
      adults: counts.adults,
      children: counts.children,
      infants: counts.infants,
      lang,
    },
  };
}

/**
 * Same method as /api/sync-sheets and /api/bot: up to 6 uppercase base-36 characters.
 * Not guaranteed unique (no unique index); the owner approves with "אשר <short_id>".
 */
export function generateShortId(random: () => number = Math.random): string {
  return random().toString(36).substring(2, 8).toUpperCase();
}

/**
 * Legacy conversations.guests value. Older writers store it as a string (the raw sheet cell in
 * /api/sync-sheets, the request value or "" in /api/bot), so this is a string too.
 * Counts adults + children; infants are free (same as booking-rules.ts).
 */
export function legacyGuests(lead: Pick<LeadInput, "adults" | "children">): string {
  return String(lead.adults + lead.children);
}

/**
 * A sheet lead whose dates or guests could not be read from the guest's free text.
 * Saved anyway (status "new") so the bot can ask; the raw answers are in form_answers.
 */
export interface PartialLeadInput extends Omit<LeadInput, "check_in" | "check_out" | "adults" | "children" | "infants"> {
  check_in: string | null;
  check_out: string | null;
  adults: number | null;
  children: number | null;
  infants: number | null;
}

/**
 * One form answer. Guest-written text: stored as data only, never interpreted.
 * - Property question ("שאלה N"): question = the question text from property_questions, or null if
 *   the property has no Nth question; column = the sheet header.
 * - Any other column (notes etc.): question = the sheet header, no column.
 */
export interface FormAnswer {
  question: string | null;
  answer: string;
  column?: string;
}

/** conversations.form_answers (jsonb). raw_* are present only when that part could not be parsed. */
export interface FormAnswers {
  answers: FormAnswer[];
  raw_dates?: string;
  raw_guests?: string;
}

export type SaveLeadResult =
  | { status: "created"; id: string }
  | { status: "duplicate"; id: string }
  | { status: "unknown_property" };

/**
 * Stores a lead in conversations (status "new", with short_id and the legacy guests field),
 * unless one already exists for the same property_id + phone + check_in + check_out. Sends nothing.
 * A lead without dates (PartialLeadInput) is deduped on property_id + phone + no check_in +
 * the same form_answers.raw_dates instead, so the daily re-read of the sheet does not duplicate it.
 * form_answers is written only when given (requires the form_answers column, see supabase/migrations).
 * Note: without a unique index, two simultaneous identical requests can still both insert.
 */
export async function saveLead(
  db: SupabaseClient,
  lead: LeadInput | PartialLeadInput,
  makeShortId: () => string = generateShortId,
  options: { formAnswers?: FormAnswers } = {},
): Promise<SaveLeadResult> {
  const { data: property, error: propertyError } = await db
    .from("properties")
    .select("id")
    .eq("id", lead.property_id)
    .maybeSingle();
  if (propertyError) throw new Error(`Failed to look up property: ${propertyError.message}`);
  if (!property) return { status: "unknown_property" };

  let duplicateQuery = db
    .from("conversations")
    .select("id")
    .eq("property_id", lead.property_id)
    .eq("phone", lead.phone);
  duplicateQuery =
    lead.check_in && lead.check_out
      ? duplicateQuery.eq("check_in", lead.check_in).eq("check_out", lead.check_out)
      : duplicateQuery.is("check_in", null).eq("form_answers->>raw_dates", options.formAnswers?.raw_dates ?? "");
  const { data: existing, error: existingError } = await duplicateQuery.limit(1).maybeSingle();
  if (existingError) throw new Error(`Failed to check for duplicates: ${existingError.message}`);
  if (existing) return { status: "duplicate", id: String((existing as { id: unknown }).id) };

  const guests = lead.adults === null ? "" : legacyGuests({ adults: lead.adults, children: lead.children ?? 0 });
  const { data: inserted, error: insertError } = await db
    .from("conversations")
    .insert({
      ...lead,
      guests,
      short_id: makeShortId(),
      status: "new",
      ...(options.formAnswers ? { form_answers: options.formAnswers } : {}),
    })
    .select("id")
    .single();
  if (insertError) throw new Error(`Failed to save lead: ${insertError.message}`);
  return { status: "created", id: String((inserted as { id: unknown }).id) };
}
