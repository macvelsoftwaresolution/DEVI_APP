-- DEVI – consent records and deletion records: deleted 3 years after the withdrawal or deletion
-- (Privacy Policy Clause 12.1(f), final lawyer version 15 Dec 2026)
--
-- Called once a day by the backend (src/services/retention.service.js, RETENTION_CONSENT_DAYS,
-- default 1095 = 3 years). Never under 1095 days: these rows are our proof of consent and of
-- deletion. 0 days (or under 1095) means nothing is deleted.
--
--   consent_log   all rows of one person (subject_hash) are deleted together, only when:
--                 - their last record is a withdrawal older than p_days (Settings → Withdraw
--                   consent, or the withdrawal that Delete my data / Delete account records), and
--                 - no row of theirs still points to an account (user_id), and
--                 - no users row (account or guest) has their hash any more.
--                 So consent records of a person who still has an account are never deleted.
--   deletion_log  rows older than p_days.
--
-- consent_log is append-only (db/consent-log.sql). Its trigger lets a delete through only inside
-- this function, which sets devi.consent_retention for its own transaction.
--
-- Run once in Supabase Dashboard → SQL Editor, after db/consent-log.sql and db/phase-d.sql.
-- Safe to run more than once. Until it is run nothing is deleted, and the health check warns.

-- Append-only, except: the user_id link cleared on account deletion, and a delete made by
-- run_consent_retention below. Same body as in db/consent-log.sql.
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
    return old; -- retention: 3 years after the withdrawal or deletion
  end if;
  raise exception 'consent_log is append-only (% not allowed)', tg_op;
end;
$$;

-- Finds a person's last record quickly
create index if not exists consent_log_subject_time_idx
  on public.consent_log (subject_hash, created_at desc);

create or replace function public.run_consent_retention(
  p_days integer,
  p_batch integer default 5000
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  nc integer := 0;
  nd integer := 0;
begin
  if coalesce(p_days, 0) < 1095 then
    return json_build_object('consent', 0, 'deletionLog', 0);
  end if;

  perform set_config('devi.consent_retention', 'on', true);
  with last_event as (
    select distinct on (subject_hash) subject_hash, action, created_at
    from public.consent_log
    order by subject_hash, created_at desc
  ), gone as (
    select l.subject_hash
    from last_event l
    where l.action = 'withdraw'
      and l.created_at < now() - make_interval(days => p_days)
      and not exists (
        select 1 from public.consent_log c
        where c.subject_hash = l.subject_hash and c.user_id is not null
      )
      and not exists (
        select 1 from public.users u where u.mobile_hash = l.subject_hash
      )
    limit p_batch
  )
  delete from public.consent_log c
  using gone g
  where c.subject_hash = g.subject_hash;
  get diagnostics nc = row_count;
  perform set_config('devi.consent_retention', 'off', true);

  delete from public.deletion_log
  where id in (
    select id from public.deletion_log
    where at < now() - make_interval(days => p_days)
    limit p_batch
  );
  get diagnostics nd = row_count;

  return json_build_object('consent', nc, 'deletionLog', nd);
end;
$$;

revoke all on function public.run_consent_retention(integer, integer) from public, anon, authenticated;
grant execute on function public.run_consent_retention(integer, integer) to service_role;
