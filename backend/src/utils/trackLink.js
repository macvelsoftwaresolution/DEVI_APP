import { signSosViewToken, SHORT_VIEW_KEY_LENGTH } from '../middlewares/auth.middleware.js';

/**
 * The guardian's link in the SOS WhatsApp (legal review 26 Nov 2026): a DEVI link, never a plain
 * Google Maps link. A maps link carries her coordinates in the URL, never expires and works for
 * anyone it is forwarded to. This one opens the /track page, which shows the location only while
 * the link is valid (isTrackingLinkExpired: 24 h after the alert is closed, 48 h if never closed).
 *
 *   https://devi.macvelsoftware.com/t/<code>
 *   code = the alert id (16 bytes, base64url: 22 characters) + the first 16 characters of its view
 *          key. No coordinates, no name, no number. The web page (/t/:code) splits it back.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const webBaseUrl = () => String(process.env.WEB_BASE_URL || 'https://devi.macvelsoftware.com').replace(/\/+$/, '');

export const trackCode = (alertId) => {
  const id = String(alertId || '');
  if (!UUID_RE.test(id)) return null;
  const idPart = Buffer.from(id.replace(/-/g, ''), 'hex').toString('base64url');
  return `${idPart}${signSosViewToken(id).slice(0, SHORT_VIEW_KEY_LENGTH)}`;
};

// { alertId, key } from a code, or null (the web page does the same in TrackPage.jsx)
export const readTrackCode = (code) => {
  const c = String(code || '');
  if (!/^[A-Za-z0-9_-]{38}$/.test(c)) return null;
  const hex = Buffer.from(c.slice(0, 22), 'base64url').toString('hex');
  if (hex.length !== 32) return null;
  const alertId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { alertId, key: c.slice(22) };
};

// The full link, or null for an alert id that is not a UUID (then the caller has no DEVI link)
export const trackLink = (alertId) => {
  const code = trackCode(alertId);
  return code ? `${webBaseUrl()}/t/${code}` : null;
};
