-- Fields the bot needs on conversations: stay dates, party breakdown, language, and negotiated price.
-- NOT applied yet. Review before running (supabase db push / migration up).
-- `if not exists`: src/app/api/webhook/route.ts already reads check_in / check_out, so some of these
-- columns may already exist in production. An existing column with a different type is left unchanged.

alter table public.conversations
  add column if not exists check_in date,
  add column if not exists check_out date,
  add column if not exists adults int,
  add column if not exists children int,
  add column if not exists infants int,
  add column if not exists lang text,
  add column if not exists quoted_total numeric,
  add column if not exists agreed_total numeric,
  add column if not exists discount_given numeric;
