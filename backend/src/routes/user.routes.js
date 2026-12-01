import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { UserService } from '../services/user.service.js';
import { guardianSync } from '../services/guardianSync.service.js';
import { guardianStatus } from '../services/guardianStatus.service.js';
import { accountDeletion } from '../services/accountDeletion.service.js';
import { consentLog, consentSubject } from '../services/consent.service.js';
import { supabase } from '../config/supabase.js';
import { OtpService } from '../services/otp.service.js';
import { MAX_GUARDIANS } from '../utils/sosRecipients.js';
import { guestSyncLimiter, guardianStatusLimiter } from '../middlewares/rateLimiter.js';
import { optionalToken, verifyToken, issueUserToken } from '../middlewares/auth.middleware.js';
import { normalizePhone, allowedCountries, guestCountries, isValidGuestId } from '../utils/phone.js';

const router = Router();

export { isValidGuestId };

// GET /api/user/countries - Countries the app offers in its number fields
router.get('/countries', (req, res) => {
  res.status(200).json({ success: true, data: { countries: allowedCountries(), guestCountries: guestCountries() } });
});

// GET /api/user/profile/:phone
router.get('/profile/:phone', verifyToken, async (req, res, next) => {
  try {
    const phone = normalizePhone(req.params.phone);
    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Invalid mobile number parameter',
      });
    }

    // Users can only query their own profile
    if (req.user.phone !== phone) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden: You cannot view another user profile',
      });
    }

    const user = await UserService.findUserByPhone(phone);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User profile not found in database',
      });
    }

    res.status(200).json({
      success: true,
      data: user,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/user/profile
router.put('/profile', optionalToken, async (req, res, next) => {
  try {
    const { phone, name, address1, address2, guardians, otp } = req.body;
    const cleanPhone = typeof phone === 'string' ? normalizePhone(phone) : null;
    if (!cleanPhone) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid mobile number for a supported country',
      });
    }

    // If authenticated, ensure user can only modify their own profile
    if (req.user && req.user.phone && req.user.phone !== cleanPhone) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden: You cannot update another user profile',
      });
    }

    // Without a token, only first-time sign up is allowed (existing profiles need login)
    const isNewSignup = !req.user;
    if (isNewSignup) {
      const existing = await UserService.findUserByPhone(cleanPhone);
      if (existing && !existing.isGuest) {
        return res.status(401).json({
          success: false,
          message: 'This mobile number is already registered. Please sign in.',
        });
      }
    }

    // Name validation
    if (name !== undefined && typeof name === 'string' && name.trim().length > 0 && name.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Name must be at least 2 characters',
      });
    }

    // Guardians validation
    if (guardians !== undefined) {
      if (!Array.isArray(guardians)) {
        return res.status(400).json({
          success: false,
          message: 'Guardians must be an array of contacts',
        });
      }
      // A signed-in user keeps at least one: an SOS with no guardian reaches nobody
      if (req.user && guardians.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Add another guardian first.',
        });
      }
      if (guardians.length > MAX_GUARDIANS) {
        return res.status(400).json({
          success: false,
          message: `You can add up to ${MAX_GUARDIANS} guardians only`,
        });
      }

      const seen = new Set();
      for (let i = 0; i < guardians.length; i++) {
        const g = guardians[i];
        const guardianPhone = normalizePhone(g.phone);
        if (!guardianPhone) {
          return res.status(400).json({
            success: false,
            message: `Guardian #${i + 1} has an invalid mobile number`,
          });
        }
        if (guardianPhone === cleanPhone) {
          return res.status(400).json({
            success: false,
            message: `Guardian #${i + 1} cannot have the same mobile number as the registered user`,
          });
        }
        if (seen.has(guardianPhone)) {
          return res.status(400).json({
            success: false,
            message: `Guardian mobile number ${guardianPhone} is duplicated`,
          });
        }
        seen.add(guardianPhone);
      }
    }

    // A guardian who chose stop cannot be added again by this user (Phase B). One who declined or
    // did not answer may be: guardianSync clears their "declined" mark and invites them again.
    if (Array.isArray(guardians) && guardians.length > 0) {
      const account = await UserService.findUserByPhone(cleanPhone);
      const blocked = account ? await guardianSync.blockedPhones(account.id, guardians) : [];
      if (blocked.length > 0) {
        const who = guardians.find((g) => normalizePhone(g.phone) === blocked[0]);
        return res.status(400).json({
          success: false,
          code: 'GUARDIAN_DECLINED',
          message: `${String(who?.name || '').trim() || blocked[0]} declined. Choose someone else.`,
        });
      }
      const limited = account
        ? await guardianSync.limitedPhones(account.id, guardians, (account.guardians || []).map((g) => g.phone))
        : [];
      if (limited.length > 0) {
        const who = guardians.find((g) => normalizePhone(g.phone) === limited[0]);
        return res.status(400).json({
          success: false,
          code: 'GUARDIAN_INVITE_LIMIT',
          message: `${String(who?.name || '').trim() || limited[0]} did not accept after 5 requests. Choose someone else.`,
        });
      }
    }

    // Last, so a form error does not use up the code
    if (isNewSignup && !(await OtpService.verifyCode(cleanPhone, otp))) {
      return res.status(401).json({
        success: false,
        message: 'Wrong or expired code. Please try again.',
      });
    }

    const updatedUser = await UserService.updateUserProfile(cleanPhone, {
      name: name !== undefined ? name.trim() : undefined,
      address1: address1 !== undefined ? address1.trim() : undefined,
      address2: address2 !== undefined ? address2.trim() : undefined,
      guardians,
    });

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully in database',
      data: updatedUser,
      // New sign ups get a session token so they stay logged in
      ...(isNewSignup && { token: await issueUserToken(updatedUser, cleanPhone) }),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/user/guest - Tracks anonymous guest users with is_guest = true
router.post('/guest', guestSyncLimiter, async (req, res, next) => {
  try {
    const { guestId, guardians, name } = req.body;
    if (guestId !== undefined && !isValidGuestId(guestId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid guest ID. Please update the app.',
      });
    }
    const idToUse = guestId || `GUEST_${randomUUID().replace(/-/g, '').toUpperCase()}`;

    // Guests are not verified: anything past the guardian limit is dropped
    const guestGuardians = Array.isArray(guardians) ? guardians.slice(0, MAX_GUARDIANS) : guardians;
    const guestUser = await UserService.createOrGetGuestUser(idToUse, guestGuardians, typeof name === 'string' ? name : null);
    // Last time this guest's app checked in, for deleting guests not used for RETENTION_GUEST_DAYS.
    // At most once a day; a missing column (db/phase-d.sql not run) is ignored.
    if (guestUser?.id) {
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      supabase.from('users').update({ last_seen_at: new Date().toISOString() })
        .eq('id', guestUser.id).or(`last_seen_at.is.null,last_seen_at.lt.${dayAgo}`)
        .then(() => {}, () => {});
    }

    // Guardians' names and numbers are never sent back (R14)
    res.status(200).json({
      success: true,
      message: 'Guest user tracked in database',
      data: {
        guestId: idToUse,
        isGuest: true,
        guardianCount: guestUser?.guardians?.length ?? 0,
        // Numbers dropped because they declined or stopped being this guest's guardian
        blockedCount: guestUser?.blockedGuardians?.length ?? 0,
        // Numbers dropped because this guest already invited them 5 times
        limitedCount: guestUser?.limitedGuardians?.length ?? 0,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/user/guest/delete - A guest deletes their own data (Phase D): guardians, SOS history,
// evidence. The guest ID is the proof: it is random, lives only on that phone, and is never shown.
// Alerts on legal hold are kept without the guest. Written to deletion_log like an account deletion.
router.post('/guest/delete', guestSyncLimiter, async (req, res, next) => {
  try {
    const { guestId } = req.body || {};
    if (!isValidGuestId(guestId)) {
      return res.status(400).json({ success: false, message: 'Invalid guest ID. Please update the app.' });
    }
    // Deleting the data also withdraws the consent (the guest is leaving DEVI): recorded once the
    // data is gone. The guest's consent rows are kept, like every consent_log row.
    const withdrawConsent = () => consentLog.withdrawOnDeletion(consentSubject({ guestId }));

    const guest = await UserService.findUserByPhone(guestId);
    // Nothing saved for this guest (never synced, or already deleted): nothing to delete
    if (!guest) {
      await withdrawConsent();
      return res.status(200).json({ success: true, message: 'Your guest data has been deleted.' });
    }
    if (!guest.isGuest) {
      return res.status(403).json({ success: false, message: 'This is a registered account. Use Delete account.' });
    }
    const out = await accountDeletion.deleteAccount(guest.id, { requestedBy: 'user' });
    if (out.ok || out.reason === 'NOT_FOUND') await withdrawConsent();
    if (out.ok) return res.status(200).json({ success: true, message: 'Your guest data has been deleted.' });
    const [status, message] = {
      NOT_FOUND: [200, 'Your guest data has been deleted.'],
      SOS_IN_PROGRESS: [409, 'An SOS alert is still being sent to your guardians. Mark yourself safe, then try again in 15 minutes.'],
      EVIDENCE: [503, 'Could not delete your data right now. Please try again later.'],
    }[out.reason];
    res.status(status).json({ success: status === 200, reason: out.reason, message });
  } catch (err) {
    next(err);
  }
});

// POST /api/user/guardian-status - Where each guardian in the app's list stands (Phase B Part 4):
// accepted, waiting, not_asked, declined, stopped or not_saved. A signed-in user by the token, a
// guest by its guest ID. Only statuses come back, for the numbers sent (R14).
router.post('/guardian-status', guardianStatusLimiter, optionalToken, async (req, res, next) => {
  try {
    const { guestId, phones } = req.body || {};
    if (!Array.isArray(phones)) {
      return res.status(400).json({ success: false, message: 'phones must be a list' });
    }
    let owner = null;
    if (req.user?.phone && !req.user.isGuest) {
      owner = await UserService.findUserByPhone(req.user.phone);
    } else if (isValidGuestId(guestId)) {
      const guest = await UserService.findUserByPhone(guestId);
      owner = guest?.isGuest ? guest : null;
    } else {
      return res.status(401).json({ success: false, message: 'Sign in again, or update the app.' });
    }
    const statuses = owner
      ? await guardianStatus.statuses(owner.id, phones)
      : phones.slice(0, 10).map((p) => ({ phone: String(p ?? ''), status: 'not_saved' }));
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ success: true, data: { statuses } });
  } catch (err) {
    next(err);
  }
});

export default router;
