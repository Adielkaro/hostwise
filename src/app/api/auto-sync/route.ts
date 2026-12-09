import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/secret";
import { syncAllSheets } from "@/lib/sheet-sync";
import { getServiceClient } from "@/lib/supabase-server";

export const maxDuration = 60;

/**
 * Daily Vercel Cron (vercel.json): imports new leads from every property's Google Sheet.
 * Vercel sends "Authorization: Bearer <CRON_SECRET>" when CRON_SECRET is set in the project.
 * Returns totals plus one SyncReport per property (counts and generic reasons only).
 */
export async function GET(req: Request) {
  if (!bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await syncAllSheets({ db: getServiceClient() });
    return NextResponse.json(result);
  } catch (e) {
    console.error("[auto-sync] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "שגיאה בסנכרון" }, { status: 500 });
  }
}
