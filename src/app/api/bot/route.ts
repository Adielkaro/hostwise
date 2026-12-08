import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isDryRun, logDryRun } from "@/lib/whatsapp";

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(req: Request) {
  const { phone, name, dates, guests, property_id, check_in, check_out } = await req.json();

  const shortId = Math.random().toString(36).substring(2, 8).toUpperCase();

  // שמירת השיחה ב-Supabase
  const { data: conv, error } = await supabase.from("conversations").insert({
    phone,
    name,
    guests: guests || "",
    check_in: check_in || null,
    check_out: check_out || null,
    status: "details_sent",
    short_id: shortId,
    property_id: property_id || null,
  }).select().single();

  if (error) {
    console.error("Supabase error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  const message = `היי ${name || ""}, תודה שהתעניינת.\n\nנשמח לוודא את הפרטים:\nתאריכים: ${dates || (check_in + " - " + check_out)}\nאורחים: ${guests}\n\nהאם הפרטים נכונים? (כן/לא)`;

  if (isDryRun()) {
    logDryRun(phone, message);
    return NextResponse.json({ success: true, conversation: conv, data: { dry_run: true } });
  }

  const res = await fetch(
    `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: phone,
        type: "text",
        text: { body: message },
      }),
    }
  );

  const data = await res.json();
  console.log("WhatsApp Response:", JSON.stringify(data, null, 2));

  return NextResponse.json({ success: true, conversation: conv, data });
}