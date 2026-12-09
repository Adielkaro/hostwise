[CLAUDE.md](https://github.com/user-attachments/files/35553131/CLAUDE.md)
@AGENTS.md

# Hostwise

Lead and booking management for vacation-rental owners (villas / zimmers) in Israel.
Guests arrive as leads, a WhatsApp bot confirms details and quotes a price, the owner approves
by WhatsApp reply, and the dates are blocked in the property calendar.

The product UI is Hebrew and RTL (`<html lang="he" dir="rtl">`, Heebo font). Some owner pages
also support English via `localStorage["lang"]`. Keep user-facing strings in Hebrew.

## Stack

- Next.js 16.4.6 (App Router, `cacheComponents`, `partialPrefetching`, Turbopack), React 19.3, TypeScript (strict)
- Tailwind CSS v4 (via `@tailwindcss/turbopack`), many pages also use inline styles
- Supabase: Postgres + Auth, `@supabase/supabase-js`
- WhatsApp Cloud API (`graph.facebook.com/v21.0`)
- Vercel hosting, with a daily cron (`vercel.json`, `0 5 * * *`, the Hobby plan limit) hitting `/api/auto-sync`
- Vitest 4 for unit tests (not 5: it requires `@types/node` 22+, the project is on 20). Node 24 locally

This Next.js version is newer than most training data. Before writing Next code, read the
relevant guide in `node_modules/next/dist/docs/` (see AGENTS.md).

## Commands

```bash
npm install
npm run dev          # http://localhost:3000
npm run build
npm run lint         # fails on ~66 pre-existing problems in old pages; new code must add none
npx tsc --noEmit     # typecheck (there is no "typecheck" script)
npm test             # vitest run (config: vitest.config.mts, tests in src/**/*.test.ts and scripts/**/*.test.ts)

# Local bot testing without WhatsApp:
DRY_RUN=1 npm run dev                                   # PowerShell: $env:DRY_RUN="1"; npm run dev
npm run simulate -- --from 0501234567 --text "כן"       # omit --text for interactive mode
```

`scripts/simulate.ts` posts WhatsApp-format webhook payloads to `/api/webhook` and refuses non-localhost URLs.
It runs on Node's built-in TypeScript support, so it is self-contained (no `@/` imports, erasable syntax only).
Note: the simulator still hits the real Supabase from `.env.local` unless you override `NEXT_PUBLIC_SUPABASE_URL`.

## Environment variables (`.env.local`, never commit, never print values)

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (browser + server) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser client in `src/lib/supabase.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server routes only. Bypasses RLS. Never expose to the client |
| `WHATSAPP_TOKEN`, `PHONE_NUMBER_ID` | Sending WhatsApp messages |
| `WEBHOOK_VERIFY_TOKEN` | Meta webhook verification handshake (`GET /api/webhook`) |
| `LEADS_SECRET` | Required `x-leads-secret` header for `POST /api/leads`. Unset = every request gets 401 |
| `DRY_RUN` | `1` = WhatsApp messages are printed to the console instead of sent. Local dev only |
| `CRON_SECRET` | Required `Authorization: Bearer` for `/api/auto-sync` and `/api/sync-sheets`. Vercel Cron sends it automatically. Unset = 401 |

## Architecture

### Lead flow (`conversations.status`)

`new` / `details_sent` -> `details_confirmed` -> `price_sent` -> `pending_owner` -> `approved` | `rejected`

Lead sources:
- Google Sheets (main path, nothing to install for the owner): the owner shares the form's response sheet as
  "anyone with the link can view" and its link goes in `property_connections.sheets_url`. `GET /api/auto-sync`
  (Vercel cron, daily) syncs every property with a link; `POST /api/sync-sheets` `{ property_id }` syncs one. Both
  require `Authorization: Bearer ${CRON_SECRET}`. Logic in `src/lib/sheet-sync.ts` (I/O) and `src/lib/sheets.ts`
  (pure): link -> CSV export URL (only `docs.google.com`, keeps `gid`), RFC 4180 CSV parsing, columns classified by
  `classifyHeader` (`src/lib/lead-fields.ts`: exact `FIELD_TITLES`, then "contains" keywords). Real forms use free
  text: one dates column ("באילו תאריכים...") and one guests column ("כמה מבוגרים, ילדים..."), parsed by
  `src/lib/free-text.ts` (day first; no year = first year where check-in is not before the `תאריך` / timestamp
  column, else today). `שאלה N` columns map to the Nth `property_questions` row (order_index, then created_at); those,
  notes and unknown columns go to `conversations.form_answers` (jsonb, migration `20261209120000`, must be applied
  before deploying). Unparseable dates/guests: saved anyway without them (status `new`, raw text in
  `form_answers.raw_dates` / `raw_guests`, deduped on phone + raw_dates). Past check-ins are skipped. Every run
  re-reads the whole sheet; existing leads count as duplicates. Returns per property `rows_read`, `parsed`,
  `needs_review`, `past`, `created`, `duplicates`, `rejected`, `rejection_reasons`, `error`, and logs that summary.
  Logs no names, phones or answers. The webhook does not yet ask the guest for missing dates/guests.
- `POST /api/leads` (optional alternative, instant instead of daily): the Google Forms Apps Script in
  `docs/apps-script-leads.gs` (setup guide in Hebrew: `docs/apps-script-leads.md`). Its `FIELD_TITLES` is a copy
  of `src/lib/lead-fields.ts`; a test fails if they differ. Requires `x-leads-secret`. Body: `property_id, name, phone,
  check_in, check_out, adults, children, infants, lang`. Validation and saving live in `src/lib/leads.ts`.
  Saves with status `new`, a `short_id` and the legacy `guests` (adults + children) via the service-role client, dedupes on property_id + phone + check_in + check_out
  (returns 200 `duplicate: true`), sends no WhatsApp. Responses: 201 created, 400 invalid / unknown property, 401, 500.
- `POST /api/bot` creates a conversation and sends the first WhatsApp message.

WhatsApp: `src/app/api/webhook/route.ts`
- `GET` is the Meta verification handshake.
- `POST` is a state machine on the latest conversation for the sender's phone.
- The owner approves or rejects by replying `אשר <short_id>` or `דחה <short_id>`. Only the phone in
  `property_connections.owner_phone` for that property is accepted. Approval upserts `property_calendar` rows
  (status `booked`) for each night.
- The webhook still prices with its own `calculatePrice` (average of weekday and weekend rate x nights, no promotions).
  It is not yet switched to `src/lib/pricing.ts`.
- All WhatsApp sending goes through `sendWhatsAppText` in `src/lib/whatsapp.ts` (`/api/bot` has its own fetch plus a
  `DRY_RUN` branch). Without `DRY_RUN=1` behavior is unchanged: no-op without credentials, otherwise POST to Graph.

### Business logic (`src/lib`, server-side, unit-tested, no LLM)

Pure functions take data and return results; thin wrappers fetch from Supabase and take an optional `db` client
(defaults to `getServiceClient()` from `src/lib/supabase-server.ts`, so tests pass a fake from
`src/lib/test-utils/fake-supabase.ts`). Dates are `YYYY-MM-DD` strings with UTC arithmetic (`src/lib/dates.ts`).
A "night" is identified by the date it starts on; the check-out day is not a night.

- `pricing.ts`: `quotePrice` / `buildQuote` / `applyDiscount`.
  - Weekend nights = Thursday and Friday night (`WEEKEND_NIGHTS = [4, 5]`). Missing weekend rate falls back to weekday.
  - Promotions: `price` = fixed price per night, `discount` = percent off (two pages write different fields;
    `price` wins if both). Applied only if it lowers the price; the cheapest overlapping promotion wins.
  - Per-night minimum: `min_*`, else `final_*`, else the list price (no discount). Capped at the night's price, so a
    promotion also lowers the floor. `applyDiscount` never goes below `minTotal` or above `total`.
  - `extra` is ignored for now (do not delete it).
- `availability.ts`: `checkAvailability`. Any `property_calendar` status other than `available` blocks a night
  (`booked`, `pending`, `maintenance`, unknown). No row = free.
- `booking-rules.ts`: `checkBookingRules` compares adults + children (infants are free) to `properties.max_guests`, and
  nights to a `minNights` parameter (there is no min-nights column; null/0 = no limit).
- `leads.ts`: `validateLead` (phone -> `9725XXXXXXXX`, Israeli mobiles only; check-in not before today in
  `Asia/Jerusalem`; integer guests, adults >= 1, children/infants default 0, lang `he`/`en` default `he`) and `saveLead`.
  `generateShortId` uses the same method as `/api/bot` (up to 6 uppercase base-36 chars, not
  guaranteed unique). `legacyGuests` writes `guests` as a string, like the older writers.
- `secret.ts`: `secretMatches`, constant-time compare (hashes both sides). Missing expected secret = no match.
  `bearerMatches` does the same for an `Authorization: Bearer` header.

### Data (Supabase tables used in code)

- `conversations`: lead + bot state. Bot fields (migration `20261208200000_conversations_fields.sql`, applied):
  `check_in`, `check_out` (date), `adults`, `children`, `infants` (int), `lang` (text),
  `quoted_total`, `agreed_total`, `discount_given` (numeric). Older code also uses `guests`, `dates`, `price`,
  `short_id`, `status`, `close_reason`.
- `properties` (`max_guests`, `name`, `region`, `description`, ...).
- `property_pricing`: rows with `type` + `amount`. Types: weekday, weekend, extra, min_weekday, min_weekend
  (written by `/properties/[id]`), final_weekday, final_weekend (written by `/owner/pricing`).
- `property_promotions` (`name`, `start_date`, `end_date`, `price` or `discount`), `property_rules` (free-text
  `name`, `value`, `severity` hard/soft), `property_connections` (owner_phone, sheets_url),
  `property_calendar` (unique on property_id + date), `property_owners` (user id -> property_id), `property_questions`.

Only the migrations in `supabase/migrations/` are in the repo; the base schema is not. Do not guess columns: check
the code that reads/writes them, or ask. For schema changes, use the Supabase CLI and commit migrations to
`supabase/migrations/`. Never run them yourself. Ask before changing the schema or touching production data.

### Pages (`src/app`)

- Owner portal (requires login): `/owner`, `/owner/calendar`, `/owner/pricing`, `/owner/rules`, `/owner/leads`
- Auth: `/login`, `/invite/[id]` (owner sign-up tied to a property)
- Admin-style pages: `/` (dashboard), `/properties`, `/properties/new`, `/properties/[id]`, `/bookings`, `/leads`, `/bot`

Almost all pages are `"use client"` and query Supabase directly from the browser via `@/lib/supabase`.
`@/*` maps to `src/*`. Older API routes create their own service-role client inline; new server code uses
`getServiceClient()` from `src/lib/supabase-server.ts` (never import it from a `"use client"` file).

## Conventions

- Match the existing style of the file you edit. The owner/home/invite pages use a dark + gold theme (#d4af37);
  `/login` uses light slate + emerald.
- Prefer typed code over `any` in new code (existing code uses `any` widely).
- Keep secrets out of the repo. `.env*` is gitignored.
- Put business logic in `src/lib` as pure functions with vitest tests; keep route handlers thin.
- Route errors: log details server-side, return a generic message (do not leak database errors).

## Known issues (last reviewed on branch feat/sheet-sync, 2026-12-09)

1. **Webhook signature not verified:** `/api/webhook` does not check Meta's `X-Hub-Signature-256`, so anyone can post
   fake guest messages. (Owner approval is restricted to `property_connections.owner_phone`, but `from` itself is
   spoofable without the signature check.)
2. **Unauthenticated API route:** `/api/bot` (can send WhatsApp to any number) has no auth. (`/api/leads`,
   `/api/auto-sync` and `/api/sync-sheets` are protected.) The "sync" button on `/properties/[id]` calls
   `/api/sync-sheets` from the browser without the secret, so it now gets 401. It needs a server-side, session-checked
   path (the cron secret must never reach the browser).
3. **Security depends entirely on RLS**, which cannot be verified from this repo. Pages query with the anon key, and
   owner pages filter by property in client code only. `/`, `/properties`, `/bookings`, `/leads`, `/bot` have no login check.
4. **Invite flow:** `/invite/[id]` lets anyone who knows a property id create an account and upsert themselves into
   `property_owners`. There is no invite token.
5. **Pricing pages wipe each other's rows:** every pricing page deletes all `property_pricing` rows before inserting
   its own subset. `/owner/pricing` drops `min_*`, `/properties/[id]` drops `final_*`, and `/bookings` drops both,
   leaving no minimum (so the bot allows no discount). Fix with an upsert per `type` or one shared form.
6. **Lead dedupe is not atomic:** `saveLead` checks then inserts, with no unique index. Two simultaneous identical
   requests can both insert. Needs a unique index (schema change: ask first).
7. **Two places store a sheet link:** `/bookings` writes `properties.sheets_url`, but the sync reads only
   `property_connections.sheets_url` (written by `/properties/[id]`).
8. `sync.js` is stale: it calls `GET /api/sync-sheets` without auth, but that route only exports `POST`.
9. `README.md` is still the create-next-app default.
