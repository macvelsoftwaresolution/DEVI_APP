-- DEVI – guardian consent (Phase B; docs "DEVI – Guardian Consent Flow", legal review 26 Nov 2026
-- Issue 2: guardians must be told and must be able to say no). backend/src/services/guardianSync.service.js
--
-- guardians gets:
--   phone_hash        keyed blind index of the guardian's number (src/utils/encryption.js), so a
--                     STOP reply from that number finds its rows without decrypting
--   status            pending (asked, no answer yet) or active (accepted). A guardian who declines,
--                     stops or does not answer in 7 days is deleted, not kept with another status.
--                     Pending guardians still get a real SOS (emergency ground, to be confirmed by
--                     the legal advisor).
--   invite_*          the WhatsApp invitation: only a hash of the link token is stored
--   reminder_*        the one reminder after 2 days (its own link; the first link keeps working)
--   consent_*         the record of the guardian's acceptance: when, which Terms / Privacy versions
-- guardian_blocklist: a number that chose "stop" (STOP reply or "Stop being guardian" on the page),
--                     per user. That user can never add it again; other users can (they ask that
--                     person separately). Meta's policy and the DPDP Act both say an opt-out is final.
-- guardian_invites:   how many invitations a user has sent to a number, kept after the guardian is
--                     removed. Decline or no answer only removes the guardian: the user may ask again,
--                     up to 5 invitations in all (decided 27 Nov 2026). Also caps invitations to one
--                     number across all users per day, so DEVI's number cannot be used to spam.
--
-- Existing guardians become pending with no invitation yet: they keep getting SOS alerts exactly as
-- today, and are sent one invitation when Phase B goes live (backfill).
--
-- Run once in Supabase Dashboard → SQL Editor (production and development), BEFORE deploying the
-- backend that uses it. Safe to run more than once. Then fill phone_hash for existing rows:
--   npm run migrate:guardian-hash -- --apply

alter table public.guardians add column if not exists phone_hash text;
alter table public.guardians add column if not exists status text not null default 'pending';
alter table public.guardians add column if not exists invite_token_hash text;
alter table public.guardians add column if not exists invited_at timestamptz;
alter table public.guardians add column if not exists invite_expires_at timestamptz;
alter table public.guardians add column if not exists reminded_at timestamptz;
-- The 2-day reminder carries its own link; the first link keeps working too (Part 3)
alter table public.guardians add column if not exists reminder_token_hash text;
alter table public.guardians add column if not exists consent_at timestamptz;
alter table public.guardians add column if not exists consent_terms_version text;
alter table public.guardians add column if not exists consent_privacy_version text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'guardians_status_check') then
    alter table public.guardians add constraint guardians_status_check check (status in ('pending', 'active'));
  end if;
end $$;

create index if not exists guardians_phone_hash_idx on public.guardians (phone_hash);
create unique index if not exists guardians_invite_token_idx on public.guardians (invite_token_hash)
  where invite_token_hash is not null;
create unique index if not exists guardians_reminder_token_idx on public.guardians (reminder_token_hash)
  where reminder_token_hash is not null;
-- The hourly reminder and expiry pass (guardianReminder.service.js) reads pending invitations
create index if not exists guardians_pending_invite_idx on public.guardians (invite_expires_at)
  where status = 'pending' and invite_expires_at is not null;

create table if not exists public.guardian_blocklist (
  user_id     uuid not null references public.users (id) on delete cascade,
  phone_hash  text not null,
  reason      text not null check (reason in ('declined', 'opted_out')),
  created_at  timestamptz not null default now(),
  primary key (user_id, phone_hash)
);

create table if not exists public.guardian_invites (
  user_id       uuid not null references public.users (id) on delete cascade,
  phone_hash    text not null,
  invite_count  integer not null default 0,
  last_sent_at  timestamptz,
  primary key (user_id, phone_hash)
);
create index if not exists guardian_invites_recent_idx on public.guardian_invites (phone_hash, last_sent_at);

-- Backend only, like the other tables (db/rls.sql)
alter table public.guardian_invites enable row level security;
revoke all on table public.guardian_invites from anon, authenticated;
grant select, insert, update, delete on table public.guardian_invites to service_role;
alter table public.guardian_blocklist enable row level security;
revoke all on table public.guardian_blocklist from anon, authenticated;
grant select, insert, update, delete on table public.guardian_blocklist to service_role;
