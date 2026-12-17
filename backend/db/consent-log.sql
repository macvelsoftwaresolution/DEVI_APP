-- DEVI – consent log (legal review 26 Nov 2026, Issue 1; backend/src/services/consent.service.js)
--
-- One row each time a user or guest accepts the Terms of Use, the Privacy Policy and the 18+
-- confirmation on the app's consent screen (three separate checkboxes), and one row each time
-- they withdraw that consent (Settings → Withdraw consent). It is the record that shows who
-- accepted or withdrew which version, and when.
--
-- No phone number or guest ID is stored: subject_hash is the keyed blind index of the number (users)
-- or the guest ID (guests), the same value as users.mobile_hash (src/utils/encryption.js).
--
-- Append-only: rows cannot be changed or deleted (trigger below). The one change allowed is
-- user_id becoming null when the account is deleted (ON DELETE SET NULL), so account deletion
-- still works. Rows are deleted 3 years after the withdrawal or deletion, only by
-- run_consent_retention (db/consent-retention.sql), which the trigger lets through.
--
-- Run once in Supabase Dashboard → SQL Editor (production and development), BEFORE deploying the
-- backend that uses it. Safe to run more than once. Until it is run, POST /api/consent answers 503
-- and the app keeps the record on the phone and sends it again later.

create table if not exists public.consent_log (
  id                  uuid primary key default gen_random_uuid(),
  -- Made by the app, one per accept or withdraw: a resend of the same event is stored once,
  -- while accept → withdraw → accept again of the same version gives three rows
  event_id            text,
  subject_type        text not null check (subject_type in ('user', 'guest')),
  subject_hash        text not null,
  user_id             uuid references public.users (id) on delete set null,
  action              text not null default 'accept' check (action in ('accept', 'withdraw')),
  terms_version       text not null,
  privacy_version     text not null,
  age_confirmed       boolean not null,
  client_accepted_at  timestamptz,  -- phone time of the event (the accept or the withdrawal)
  platform            text,
  app_version         text,
  created_at          timestamptz not null default now()
);

-- Run before on an earlier draft of this file: add the column, drop the old once-per-version index
alter table public.consent_log add column if not exists event_id text;
drop index if exists public.consent_log_once_idx;

-- The same event sent twice (app retry) is stored once
create unique index if not exists consent_log_event_idx
  on public.consent_log (subject_hash, event_id);
create index if not exists consent_log_user_idx on public.consent_log (user_id);

-- Append-only
create or replace function public.consent_log_append_only()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE'
     and new.user_id is null
     and (to_jsonb(new) - 'user_id') = (to_jsonb(old) - 'user_id') then
    return new; -- account deleted: only the link to the users row is cleared
  end if;
  if tg_op = 'DELETE' and current_setting('devi.consent_retention', true) = 'on' then
    return old; -- retention: 3 years after the withdrawal or deletion (db/consent-retention.sql)
  end if;
  raise exception 'consent_log is append-only (% not allowed)', tg_op;
end;
$$;

drop trigger if exists consent_log_append_only on public.consent_log;
create trigger consent_log_append_only
  before update or delete on public.consent_log
  for each row execute function public.consent_log_append_only();

-- Backend only, like the other tables (db/rls.sql)
alter table public.consent_log enable row level security;
revoke all on table public.consent_log from anon, authenticated;
grant select, insert, update, delete on table public.consent_log to service_role;
