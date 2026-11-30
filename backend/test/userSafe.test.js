import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUserSafe, safeTemplate, safeComponents, formatSafeTime } from '../src/services/userSafe.service.js';
import { notFoundHandler } from '../src/middlewares/error.js';

// Phase C: "I am safe" to the guardians the SOS went to, and no path echoed in a 404.

const OWNER = '11111111-1111-4111-8111-111111111111';
const RAVI = '+919876543212';
const MEENA = '+919876543213';
const SELVA = '+919876543214';
const NOW = Date.parse('2026-11-28T06:56:00Z'); // 12:26 PM IST

const plan = {
  victimName: 'Priya',
  sendName: 'Priya',
  recipients: [
    { phone: RAVI, blocked: null },
    { phone: MEENA, blocked: null },
    { phone: SELVA, blocked: 'OPTED_OUT' }, // never got the SOS
  ],
};

const world = ({ stopped = [], result = { success: true } } = {}) => {
  const sent = [];
  const safe = createUserSafe({
    whatsapp: { sendTemplate: async (to, t) => (sent.push({ to, t }), result) },
    optOut: { optedOutPhones: async (_id, phones) => new Set(phones.filter((p) => stopped.includes(p))) },
    env: {},
    now: () => NOW,
  });
  return { safe, sent };
};

test('on by default with devi_user_safe; off with WHATSAPP_USER_SAFE_TEMPLATE=off', () => {
  assert.deepEqual(safeTemplate({}), { name: 'devi_user_safe', language: 'en_US' });
  assert.equal(safeTemplate({ WHATSAPP_USER_SAFE_TEMPLATE: 'off' }), null);
});

test('the template gets the name and the India time', () => {
  assert.equal(formatSafeTime(NOW), '12:26 PM, 28 Nov 2026');
  assert.deepEqual(safeComponents({ userName: 'Priya', at: NOW })[0].parameters.map((p) => [p.parameter_name, p.text]), [
    ['user_name', 'Priya'], ['time', '12:26 PM, 28 Nov 2026'],
  ]);
});

test('sent to every guardian the SOS went to, once per alert', async () => {
  const { safe, sent } = world();
  const out = await safe.notify('a1', { wasActive: true, ownerId: OWNER, plan });
  assert.equal(out.sent, 2);
  assert.deepEqual(sent.map((s) => s.to), [RAVI, MEENA]);
  assert.equal(sent[0].t.name, 'devi_user_safe');

  // The app sends "I'm safe" again: nothing more
  assert.deepEqual(await safe.notify('a1', { wasActive: true, ownerId: OWNER, plan }), { skipped: 'ALREADY_SENT' });
  assert.equal(sent.length, 2);
});

test('nothing when the alert was already closed, or had nobody to send to', async () => {
  const { safe, sent } = world();
  assert.deepEqual(await safe.notify('a2', { wasActive: false, ownerId: OWNER, plan }), { skipped: 'ALREADY_RESOLVED' });
  assert.deepEqual(await safe.notify('a3', { wasActive: true, ownerId: OWNER, plan: null }), { skipped: 'NO_RECIPIENTS' });
  assert.deepEqual(await safe.notify('a4', null), { skipped: 'ALREADY_RESOLVED' });
  assert.equal(sent.length, 0);
});

test('a guardian who said stop or declined since the SOS gets nothing', async () => {
  const { safe, sent } = world({ stopped: [MEENA] });
  const out = await safe.notify('a5', { wasActive: true, ownerId: OWNER, plan });
  assert.equal(out.sent, 1);
  assert.deepEqual(sent.map((s) => s.to), [RAVI]);
});

test('a failed send is counted, never thrown', async () => {
  const { safe } = world({ result: { success: false, reason: 'TIMEOUT' } });
  const out = await safe.notify('a6', { wasActive: true, ownerId: OWNER, plan });
  assert.deepEqual(out, { sent: 0, failed: 2, skipped: 0 });
});

test('404 does not echo the path', () => {
  let body;
  const res = { status: () => res, json: (b) => { body = b; return res; } };
  notFoundHandler({ method: 'GET', originalUrl: '/api/x?token=secret&phone=9876543212' }, res);
  assert.deepEqual(body, { success: false, message: 'Not found' });
});
