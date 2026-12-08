import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendWhatsAppText } from "@/lib/whatsapp";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

// DRY_RUN=1 prints instead of sending (see src/lib/whatsapp.ts).
async function sendWhatsApp(to: string, text: string) {
  await sendWhatsAppText(to, text);
}

export async function POST(req: Request) {
  try {
    const { property_id } = await req.json();

    const { data: connections } = await supabase
      .from("property_connections")
      .select("*")
      .eq("property_id", property_id)
      .single();

    if (!connections?.sheets_url) {
      return NextResponse.json({ error: "אין קישור לגוגל שיטס" }, { status: 400 });
    }

    const sheetId = connections.sheets_url.match(/\/d\/([a-zA-Z0-9-_]+)/)?.[1];
    if (!sheetId) {
      return NextResponse.json({ error: "קישור לא תקין" }, { status: 400 });
    }

    const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
    const res = await fetch(csvUrl);
    const csv = await res.text();
    const lines = csv.split("\n").filter(l => l.trim());
    
    if (lines.length < 2) {
      return NextResponse.json({ error: "הגיליון ריק" }, { status: 400 });
    }

    const headers = lines[0].split(",").map(h => h.trim());

    const { data: property } = await supabase
      .from("properties")
      .select("name")
      .eq("id", property_id)
      .single();

    let newLeads = 0;

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map(c => c.trim());
      
      const name = cols[2] || "";
      const phone = (cols[3] || "").replace(/\D/g, "");
      const dates = cols[5] || "";
      const guests = cols[6] || "";

      if (!phone || phone.length < 9) continue;

      const fullPhone = phone.startsWith("972") ? phone : `972${phone.replace(/^0/, "")}`;

      const { data: existing } = await supabase
        .from("conversations")
        .select("id")
        .eq("phone", fullPhone)
        .eq("property_id", property_id)
        .maybeSingle();

      if (existing) continue;

      const shortId = Math.random().toString(36).substring(2, 8).toUpperCase();

      const { data: newConv } = await supabase
        .from("conversations")
        .insert([{
          property_id,
          phone: fullPhone,
          name,
          guests,
          status: "details_sent",
          short_id: shortId,
        }])
        .select()
        .single();

      if (newConv) {
        let message = `שלום ${name}! 👋\n\n`;
        message += `תודה שהתעניינת ב${property?.name || "הנכס"}.\n\n`;
        message += `📋 הפרטים שקיבלנו:\n`;
        if (dates) message += `📅 תאריכים: ${dates}\n`;
        if (guests) message += `👥 נפשות: ${guests}\n`;
        message += `\nהאם הפרטים נכונים?\nענה *כן* או *לא*`;

        await sendWhatsApp(fullPhone, message);
        newLeads++;
      }
    }

    return NextResponse.json({ success: true, newLeads });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "שגיאה בסנכרון" }, { status: 500 });
  }
}