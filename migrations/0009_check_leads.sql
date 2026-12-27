-- Instant-check leads and stored reports.
-- Run once against the same Supabase project as scan_jobs
-- (SUPABASE_URL / SUPABASE_SECRET_KEY).
--
-- Every check is saved, even with no email, so a run is not lost if the
-- visitor never writes in. Email unlock adds the contact and opens the
-- full detail and PDF.

create table if not exists check_leads (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  email         text,
  phone         text,
  role          text,
  address       text,
  folio         text,
  county        text,
  score         int,
  findings      jsonb,
  unlocked      boolean not null default false,
  report        jsonb
);

create index if not exists check_leads_created_idx on check_leads (created_at desc);
create index if not exists check_leads_folio_idx on check_leads (folio);
create index if not exists check_leads_email_idx on check_leads (email);

alter table check_leads enable row level security;
