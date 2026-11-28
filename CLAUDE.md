[CLAUDE.md](https://github.com/user-attachments/files/35553131/CLAUDE.md)
@AGENTS.md

# Hostwise

Lead and booking management for vacation-rental owners (villas / zimmers) in Israel.
Guests arrive as leads, a WhatsApp bot confirms details and quotes a price, the owner approves
by WhatsApp reply, and the dates are blocked in the property calendar.

The product UI is Hebrew and RTL (`<html lang="he" dir="rtl">`, Heebo font). Some owner pages
also support English via `localStorage["lang"]`. Keep user-facing strings in Hebrew.

## Stack

- Next.js 16.4.3 (App Router, `cacheComponents`, `partialPrefetching`, Turbopack), React 19.3, TypeScript (strict)
- Tailwind CSS v4 (via `@tailwindcss/turbopack`), many pages also use inline styles
- Supabase: Postgres + Auth, `@supabase/supabase-js`
- WhatsApp Cloud API (`graph.facebook.com/v21.0`)
- Vercel hosting, with a cron job (`vercel.json`) hitting `/api/auto-sync` every 5 minutes

This Next.js version is newer than most training data. Before writing Next code, read the
relevant guide in `node_modules/next/dist/docs/` (see AGENTS.md).

## Commands

```bash
npm install
npm run dev          # http://localhost:3000
npm run build
npm run lint
npx tsc --noEmit     # typecheck (there is no "typecheck" script)
```

There are no tests yet.

## Environment variables (`.env.local`, never commit, never print values)

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (browser + server) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser client in `src/lib/supabase.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server routes only. Bypasses RLS. Never expose to the client |
| `WHATSAPP_TOKEN`, `PHONE_NUMBER_ID` | Sending WhatsApp messages |
| `NEXT_PUBLIC_URL` | Base URL used by `/api/auto-sync` to call `/api/sync-sheets` |

## Architecture

### Lead flow (`conversations.status`)

`new` / `details_sent` -> `details_confirmed` -> `price_sent` -> `pending_owner` -> `approved` | `rejected`

Lead sources:
- `POST /api/leads` creates a lead from a form (uses the anon client).
- `POST /api/bot` creates a conversation and sends the first WhatsApp message.
- Google Sheets: `POST /api/sync-sheets` imports new rows for one property (public sheet exported as CSV,
  fixed column positions: name=3rd, phone=4th, dates=6th, guests=7th). `GET /api/auto-sync` loops over
  `property_connections` that have a `sheets_url` and calls it. Triggered by the Vercel cron.

WhatsApp: `src/app/api/webhook/route.ts`
- `GET` is the Meta verification handshake.
- `POST` is a state machine on the latest conversation for the sender's phone.
- The owner approves or rejects by replying `אשר <short_id>` or `דחה <short_id>`.
  Approval upserts `property_calendar` rows (status `booked`) for each night.
- Price = average of weekday and weekend rate x nights, from `property_pricing`. Promotions are not applied yet.

### Data (Supabase tables used in code)

`conversations`, `properties`, `property_pricing` (rows with `type`: weekday, weekend, extra, min_weekday, min_weekend),
`property_promotions`, `property_rules`, `property_connections` (owner_phone, sheets_url),
`property_calendar` (unique on property_id + date), `property_owners` (user id -> property_id), `property_questions`.

The schema is not in this repo (no `supabase/migrations`). Do not guess columns: check the code that reads/writes
them, or ask. For schema changes, use the Supabase CLI and commit migrations to `supabase/migrations/`. Ask before
changing the schema or touching production data.

### Pages (`src/app`)

- Owner portal (requires login): `/owner`, `/owner/calendar`, `/owner/pricing`, `/owner/rules`, `/owner/leads`
- Auth: `/login`, `/invite/[id]` (owner sign-up tied to a property)
- Admin-style pages: `/` (dashboard), `/properties`, `/properties/new`, `/properties/[id]`, `/bookings`, `/leads`, `/bot`

Almost all pages are `"use client"` and query Supabase directly from the browser via `@/lib/supabase`.
`@/*` maps to `src/*`. API routes create their own service-role client inline.

## Conventions

- Match the existing style of the file you edit. The owner/home/invite pages use a dark + gold theme (#d4af37);
  `/login` uses light slate + emerald.
- Prefer typed code over `any` in new code (existing code uses `any` widely).
- Keep secrets out of the repo. `.env*` is gitignored.

## Known issues (found by reading the code at commit b8db815)

1. **Type error that breaks the build:** `src/app/api/webhook/route.ts` line 124 uses `price`, which is only defined in
   the earlier `if` branch. `npx tsc --noEmit` reports TS2304. Use `conv.price` there. As written, the owner
   notification would also never be sent.
2. **Anyone can approve a booking:** the webhook does not check that the sender is the property's owner, only that
   the message starts with `אשר`/`דחה` and has a valid `short_id`. It also does not verify Meta's `X-Hub-Signature-256`.
3. **Hardcoded webhook verify token** (`hostwise123`) in the webhook route. Move to an env var.
4. **Unauthenticated API routes:** `/api/auto-sync`, `/api/sync-sheets`, `/api/bot` (can send WhatsApp to any number)
   and `/api/leads` have no auth. For the cron, check `Authorization: Bearer ${CRON_SECRET}`.
5. **Security depends entirely on RLS**, which cannot be verified from this repo. Pages query with the anon key, and
   owner pages filter by property in client code only. `/`, `/properties`, `/bookings`, `/leads`, `/bot` have no login check.
6. **Invite flow:** `/invite/[id]` lets anyone who knows a property id create an account and upsert themselves into
   `property_owners`. There is no invite token.
7. **Sheets parsing is fragile:** CSV is split on `,` (breaks on quoted commas) and read by fixed column index.
8. `sync.js` is stale: it calls `GET /api/sync-sheets`, but that route only exports `POST`.
9. `README.md` is still the create-next-app default.
