import { supabase } from '../config/supabase.js';
import { blindIndex, blindIndexes } from '../utils/encryption.js';
import { normalizePhone } from '../utils/phone.js';

/**
 * A guardian replying "STOP" on WhatsApp (Phase B Part 3; docs "DEVI – Guardian Consent Flow"):
 * they stop being a guardian of every user who has them saved.
 *
 * The number goes on guardian_blocklist for that user (opt-out is final: Meta's policy and
 * the DPDP Act) and its guardian rows are deleted. The blocklist entry is written even when no row is
 * saved, because the app sends its own list with an SOS (sosRecipients.js): a guardian kept only on
 * the phone must be stopped too. The SOS path reads the same blocklist (optedOutPhones) so a number
 * that said stop never gets that user's SOS again.
 */

const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);

export const createGuardianOptOut = ({ db = supabase } = {}) => {
  const service = {
    /**
     * Which of `phones` must get no SOS from this user: said stop (opted_out), or declined / did not
     * answer the invitation (declined). Returns a Set of normalized phones.
     * Never throws: a read failure gives an empty set, so an SOS is never held back by it.
     */
    async optedOutPhones(userId, phones) {
      const wanted = [...new Set((phones || []).map(normalizePhone).filter(Boolean))];
      if (!userId || !wanted.length) return new Set();
      try {
        const byHash = new Map();
        for (const p of wanted) for (const h of blindIndexes(p)) byHash.set(h, p);
        const { data, error } = await db
          .from('guardian_blocklist')
          .select('phone_hash')
          .eq('user_id', userId)
          .in('phone_hash', [...byHash.keys()]);
        if (error) {
          if (!MISSING.has(error.code)) console.error('🚨 [GUARDIAN OPT-OUT] Could not read the blocklist:', error.message);
          return new Set();
        }
        return new Set((data || []).map((r) => byHash.get(r.phone_hash)).filter(Boolean));
      } catch (e) {
        console.error('🚨 [GUARDIAN OPT-OUT] Could not read the blocklist:', e.message);
        return new Set();
      }
    },

    /** Whether this phone said stop for this user. Null when it cannot be read. */
    async isOptedOut(userId, phone) {
      if (!userId || !normalizePhone(phone)) return false;
      const set = await service.optedOutPhones(userId, [phone]);
      return set.size > 0;
    },

    /**
     * This phone stops being a guardian of this user: blocked first, then its rows deleted, so a
     * failed delete still leaves it blocked. Returns true when the block is saved. Throws on failure.
     */
    async stopForUser(userId, phone, source) {
      const clean = normalizePhone(phone);
      if (!userId || !clean) return false;
      const { error: blockError } = await db
        .from('guardian_blocklist')
        .upsert({ user_id: userId, phone_hash: blindIndex(clean), reason: 'opted_out' });
      if (blockError) throw new Error(`guardian block: ${blockError.message}`);

      const { error } = await db.from('guardians').delete().eq('user_id', userId).in('phone_hash', blindIndexes(clean));
      if (error) console.error('🚨 [GUARDIAN OPT-OUT] Blocked, but the guardian row was not removed:', error.message);
      console.log(`👋 [GUARDIAN STOPPED] by ${source} for user ${userId}`);
      return true;
    },

    /**
     * This phone stops being a guardian of every user who has it saved (WhatsApp STOP reply).
     * Returns how many users. Throws when the saved rows cannot be read.
     */
    async stopEverywhere(phone, source) {
      const clean = normalizePhone(phone);
      if (!clean) return 0;
      const { data, error } = await db.from('guardians').select('user_id').in('phone_hash', blindIndexes(clean));
      if (error) throw new Error(`guardian lookup: ${error.message}`);
      const users = [...new Set((data || []).map((r) => r.user_id))];
      let stopped = 0;
      for (const userId of users) {
        try {
          if (await service.stopForUser(userId, clean, source)) stopped += 1;
        } catch (e) {
          console.error('🚨 [GUARDIAN OPT-OUT] Could not stop for one user:', e.message);
        }
      }
      return stopped;
    },
  };
  return service;
};

export const guardianOptOut = createGuardianOptOut();

// Words a guardian may reply to stop (case and spaces ignored). Kept short on purpose: a normal
// reply ("ok", "who is this?") must never remove a guardian.
const STOP_WORDS = new Set(['stop', 'unsubscribe', 'stop all', 'cancel']);
export const isStopReply = (text) => STOP_WORDS.has(String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, ''));

/**
 * Incoming WhatsApp messages in a webhook body that ask to stop: [{ from: '+<digits>', messageId }].
 * Text replies and quick-reply buttons both count.
 */
export const parseStopReplies = (body) => {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      for (const m of change?.value?.messages || []) {
        const text = m?.type === 'text' ? m.text?.body : m?.type === 'button' ? (m.button?.payload || m.button?.text) : null;
        if (m?.from && isStopReply(text)) out.push({ from: `+${String(m.from).replace(/\D/g, '')}`, messageId: m.id || null });
      }
    }
  }
  return out;
};
