import { NextResponse } from "next/server";
import { saveLead, todayInIsrael, validateLead } from "@/lib/leads";
import { secretMatches } from "@/lib/secret";
import { getServiceClient } from "@/lib/supabase-server";

/**
 * Creates a lead from an external form (e.g. the Google Forms Apps Script in docs/).
 * Requires the x-leads-secret header to match LEADS_SECRET. Does not send WhatsApp messages.
 */
export async function POST(req: Request) {
  if (!secretMatches(req.headers.get("x-leads-secret"), process.env.LEADS_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const validation = validateLead(body, todayInIsrael());
  if (!validation.ok) {
    return NextResponse.json({ error: "Invalid lead", details: validation.errors }, { status: 400 });
  }

  try {
    const result = await saveLead(getServiceClient(), validation.lead);
    switch (result.status) {
      case "unknown_property":
        return NextResponse.json({ error: "Unknown property_id" }, { status: 400 });
      case "duplicate":
        return NextResponse.json({ success: true, duplicate: true, id: result.id }, { status: 200 });
      case "created":
        return NextResponse.json({ success: true, duplicate: false, id: result.id }, { status: 201 });
    }
  } catch (e) {
    console.error("Error saving lead:", e);
    return NextResponse.json({ error: "Failed to save lead" }, { status: 500 });
  }
}
