import { supabase } from '../config/supabase.js';
import { blindIndex, decryptField as dec } from '../utils/encryption.js';
import { normalizePhone, isGuestCountryNumber } from '../utils/phone.js';
import { sanitizeVictimName } from '../utils/sosRecipients.js';
import { WhatsAppService } from './whatsapp.service.js';
import {
  inviteTemplate, inviteComponents, newInviteToken, hashInviteToken, numberSentToday, MAX_INVITES_PER_NUMBER_PER_DAY,
} from './guardianInvite.service.js';

/**
 * Reminder and expiry of guardian invitations (Phase B Part 3; docs "DEVI – Guardian Consent Flow"):
 * - one reminder 2 days after the invitation, if the guardian has not answered. It sends the same
 *   template (devi_guardian_invite) with its own link; the first link keeps working. The expiry date
 *   stays that of the first invitation. It does not count towards the user's 5 invitations, but it
 *   does count towards the number's daily limit (anti-spam).
 * - a pending invitation not answered in 7 days is deleted and marked "declined" for that user, so
 *   no SOS goes to them (the app may still hold the number). The user may add them again.
 *   The user is told in the app (Part 4).
 *
 * Runs every hour. Only invited rows are touched: guardians saved before Phase B (no invitation
 * yet) stay pending and keep getting SOS alerts, as today.
 * With several servers, a reminder is taken by a conditional update, so only one server sends it.
 */

export const REMIND_AFTER_MS = 2 * 24 * 60 * 60 * 1000;
const RUN_EVERY_MS = 60 * 60 * 1000;
const FIRST_RUN_MS = 2 * 60 * 1000;
const BATCH = 200;
const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);

export const createGuardianReminders = ({ db = supabase, whatsapp = WhatsAppService, env = process.env, now = () => Date.now() } = {}) => {
  let timer = null;
  let firstTimer = null;
  let running = null;
  let last = null;

  const userOf = async (userId) => {
    const { data } = await db.from('users').select('id, full_name, is_guest').eq('id', userId).maybeSingle();
    if (!data) return null;
    return { name: dec(data.full_name, 'users.full_name', data.id), isGuest: !!data.is_guest };
  };

  const service = {
    /** Deletes pending invitations past their expiry. Returns how many. */
    async expire() {
      const { data, error } = await db
        .from('guardians')
        .select('id, user_id, phone_hash')
        .eq('status', 'pending')
        .lt('invite_expires_at', new Date(now()).toISOString())
        .limit(BATCH);
      if (error) throw Object.assign(new Error(`expired read: ${error.message}`), { code: error.code });
      const ids = (data || []).map((r) => r.id);
      if (!ids.length) return 0;
      // Marked first, so a number removed here never gets an SOS from the app's old list
      const marks = (data || []).filter((r) => r.phone_hash).map((r) => ({ user_id: r.user_id, phone_hash: r.phone_hash, reason: 'declined' }));
      for (const mark of marks) {
        const { error: markError } = await db.from('guardian_blocklist').upsert(mark, { onConflict: 'user_id,phone_hash', ignoreDuplicates: true });
        if (markError) throw new Error(`expired mark: ${markError.message}`);
      }
      const { error: delError } = await db.from('guardians').delete().in('id', ids).eq('status', 'pending');
      if (delError) throw new Error(`expired delete: ${delError.message}`);
      console.log(`⌛ [GUARDIAN EXPIRED] ${ids.length} invitation(s) not answered in 7 days, removed`);
      return ids.length;
    },

    /** Sends the 2-day reminder to pending guardians. Returns { sent, skipped }. */
    async remind() {
      const out = { sent: 0, skipped: 0 };
      const template = inviteTemplate(env);
      if (!template) return out;

      const nowIso = new Date(now()).toISOString();
      const { data, error } = await db
        .from('guardians')
        .select('*')
        .eq('status', 'pending')
        .is('reminded_at', null)
        .lte('invited_at', new Date(now() - REMIND_AFTER_MS).toISOString())
        .gt('invite_expires_at', nowIso)
        .limit(BATCH);
      if (error) throw Object.assign(new Error(`reminder read: ${error.message}`), { code: error.code });

      for (const row of data || []) {
        try {
          // Taken first, so a second server or a failed send never sends it again
          const { data: claimed, error: claimError } = await db
            .from('guardians')
            .update({ reminded_at: nowIso })
            .eq('id', row.id)
            .is('reminded_at', null)
            .select('id');
          if (claimError || !claimed?.length) { out.skipped += 1; continue; }

          const phone = normalizePhone(dec(row.mobile_number, 'guardians.mobile_number', row.user_id));
          const user = await userOf(row.user_id);
          const userName = sanitizeVictimName(user?.name, '');
          if (!phone || !userName || userName === 'Guest User' || (user?.isGuest && !isGuestCountryNumber(phone))) {
            out.skipped += 1;
            continue;
          }
          if ((await numberSentToday(db, phone, now())) >= MAX_INVITES_PER_NUMBER_PER_DAY) {
            out.skipped += 1;
            continue;
          }

          // The link must work before the message arrives
          const token = newInviteToken();
          const { error: saveError } = await db.from('guardians').update({ reminder_token_hash: hashInviteToken(token) }).eq('id', row.id);
          if (saveError) {
            console.error('🚨 [GUARDIAN REMINDER] Could not save the link:', saveError.message);
            out.skipped += 1;
            continue;
          }

          const result = await whatsapp.sendTemplate(phone, {
            ...template,
            components: inviteComponents({
              guardianName: sanitizeVictimName(dec(row.name, 'guardians.name', row.user_id), 'there'),
              userName,
              expiresAt: row.invite_expires_at,
              token,
            }),
          });
          if (!result.success) { out.skipped += 1; continue; }

          // Counts towards the number's daily limit, not towards the user's 5 invitations
          const { error: countError } = await db
            .from('guardian_invites')
            .update({ last_sent_at: nowIso })
            .eq('user_id', row.user_id)
            .eq('phone_hash', row.phone_hash || blindIndex(phone));
          if (countError) console.error('🚨 [GUARDIAN REMINDER] Could not record the send:', countError.message);
          out.sent += 1;
        } catch (e) {
          console.error('🚨 [GUARDIAN REMINDER] One reminder failed:', e.message);
          out.skipped += 1;
        }
      }
      if (out.sent) console.log(`🔔 [GUARDIAN REMINDER] Sent ${out.sent} reminder(s)`);
      return out;
    },

    /** One pass: expiry first, then reminders. Never throws. */
    async run() {
      try {
        const expired = await service.expire();
        const reminders = await service.remind();
        last = { at: now(), ok: true, expired, ...reminders };
      } catch (e) {
        const missing = MISSING.has(e.code);
        last = { at: now(), ok: false, missing, error: e.message };
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [GUARDIAN REMINDER] ${missing ? 'Guardian consent columns missing: run db/guardian-consent.sql.' : `Failed: ${e.message}`}`);
      }
      return last;
    },

    status() {
      return { last };
    },

    start() {
      const pass = () => {
        if (running) return;
        running = service.run().finally(() => { running = null; });
      };
      firstTimer = setTimeout(pass, FIRST_RUN_MS);
      firstTimer.unref();
      timer = setInterval(pass, RUN_EVERY_MS);
      timer.unref();
    },

    async stop() {
      clearTimeout(firstTimer);
      clearInterval(timer);
      await running;
    },
  };
  return service;
};

export const guardianReminders = createGuardianReminders();
export default guardianReminders;
