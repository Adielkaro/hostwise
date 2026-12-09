/**
 * Google Sheets lead import: pure helpers (no I/O). The sheet must be shared as
 * "Anyone with the link can view" so its CSV export can be fetched without credentials.
 * Fetching and saving live in src/lib/sheet-sync.ts.
 */
import { buildTitleLookup, normalizeTitle, toIsoDate, toLang, type LeadField } from "./lead-fields";
import { validateLead, type LeadInput } from "./leads";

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

/** Columns that must exist in the header row for the sheet to be importable. */
export const REQUIRED_COLUMNS: readonly LeadField[] = ["phone", "check_in", "check_out", "adults"];

export type ColumnMap = Partial<Record<LeadField, number>>;

/** Maps header cells to fields by title. Unknown columns (e.g. the form timestamp) are ignored; the first match wins. */
export function mapColumns(header: readonly string[]): { columns: ColumnMap; missing: LeadField[] } {
  const lookup = buildTitleLookup();
  const columns: ColumnMap = {};
  header.forEach((title, index) => {
    const field = lookup.get(normalizeTitle(title));
    if (field && columns[field] === undefined) columns[field] = index;
  });
  const missing = REQUIRED_COLUMNS.filter((f) => columns[f] === undefined);
  return { columns, missing };
}

export type SheetRow =
  /** row = 1-based row number in the sheet (the header is row 1), for the owner to find it. */
  | { row: number; ok: true; lead: LeadInput }
  | { row: number; ok: false; errors: string[] };

export type ParsedSheet =
  | { ok: true; rows: SheetRow[] }
  | { ok: false; error: "empty" | "missing_columns"; missing?: LeadField[] };

/**
 * Turns CSV text into one result per non-blank data row: a validated lead or validateLead's errors.
 * The header is the first line. Dates are converted with toIsoDate, the language with toLang.
 * Pure: `today` is passed in.
 */
export function parseLeadSheet(csv: string, propertyId: string, today: string): ParsedSheet {
  const table = parseCsv(csv);
  if (table.length < 1 || isBlank(table[0])) return { ok: false, error: "empty" };
  const { columns, missing } = mapColumns(table[0]);
  if (missing.length > 0) return { ok: false, error: "missing_columns", missing };

  const cell = (cells: string[], field: LeadField): string | undefined => {
    const index = columns[field];
    if (index === undefined) return undefined;
    const value = (cells[index] ?? "").trim();
    return value === "" ? undefined : value;
  };

  const rows: SheetRow[] = [];
  table.forEach((cells, i) => {
    if (i === 0 || isBlank(cells)) return;
    const lang = cell(cells, "lang");
    const body = {
      property_id: propertyId,
      name: cell(cells, "name") ?? null,
      phone: cell(cells, "phone") ?? "",
      check_in: toIsoDate(cell(cells, "check_in")),
      check_out: toIsoDate(cell(cells, "check_out")),
      adults: cell(cells, "adults") ?? "",
      children: cell(cells, "children"),
      infants: cell(cells, "infants"),
      lang: lang === undefined ? undefined : toLang(lang),
    };
    const result = validateLead(body, today);
    const row = i + 1;
    rows.push(result.ok ? { row, ok: true, lead: result.lead } : { row, ok: false, errors: result.errors });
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
