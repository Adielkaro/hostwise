/**
 * Google Sheets lead import: pure helpers (no I/O). The sheet must be shared as
 * "Anyone with the link can view" so its CSV export can be fetched without credentials.
 * Fetching and saving live in src/lib/sheet-sync.ts.
 */
import { parseDateRange, parseGuests, parseSubmittedAt, type DateRange, type GuestCounts } from "./free-text";
import { classifyHeader, toLang, type LeadField } from "./lead-fields";
import {
  normalizeIsraeliPhone, validateLead, type FormAnswer, type FormAnswers, type LeadInput, type PartialLeadInput,
} from "./leads";

const SHEETS_HOST = "docs.google.com";

/**
 * Converts a Google Sheets link into its CSV export URL. Accepts:
 * - .../spreadsheets/d/<id>/edit, /edit#gid=<gid>, /edit?gid=<gid>, /view, /export?format=csv&gid=<gid>
 * - published links: .../spreadsheets/d/e/<pubId>/pubhtml?gid=<gid> (and /pub)
 * Without a gid the export returns the first tab.
 * Returns null for anything that is not a docs.google.com spreadsheet link, so the server never
 * fetches an arbitrary URL taken from the database.
 */
export function toCsvExportUrl(link: string | null | undefined): string | null {
  if (!link) return null;
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== SHEETS_HOST) return null;

  const gid = (url.searchParams.get("gid") ?? new URLSearchParams(url.hash.slice(1)).get("gid") ?? "").trim();
  const gidParam = /^\d+$/.test(gid) ? `&gid=${gid}` : "";

  const published = url.pathname.match(/^\/spreadsheets\/d\/e\/([\w-]+)(?:\/|$)/);
  if (published) {
    return `https://${SHEETS_HOST}/spreadsheets/d/e/${published[1]}/pub?output=csv${gidParam}`;
  }
  const regular = url.pathname.match(/^\/spreadsheets\/d\/([\w-]{10,})(?:\/|$)/);
  if (regular) {
    return `https://${SHEETS_HOST}/spreadsheets/d/${regular[1]}/export?format=csv${gidParam}`;
  }
  return null;
}

/**
 * RFC 4180 CSV parser: quoted cells may contain commas, newlines and doubled quotes ("").
 * Accepts \n and \r\n line endings and strips a leading BOM. Blank lines are kept as [""] so that
 * record numbers match sheet row numbers (a cell with newlines is still one record).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const s = text.startsWith("﻿") ? text.slice(1) : text;

  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = "";
  };

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      endRow();
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

export type ColumnMap = Partial<Record<LeadField, number>>;

/** Where everything is in the sheet: column indexes by role (see classifyHeader). */
export interface SheetLayout {
  /** Lead fields in their own columns (first matching column wins). */
  columns: ColumnMap;
  /** One free-text column with the whole stay, used when there are no separate check-in/out columns. */
  dates?: number;
  /** One free-text column with the whole party, used when there is no separate adults column. */
  guests?: number;
  /** Form timestamp: the reference for dates written without a year. */
  submittedAt?: number;
  /** "שאלה N" columns. */
  questions: Array<{ index: number; number: number; title: string }>;
  /** Notes and any column not recognized (or a second column of a role already taken). */
  others: Array<{ index: number; title: string }>;
}

/**
 * Maps header cells to roles. Required: a phone column, the stay (one dates column or check-in +
 * check-out columns) and the party (one guests column or an adults column). Missing parts are
 * reported as the separate-column fields (check_in, check_out, adults). Untitled columns are ignored.
 */
export function mapColumns(header: readonly string[]): SheetLayout & { missing: LeadField[] } {
  const layout: SheetLayout = { columns: {}, questions: [], others: [] };
  header.forEach((rawTitle, index) => {
    const title = rawTitle.trim().slice(0, MAX_TITLE_LENGTH);
    if (!title) return;
    const kind = classifyHeader(title);
    if (kind.kind === "field" && layout.columns[kind.field] === undefined) layout.columns[kind.field] = index;
    else if (kind.kind === "dates" && layout.dates === undefined) layout.dates = index;
    else if (kind.kind === "guests" && layout.guests === undefined) layout.guests = index;
    else if (kind.kind === "submitted_at" && layout.submittedAt === undefined) layout.submittedAt = index;
    else if (kind.kind === "question") layout.questions.push({ index, number: kind.number, title });
    else layout.others.push({ index, title });
  });

  const { columns } = layout;
  const missing: LeadField[] = [];
  if (columns.phone === undefined) missing.push("phone");
  if (layout.dates === undefined) {
    if (columns.check_in === undefined) missing.push("check_in");
    if (columns.check_out === undefined) missing.push("check_out");
  }
  if (layout.guests === undefined && columns.adults === undefined) missing.push("adults");
  return { ...layout, missing };
}

/**
 * property_questions row, as loaded by the sync (select "*"). The real table's columns are not in
 * the repo, so every field may be missing (undefined) as well as null.
 */
export interface PropertyQuestion {
  question?: string | null;
  order_index?: number | null;
  created_at?: string | null;
}

/** Question texts in form order: order_index (missing last), then created_at. "שאלה 1" = the first. */
export function orderQuestions(rows: readonly PropertyQuestion[]): Array<string | null> {
  const key = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : Number.POSITIVE_INFINITY);
  const created = (s: unknown) => (typeof s === "string" ? s : "");
  return [...rows]
    .sort((a, b) => key(a.order_index) - key(b.order_index) || created(a.created_at).localeCompare(created(b.created_at)))
    .map((r) => (typeof r.question === "string" && r.question.trim() !== "" ? r.question.trim() : null));
}

const MAX_ANSWER_LENGTH = 2000;
const MAX_TITLE_LENGTH = 200;

/**
 * Form answers of one row. Empty answers are skipped. Guest text is kept as plain strings (capped
 * in length) and never interpreted. `unmatched` = answered "שאלה N" columns with no Nth question.
 */
export function buildFormAnswers(
  cells: readonly string[],
  layout: Pick<SheetLayout, "questions" | "others">,
  questions: ReadonlyArray<string | null>,
): { answers: FormAnswer[]; unmatched: number } {
  const answers: FormAnswer[] = [];
  let unmatched = 0;
  const value = (index: number) => (cells[index] ?? "").trim().slice(0, MAX_ANSWER_LENGTH);

  const columns = [
    ...layout.questions.map((q) => ({ ...q, isQuestion: true })),
    ...layout.others.map((o) => ({ ...o, number: 0, isQuestion: false })),
  ].sort((a, b) => a.index - b.index);

  for (const col of columns) {
    const answer = value(col.index);
    if (!answer) continue;
    if (col.isQuestion) {
      const question = questions[col.number - 1] ?? null;
      if (question === null) unmatched++;
      answers.push({ question, answer, column: col.title });
    } else {
      answers.push({ question: col.title, answer });
    }
  }
  return { answers, unmatched };
}

/** row = 1-based row number in the sheet (the header is row 1), for the owner to find it. */
export type SheetRow =
  /** Dates and guests read and validated. */
  | { row: number; status: "parsed"; lead: LeadInput; form_answers?: FormAnswers; unmatched_questions: number }
  /** Valid phone, but dates and/or guests unreadable: saved without them, raw text in form_answers. */
  | { row: number; status: "incomplete"; lead: PartialLeadInput; form_answers: FormAnswers; unmatched_questions: number }
  /** Check-in already passed: skipped. */
  | { row: number; status: "past" }
  /** Cannot be saved (bad phone, name too long...): validateLead's errors. */
  | { row: number; status: "rejected"; errors: string[] };

export type ParsedSheet =
  | { ok: true; rows: SheetRow[] }
  | { ok: false; error: "empty" | "missing_columns"; missing?: LeadField[] };

const isPastError = (e: string) => e === "check_in is in the past";
const isDateError = (e: string) => !isPastError(e) && (e.startsWith("check_in") || e.startsWith("check_out"));
const isGuestError = (e: string) => /^(adults|children|infants)\b/.test(e);

/** Whole number from a separate guests column; "" = not given. */
function toCount(value: string): number | null | undefined {
  if (value === "") return undefined;
  return /^\d{1,3}$/.test(value) ? Number(value) : null;
}

/**
 * Turns CSV text into one result per non-blank data row (see SheetRow). The header is the first line.
 * Free-text dates and guests are parsed with free-text.ts; dates without a year are resolved
 * against the row's submission date (else `today`). `questions` = orderQuestions(property_questions).
 * Pure: `today` is passed in.
 */
export function parseLeadSheet(
  csv: string,
  propertyId: string,
  today: string,
  questions: ReadonlyArray<string | null> = [],
): ParsedSheet {
  const table = parseCsv(csv);
  if (table.length < 1 || isBlank(table[0])) return { ok: false, error: "empty" };
  const { missing, ...layout } = mapColumns(table[0]);
  if (missing.length > 0) return { ok: false, error: "missing_columns", missing };
  const { columns } = layout;
  const separateDates = columns.check_in !== undefined && columns.check_out !== undefined;
  const separateGuests = columns.adults !== undefined;

  const rows: SheetRow[] = [];
  table.forEach((cells, i) => {
    if (i === 0 || isBlank(cells)) return;
    const row = i + 1;
    const at = (index: number | undefined) => (index === undefined ? "" : (cells[index] ?? "").trim());
    const field = (f: LeadField) => at(columns[f]);

    const reference = parseSubmittedAt(at(layout.submittedAt)) ?? today;
    let rawDates: string;
    let dates: DateRange | null;
    if (separateDates) {
      const [from, to] = [field("check_in"), field("check_out")];
      rawDates = from || to ? `${from} - ${to}` : "";
      dates = from && to ? parseDateRange(rawDates, reference) : null;
    } else {
      rawDates = at(layout.dates);
      dates = parseDateRange(rawDates, reference);
    }

    let rawGuests: string;
    let guests: GuestCounts | null;
    if (separateGuests) {
      const raw = [field("adults"), field("children"), field("infants")];
      rawGuests = raw.some(Boolean) ? raw.join(" / ") : "";
      const [adults, children, infants] = raw.map(toCount);
      guests = typeof adults === "number" && children !== null && infants !== null
        ? { adults, children: children ?? 0, infants: infants ?? 0 }
        : null;
    } else {
      rawGuests = at(layout.guests);
      guests = parseGuests(rawGuests);
    }

    const name = field("name") || null;
    const lang = field("lang") ? toLang(field("lang")) : "he";
    const result = validateLead(
      {
        property_id: propertyId, name, phone: field("phone"), lang,
        check_in: dates?.check_in ?? "", check_out: dates?.check_out ?? "",
        adults: guests?.adults ?? "", children: guests?.children, infants: guests?.infants,
      },
      today,
    );

    const { answers, unmatched } = buildFormAnswers(cells, layout, questions);
    if (result.ok) {
      const form_answers = answers.length > 0 ? { answers } : undefined;
      rows.push({ row, status: "parsed", lead: result.lead, form_answers, unmatched_questions: unmatched });
      return;
    }

    const { errors } = result;
    if (errors.some((e) => !isDateError(e) && !isGuestError(e) && !isPastError(e))) {
      rows.push({ row, status: "rejected", errors });
      return;
    }
    if (errors.some(isPastError)) {
      rows.push({ row, status: "past" });
      return;
    }

    const okDates = dates !== null && !errors.some(isDateError) ? dates : null;
    const okGuests = guests !== null && !errors.some(isGuestError) ? guests : null;
    const form_answers: FormAnswers = {
      answers,
      ...(okDates ? {} : { raw_dates: rawDates.slice(0, MAX_ANSWER_LENGTH) }),
      ...(okGuests ? {} : { raw_guests: rawGuests.slice(0, MAX_ANSWER_LENGTH) }),
    };
    const lead: PartialLeadInput = {
      property_id: propertyId,
      name,
      phone: normalizeIsraeliPhone(field("phone")) as string, // no phone error, so it is valid
      check_in: okDates?.check_in ?? null,
      check_out: okDates?.check_out ?? null,
      adults: okGuests?.adults ?? null,
      children: okGuests?.children ?? null,
      infants: okGuests?.infants ?? null,
      lang,
    };
    rows.push({ row, status: "incomplete", lead, form_answers, unmatched_questions: unmatched });
  });
  return { ok: true, rows };
}

function isBlank(cells: readonly string[]): boolean {
  return cells.every((c) => c.trim() === "");
}

export type RejectionReason =
  | "invalid_phone"
  | "past_check_in"
  | "invalid_dates"
  | "invalid_guests"
  | "invalid_name"
  | "invalid_lang"
  | "other";

/**
 * Generic reasons for validateLead errors, safe to log and report (no personal data).
 * One row can have several reasons; each appears once.
 */
export function rejectionReasons(errors: readonly string[]): RejectionReason[] {
  const reasons = new Set<RejectionReason>();
  for (const e of errors) {
    if (e.startsWith("phone")) reasons.add("invalid_phone");
    else if (e === "check_in is in the past") reasons.add("past_check_in");
    else if (e.startsWith("check_in") || e.startsWith("check_out")) reasons.add("invalid_dates");
    else if (/^(adults|children|infants)\b/.test(e)) reasons.add("invalid_guests");
    else if (e.startsWith("name")) reasons.add("invalid_name");
    else if (e.startsWith("lang")) reasons.add("invalid_lang");
    else reasons.add("other");
  }
  return [...reasons];
}
