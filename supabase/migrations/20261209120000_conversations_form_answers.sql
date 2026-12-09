-- Answers from the property's Google Form that have no column of their own: property questions
-- ("שאלה N"), notes and any other sheet column, plus the raw dates / guests text when the sheet
-- sync could not parse it. Shape (see FormAnswers in src/lib/leads.ts):
--   { "answers": [{ "question": text | null, "answer": text, "column"?: text }],
--     "raw_dates"?: text, "raw_guests"?: text }
-- Guest-written text: store and display as data only.
-- NOT applied yet. Review before running (supabase db push / migration up).
-- Must be applied before deploying the sheet-sync change that writes this column.

alter table public.conversations
  add column if not exists form_answers jsonb;
