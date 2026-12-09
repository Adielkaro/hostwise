/**
 * Imports leads from each property's Google Sheet (property_connections.sheets_url) into conversations.
 * Uses the pure helpers in sheets.ts plus validateLead / saveLead. Sends no WhatsApp messages.
 * Logs counts and generic reasons only: never names, phones or cell values.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LeadField } from "./lead-fields";
import { saveLead, todayInIsrael } from "./leads";
import {
  orderQuestions, parseLeadSheet, rejectionReasons, toCsvExportUrl, type PropertyQuestion, type RejectionReason,
} from "./sheets";

export type SyncError =
  | "invalid_url" // not a docs.google.com spreadsheet link
  | "fetch_failed" // network error, timeout or HTTP error
  | "not_public" // Google answered with a page instead of CSV: the sheet is not shared by link
  | "empty"
  | "missing_columns"
  | "unknown_property"
  | "save_failed"; // database error; the rest of the sheet was skipped

export interface SyncReport {
  property_id: string;
  ok: boolean;
  error?: SyncError;
  missing_columns?: LeadField[];
  /** Non-blank data rows in the sheet. */
  rows_read: number;
  /** Rows whose dates and guests were read and validated (created or duplicate). */
  parsed: number;
  /**
   * Saved rows (created or duplicate) that need a look: dates or guests unreadable (saved without
   * them, raw text in form_answers), or a "שאלה N" answer with no Nth property question.
   */
  needs_review: number;
  /** Rows whose check-in already passed: skipped. */
  past: number;
  created: number;
  duplicates: number;
  /** Rows that cannot be saved (e.g. invalid phone). */
  rejected: number;
  /** Rejected rows per reason. A row with several problems counts under each of them. */
  rejection_reasons: Partial<Record<RejectionReason, number>>;
}

export interface SyncDeps {
  db: SupabaseClient;
  fetchFn?: typeof fetch;
  /** YYYY-MM-DD in Israel; defaults to todayInIsrael(). */
  today?: string;
  /** Per-sheet fetch timeout. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function emptyReport(propertyId: string): SyncReport {
  return {
    property_id: propertyId, ok: true, rows_read: 0, parsed: 0, needs_review: 0, past: 0,
    created: 0, duplicates: 0, rejected: 0, rejection_reasons: {},
  };
}

/** Counts only: safe for Vercel logs (no names, phones or answers). */
function summary(r: Pick<SyncReport, "rows_read" | "parsed" | "needs_review" | "past" | "created" | "duplicates" | "rejected">) {
  return (
    `read ${r.rows_read}, parsed ${r.parsed}, needs_review ${r.needs_review}, past ${r.past}, ` +
    `created ${r.created}, duplicates ${r.duplicates}, rejected ${r.rejected}`
  );
}

/**
 * The property's questions in form order ("שאלה 1" = index 0). Throws on a database error.
 * Selects "*" because the table's real columns are not in the repo: order_index / created_at may not exist.
 */
export async function loadQuestions(db: SupabaseClient, propertyId: string): Promise<Array<string | null>> {
  const { data, error } = await db
    .from("property_questions")
    .select("*")
    .eq("property_id", propertyId);
  if (error) throw new Error(`Failed to load property questions: ${error.message}`);
  return orderQuestions((data ?? []) as PropertyQuestion[]);
}

function fail(report: SyncReport, error: SyncError): SyncReport {
  console.warn(`[sheet-sync] property ${report.property_id}: ${error}`);
  return { ...report, ok: false, error };
}

/** Reads the sheet link of one property, or null if it has none. */
export async function loadSheetsUrl(db: SupabaseClient, propertyId: string): Promise<string | null> {
  const { data, error } = await db
    .from("property_connections")
    .select("sheets_url")
    .eq("property_id", propertyId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Failed to load property connection: ${error.message}`);
  const url = (data as { sheets_url?: unknown } | null)?.sheets_url;
  return typeof url === "string" && url.trim() !== "" ? url : null;
}

/** Fetches one sheet and saves its new leads. Never throws for sheet or row problems: see report.error. */
export async function syncPropertySheet(propertyId: string, sheetsUrl: string, deps: SyncDeps): Promise<SyncReport> {
  const { db, fetchFn = fetch, today = todayInIsrael(), timeoutMs = DEFAULT_TIMEOUT_MS } = deps;
  let report = emptyReport(propertyId);

  const csvUrl = toCsvExportUrl(sheetsUrl);
  if (!csvUrl) return fail(report, "invalid_url");

  let csv: string;
  try {
    const res = await fetchFn(csvUrl, { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      console.warn(`[sheet-sync] property ${propertyId}: HTTP ${res.status} from Google`);
      return fail(report, "fetch_failed");
    }
    if (!(res.headers.get("content-type") ?? "").includes("text/csv")) return fail(report, "not_public");
    csv = await res.text();
  } catch (e) {
    console.warn(`[sheet-sync] property ${propertyId}: fetch error ${e instanceof Error ? e.name : "unknown"}`);
    return fail(report, "fetch_failed");
  }

  // Questions only label "שאלה N" answers; the leads matter more, so continue without them.
  let questions: Array<string | null> = [];
  try {
    questions = await loadQuestions(db, propertyId);
  } catch {
    // The message can include database details; do not log it.
    console.warn(`[sheet-sync] property ${propertyId}: questions not loaded, continuing without them`);
  }

  const parsed = parseLeadSheet(csv, propertyId, today, questions);
  if (!parsed.ok) {
    if (parsed.missing) report = { ...report, missing_columns: parsed.missing };
    return fail(report, parsed.error);
  }

  report.rows_read = parsed.rows.length;
  for (const row of parsed.rows) {
    if (row.status === "past") {
      report.past++;
      continue;
    }
    if (row.status === "rejected") {
      report.rejected++;
      for (const reason of rejectionReasons(row.errors)) {
        report.rejection_reasons[reason] = (report.rejection_reasons[reason] ?? 0) + 1;
      }
      continue;
    }
    try {
      const result = await saveLead(db, row.lead, undefined, { formAnswers: row.form_answers });
      if (result.status === "unknown_property") return fail(report, "unknown_property");
      if (result.status === "created") report.created++;
      else report.duplicates++;
      if (row.status === "parsed") report.parsed++;
      if (row.status === "incomplete" || row.unmatched_questions > 0) report.needs_review++;
    } catch (e) {
      // saveLead's message can include database details; log only which step failed.
      const step = e instanceof Error ? e.message.split(":")[0] : "unknown error";
      console.error(`[sheet-sync] property ${propertyId}, row ${row.row}: ${step}`);
      return fail(report, "save_failed");
    }
  }

  console.log(`[sheet-sync] property ${propertyId}: ${summary(report)} ${JSON.stringify(report.rejection_reasons)}`);
  return report;
}

export interface SyncAllResult {
  properties: number;
  rows_read: number;
  parsed: number;
  needs_review: number;
  past: number;
  created: number;
  duplicates: number;
  rejected: number;
  failed_properties: number;
  results: SyncReport[];
}

/** Syncs every property that has a sheet link, one after another. */
export async function syncAllSheets(deps: SyncDeps): Promise<SyncAllResult> {
  const { data, error } = await deps.db
    .from("property_connections")
    .select("property_id, sheets_url")
    .not("sheets_url", "is", null);
  if (error) throw new Error(`Failed to load property connections: ${error.message}`);

  const connections = ((data ?? []) as Array<{ property_id: unknown; sheets_url: unknown }>).filter(
    (c): c is { property_id: string; sheets_url: string } =>
      typeof c.property_id === "string" && typeof c.sheets_url === "string" && c.sheets_url.trim() !== "",
  );

  const today = deps.today ?? todayInIsrael();
  const results: SyncReport[] = [];
  for (const c of connections) {
    results.push(await syncPropertySheet(c.property_id, c.sheets_url, { ...deps, today }));
  }

  const total = (key: "rows_read" | "parsed" | "needs_review" | "past" | "created" | "duplicates" | "rejected") =>
    results.reduce((n, r) => n + r[key], 0);
  const result: SyncAllResult = {
    properties: results.length,
    rows_read: total("rows_read"),
    parsed: total("parsed"),
    needs_review: total("needs_review"),
    past: total("past"),
    created: total("created"),
    duplicates: total("duplicates"),
    rejected: total("rejected"),
    failed_properties: results.filter((r) => !r.ok).length,
    results,
  };
  console.log(
    `[sheet-sync] all: properties ${result.properties}, failed ${result.failed_properties}, ${summary(result)}`,
  );
  return result;
}
