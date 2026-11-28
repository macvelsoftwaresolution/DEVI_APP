import { supabase } from '../config/supabase.js';
import { decryptField as dec, blindIndex } from '../utils/encryption.js';
import { normalizePhone } from '../utils/phone.js';
import { TERMS_VERSION, PRIVACY_VERSION } from '../config/legal.js';
import { hashInviteToken, isInviteTokenShape } from './guardianInvite.service.js';

/**
 * The guardian's answer on the guardian page (/guardian/?t=<token>; routes/guardian.routes.js).
 *
 * - accept:  status active, with the consent record (time, Terms and Privacy versions)
 * - decline: the guardian is removed and marked "declined" for this user: no SOS goes to them. The
 *            user may add them again (up to 5 invitations), which clears the mark (guardianSync)
 * - stop:    the guardian is removed and this number is blocked for this user for good
 *            (Meta's opt-out rule and the DPDP Act: "stop" is final)
 * A pending invitation is valid for 7 days. After "accept" the link keeps working, so the guardian
 * can stop later from the same link. Nothing here returns a phone number.
 */

const MISSING_COLUMN = new Set(['42703', 'PGRST204']);

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

export const createGuardianResponses = ({ db = supabase, now = () => Date.now() } = {}) => {
  // The link in the first invitation or in the 2-day reminder (Part 3): both open the same guardian
  const findByToken = async (token) => {
    if (!isInviteTokenShape(token)) return null;
    const hash = hashInviteToken(token);
    for (const column of ['invite_token_hash', 'reminder_token_hash']) {
      const { data, error } = await db.from('guardians').select('*').eq(column, hash).maybeSingle();
      // reminder_token_hash is missing until db/guardian-consent.sql is run again
      if (error && column === 'reminder_token_hash' && MISSING_COLUMN.has(error.code)) return null;
      if (error) throw new Error(`guardian lookup: ${error.message}`);
      if (data) return data;
    }
    return null;
  };

  const isExpired = (row) =>
    row.status === 'pending' && row.invite_expires_at && new Date(row.invite_expires_at).getTime() < now();

  const userNameOf = async (userId) => {
    const { data } = await db.from('users').select('id, full_name').eq('id', userId).maybeSingle();
    const name = data ? dec(data.full_name, 'users.full_name', data.id) : '';
    return name && name !== 'Guest User' ? name : 'A DEVI user';
  };

  return {
    /**
     * What the guardian page shows. { state: 'NOT_FOUND' | 'EXPIRED' } or
     * { state: 'PENDING' | 'ACTIVE', userName, guardianName, expiresAt }
     */
    async view(token) {
      const row = await findByToken(token);
      if (!row) return { state: 'NOT_FOUND' };
      if (isExpired(row)) return { state: 'EXPIRED' };
      return {
        state: row.status === 'active' ? 'ACTIVE' : 'PENDING',
        userName: await userNameOf(row.user_id),
        guardianName: firstName(dec(row.name, 'guardians.name', row.user_id)),
        expiresAt: row.status === 'pending' ? row.invite_expires_at : null,
      };
    },

    /**
     * action: 'accept' | 'decline' | 'stop'. Returns { ok: true, state } or { ok: false, state }
     * where state is NOT_FOUND, EXPIRED or BAD_ACTION.
     */
    async respond(token, action) {
      if (!['accept', 'decline', 'stop'].includes(action)) return { ok: false, state: 'BAD_ACTION' };
      const row = await findByToken(token);
      if (!row) return { ok: false, state: 'NOT_FOUND' };
      // Stop works even on an expired link: someone who wants no messages is never refused
      if (action !== 'stop' && isExpired(row)) return { ok: false, state: 'EXPIRED' };

      if (action === 'accept') {
        if (row.status === 'active') return { ok: true, state: 'ACTIVE' };
        const { error } = await db
          .from('guardians')
          .update({
            status: 'active',
            consent_at: new Date(now()).toISOString(),
            consent_terms_version: TERMS_VERSION,
            consent_privacy_version: PRIVACY_VERSION,
          })
          .eq('id', row.id);
        if (error) throw new Error(`guardian accept: ${error.message}`);
        console.log(`✅ [GUARDIAN ACCEPTED] guardian ${row.id} of user ${row.user_id}`);
        return { ok: true, state: 'ACTIVE' };
      }

      // Marked first: if the delete then failed, the number still gets no SOS (and after stop,
      // could not be added again). The app may still hold the number and send it with an SOS.
      const { error: blockError } = await db
        .from('guardian_blocklist')
        .upsert({
          user_id: row.user_id,
          // An older row may not have its hash yet (before npm run migrate:guardian-hash)
          phone_hash: row.phone_hash || blindIndex(normalizePhone(dec(row.mobile_number, 'guardians.mobile_number', row.user_id))),
          reason: action === 'stop' ? 'opted_out' : 'declined',
        });
      if (blockError) throw new Error(`guardian block: ${blockError.message}`);
      const { error } = await db.from('guardians').delete().eq('id', row.id);
      if (error) throw new Error(`guardian remove: ${error.message}`);
      console.log(`👋 [GUARDIAN ${action === 'stop' ? 'STOPPED' : 'DECLINED'}] guardian ${row.id} of user ${row.user_id}`);
      return { ok: true, state: action === 'stop' ? 'STOPPED' : 'DECLINED' };
    },
  };
};

export const guardianResponses = createGuardianResponses();
