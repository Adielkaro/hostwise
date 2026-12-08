/**
 * WhatsApp webhook simulator: sends messages in the WhatsApp Cloud API webhook format to a LOCAL server.
 *
 * Start the app without real WhatsApp sending first:
 *   PowerShell:  $env:DRY_RUN="1"; npm run dev
 *   bash:        DRY_RUN=1 npm run dev
 * Bot replies are then printed in the dev-server console instead of being sent.
 *
 * Usage:
 *   npm run simulate -- --from 0501234567 --text "כן"     one message
 *   npm run simulate -- --from 0501234567                 interactive: each line you type is a message
 *   npm run simulate -- --from <owner phone> --text "אשר ABC123"
 * Options / env:
 *   --from  / SIM_FROM   sender phone (05X..., +972... or 972...). Required.
 *   --text               message text. Omit for interactive mode.
 *   --name  / SIM_NAME   sender profile name (default "Simulator")
 *   --url   / SIM_URL    webhook URL (default http://localhost:3000/api/webhook). Must be localhost.
 *
 * Runs directly on Node 22.18+ / 24 (built-in TypeScript type stripping): no build step.
 * Self-contained on purpose (no "@/..." imports), so it only uses erasable TypeScript syntax.
 */

import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";

export const DEFAULT_URL = "http://localhost:3000/api/webhook";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export interface SimOptions {
  from: string;
  text: string | null;
  name: string;
  url: string;
}

/** WhatsApp sends sender numbers as digits with country code and no plus: 972501234567. */
export function toWaId(phone: string): string {
  let s = phone.trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  if (s.startsWith("0")) s = `972${s.slice(1)}`;
  if (!/^\d{8,15}$/.test(s)) throw new Error(`Invalid phone: ${phone}`);
  return s;
}

/** Refuses anything but a local server, so the simulator cannot drive production. */
export function assertLocalUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing to send to ${parsed.hostname}: the simulator only targets localhost`);
  }
  return parsed;
}

export function parseArgs(argv: string[], env: Record<string, string | undefined>): SimOptions {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
      flags[arg.slice(2)] = value;
      i++;
    }
  }
  const known = new Set(["from", "text", "name", "url"]);
  for (const key of Object.keys(flags)) {
    if (!known.has(key)) throw new Error(`Unknown option: --${key}`);
  }

  const fromRaw = flags.from ?? env.SIM_FROM;
  if (!fromRaw) throw new Error("Missing --from (or SIM_FROM)");
  const url = flags.url ?? env.SIM_URL ?? DEFAULT_URL;
  assertLocalUrl(url);

  return {
    from: toWaId(fromRaw),
    text: flags.text ?? null,
    name: flags.name ?? env.SIM_NAME ?? "Simulator",
    url,
  };
}

/** A text-message webhook payload, shaped like the WhatsApp Cloud API sends it. */
export function buildWebhookPayload(from: string, text: string, name: string, now: Date = new Date()) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "SIMULATOR_WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550000000", phone_number_id: "SIMULATOR_PHONE_NUMBER_ID" },
              contacts: [{ profile: { name }, wa_id: from }],
              messages: [
                {
                  from,
                  id: `wamid.SIM${randomUUID().replace(/-/g, "")}`,
                  timestamp: String(Math.floor(now.getTime() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

async function send(opts: SimOptions, text: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(opts.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildWebhookPayload(opts.from, text, opts.name)),
    });
  } catch {
    throw new Error(`Could not reach ${opts.url}. Is the dev server running? (DRY_RUN=1 npm run dev)`);
  }
  const body = await res.text();
  console.log(`-> ${opts.from}: ${text}\n<- HTTP ${res.status} ${body}`);
  console.log("   (bot replies appear in the dev-server console when it runs with DRY_RUN=1)\n");
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2), process.env);
  if (opts.text !== null) {
    await send(opts, opts.text);
    return;
  }
  console.log(`Interactive mode: sending as ${opts.from} to ${opts.url}. Empty line or Ctrl+C to quit.\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const line = (await rl.question("> ")).trim();
      if (!line) break;
      await send(opts, line);
    }
  } finally {
    rl.close();
  }
}

const isEntryPoint = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
