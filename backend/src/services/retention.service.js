import { supabase } from '../config/supabase.js';
import { accountDeletion, removeEvidence } from './accountDeletion.service.js';

/**
 * Deletes data that is no longer needed, once a day (S5, db/retention.sql).
 *
 * Days each kind is kept, from .env (0 = forever):
 *   RETENTION_QUEUE_ARCHIVE_DAYS   ended retry jobs             default 30
 *   RETENTION_WHATSAPP_STATUS_DAYS WhatsApp delivery statuses   default 30
 *   RETENTION_OTP_DAYS             sign-in code rows            default 7
 *   RETENTION_SEND_PLAN_DAYS       SOS send plans (cleared)     default 7
 *   RETENTION_SOS_DAYS             SOS history itself, with its default 0: a legal decision
 *                                  evidence files and delivery records (Phase D: deleted here, by
 *                                  the backend, so evidence files go too; alerts on legal hold never)
 *   RETENTION_GUEST_DAYS           guests not seen for this long default 0: a legal decision
 *                                  are deleted like a guest's own "Delete my data" (Phase D)
 *   RETENTION_AUDIT_DAYS           admin audit log              default 365, never under 180
 *                                  (privacy policy: security logs kept at least 180 days, then deleted)
 *   RETENTION_CONSENT_DAYS         consent and deletion records default 1095, never under 1095
 *                                  (privacy policy 12.1(f): 3 years after the withdrawal or
 *                                  deletion; db/consent-retention.sql). 0 = never deleted.
 *
 * WhatsApp statuses of SOS messages are delivery evidence: db/phase-d.sql keeps them as long as
 * their SOS, whatever RETENTION_WHATSAPP_STATUS_DAYS says.
 *
 * Each call deletes a batch per kind; it calls again until a call deletes nothing, at most
 * MAX_ROUNDS times a day, so a big first clean-up is spread over a few days.
 */

const RUN_EVERY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_MS = 10 * 60 * 1000;
const MAX_ROUNDS = 50;
const BATCH = 5000;

const days = (env, name, fallback) => {
  const raw = env[name];
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};

export const retentionDays = (env = process.env) => ({
  p_queue_days: days(env, 'RETENTION_QUEUE_ARCHIVE_DAYS', 30),
  p_whatsapp_days: days(env, 'RETENTION_WHATSAPP_STATUS_DAYS', 30),
  p_otp_days: days(env, 'RETENTION_OTP_DAYS', 7),
  // Never under 1 day: the plan is what resumes an SOS cut off in the last 2 hours (L3)
  p_plan_days: Math.max(days(env, 'RETENTION_SEND_PLAN_DAYS', 7), 1),
  // SOS history is deleted by the backend (runSos): the database part stays off
  p_sos_days: 0,
});

export const sosDays = (env = process.env) => days(env, 'RETENTION_SOS_DAYS', 0);
export const guestDays = (env = process.env) => days(env, 'RETENTION_GUEST_DAYS', 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const MISSING_COLUMN = new Set(['42703', 'PGRST204']);
// Per daily run: big first clean-ups are spread over a few days
const MAX_SOS_PER_RUN = 2000;
const MAX_GUESTS_PER_RUN = 500;

// Not 0 = forever: the privacy policy promises the audit log is deleted after 180+ days
export const auditDays = (env = process.env) => Math.max(days(env, 'RETENTION_AUDIT_DAYS', 365) || 365, 180);

// Privacy Policy 12.1(f): consent and deletion records are kept 3 years after the withdrawal or
// deletion. Never sooner (they are our proof); 0 turns it off, for example during a legal matter.
export const CONSENT_MIN_DAYS = 1095;
export const consentDays = (env = process.env) => {
  const d = days(env, 'RETENTION_CONSENT_DAYS', CONSENT_MIN_DAYS);
  return d === 0 ? 0 : Math.max(d, CONSENT_MIN_DAYS);
};

const missingFn = (e) => ['PGRST202', '42883'].includes(e?.code);

const KINDS = ['queueArchive', 'whatsappStatuses', 'otpCodes', 'sendPlans', 'sos'];

export const createRetention = ({ db = supabase, env = process.env, now = Date.now, deletion = accountDeletion, evidence = removeEvidence } = {}) => {
  let timer = null;
  let firstTimer = null;
  let running = null;
  let last = null; // { at, ok, totals | error }

  const service = {
    // One day's clean-up. Returns { ok, totals, rounds } or { ok: false, error }.
    async run() {
      const args = { ...retentionDays(env), p_batch: BATCH };
      const totals = Object.fromEntries(KINDS.map((k) => [k, 0]));
      let rounds = 0;
      try {
        for (; rounds < MAX_ROUNDS; rounds += 1) {
          const { data, error } = await db.rpc('run_retention', args);
          if (error) throw Object.assign(new Error(error.message), { code: error.code });
          const deleted = KINDS.reduce((sum, k) => sum + (Number(data?.[k]) || 0), 0);
          KINDS.forEach((k) => { totals[k] += Number(data?.[k]) || 0; });
          if (!deleted) break;
        }
        last = { at: now(), ok: true, totals };
        const sum = KINDS.reduce((s, k) => s + totals[k], 0);
        if (sum) console.log(`🧹 [RETENTION] Removed: ${KINDS.map((k) => `${k} ${totals[k]}`).join(', ')}`);
        last.audit = await service.runAudit();
        last.consent = await service.runConsent();
        last.sosHistory = await service.runSos();
        last.guests = await service.runGuests();
        return { ok: true, totals, rounds: rounds + 1 };
      } catch (e) {
        const missing = missingFn(e);
        last = { at: now(), ok: false, missing, error: e.message };
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [RETENTION] ${missing ? 'run_retention missing: nothing is deleted. Run db/retention.sql.' : `Failed: ${e.message}`}`);
        return { ok: false, error: e.message };
      }
    },

    // Admin audit log, on its own: a missing db function only warns, never stops the rest
    async runAudit() {
      const args = { p_days: auditDays(env), p_batch: BATCH };
      let removed = 0;
      try {
        for (let r = 0; r < MAX_ROUNDS; r += 1) {
          const { data, error } = await db.rpc('run_audit_retention', args);
          if (error) throw Object.assign(new Error(error.message), { code: error.code });
          const n = Number(data?.adminAudit) || 0;
          removed += n;
          if (!n) break;
        }
        if (removed) console.log(`🧹 [RETENTION] Removed: adminAudit ${removed}`);
        return { ok: true, removed };
      } catch (e) {
        const missing = missingFn(e);
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [RETENTION] ${missing ? 'run_audit_retention missing: audit log is not trimmed. Run db/retention.sql.' : `Audit clean-up failed: ${e.message}`}`);
        return { ok: false, missing, error: e.message };
      }
    },

    /**
     * Consent records and deletion records 3 years after the withdrawal or deletion
     * (db/consent-retention.sql). Consent records of a person who still has an account are never
     * deleted. A missing db function only warns, never stops the rest. Off at 0.
     */
    async runConsent() {
      const d = consentDays(env);
      if (!d) return { ok: true, off: true };
      const args = { p_days: d, p_batch: BATCH };
      const removed = { consent: 0, deletionLog: 0 };
      try {
        for (let r = 0; r < MAX_ROUNDS; r += 1) {
          const { data, error } = await db.rpc('run_consent_retention', args);
          if (error) throw Object.assign(new Error(error.message), { code: error.code });
          const c = Number(data?.consent) || 0;
          const l = Number(data?.deletionLog) || 0;
          removed.consent += c;
          removed.deletionLog += l;
          if (!c && !l) break;
        }
        if (removed.consent || removed.deletionLog) console.log(`🧹 [RETENTION] Removed: consent records ${removed.consent}, deletion records ${removed.deletionLog}`);
        return { ok: true, ...removed };
      } catch (e) {
        const missing = missingFn(e);
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [RETENTION] ${missing ? 'run_consent_retention missing: consent and deletion records are not deleted. Run db/consent-retention.sql.' : `Consent records clean-up failed: ${e.message}`}`);
        return { ok: false, missing, error: e.message };
      }
    },

    /**
     * SOS history older than RETENTION_SOS_DAYS (Phase D): evidence files first, then the alert
     * (its delivery records go with it). Alerts on legal hold are never touched. Off at 0.
     */
    async runSos() {
      const d = sosDays(env);
      if (!d) return { ok: true, off: true };
      const cutoff = new Date(now() - d * DAY_MS).toISOString();
      let removed = 0;
      const stuck = new Set(); // evidence could not be removed: kept until the next run
      try {
        while (removed + stuck.size < MAX_SOS_PER_RUN) {
          const { data, error } = await db
            .from('sos_history')
            .select('id, evidence_url, audio_url')
            .lt('created_at', cutoff)
            .eq('legal_hold', false)
            .limit(100);
          if (error) throw Object.assign(new Error(error.message), { code: error.code });
          if (!data?.length) break;
          const ids = [];
          for (const alert of data) {
            if (stuck.has(alert.id)) continue;
            if (await evidence(alert)) ids.push(alert.id);
            else stuck.add(alert.id);
          }
          if (ids.length) {
            const { error: dError } = await db.from('sos_history').delete().in('id', ids).eq('legal_hold', false);
            if (dError) throw new Error(dError.message);
            removed += ids.length;
          }
          // Every alert in this batch had evidence that could not be removed: try again tomorrow
          if (!ids.length) break;
        }
        const kept = stuck.size;
        if (removed || kept) console.log(`🧹 [RETENTION] Removed: SOS alerts older than ${d} days ${removed}${kept ? `, ${kept} kept (evidence not removed)` : ''}`);
        return { ok: true, removed, kept };
      } catch (e) {
        const missing = MISSING_COLUMN.has(e.code);
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [RETENTION] ${missing ? 'SOS history not deleted: run db/phase-d.sql (legal hold).' : `SOS history clean-up failed: ${e.message}`}`);
        return { ok: false, missing, error: e.message };
      }
    },

    /** Guests not seen for RETENTION_GUEST_DAYS are deleted (Phase D). Off at 0. */
    async runGuests() {
      const d = guestDays(env);
      if (!d) return { ok: true, off: true };
      const cutoff = new Date(now() - d * DAY_MS).toISOString();
      let removed = 0;
      let skipped = 0;
      try {
        const { data, error } = await db
          .from('users')
          .select('id')
          .eq('is_guest', true)
          .or(`last_seen_at.lt.${cutoff},and(last_seen_at.is.null,created_at.lt.${cutoff})`)
          .limit(MAX_GUESTS_PER_RUN);
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        for (const guest of data || []) {
          try {
            const out = await deletion.deleteAccount(guest.id, { requestedBy: 'retention' });
            if (out.ok) removed += 1;
            else skipped += 1;
          } catch (e) {
            skipped += 1;
            console.error(`🚨 [RETENTION] Guest ${guest.id} not deleted: ${e.message}`);
          }
        }
        if (removed || skipped) console.log(`🧹 [RETENTION] Guests not seen for ${d} days: ${removed} deleted${skipped ? `, ${skipped} not now` : ''}`);
        return { ok: true, removed, skipped };
      } catch (e) {
        const missing = MISSING_COLUMN.has(e.code);
        console[missing ? 'warn' : 'error'](`${missing ? '⚠️' : '🚨'} [RETENTION] ${missing ? 'Guests not deleted: run db/phase-d.sql (last_seen_at).' : `Guest clean-up failed: ${e.message}`}`);
        return { ok: false, missing, error: e.message };
      }
    },

    // For the health check
    status() {
      return { last, days: { ...retentionDays(env), p_audit_days: auditDays(env), consent_days: consentDays(env), sos_days: sosDays(env), guest_days: guestDays(env) } };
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

export const retention = createRetention();
export default retention;
