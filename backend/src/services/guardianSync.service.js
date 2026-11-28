import { supabase } from '../config/supabase.js';
import { encryptField as enc, decryptField as dec, blindIndex, blindIndexes } from '../utils/encryption.js';
import { normalizePhone } from '../utils/phone.js';

/**
 * Saving a user's guardian list without losing what each guardian said (Phase B, guardian consent).
 *
 * Before: every save deleted all of a user's guardians and inserted the list again. With consent
 * that would wipe every "accepted" on each save. Now a save compares the new list with the saved one:
 * - a number already saved keeps its row (status, invitation and consent stay; the name may change)
 * - a new number is added as pending (Part 2 sends it the WhatsApp invitation)
 * - a number no longer in the list is deleted
 * - a number on this user's blocklist because it chose "stop" (opted_out) is not added
 * - a number that declined or did not answer (blocklist reason "declined": it gets no SOS) may be
 *   added again: its declined mark is cleared and it is invited again
 * - a number this user already invited MAX_INVITES_PER_NUMBER times is not added again
 *   (decline or no answer only removes a guardian; the user may ask again, up to that many times)
 * New rows are written before old ones are deleted, so a failure half way never leaves zero guardians.
 */

/**
 * Pure: what to do to turn the saved rows into the wanted list.
 * saved:  [{ id, phone, name }] (decrypted, phone in E.164)
 * wanted: [{ phone, name }] (phone already normalized; duplicates and blocked numbers removed by caller)
 * Returns { keep: [{ id, phone, name, rename }], add: [{ phone, name }], remove: [id] }
 */
export const planGuardianSync = (saved, wanted) => {
  const savedByPhone = new Map();
  const remove = [];
  for (const row of saved) {
    // Older saves could leave the same number twice: the first row is kept, the rest removed
    if (row.phone && !savedByPhone.has(row.phone)) savedByPhone.set(row.phone, row);
    else remove.push(row.id);
  }

  const keep = [];
  const add = [];
  const wantedPhones = new Set();
  for (const g of wanted) {
    wantedPhones.add(g.phone);
    const row = savedByPhone.get(g.phone);
    if (row) keep.push({ id: row.id, phone: g.phone, name: g.name, rename: g.name !== row.name });
    else add.push({ phone: g.phone, name: g.name });
  }
  for (const [phone, row] of savedByPhone) {
    if (!wantedPhones.has(phone)) remove.push(row.id);
  }
  return { keep, add, remove };
};

/**
 * Cleans the list the app sent: valid numbers only, each once, not the user's own number, name
 * trimmed (empty name → "Guardian"). Returns [{ phone, name }].
 */
export const cleanGuardianList = (list, ownPhone = null) => {
  const out = [];
  const seen = new Set();
  for (const g of Array.isArray(list) ? list : []) {
    const phone = normalizePhone(g?.phone);
    if (!phone || seen.has(phone) || phone === ownPhone) continue;
    seen.add(phone);
    out.push({ phone, name: String(g?.name ?? '').trim() || 'Guardian' });
  }
  return out;
};

const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);

// Invitations one user may send to one number in all (decided 27 Nov 2026)
export const MAX_INVITES_PER_NUMBER = 5;

export const createGuardianSync = ({ db = supabase } = {}) => {
  // This user's blocklist: { blocked } numbers that chose stop and may not be added again, and
  // { declined } numbers that declined or did not answer, which may be. Empty when the table is missing.
  const readBlocklist = async (userId) => {
    const { data, error } = await db.from('guardian_blocklist').select('phone_hash, reason').eq('user_id', userId);
    if (error) {
      if (!MISSING.has(error.code)) console.error('🚨 [GUARDIANS] Could not read the blocklist:', error.message);
      return { blocked: new Set(), declined: new Set() };
    }
    const rows = data || [];
    return {
      blocked: new Set(rows.filter((r) => r.reason !== 'declined').map((r) => r.phone_hash)),
      declined: new Set(rows.filter((r) => r.reason === 'declined').map((r) => r.phone_hash)),
    };
  };
  const blockedHashes = async (userId) => (await readBlocklist(userId)).blocked;

  // Numbers this user has already invited MAX_INVITES_PER_NUMBER times. Empty when the table is missing.
  const limitedHashes = async (userId) => {
    const { data, error } = await db.from('guardian_invites').select('phone_hash, invite_count').eq('user_id', userId);
    if (error) {
      if (!MISSING.has(error.code)) console.error('🚨 [GUARDIANS] Could not read invite counts:', error.message);
      return new Set();
    }
    return new Set((data || []).filter((r) => r.invite_count >= MAX_INVITES_PER_NUMBER).map((r) => r.phone_hash));
  };

  const isBlocked = (blocked, phone) => blindIndexes(phone).some((h) => blocked.has(h));

  return {
    /** Phones in `list` this user may not add again because they chose "stop". */
    async blockedPhones(userId, list) {
      const blocked = await blockedHashes(userId);
      return cleanGuardianList(list).filter((g) => isBlocked(blocked, g.phone)).map((g) => g.phone);
    },

    /**
     * New phones in `list` (not saved for this user now) that this user has already invited
     * MAX_INVITES_PER_NUMBER times, so they cannot be added again.
     */
    async limitedPhones(userId, list, savedPhones = []) {
      const limited = await limitedHashes(userId);
      const saved = new Set(savedPhones.map(normalizePhone).filter(Boolean));
      return cleanGuardianList(list)
        .filter((g) => !saved.has(g.phone) && isBlocked(limited, g.phone))
        .map((g) => g.phone);
    },

    /**
     * Makes the user's saved guardians equal to `list` (see the top of this file).
     * Returns { added: [phone], removed: n, blocked: [phone], limited: [phone] }. Throws when a write fails.
     */
    async sync(userId, list, { ownPhone = null } = {}) {
      const { blocked, declined } = await readBlocklist(userId);
      const cleaned = cleanGuardianList(list, ownPhone);
      const wanted = cleaned.filter((g) => !isBlocked(blocked, g.phone));
      const blockedPhones = cleaned.filter((g) => isBlocked(blocked, g.phone)).map((g) => g.phone);

      // '*': works before and after db/guardian-consent.sql (phone_hash is missing before it)
      const { data: rows, error } = await db.from('guardians').select('*').eq('user_id', userId);
      if (error) throw new Error(`guardians read: ${error.message}`);
      const saved = (rows || []).map((r) => ({
        id: r.id,
        phone: normalizePhone(dec(r.mobile_number, 'guardians.mobile_number', userId)),
        name: dec(r.name, 'guardians.name', userId),
        // undefined: the column does not exist yet (migration not run), so there is nothing to fill
        hasHash: 'phone_hash' in r ? !!r.phone_hash : undefined,
      }));

      const plan = planGuardianSync(saved, wanted);
      // A new number asked too many times already is not added (a saved one is never dropped for it)
      const limited = plan.add.length ? await limitedHashes(userId) : new Set();
      const limitedPhones = plan.add.filter((g) => isBlocked(limited, g.phone)).map((g) => g.phone);
      plan.add = plan.add.filter((g) => !isBlocked(limited, g.phone));

      // 1. New guardians first (pending), so the user is never left with none
      if (plan.add.length) {
        const insert = plan.add.map((g) => ({
          user_id: userId,
          name: enc(g.name, 'guardians.name', userId),
          mobile_number: enc(g.phone, 'guardians.mobile_number', userId),
          phone_hash: blindIndex(g.phone),
          status: 'pending',
        }));
        let { error: insError } = await db.from('guardians').insert(insert);
        if (insError && MISSING.has(insError.code)) {
          // db/guardian-consent.sql not run yet: save the guardian the old way rather than lose it
          console.error('🚨 [GUARDIANS] guardians has no consent columns: run backend/db/guardian-consent.sql');
          ({ error: insError } = await db.from('guardians').insert(
            insert.map(({ user_id, name, mobile_number }) => ({ user_id, name, mobile_number }))
          ));
        }
        if (insError) throw new Error(`guardians insert: ${insError.message}`);

        // Added again after declining: a guardian again (pending), so the "no SOS" mark goes
        const again = plan.add.flatMap((g) => blindIndexes(g.phone)).filter((h) => declined.has(h));
        if (again.length) {
          const { error: clearError } = await db
            .from('guardian_blocklist')
            .delete()
            .eq('user_id', userId)
            .eq('reason', 'declined')
            .in('phone_hash', again);
          if (clearError) console.error('🚨 [GUARDIANS] Could not clear a declined mark:', clearError.message);
        }
      }

      // 2. Kept guardians: a new name, or the phone hash an older row does not have yet
      const savedById = new Map(saved.map((s) => [s.id, s]));
      for (const k of plan.keep) {
        const patch = {};
        if (k.rename) patch.name = enc(k.name, 'guardians.name', userId);
        if (savedById.get(k.id)?.hasHash === false) patch.phone_hash = blindIndex(k.phone);
        if (!Object.keys(patch).length) continue;
        const { error: upError } = await db.from('guardians').update(patch).eq('id', k.id);
        if (upError) console.error('🚨 [GUARDIANS] Could not update a guardian:', upError.message);
      }

      // 3. Guardians taken off the list
      if (plan.remove.length) {
        const { error: delError } = await db.from('guardians').delete().in('id', plan.remove);
        if (delError) console.error('🚨 [GUARDIANS] Could not remove guardians:', delError.message);
      }

      return { added: plan.add.map((g) => g.phone), removed: plan.remove.length, blocked: blockedPhones, limited: limitedPhones };
    },
  };
};

export const guardianSync = createGuardianSync();
