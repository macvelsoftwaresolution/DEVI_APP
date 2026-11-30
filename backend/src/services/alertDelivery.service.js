import { supabase } from '../config/supabase.js';
import { decryptField as dec, blindIndexes } from '../utils/encryption.js';
import { normalizePhone } from '../utils/phone.js';
import { summarize, lineFor } from './whatsappSends.service.js';

/**
 * Who an SOS reached, for the user's own history (Phase E; legal review 26 Nov 2026).
 *
 * One line per guardian the SOS was meant for:
 *   { phoneEnd, whatsapp, reason, confirmed }
 *   phoneEnd   last 4 digits only: the app matches them to its own guardian names. The full number
 *              is never sent back (R14: a guest's history is opened with a device token only).
 *   whatsapp   delivered | read | sent | accepted (Meta has not said more) | failed | not_sent | unknown
 *   reason     why not sent (OPTED_OUT, RECIPIENT_LIMIT, ...) or why it failed (Meta's reason)
 *   confirmed  the guardian pressed 1 on the SOS call
 *
 * The send plan (who, and what was held back) is the source. It is cleared after a few days
 * (RETENTION_SEND_PLAN_DAYS): older alerts fall back to the user's current guardians, matched by
 * their number's blind index. WhatsApp statuses are kept 30 days (RETENTION_WHATSAPP_STATUS_DAYS),
 * after which a send shows as "unknown". Never throws: history must load without it.
 */

const MAX_ALERTS = 50;
const lastFour = (phone) => String(phone || '').replace(/\D/g, '').slice(-4);

export const createAlertDelivery = ({ db = supabase } = {}) => ({
  /** Map alertId -> [line]. Alerts it cannot read are left out. */
  async forAlerts(alertIds) {
    const out = new Map();
    const ids = [...new Set((alertIds || []).map(String))].slice(0, MAX_ALERTS);
    if (!ids.length) return out;
    try {
      const [alerts, sends, acks] = await Promise.all([
        db.from('sos_history').select('id, user_id, notify_plan').in('id', ids),
        db.from('sos_whatsapp_sends').select('alert_id, message_id, phone_hash, attempt').in('alert_id', ids),
        db.from('sos_guardian_acks').select('alert_id, phone_hash').in('alert_id', ids),
      ]);
      if (alerts.error) throw new Error(alerts.error.message);
      const sendRows = sends.error ? [] : sends.data || [];
      const ackRows = acks.error ? [] : acks.data || [];

      const messageIds = sendRows.map((s) => s.message_id);
      let statusRows = [];
      if (messageIds.length) {
        const { data, error } = await db.from('whatsapp_statuses').select('message_id, status, error_code').in('message_id', messageIds);
        if (!error) statusRows = data || [];
      }

      // Current guardians of each owner, for alerts whose send plan is gone
      const guardiansOf = new Map();
      const currentGuardians = async (userId) => {
        if (!userId) return [];
        if (!guardiansOf.has(userId)) {
          const { data } = await db.from('guardians').select('user_id, mobile_number').eq('user_id', userId);
          guardiansOf.set(userId, (data || []).map((r) => normalizePhone(dec(r.mobile_number, 'guardians.mobile_number', userId))).filter(Boolean));
        }
        return guardiansOf.get(userId);
      };

      for (const alert of alerts.data || []) {
        const id = String(alert.id);
        const wa = summarize(sendRows.filter((s) => String(s.alert_id) === id), statusRows);
        const ackHashes = new Set(ackRows.filter((a) => String(a.alert_id) === id).map((a) => a.phone_hash));
        const confirmed = (phone) => blindIndexes(phone).some((h) => ackHashes.has(h));

        let plan = null;
        try {
          plan = alert.notify_plan ? JSON.parse(dec(alert.notify_plan, 'sos_history.notify_plan', id) || 'null') : null;
        } catch (_) { /* unreadable: fall back below */ }

        let lines;
        if (plan?.recipients) {
          lines = plan.recipients.map((r) => {
            if (r.blocked) return { phoneEnd: lastFour(r.phone), whatsapp: 'not_sent', reason: r.blocked, confirmed: false };
            const line = lineFor(wa, r.phone);
            return {
              phoneEnd: lastFour(r.phone),
              whatsapp: line ? line.status : 'unknown',
              reason: line?.reason || null,
              confirmed: confirmed(r.phone),
            };
          });
        } else {
          // Send plan cleared: only guardians still saved can be named
          lines = [];
          for (const phone of await currentGuardians(alert.user_id)) {
            const line = lineFor(wa, phone);
            if (!line && !confirmed(phone)) continue;
            lines.push({ phoneEnd: lastFour(phone), whatsapp: line ? line.status : 'unknown', reason: line?.reason || null, confirmed: confirmed(phone) });
          }
        }
        out.set(id, lines);
      }
    } catch (e) {
      console.warn('⚠️ [HISTORY] Delivery details not loaded:', e.message);
    }
    return out;
  },
});

export const alertDelivery = createAlertDelivery();
