import crypto from 'node:crypto';
import { supabase } from '../config/supabase.js';
import { blindIndex } from '../utils/encryption.js';
import { canonicalPhone, isValidGuestId } from '../utils/phone.js';

/**
 * Consent log (db/consent-log.sql; legal review 26 Nov 2026, Issue 1).
 *
 * The app's consent screen has three separate checkboxes: Terms of Use, Privacy Policy and 18+.
 * When all three are ticked the app sends one record here: which versions, when, from where.
 * Settings → Withdraw consent sends a 'withdraw' record the same way.
 * The person is stored only as a keyed blind index (same as users.mobile_hash), never the number.
 */

const TABLE = 'consent_log';
const MISSING = new Set(['42P01', 'PGRST205']);
const DUPLICATE = '23505';
const VERSION = /^[A-Za-z0-9._-]{1,32}$/;
// App version as Flutter gives it: 1.0.3+7 (name + build number)
const APP_VERSION = /^[0-9A-Za-z.+_-]{1,32}$/;
const PLATFORMS = new Set(['android', 'ios', 'web']);
const ACTIONS = new Set(['accept', 'withdraw']);
// The app's UUID for this accept or withdraw: a resend of the same event is stored once
const EVENT_ID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
// A phone clock can be off; a time further out than this is not believed and not stored
const CLOCK_SLACK_MS = 24 * 60 * 60 * 1000;

/**
 * Checks the request body. Returns { ok: true, record } or { ok: false, message }.
 * action: 'accept' (default) or 'withdraw'; the versions are the ones accepted or withdrawn.
 * An accept needs ageConfirmed exactly true: the screen cannot continue without the 18+ checkbox.
 */
export const parseConsent = (body, now = Date.now()) => {
  const b = body && typeof body === 'object' ? body : {};
  const action = b.action == null ? 'accept' : String(b.action);
  if (!ACTIONS.has(action)) return { ok: false, message: 'Unknown consent action.' };
  if (!EVENT_ID.test(String(b.eventId ?? ''))) return { ok: false, message: 'Missing or invalid event ID. Please update the app.' };
  if (!VERSION.test(String(b.termsVersion ?? ''))) return { ok: false, message: 'Missing or invalid Terms version.' };
  if (!VERSION.test(String(b.privacyVersion ?? ''))) return { ok: false, message: 'Missing or invalid Privacy Policy version.' };
  if (action === 'accept' && b.ageConfirmed !== true) return { ok: false, message: 'The 18+ confirmation is required.' };

  let clientAcceptedAt = null;
  if (b.acceptedAt != null) {
    const t = Date.parse(String(b.acceptedAt));
    // Not believable (a year in the future, 1970): kept out, the server time still records it
    if (Number.isFinite(t) && t <= now + CLOCK_SLACK_MS && t >= now - 365 * CLOCK_SLACK_MS) {
      clientAcceptedAt = new Date(t).toISOString();
    }
  }
  const platform = PLATFORMS.has(String(b.platform)) ? String(b.platform) : null;
  const appVersion = APP_VERSION.test(String(b.appVersion ?? '')) ? String(b.appVersion) : null;

  return {
    ok: true,
    record: {
      event_id: String(b.eventId).toLowerCase(),
      action,
      terms_version: String(b.termsVersion),
      privacy_version: String(b.privacyVersion),
      // A withdrawal says nothing about age: false there means "not part of this event"
      age_confirmed: action === 'accept',
      client_accepted_at: clientAcceptedAt,
      platform,
      app_version: appVersion,
    },
  };
};

/**
 * Who gave the consent: a signed-in user (from the token) or a guest (by guest ID).
 * Returns null when neither is known.
 */
export const consentSubject = ({ user, guestId }) => {
  if (user?.id && user?.phone && !user.isGuest) {
    return { subject_type: 'user', subject_hash: blindIndex(canonicalPhone(user.phone)), user_id: user.id };
  }
  if (isValidGuestId(guestId)) {
    return { subject_type: 'guest', subject_hash: blindIndex(guestId), user_id: null };
  }
  return null;
};

export const createConsentLog = ({ db = supabase } = {}) => ({
  /**
   * Stores one consent record. Returns { ok: true } (also when this event was already stored:
   * the app may send it again) or { ok: false, reason: 'MISSING_TABLE' | 'ERROR' }.
   */
  async record(subject, record) {
    try {
      const { error } = await db.from(TABLE).insert({ ...subject, ...record });
      if (!error || error.code === DUPLICATE) return { ok: true };
      if (MISSING.has(error.code)) {
        console.error('🚨 [CONSENT] consent_log table is missing: run backend/db/consent-log.sql');
        return { ok: false, reason: 'MISSING_TABLE' };
      }
      console.error('🚨 [CONSENT] Could not store a consent record:', error.message);
      return { ok: false, reason: 'ERROR' };
    } catch (err) {
      console.error('🚨 [CONSENT] Could not store a consent record:', err.message);
      return { ok: false, reason: 'ERROR' };
    }
  },

  /**
   * Delete my data / Delete account also withdraws the consent: the person is leaving DEVI, and
   * must not have to agree again just to withdraw. Called after the data is deleted, so user_id
   * is null (the users row is gone; rows of a deleted account have a null user_id anyway).
   * Withdraws the versions last accepted. Nothing is stored when there is no acceptance, or the
   * last record is already a withdrawal. Returns { ok, withdrawn }; never throws.
   */
  async withdrawOnDeletion(subject, { platform = null } = {}) {
    try {
      const { data, error } = await db
        .from(TABLE)
        .select('action, terms_version, privacy_version')
        .eq('subject_hash', subject.subject_hash)
        .order('created_at', { ascending: false })
        .limit(1);
      if (error) {
        if (MISSING.has(error.code)) return { ok: true, withdrawn: false };
        console.error('🚨 [CONSENT] Could not read consent before deletion:', error.message);
        return { ok: false, withdrawn: false };
      }
      const last = data?.[0];
      if (!last || last.action !== 'accept') return { ok: true, withdrawn: false };

      const out = await this.record({ ...subject, user_id: null }, {
        event_id: crypto.randomUUID(),
        action: 'withdraw',
        terms_version: last.terms_version,
        privacy_version: last.privacy_version,
        age_confirmed: false,
        client_accepted_at: null,
        platform: PLATFORMS.has(platform) ? platform : null,
        app_version: null,
      });
      return { ok: out.ok, withdrawn: out.ok };
    } catch (err) {
      console.error('🚨 [CONSENT] Could not withdraw consent on deletion:', err.message);
      return { ok: false, withdrawn: false };
    }
  },
});

export const consentLog = createConsentLog();
