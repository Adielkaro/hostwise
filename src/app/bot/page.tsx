import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(req: Request) {
  const { phone, name, dates, guests, property_id, check_in, check_out } = await req.json();

  const shortId = Math.random().toString(36).slice(2, 8).toUpperCase();

  await supabase.from("conversations").insert({
    phone,
    name,
    property_id,
    check_in,
    check_out,
    guests,
    status: "details_sent",
    short_id: shortId,
  });

  const message = `היי ${name}, תודה שהתעניינת.\n\nנשמח לוודא את הפרטים:\nתאריכים: ${dates || (check_in + " - " + check_out)}\nאורחים: ${guests}\n\nהאם הפרטים נכונים? (כן/לא)`;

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
  return NextResponse.json({ success: true, shortId, data });
}