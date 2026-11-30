import { supabase } from '../config/supabase.js';
import { decryptField as dec, blindIndexes } from '../utils/encryption.js';
import { normalizePhone } from '../utils/phone.js';

/**
 * Where each guardian in the app's list stands (Phase B Part 4), for the app to show next to them.
 *
 * The app sends the numbers it holds; the answer has one status per number, and nothing else (no
 * names, no numbers it did not send: R14). Statuses:
 *   accepted   accepted on the guardian page
 *   waiting    invited on WhatsApp, no answer yet (expiresAt: when the request ends)
 *   not_asked  saved, not invited yet (saved before Phase B, or the invitation is still being sent)
 *   declined   declined, or did not answer in 7 days: gets no SOS; may be added again
 *   stopped    chose stop: gets no SOS and cannot be added again by this user
 *   not_saved  not saved on the server (added offline, not synced yet)
 */

export const MAX_STATUS_PHONES = 10;
const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);

export const createGuardianStatus = ({ db = supabase } = {}) => ({
  /** [{ phone, status, expiresAt? }] in the order sent; phone as sent. Throws when guardians cannot be read. */
  async statuses(userId, phones) {
    const wanted = (Array.isArray(phones) ? phones : []).slice(0, MAX_STATUS_PHONES).map((p) => String(p ?? ''));

    const { data: rows, error } = await db.from('guardians').select('*').eq('user_id', userId);
    if (error) throw new Error(`guardians read: ${error.message}`);
    const saved = new Map();
    for (const r of rows || []) {
      const phone = normalizePhone(dec(r.mobile_number, 'guardians.mobile_number', userId));
      if (phone && !saved.has(phone)) saved.set(phone, r);
    }

    const { data: marks, error: markError } = await db.from('guardian_blocklist').select('phone_hash, reason').eq('user_id', userId);
    if (markError && !MISSING.has(markError.code)) throw new Error(`blocklist read: ${markError.message}`);
    const reasonByHash = new Map((marks || []).map((m) => [m.phone_hash, m.reason]));

    return wanted.map((sent) => {
      const phone = normalizePhone(sent);
      if (!phone) return { phone: sent, status: 'not_saved' };
      const row = saved.get(phone);
      if (row) {
        if (row.status === 'active') return { phone: sent, status: 'accepted' };
        if (row.invited_at) return { phone: sent, status: 'waiting', expiresAt: row.invite_expires_at || null };
        return { phone: sent, status: 'not_asked' };
      }
      const reason = blindIndexes(phone).map((h) => reasonByHash.get(h)).find(Boolean);
      if (reason === 'opted_out') return { phone: sent, status: 'stopped' };
      if (reason === 'declined') return { phone: sent, status: 'declined' };
      return { phone: sent, status: 'not_saved' };
    });
  },
});

export const guardianStatus = createGuardianStatus();
