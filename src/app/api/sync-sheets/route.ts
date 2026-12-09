import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/secret";
import { loadSheetsUrl, syncPropertySheet, type SyncError } from "@/lib/sheet-sync";
import { getServiceClient } from "@/lib/supabase-server";

export const maxDuration = 60;

const ERROR_STATUS: Record<SyncError, number> = {
  invalid_url: 422,
  not_public: 422,
  empty: 422,
  missing_columns: 422,
  unknown_property: 400,
  fetch_failed: 502,
  questions_failed: 500,
  save_failed: 500,
};

/**
 * Imports new leads from one property's Google Sheet (property_connections.sheets_url).
 * Body: { property_id }. Requires "Authorization: Bearer <CRON_SECRET>". Sends no WhatsApp messages.
 * The response is a SyncReport (counts and generic reasons only).
 */
export async function POST(req: Request) {
  if (!bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let propertyId: unknown;
  try {
    propertyId = ((await req.json()) as { property_id?: unknown } | null)?.property_id;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof propertyId !== "string" || propertyId.trim() === "") {
    return NextResponse.json({ error: "property_id is required" }, { status: 400 });
  }

  try {
    const db = getServiceClient();
    const sheetsUrl = await loadSheetsUrl(db, propertyId);
    if (!sheetsUrl) {
      return NextResponse.json({ error: "אין קישור לגוגל שיטס" }, { status: 400 });
    }
    const report = await syncPropertySheet(propertyId, sheetsUrl, { db });
    return NextResponse.json({ success: report.ok, ...report }, { status: report.error ? ERROR_STATUS[report.error] : 200 });
  } catch (e) {
    console.error("[sync-sheets] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "שגיאה בסנכרון" }, { status: 500 });
  }
}
