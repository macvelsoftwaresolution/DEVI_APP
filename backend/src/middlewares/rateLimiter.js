import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { normalizePhone } from '../utils/phone.js';

// Standard error response helper
const rateLimitHandler = (message) => (req, res) => {
  res.status(429).json({
    success: false,
    message,
    retryAfter: res.getHeader('Retry-After') || 'a few moments',
  });
};

/**
 * Global rate limiter: Applies to all /api routes
 * 5000 requests per 15 minutes per IP (supports high-frequency dashboard/radar tracking)
 */
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many requests from this IP. Please try again after a few moments.'),
});

// Routes under /auth that need a valid user token: counted per user (userTokenLimiter), not per IP
const TOKEN_ROUTES = new Set(['/refresh', '/logout-all', '/verify']);

/**
 * Auth IP limiter: the outer guard for /auth, against one machine hammering many numbers.
 *
 * Generous on purpose (CGNAT): mobile networks put hundreds of phones behind one IPv4 address, and
 * office, college and hostel Wi-Fi do the same. With 15 per IP, 15 people on one Airtel tower
 * opening the app in the same 15 minutes locked everyone else on that tower out of sign in.
 * The real limits are per phone number (otpLimiter) and per user (userTokenLimiter).
 * Token routes are not counted here at all: a valid token is needed, so they cannot be guessed.
 * Max 300 requests per 15 minutes per IP
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => TOKEN_ROUTES.has(req.path),
  handler: rateLimitHandler('Too many requests from this network. Please wait a few minutes.'),
});

/**
 * Per-user limiter for the token routes (/auth/refresh, /auth/logout-all, /auth/verify).
 * Goes after verifyToken. The app refreshes once per launch, so 30 per 15 minutes is plenty.
 */
export const userTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${ipKeyGenerator(req.ip)}`),
  handler: rateLimitHandler('Too many requests. Please wait a few minutes.'),
});

// The phone number in the body, or null. The limit counts per number, so it holds behind CGNAT.
export const phoneLimitKey = (req) => {
  const phone = req.body?.phone;
  const clean = typeof phone === 'string' ? normalizePhone(phone) : null;
  return clean ? `phone:${clean}` : `ip:${ipKeyGenerator(req.ip)}`;
};

/**
 * Admin login rate limiter: Prevents password guessing on the dashboard
 * Max 10 attempts per 15 minutes per IP
 */
export const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many admin login attempts. Please wait 15 minutes before trying again.'),
});

/**
 * OTP rate limiter for /auth/otp/send, /auth/login and /auth/account/delete, counted per phone
 * number (not per IP, see authLimiter: CGNAT). otp.service.js adds its own limits on top: one code
 * a minute and 5 an hour per number, 5 wrong tries per code. A body without a valid number counts
 * per IP (it is refused with 400 anyway).
 * Max 15 send or verify calls per 15 minutes per number
 */
export const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: phoneLimitKey,
  handler: rateLimitHandler('Too many attempts for this number. Please wait a few minutes.'),
});

/**
 * Guest sync rate limiter: /user/guest needs no login, so it must not be usable to create
 * guest records or rewrite guest guardians in bulk.
 * The app calls it at start-up and when a guest edits guardians: 30 per 15 minutes per IP is plenty.
 */
export const guestSyncLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many guest requests. Please wait a few minutes.'),
});

/**
 * Guardian status limiter (/user/guardian-status): the app asks on start and when Settings opens.
 * Its own limit, so it never uses up the guest sync's. 60 per 15 minutes per IP (shared mobile IPs).
 */
export const guardianStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many requests. Please wait a few minutes.'),
});

/**
 * Consent log limiter: /consent needs no login for guests. The app sends one record per accepted
 * version (and retries a failed one), so 30 per 15 minutes per IP is plenty.
 */
export const consentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many requests. Please wait a few minutes.'),
});

/**
 * Guardian page limiter (/api/guardian): no login, the link token is the key. Tokens are 144 random
 * bits, so this only stops someone hammering the page. 60 per 15 minutes per IP.
 */
export const guardianPageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many requests. Please wait a few minutes.'),
});

/**
 * Evidence upload rate limiter (R15): each SOS uploads one video, retried at most 3 times
 * 10 per 10 minutes per IP is plenty for real use and caps memory use per client
 */
export const evidenceUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler('Too many evidence uploads. Please wait a few minutes.'),
});

/**
 * SOS trigger limiter: never refuses an SOS. Mobile networks put many people behind one IP, so an
 * emergency affecting a whole area could look like spam from one address.
 * Over 30 trigger calls a minute from one IP the alert is still saved and reaches the dashboard, and
 * guardians saved on a logged-in account are still sent to. Only unverified numbers wait, because
 * those are what a script would use to spend the balance. The route reports the reason to the app.
 * globalLimiter stays in front of this as the hard stop.
 */
export const sosTriggerLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next) => {
    req.sosOverIpLimit = true;
    next();
  },
});
