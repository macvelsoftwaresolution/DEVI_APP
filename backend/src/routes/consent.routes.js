import { Router } from 'express';
import { optionalToken } from '../middlewares/auth.middleware.js';
import { consentLimiter } from '../middlewares/rateLimiter.js';
import { consentLog, consentSubject, parseConsent } from '../services/consent.service.js';

/**
 * POST /api/consent - records that the user accepted the Terms of Use, the Privacy Policy and
 * the 18+ confirmation (three checkboxes on the app's consent screen), or withdrew that consent
 * (Settings → Withdraw consent).
 *
 * Signed in: the person comes from the token. Guest: from guestId in the body.
 * Body: { eventId, action?: 'accept' | 'withdraw', termsVersion, privacyVersion,
 *         ageConfirmed: true (accept only), acceptedAt?, platform?, appVersion?, guestId? }
 * 201 stored (or already stored), 400 bad body, 401 no user and no guest, 503 not stored (retry).
 */
export const createConsentRouter = ({ log = consentLog } = {}) => {
  const router = Router();

  router.post('/', consentLimiter, optionalToken, async (req, res, next) => {
    try {
      const parsed = parseConsent(req.body);
      if (!parsed.ok) return res.status(400).json({ success: false, message: parsed.message });

      const subject = consentSubject({ user: req.user, guestId: req.body?.guestId });
      if (!subject) {
        return res.status(401).json({ success: false, message: 'Sign in or start as a guest first.' });
      }

      const result = await log.record(subject, parsed.record);
      if (!result.ok) {
        return res.status(503).json({ success: false, message: 'Could not save your consent right now. It will be sent again.' });
      }
      res.status(201).json({ success: true, message: 'Consent recorded.' });
    } catch (err) {
      next(err);
    }
  });

  return router;
};

export default createConsentRouter();
