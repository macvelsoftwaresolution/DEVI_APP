-- DEVI – Phase D (legal review 26 Nov 2026): legal hold, deletion log, guest activity, retention.
--
-- Run once in Supabase Dashboard → SQL Editor (production and development), BEFORE deploying the
-- backend that uses it. Safe to run more than once. Needs db/schema.sql, db/retention.sql,
-- db/sos-whatsapp-sends.sql and db/whatsapp-status.sql first.
--
-- 1. Legal hold on an SOS alert (admin dashboard): a held alert is never deleted, not by the
--    retention job and not when its user deletes their account. On account deletion it is kept
--    with no user (user_id null), so sos_history.user_id may now be null.
-- 2. deletion_log: one row per deleted account or guest (who asked, when, how many alerts, how many
--    kept on hold). No name, number or other personal data: only the deleted row's id.
-- 3. users.last_seen_at: when a guest's app last checked in, for deleting guests not used for
--    RETENTION_GUEST_DAYS (off until set).
-- 4. run_retention: WhatsApp statuses of SOS messages (delivery evidence) are kept as long as
--    their SOS; only other statuses (sign-in codes, guardian requests) go after p_whatsapp_days.
--    SOS history itself is now deleted by the backend (evidence files first, held alerts skipped),
--    so the p_sos_days part here also skips held alerts, for safety.

-- 1. Legal hold
alter table public.sos_history add column if not exists legal_hold boolean not null default false;
alter table public.sos_history add column if not exists legal_hold_at timestamptz;
alter table public.sos_history add column if not exists legal_hold_by text;
alter table public.sos_history add column if not exists legal_hold_reason text;
alter table public.sos_history alter column user_id drop not null;
create index if not exists sos_history_legal_hold_idx on public.sos_history (legal_hold) where legal_hold;

-- 2. Deletion log
create table if not exists public.deletion_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  user_id     uuid not null,              -- the deleted users.id (no longer points anywhere)
  kind        text not null check (kind in ('account', 'guest')),
  requested_by text not null check (requested_by in ('user', 'admin', 'retention')),
  admin       text,                       -- admin username when requested_by = 'admin'
  reason      text,                       -- admin's note (e.g. "email request 28 Nov")
  alerts_deleted integer not null default 0,
  alerts_kept_on_hold integer not null default 0
);
create index if not exists deletion_log_at_idx on public.deletion_log (at desc);
alter table public.deletion_log enable row level security;
revoke all on table public.deletion_log from anon, authenticated;
grant select, insert on table public.deletion_log to service_role;
grant usage, select on sequence public.deletion_log_id_seq to service_role;

-- 3. Guest activity
alter table public.users add column if not exists last_seen_at timestamptz;
create index if not exists users_guest_seen_idx on public.users (coalesce(last_seen_at, created_at)) where is_guest;

-- 4. Retention
create or replace function public.run_retention(
  p_queue_days integer,
  p_whatsapp_days integer,
  p_otp_days integer,
  p_plan_days integer,
  p_sos_days integer,
  p_batch integer default 5000
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_queue integer := 0;
  n_whatsapp integer := 0;
  n_otp integer := 0;
  n_plan integer := 0;
  n_sos integer := 0;
begin
  if coalesce(p_queue_days, 0) > 0 then
    delete from pgmq.a_sos_notify
    where msg_id in (
      select msg_id from pgmq.a_sos_notify
      where archived_at < now() - make_interval(days => p_queue_days)
      limit p_batch
    );
    get diagnostics n_queue = row_count;
  end if;

  -- Statuses of SOS messages are the delivery evidence: kept while their SOS is kept
  if coalesce(p_whatsapp_days, 0) > 0 then
    delete from public.whatsapp_statuses
    where id in (
      select s.id from public.whatsapp_statuses s
      where s.created_at < now() - make_interval(days => p_whatsapp_days)
        and not exists (select 1 from public.sos_whatsapp_sends w where w.message_id = s.message_id)
      limit p_batch
    );
    get diagnostics n_whatsapp = row_count;
  end if;

  if coalesce(p_otp_days, 0) > 0 then
    delete from public.otp_codes
    where phone_hash in (
      select phone_hash from public.otp_codes
      where sent_at < now() - make_interval(days => p_otp_days)
      limit p_batch
    );
    get diagnostics n_otp = row_count;
  end if;

  if coalesce(p_plan_days, 0) > 0 then
    update public.sos_history set notify_plan = null
    where id in (
      select id from public.sos_history
      where notify_plan is not null
        and created_at < now() - make_interval(days => p_plan_days)
      limit p_batch
    );
    get diagnostics n_plan = row_count;
  end if;

  if coalesce(p_sos_days, 0) > 0 then
    delete from public.sos_history
    where id in (
      select id from public.sos_history
      where created_at < now() - make_interval(days => p_sos_days)
        and not legal_hold
      limit p_batch
    );
    get diagnostics n_sos = row_count;
  end if;

  return json_build_object(
    'queueArchive', n_queue,
    'whatsappStatuses', n_whatsapp,
    'otpCodes', n_otp,
    'sendPlans', n_plan,
    'sos', n_sos
  );
end;
$$;

revoke all on function public.run_retention(integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.run_retention(integer, integer, integer, integer, integer, integer) to service_role;
