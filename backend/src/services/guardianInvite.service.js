import crypto from 'crypto';
import { supabase } from '../config/supabase.js';
import { blindIndex, blindIndexes, decryptField as dec } from '../utils/encryption.js';
import { normalizePhone, isGuestCountryNumber } from '../utils/phone.js';
import { sanitizeVictimName } from '../utils/sosRecipients.js';
import { WhatsAppService } from './whatsapp.service.js';
import { MAX_INVITES_PER_NUMBER } from './guardianSync.service.js';

/**
 * Guardian invitation (Phase B; docs "DEVI – Guardian Consent Flow", WHATSAPP_TEMPLATES_PHASE_B.md).
 *
 * When a user adds a guardian, the guardian gets the WhatsApp template devi_guardian_invite with a
 * link to the guardian page (/guardian/?t=<token>), where they accept, decline or stop.
 * - Only a SHA-256 hash of the link token is stored. The link works for 7 days while pending,
 *   and keeps working after "accept" so the guardian can stop later from the same link.
 * - Template devi_guardian_invite (Meta approved, Utility, 28 Nov 2026), like the SOS template's default.
 *   WHATSAPP_GUARDIAN_INVITE_TEMPLATE=off turns invitations and reminders off without a code change;
 *   guardians then stay pending with no invitation, and get SOS alerts exactly as today.
 * - Limits: one user may invite one number MAX_INVITES_PER_NUMBER (5) times in all; one number gets
 *   at most MAX_INVITES_PER_NUMBER_PER_DAY invitations a day from all users together, so DEVI's
 *   number cannot be used to spam someone (anyone can create a guest).
 * Never throws and never slows a save: invitations are sent after the guardian list is saved.
 */

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_INVITES_PER_NUMBER_PER_DAY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);

export const newInviteToken = () => crypto.randomBytes(18).toString('base64url');
export const hashInviteToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
export const isInviteTokenShape = (token) => typeof token === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(token);

export const DEFAULT_INVITE_TEMPLATE = 'devi_guardian_invite';
export const inviteTemplate = (env = process.env) => {
  const name = String(env.WHATSAPP_GUARDIAN_INVITE_TEMPLATE || DEFAULT_INVITE_TEMPLATE).trim();
  if (['off', 'none', 'false', '0'].includes(name.toLowerCase())) return null;
  return { name, language: String(env.WHATSAPP_GUARDIAN_INVITE_TEMPLATE_LANG || 'en_US').trim() };
};

// "4 Dec 2026", India time, as in the template sample
export const formatExpiry = (date) =>
  new Date(date).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

// The template's components: named body variables and the link token as the button's URL suffix
export const inviteComponents = ({ guardianName, userName, expiresAt, token }) => [
  {
    type: 'body',
    parameters: [
      { type: 'text', parameter_name: 'guardian_name', text: guardianName },
      { type: 'text', parameter_name: 'user_name', text: userName },
      { type: 'text', parameter_name: 'expiry_date', text: formatExpiry(expiresAt) },
    ],
  },
  { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] },
];

// Invitations (and reminders) this number got in the last day, from every user together
export const numberSentToday = async (db, phone, nowMs) => {
  const since = new Date(nowMs - DAY_MS).toISOString();
  const { data, error } = await db.from('guardian_invites').select('user_id').in('phone_hash', blindIndexes(phone)).gte('last_sent_at', since);
  if (error) return MISSING.has(error.code) ? 0 : Infinity; // unknown: do not send
  return (data || []).length;
};

export const createGuardianInvites = ({ db = supabase, whatsapp = WhatsAppService, env = process.env, now = () => Date.now() } = {}) => {
  const sentToday = (phone) => numberSentToday(db, phone, now());

  const inviteCount = async (userId, hash) => {
    const { data, error } = await db.from('guardian_invites').select('invite_count').eq('user_id', userId).eq('phone_hash', hash).maybeSingle();
    if (error) return MISSING.has(error.code) ? 0 : Infinity;
    return data?.invite_count || 0;
  };

  return {
    /**
     * Invites one guardian row. Returns { sent: true } or { sent: false, reason }:
     * NOT_CONFIGURED, NO_NAME, LIMIT (5 for this user), NUMBER_DAILY_LIMIT, NOT_GUEST_COUNTRY, SAVE_FAILED,
     * or the WhatsApp reason.
     */
    async invite({ userId, userName, isGuest = false, guardian }) {
      const template = inviteTemplate(env);
      if (!template) return { sent: false, reason: 'NOT_CONFIGURED' };

      // The guardian must see who is asking. No real name yet (a guest from an older app): wait;
      // the guardian stays pending, gets SOS alerts as today, and is invited once a name is known.
      const askedBy = sanitizeVictimName(userName, '');
      if (!askedBy || askedBy === 'Guest User') return { sent: false, reason: 'NO_NAME' };

      const phone = normalizePhone(guardian.phone);
      if (!phone) return { sent: false, reason: 'PHONE_EMPTY' };
      // Guests are unverified: their messages go only to the Instant SOS countries, as for SOS
      if (isGuest && !isGuestCountryNumber(phone)) return { sent: false, reason: 'NOT_GUEST_COUNTRY' };
      const hash = blindIndex(phone);

      const count = await inviteCount(userId, hash);
      if (count >= MAX_INVITES_PER_NUMBER) return { sent: false, reason: 'LIMIT' };
      if ((await sentToday(phone)) >= MAX_INVITES_PER_NUMBER_PER_DAY) {
        return { sent: false, reason: 'NUMBER_DAILY_LIMIT' };
      }

      // The link must work before the message arrives: save the token first
      const token = newInviteToken();
      const expiresAt = new Date(now() + INVITE_TTL_MS);
      const { error: saveError } = await db
        .from('guardians')
        .update({
          invite_token_hash: hashInviteToken(token),
          invited_at: new Date(now()).toISOString(),
          invite_expires_at: expiresAt.toISOString(),
          reminded_at: null,
        })
        .eq('id', guardian.id);
      if (saveError) {
        console.error('🚨 [GUARDIAN INVITE] Could not save the invitation:', saveError.message);
        return { sent: false, reason: 'SAVE_FAILED' };
      }

      const result = await whatsapp.sendTemplate(phone, {
        ...template,
        components: inviteComponents({
          guardianName: sanitizeVictimName(guardian.name, 'there'),
          userName: askedBy,
          expiresAt,
          token,
        }),
      });
      if (!result.success) return { sent: false, reason: result.reason || 'SEND_FAILED' };

      const { error: countError } = await db
        .from('guardian_invites')
        .upsert({ user_id: userId, phone_hash: hash, invite_count: count + 1, last_sent_at: new Date(now()).toISOString() });
      if (countError) console.error('🚨 [GUARDIAN INVITE] Could not count the invitation:', countError.message);
      return { sent: true };
    },

    /**
     * Invites the guardians just added for this user (the phones guardianSync reported as added).
     * Returns { [phone]: result }. Never throws.
     */
    async inviteAdded({ userId, userName, isGuest = false, phones }) {
      const out = {};
      if (!phones?.length || !inviteTemplate(env)) return out;
      try {
        const { data, error } = await db.from('guardians').select('*').eq('user_id', userId);
        if (error) throw new Error(error.message);
        const wanted = new Set(phones.map((p) => normalizePhone(p)));
        for (const row of data || []) {
          const phone = normalizePhone(dec(row.mobile_number, 'guardians.mobile_number', userId));
          if (!wanted.has(phone) || row.status !== 'pending' || row.invited_at) continue;
          const name = dec(row.name, 'guardians.name', userId);
          out[phone] = await this.invite({ userId, userName, isGuest, guardian: { id: row.id, phone, name } });
        }
      } catch (err) {
        console.error('🚨 [GUARDIAN INVITE] Could not send invitations:', err.message);
      }
      return out;
    },
  };
};

export const guardianInvites = createGuardianInvites();
