import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const VERIFY_TOKEN = process.env.WEBHOOK_VERIFY_TOKEN;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

async function sendMessage(to: string, text: string) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) return;
  await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: text },
    }),
  });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (VERIFY_TOKEN && mode === "subscribe" && token === VERIFY_TOKEN) {
    return new NextResponse(challenge, { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const body = await req.json();

  try {
    const entry = body.entry?.[0]?.changes?.[0]?.value;
    const message = entry?.messages?.[0];
    if (!message) return NextResponse.json({ status: "ok" });

    const from = message.from;
    const text = (message.text?.body || "").trim();

    // Owner approval
    if (text.startsWith("אשר") || text.startsWith("דחה")) {
      const shortId = text.split(" ")[1];
      if (shortId) {
        const { data: conv } = await supabase
          .from("conversations")
          .select("*")
          .eq("short_id", shortId)
          .single();

        if (conv && (await isPropertyOwner(from, conv.property_id))) {
          if (text.startsWith("אשר")) {
            await supabase.from("conversations").update({ status: "approved" }).eq("id", conv.id);
            if (conv.check_in && conv.check_out && conv.property_id) {
              const dates = getDatesBetween(conv.check_in, conv.check_out);
              for (const date of dates) {
                await supabase.from("property_calendar").upsert({
                  property_id: conv.property_id,
                  date,
                  status: "booked",
                }, { onConflict: "property_id,date" });
              }
            }
            await sendMessage(from, `✅ אושר!\nהזמנה ${shortId} נסגרה ביומן.\nשם: ${conv.name}\nתאריכים: ${conv.check_in} - ${conv.check_out}`);
            if (conv.phone) {
              await sendMessage(conv.phone, `✅ ההזמנה אושרה!\nתאריכים: ${conv.check_in} - ${conv.check_out}\nנשמח לארח אותך.`);
            }
          } else {
            await supabase.from("conversations").update({ status: "rejected" }).eq("id", conv.id);
            await sendMessage(from, `❌ נדחה.\nהזמנה ${shortId} נדחתה.`);
            if (conv.phone) {
              await sendMessage(conv.phone, `לצערנו התאריכים לא זמינים כרגע. נשמח לעזור בפעם אחרת.`);
            }
          }
        }
      }
      return NextResponse.json({ status: "ok" });
    }

    // Customer conversation
    const { data: conv } = await supabase
      .from("conversations")
      .select("*")
      .eq("phone", from)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();

    if (!conv) {
      await sendMessage(from, "שלום! לא מצאתי שיחה פעילה. אנא פנה דרך הטופס.");
      return NextResponse.json({ status: "ok" });
    }

    const status = conv.status || "new";

    if (status === "new" || status === "details_sent") {
      if (text === "כן" || text.toLowerCase() === "yes") {
        await supabase.from("conversations").update({ status: "details_confirmed" }).eq("id", conv.id);
        const price = await calculatePrice(conv);
        await supabase.from("conversations").update({ status: "price_sent", price }).eq("id", conv.id);
        await sendMessage(from, `המחיר לתאריכים אלו: ${price} ₪\n\nהאם המחיר מתאים? (כן/לא)`);
      } else {
        await sendMessage(from, "אנא אשר שהפרטים נכונים על ידי שליחת 'כן'");
      }
    } else if (status === "price_sent") {
      if (text === "כן" || text.toLowerCase() === "yes") {
        await supabase.from("conversations").update({ status: "pending_owner" }).eq("id", conv.id);
        const { data: conn } = await supabase.from("property_connections").select("owner_phone").eq("property_id", conv.property_id).maybeSingle();
        const ownerPhone = conn?.owner_phone;
        const shortId = conv.short_id || conv.id.slice(0, 6);
        if (ownerPhone) {
          await sendMessage(ownerPhone, `🔔 ליד חדש לאישור!\n\nשם: ${conv.name}\nטלפון: ${conv.phone}\nתאריכים: ${conv.check_in} - ${conv.check_out}\nאורחים: ${conv.guests}\nמחיר: ${conv.price} ₪\n\nלאישור שלח: אשר ${shortId}\nלדחייה שלח: דחה ${shortId}`);
        }
        await sendMessage(from, "תודה! הפרטים נשלחו לבעל הנכס לאישור. נעדכן אותך בהקדם.");
      } else {
        await sendMessage(from, "הבנתי. אם תרצה מחיר אחר או תאריכים אחרים, עדכן אותנו.");
      }
    }

    return NextResponse.json({ status: "ok" });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ status: "ok" });
  }
}

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, "");
}

async function isPropertyOwner(from: string, propertyId: string | null | undefined): Promise<boolean> {
  if (!from || !propertyId) return false;
  const { data: conn } = await supabase
    .from("property_connections")
    .select("owner_phone")
    .eq("property_id", propertyId)
    .maybeSingle();
  const ownerPhone = conn?.owner_phone;
  if (!ownerPhone) return false;
  const sender = normalizePhone(String(from));
  return sender.length > 0 && sender === normalizePhone(String(ownerPhone));
}

function getDatesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  const current = new Date(start);
  const last = new Date(end);
  while (current < last) {
    dates.push(current.toISOString().split("T")[0]);
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

async function calculatePrice(conv: any): Promise<number> {
  if (!conv.property_id || !conv.check_in || !conv.check_out) return 0;
  const { data: pricing } = await supabase
    .from("property_pricing")
    .select("*")
    .eq("property_id", conv.property_id);
  const p: any = {};
  pricing?.forEach((item: any) => { p[item.type] = item.amount; });
  const weekday = Number(p.weekday) || 0;
  const weekend = Number(p.weekend) || weekday;
  const nights = Math.max(1, Math.round((new Date(conv.check_out).getTime() - new Date(conv.check_in).getTime()) / 86400000));
  return Math.round(((weekday + weekend) / 2) * nights);
}