import { supabase } from '../config/supabase.js';
import cloudinary from '../config/cloudinary.js';
import { parseEvidenceRef } from '../utils/evidence.js';
import { liveTrackSessions } from './live-sessions.js';
import { sessions as tokenSessions } from './sessions.service.js';

/**
 * Account and guest deletion (Play Store "delete account" rule, DPDP; Phase D for guests).
 *
 * Deleting the users row also deletes, through ON DELETE CASCADE: guardians, sos_history and
 * sos_guardian_acks. Evidence files on Cloudinary are removed first, because the database row is
 * the only thing that points at them.
 *
 * Legal hold (db/phase-d.sql): an alert on hold is kept, with its evidence, and only loses its
 * link to the user (user_id null) before the user row goes. Everything else is deleted.
 *
 * Every deletion is written to deletion_log (who asked, when, how many alerts deleted / kept).
 *
 * An account is not deleted while one of its alerts may still be sending. The retry worker stops
 * an alert's jobs when it reads RESOLVED. A deleted alert reads as unknown, which the worker
 * treats like "database down" and keeps sending. So:
 *   - an alert not resolved, started within SEND_WINDOW_MS (retries last about 2 hours), blocks;
 *   - a resolved alert blocks for SETTLE_MS after it was resolved (the longest retry gap is
 *     10 minutes plus 20%, and call/WhatsApp watch jobs about 5 minutes).
 * Older alerts that were never resolved no longer send, so they do not block.
 */

export const SEND_WINDOW_MS = 135 * 60 * 1000;
export const SETTLE_MS = 15 * 60 * 1000;
const MISSING_COLUMN = new Set(['42703', 'PGRST204']);
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

export const blockingAlert = (alerts, now = Date.now()) =>
  (alerts || []).find((a) => {
    const created = Date.parse(a.created_at) || 0;
    if (now - created > SEND_WINDOW_MS) return false;
    if (String(a.status || 'ACTIVE').toUpperCase() !== 'RESOLVED') return true;
    const resolvedAt = Date.parse(a.resolved_at);
    return !resolvedAt || now - resolvedAt < SETTLE_MS;
  }) || null;

const destroyEvidence = (ref) =>
  cloudinary.uploader.destroy(ref.publicId, { resource_type: ref.resourceType, type: ref.type, invalidate: true });

/** Removes an alert's evidence files. True when done (or there were none). */
export const removeEvidence = async (alert, destroy = destroyEvidence) => {
  for (const stored of new Set([alert.evidence_url, alert.audio_url].filter(Boolean))) {
    const ref = parseEvidenceRef(stored);
    if (!ref) continue;
    try {
      const out = await destroy(ref);
      if (out?.result && !['ok', 'not found'].includes(out.result)) throw new Error(out.result);
    } catch (e) {
      console.error(`🚨 [DELETE] Evidence of alert ${alert.id} not removed: ${e.message}`);
      return false;
    }
  }
  return true;
};

export const createAccountDeletion = ({ db = supabase, destroy = destroyEvidence, sessions = liveTrackSessions, tokens = tokenSessions, now = Date.now } = {}) => {
  // The user's alerts, with legal_hold when db/phase-d.sql has been run
  const alertsOf = async (userId) => {
    const columns = 'id, status, created_at, resolved_at, evidence_url, audio_url';
    let { data, error } = await db.from('sos_history').select(`${columns}, legal_hold`).eq('user_id', userId);
    if (error && MISSING_COLUMN.has(error.code)) ({ data, error } = await db.from('sos_history').select(columns).eq('user_id', userId));
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data || [];
  };

  // Never throws: the data is already deleted, a log failure must not report the deletion as failed
  const log = async (row) => {
    try {
      const { error } = await db.from('deletion_log').insert(row);
      if (error) {
        const missing = MISSING_TABLE.has(error.code);
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [DELETE] Not written to deletion_log${missing ? ': run db/phase-d.sql' : `: ${error.message}`}`);
      }
    } catch (e) {
      console.error(`🚨 [DELETE] Not written to deletion_log: ${e.message}`);
    }
  };

  return {
    /**
     * Deletes the account (or guest) with this users.id and everything that belongs to it, except
     * alerts on legal hold. by: { requestedBy: 'user' | 'admin' | 'retention', admin, reason }.
     * Returns { ok: true, deleted, kept } or { ok: false, reason: 'NOT_FOUND' | 'SOS_IN_PROGRESS' | 'EVIDENCE' }.
     * Throws when the database cannot be read or written.
     */
    async deleteAccount(userId, { requestedBy = 'user', admin = null, reason = null } = {}) {
      const { data: user, error: uError } = await db.from('users').select('id, is_guest').eq('id', userId).maybeSingle();
      if (uError) throw Object.assign(new Error(uError.message), { code: uError.code });
      if (!user) return { ok: false, reason: 'NOT_FOUND' };

      const alerts = await alertsOf(userId);
      if (blockingAlert(alerts, now())) return { ok: false, reason: 'SOS_IN_PROGRESS' };

      const held = alerts.filter((a) => a.legal_hold);
      const toDelete = alerts.filter((a) => !a.legal_hold);

      // Evidence first: once the rows are gone nothing points at these files any more
      for (const alert of toDelete) {
        if (!(await removeEvidence(alert, destroy))) {
          console.error(`🚨 [DELETE] User ${userId} kept: evidence of alert ${alert.id} could not be removed, the user is asked to try again`);
          return { ok: false, reason: 'EVIDENCE' };
        }
      }

      // Held alerts stay, with no user
      if (held.length) {
        const { error } = await db.from('sos_history').update({ user_id: null }).in('id', held.map((a) => a.id));
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
      }

      const { error: dError } = await db.from('users').delete().eq('id', userId);
      if (dError) throw Object.assign(new Error(dError.message), { code: dError.code });

      for (const alert of toDelete) sessions.delete(alert.id);
      // Its tokens stop at once on this server, within a minute on others (sessions.service.js)
      tokens.forgetUser?.(userId);

      await log({
        user_id: userId,
        kind: user.is_guest ? 'guest' : 'account',
        requested_by: requestedBy,
        admin,
        reason: reason ? String(reason).slice(0, 200) : null,
        alerts_deleted: toDelete.length,
        alerts_kept_on_hold: held.length,
      });
      console.log(`🗑️ [${user.is_guest ? 'GUEST' : 'ACCOUNT'} DELETED] User ${userId} by ${requestedBy}${admin ? ` (${admin})` : ''}: ${toDelete.length} alert(s) deleted, ${held.length} kept on legal hold`);
      return { ok: true, deleted: toDelete.length, kept: held.length };
    },
  };
};

export const accountDeletion = createAccountDeletion();
