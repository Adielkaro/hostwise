/**
 * WhatsApp Cloud API text messages.
 *
 * DRY_RUN=1 (local development / the simulator): nothing is sent, the message is printed to the console.
 * When DRY_RUN is not "1" the behavior is unchanged: if WHATSAPP_TOKEN / PHONE_NUMBER_ID are missing
 * nothing is sent, otherwise the message is POSTed to the Graph API.
 */

const GRAPH_URL = "https://graph.facebook.com/v21.0";

export function isDryRun(): boolean {
  return process.env.DRY_RUN === "1";
}

export function logDryRun(to: string, text: string): void {
  console.log(`[DRY_RUN] WhatsApp -> ${to}\n${text}\n`);
}

/**
 * Sends a text message. Returns the Graph API response, or null when nothing was sent
 * (dry run or missing credentials).
 */
export async function sendWhatsAppText(to: string, text: string): Promise<Response | null> {
  if (isDryRun()) {
    logDryRun(to, text);
    return null;
  }
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) return null;
  return fetch(`${GRAPH_URL}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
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
