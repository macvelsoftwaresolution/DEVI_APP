import { WhatsAppService } from './whatsapp.service.js';
import { guardianOptOut } from './guardianOptOut.service.js';
import { sanitizeVictimName } from '../utils/sosRecipients.js';
import { maskPhone } from '../utils/logMask.js';

/**
 * "I am safe" (Phase C; legal review 26 Nov 2026): when the user taps I'm Safe, every guardian the
 * SOS was sent to gets the approved Utility template devi_user_safe:
 *   "Update on the SOS alert from {{user_name}}: they marked themselves as safe in the DEVI app at
 *    {{time}}. If you are not sure they are safe, please call {{user_name}} directly."
 *
 * - Only when the user closes the alert (not an admin), and once per alert: the caller passes
 *   wasActive (read before resolving) and this keeps the alerts it already did.
 * - Only to guardians the SOS was really sent to (the send plan), never to one who said stop,
 *   declined or did not answer since.
 * - Never throws and never slows the resolve: called after the reply.
 * WHATSAPP_USER_SAFE_TEMPLATE: template name (default devi_user_safe); "off" turns it off.
 */

export const DEFAULT_SAFE_TEMPLATE = 'devi_user_safe';

export const safeTemplate = (env = process.env) => {
  const name = String(env.WHATSAPP_USER_SAFE_TEMPLATE || DEFAULT_SAFE_TEMPLATE).trim();
  if (['off', 'none', 'false', '0'].includes(name.toLowerCase())) return null;
  return { name, language: String(env.WHATSAPP_USER_SAFE_TEMPLATE_LANG || 'en_US').trim() };
};

// "12:26 PM, 28 Nov 2026", India time
export const formatSafeTime = (ms) => {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
  const date = d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
  return `${time}, ${date}`;
};

export const safeComponents = ({ userName, at }) => [
  {
    type: 'body',
    parameters: [
      { type: 'text', parameter_name: 'user_name', text: userName },
      { type: 'text', parameter_name: 'time', text: formatSafeTime(at) },
    ],
  },
];

export const createUserSafe = ({ whatsapp = WhatsAppService, optOut = guardianOptOut, env = process.env, now = () => Date.now() } = {}) => {
  const done = new Set(); // alerts already handled by this server

  return {
    /**
     * alert: { wasActive, ownerId, plan } from SosService.readForSafeNotice.
     * Returns { sent, failed, skipped } or { skipped: reason }.
     */
    async notify(alertId, alert) {
      try {
        const template = safeTemplate(env);
        if (!template) return { skipped: 'OFF' };
        if (!alert?.wasActive) return { skipped: 'ALREADY_RESOLVED' };
        if (done.has(String(alertId))) return { skipped: 'ALREADY_SENT' };
        const recipients = (alert.plan?.recipients || []).filter((r) => r?.phone && !r.blocked).map((r) => r.phone);
        if (!recipients.length) return { skipped: 'NO_RECIPIENTS' };
        done.add(String(alertId));
        if (done.size > 5000) done.clear();

        const stopped = alert.ownerId ? await optOut.optedOutPhones(alert.ownerId, recipients) : new Set();
        const userName = sanitizeVictimName(alert.plan?.sendName || alert.plan?.victimName, 'A DEVI user');
        const at = now();
        let sent = 0;
        let failed = 0;
        for (const phone of [...new Set(recipients)]) {
          if (stopped.has(phone)) continue;
          const out = await whatsapp.sendTemplate(phone, { ...template, components: safeComponents({ userName, at }) });
          if (out.success) sent += 1;
          else {
            failed += 1;
            console.warn(`⚠️ [I AM SAFE] Alert ${alertId}: not sent to ${maskPhone(phone)} (${out.reason})`);
          }
        }
        console.log(`💚 [I AM SAFE] Alert ${alertId}: safe message sent to ${sent} guardian(s)${failed ? `, ${failed} failed` : ''}`);
        return { sent, failed, skipped: stopped.size };
      } catch (e) {
        console.error(`🚨 [I AM SAFE] Alert ${alertId}: safe message not sent:`, e.message);
        return { skipped: 'ERROR' };
      }
    },
  };
};

export const userSafe = createUserSafe();
