import { Router } from 'express';
import { guardianPageLimiter } from '../middlewares/rateLimiter.js';
import { guardianResponses } from '../services/guardianResponse.service.js';

/**
 * Guardian page API (web/public/guardian; link from the WhatsApp invitation, /guardian/?t=<token>).
 *
 * GET  /api/guardian/invite?t=<token>             what the page shows
 * POST /api/guardian/respond { t, action }         action: accept | decline | stop
 *
 * The token is the only key. Answers never include a phone number, and an unknown token and a
 * removed guardian look the same (404).
 */
export const createGuardianRouter = ({ responses = guardianResponses } = {}) => {
  const router = Router();
  router.use(guardianPageLimiter);

  const STATUS = { NOT_FOUND: 404, EXPIRED: 410, BAD_ACTION: 400 };
  const MESSAGES = {
    NOT_FOUND: 'This link is no longer active. The request may have been answered or removed.',
    EXPIRED: 'This request has expired. If you want to be their guardian, ask them to add you again.',
    BAD_ACTION: 'Unknown answer.',
  };

  router.get('/invite', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const view = await responses.view(String(req.query.t || ''));
      if (STATUS[view.state]) {
        return res.status(STATUS[view.state]).json({ success: false, code: view.state, message: MESSAGES[view.state] });
      }
      res.status(200).json({ success: true, data: view });
    } catch (err) {
      next(err);
    }
  });

  router.post('/respond', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await responses.respond(String(req.body?.t || ''), String(req.body?.action || ''));
      if (!result.ok) {
        return res.status(STATUS[result.state] || 400).json({ success: false, code: result.state, message: MESSAGES[result.state] });
      }
      res.status(200).json({ success: true, data: { state: result.state } });
    } catch (err) {
      next(err);
    }
  });

  return router;
};

export default createGuardianRouter();
