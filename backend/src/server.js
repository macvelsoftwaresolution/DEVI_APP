import http from 'http';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import helmet from 'helmet';
import './config/env.js';
import { isAllowedOrigin, IS_PRODUCTION, WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, LISTEN_HOST } from './config/security.js';
import { safeEqual, verifyMetaSignature } from './middlewares/auth.middleware.js';
import { maskUrl } from './utils/logMask.js';
import apiRoutes from './routes/index.js';
import { errorHandler, notFoundHandler } from './middlewares/error.js';
import { globalLimiter } from './middlewares/rateLimiter.js';
import { socketService } from './services/socket.service.js';
import { sosNotify } from './services/sosNotify.service.js';
import { sosDispatch } from './services/sosDispatch.service.js';
import { sosOffline } from './services/sosOffline.service.js';
import { health } from './services/health.service.js';
import { sessions } from './services/sessions.service.js';
import { retention } from './services/retention.service.js';
import { WhatsAppStatus, parseStatusEvents } from './services/whatsappStatus.service.js';
import { WhatsAppService } from './services/whatsapp.service.js';
import { guardianOptOut, parseStopReplies } from './services/guardianOptOut.service.js';
import { guardianReminders } from './services/guardianReminder.service.js';
import { createShutdown } from './utils/shutdown.js';

const app = express();
const PORT = process.env.PORT || 5005;

// Trust reverse proxy (NGINX / Cloudflare) for accurate client IPs and SSL detection
app.set('trust proxy', 1);

// Security Headers with Helmet
// CSP & Embedder disabled for embedded views to allow Leaflet CDN and OpenStreetMap tiles
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// CORS configuration
app.use(
  cors({
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-key', 'x-sos-token', 'x-alert-id'],
  })
);

// Request parsing
const WEBHOOK_PATHS = ['/webhook', '/api/webhook'];
app.use(
  // Every JSON and form body is a few KB (evidence files are multipart, read by multer), so
  // 100 KB leaves room and stops large fake bodies from wasting CPU
  express.json({
    limit: '100kb',
    // The webhook signature is over the exact bytes Meta sent, so keep them for that route
    verify: (req, res, buf) => {
      if (WEBHOOK_PATHS.includes(req.url.split('?')[0])) req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Logging: same columns as morgan 'dev', but tracking/control keys and phone numbers in URLs are masked
morgan.token('safe-url', (req) => maskUrl(req.originalUrl || req.url));
app.use(morgan(':method :safe-url :status :response-time ms - :res[content-length]'));

// Global API Rate Limiting
app.use('/api', globalLimiter);

// API Routes
app.use('/api', apiRoutes);

// WhatsApp Business Cloud API Webhook Handshake & Event Receiver
app.get(WEBHOOK_PATHS, (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && WHATSAPP_VERIFY_TOKEN && safeEqual(token, WHATSAPP_VERIFY_TOKEN)) {
    console.log('✅ [WHATSAPP WEBHOOK VERIFIED BY META]');
    return res.status(200).send(challenge);
  } else {
    console.warn(`❌ [WHATSAPP WEBHOOK FAILED] Verify token mismatch`);
    return res.sendStatus(403);
  }
});

app.post(WEBHOOK_PATHS, (req, res) => {
  // Only events signed by Meta with our App Secret (R9). Without a secret: refused in production,
  // accepted in development so local tests still work.
  if (WHATSAPP_APP_SECRET) {
    if (!verifyMetaSignature(req.rawBody, req.get('x-hub-signature-256'), WHATSAPP_APP_SECRET)) {
      console.warn(`❌ [WHATSAPP WEBHOOK] Bad or missing signature from IP: ${req.ip}`);
      return res.sendStatus(403);
    }
  } else if (IS_PRODUCTION) {
    return res.sendStatus(403);
  }

  // Events carry recipients' phone numbers: log only what kind of event arrived
  const change = req.body?.entry?.[0]?.changes?.[0];
  const events = parseStatusEvents(req.body);
  const statuses = events.map((e) => e.status).join(',') || '-';
  console.log(`📩 [WHATSAPP EVENT RECEIVED] field: ${change?.field || 'unknown'}, statuses: ${statuses}`);
  res.status(200).send('EVENT_RECEIVED');

  // L4: accepted is not delivered. Saved for a server that restarts, and acted on at once here.
  // After the reply, so Meta never waits for the database and never resends for a slow one.
  if (events.length) {
    WhatsAppStatus.save(events);
    for (const e of events) {
      sosNotify.messageStatus(e).catch((err) => console.error(`🚨 [WHATSAPP STATUS] Could not act on ${e.status}:`, err));
    }
  }

  // A guardian replied STOP (Phase B Part 3): stopped for every user who has them saved
  for (const stop of parseStopReplies(req.body)) handleStopReply(stop);
});

const STOP_CONFIRMATION = 'You will not get DEVI emergency alerts or requests from the people who added you. Thank you.';
const handleStopReply = async ({ from }) => {
  try {
    const stopped = await guardianOptOut.stopEverywhere(from, 'WhatsApp STOP');
    console.log(`👋 [WHATSAPP STOP] Guardian opted out for ${stopped} user(s)`);
    // Confirmed only when something was stopped: a STOP from anyone else gets no message
    if (stopped > 0) await WhatsAppService.sendText(from, STOP_CONFIRMATION);
  } catch (err) {
    console.error('🚨 [WHATSAPP STOP] Could not act on a STOP reply:', err.message);
  }
};

// Favicon handler
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🛡️</text></svg>`);
});

// Redirect frontend portal routes to Web Domain (devi.macvelsoftware.com)
const WEB_PORTAL_URL = process.env.WEB_BASE_URL || process.env.PUBLIC_BASE_URL || 'https://devi.macvelsoftware.com';
app.get(['/dashboard'], (req, res) => {
  return res.redirect(302, `${WEB_PORTAL_URL}${req.originalUrl}`);
});

// Root route
app.get('/', (req, res) => {
  res.json({
    name: 'DEVI Women Safety Backend API',
    status: 'online',
    version: '1.0.0',
    security: {
      rateLimiting: 'active',
      helmetHeaders: 'active',
      jwtAuth: 'active',
    },
    documentation: '/api/health',
  });
});

// Error handling
app.use(notFoundHandler);
app.use(errorHandler);

// Create HTTP and WebSocket Server
const server = http.createServer(app);
socketService.init(server);

// Start server
server.listen(PORT, LISTEN_HOST, () => {
  console.log(`🚀 DEVI Backend server running on ${LISTEN_HOST}:${PORT}`);
  console.log(`⚡ WebSocket Server listening on ws://localhost:${PORT}/ws`);
  console.log(`🛡️ Security enabled: Helmet, Rate Limiter, and JWT Auth active`);
  console.log(`📡 Health check available at: http://localhost:${PORT}/api/health`);
  sosNotify.startWorker();
  sosDispatch.start();
  sessions.startAdminRefresh();
  retention.start();
  guardianReminders.start();
  sosOffline.start();
  health.start();
  if (!process.env.ONCALL_PHONE) {
    console.error('🚨 [PAGER] ONCALL_PHONE is not set: failed SOS deliveries and provider failures page nobody.');
  }
});

// pm2 restart sends SIGINT, most hosts SIGTERM. pm2's kill_timeout must be longer than the wait
// here (backend/ecosystem.config.cjs), or it stops the process mid-send.
// The resumer and the journal replay stop first, so they start no new sends while the running ones finish
const notify = { stop: async () => { await Promise.all([sosDispatch.stop(), sosOffline.stop(), health.stop(), retention.stop(), guardianReminders.stop()]); await sosNotify.stop(); } };
const shutdown = createShutdown({ server, socket: socketService, notify });
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Logged and kept running: one forgotten promise must not take SOS down for everyone
process.on('unhandledRejection', (reason) => console.error('🚨 [UNHANDLED REJECTION]', reason));

export default app;
