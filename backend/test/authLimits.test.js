import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { authLimiter, otpLimiter, userTokenLimiter, phoneLimitKey } from '../src/middlewares/rateLimiter.js';

// CGNAT: many phones share one IPv4 address. Sign in limits count per number and per user, so one
// busy mobile tower or college Wi-Fi does not lock everyone else out. Every request here comes
// from 127.0.0.1, the same IP, like many users behind one carrier address.

let server;
let base;

before(async () => {
  const router = express.Router();
  const ok = (req, res) => res.json({ ok: true });
  router.post('/otp/send', otpLimiter, ok);
  router.post('/login', otpLimiter, ok);
  // Stands in for verifyToken: the test sends the user ID it wants
  const fakeToken = (req, res, next) => {
    req.user = { id: req.get('x-user') };
    next();
  };
  router.post('/refresh', fakeToken, userTokenLimiter, ok);

  const app = express();
  app.use(express.json());
  app.use('/auth', authLimiter, router);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/auth`;
});

after(() => server.close());

const post = (path, body, headers = {}) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const number = (n) => `98765${String(n).padStart(5, '0')}`;

test('many people on one IP can each ask for a code (was 15 per IP for everyone)', async () => {
  for (let i = 0; i < 40; i += 1) {
    const res = await post('/otp/send', { phone: number(i), purpose: 'login' });
    assert.equal(res.status, 200, `person ${i + 1} on the same IP`);
  }
});

test('one number is limited to 15 tries in 15 minutes; another number on the same IP is not', async () => {
  const phone = number(500);
  for (let i = 0; i < 15; i += 1) {
    assert.equal((await post(i % 2 ? '/login' : '/otp/send', { phone, otp: '000000' })).status, 200);
  }
  const blocked = await post('/login', { phone, otp: '000000' });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).message, /this number/);

  // The same number written another way is still the same number
  assert.equal((await post('/otp/send', { phone: `+91 ${phone}` })).status, 429);
  assert.equal((await post('/otp/send', { phone: number(501) })).status, 200);
});

test('the limit key is the number, never the raw text; no number falls back to the IP', () => {
  assert.equal(phoneLimitKey({ body: { phone: '9876543210' }, ip: '1.2.3.4' }), 'phone:+919876543210');
  assert.equal(phoneLimitKey({ body: { phone: '+91 98765 43210' }, ip: '1.2.3.4' }), 'phone:+919876543210');
  assert.equal(phoneLimitKey({ body: {}, ip: '1.2.3.4' }), 'ip:1.2.3.4');
  assert.equal(phoneLimitKey({ body: { phone: 12345 }, ip: '1.2.3.4' }), 'ip:1.2.3.4');
});

test('token refresh counts per user, not per IP: 25 users opening the app at once all get in', async () => {
  for (let u = 0; u < 25; u += 1) {
    assert.equal((await post('/refresh', {}, { 'x-user': `user-${u}` })).status, 200, `user ${u + 1}`);
  }
  for (let i = 0; i < 29; i += 1) await post('/refresh', {}, { 'x-user': 'user-busy' });
  assert.equal((await post('/refresh', {}, { 'x-user': 'user-busy' })).status, 200, '30th');
  assert.equal((await post('/refresh', {}, { 'x-user': 'user-busy' })).status, 429, '31st for one user');
  assert.equal((await post('/refresh', {}, { 'x-user': 'user-other' })).status, 200);
});

test('one IP flooding many numbers still stops at 300; refresh is not counted there', async () => {
  // Earlier tests in this file already used some of the 300 from this IP
  let status = 200;
  let sent = 0;
  while (status === 200 && sent < 400) {
    status = (await post('/otp/send', { phone: number(1000 + sent) })).status;
    sent += 1;
  }
  assert.equal(status, 429, 'the IP guard still catches a script');
  assert.ok(sent <= 300);
  assert.equal((await post('/refresh', {}, { 'x-user': 'user-after-flood' })).status, 200, 'signed-in users on that IP still refresh');
});
