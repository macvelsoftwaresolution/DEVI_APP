import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlertDelivery } from '../src/services/alertDelivery.service.js';
import { encryptField as enc, blindIndex } from '../src/utils/encryption.js';

// Phase E: the user's history shows who each SOS reached, without sending numbers back.

const USER = '11111111-1111-4111-8111-111111111111';
const A1 = '33333333-3333-4333-8333-333333333333';
const A2 = '44444444-4444-4444-8444-444444444444';
const RAVI = '+919876543212';
const MEENA = '+919876543213';
const SELVA = '+919876543214';

const fakeDb = (tables) => ({
  from: (table) => {
    const rows = tables[table] || [];
    return {
      select: () => ({
        in: async (c, vs) => ({ data: rows.filter((r) => vs.includes(r[c])), error: null }),
        eq: async (c, v) => ({ data: rows.filter((r) => r[c] === v), error: null }),
      }),
    };
  },
});

const planOf = (id, recipients) => enc(JSON.stringify({ victimName: 'Priya', recipients }), 'sos_history.notify_plan', id);

test('one line per guardian: delivered, failed with reason, held back, pressed 1; never a full number', async () => {
  const db = fakeDb({
    sos_history: [{
      id: A1,
      user_id: USER,
      notify_plan: planOf(A1, [
        { phone: RAVI, blocked: null },
        { phone: MEENA, blocked: null },
        { phone: SELVA, blocked: 'OPTED_OUT' },
      ]),
    }],
    sos_whatsapp_sends: [
      { alert_id: A1, message_id: 'm1', phone_hash: blindIndex(RAVI), attempt: 0 },
      { alert_id: A1, message_id: 'm2', phone_hash: blindIndex(MEENA), attempt: 0 },
    ],
    whatsapp_statuses: [
      { message_id: 'm1', status: 'delivered', error_code: null },
      { message_id: 'm2', status: 'failed', error_code: 131026 },
    ],
    sos_guardian_acks: [{ alert_id: A1, phone_hash: blindIndex(RAVI) }],
  });
  const out = await createAlertDelivery({ db }).forAlerts([A1]);
  assert.deepEqual(out.get(A1), [
    { phoneEnd: '3212', whatsapp: 'delivered', reason: null, confirmed: true },
    { phoneEnd: '3213', whatsapp: 'failed', reason: 'Number not on WhatsApp', confirmed: false },
    { phoneEnd: '3214', whatsapp: 'not_sent', reason: 'OPTED_OUT', confirmed: false },
  ]);
  assert.equal(JSON.stringify([...out.values()]).includes('98765'), false);
});

test('send plan cleared: falls back to the guardians still saved', async () => {
  const db = fakeDb({
    sos_history: [{ id: A2, user_id: USER, notify_plan: null }],
    guardians: [
      { user_id: USER, mobile_number: enc(RAVI, 'guardians.mobile_number', USER) },
      { user_id: USER, mobile_number: enc(MEENA, 'guardians.mobile_number', USER) }, // added after this SOS
    ],
    sos_whatsapp_sends: [{ alert_id: A2, message_id: 'm3', phone_hash: blindIndex(RAVI), attempt: 0 }],
    whatsapp_statuses: [], // statuses already deleted (30 days)
    sos_guardian_acks: [],
  });
  const out = await createAlertDelivery({ db }).forAlerts([A2]);
  assert.deepEqual(out.get(A2), [{ phoneEnd: '3212', whatsapp: 'accepted', reason: null, confirmed: false }]);
});

test('a read failure never breaks the history', async () => {
  const db = { from: () => ({ select: () => ({ in: async () => ({ data: null, error: { message: 'down' } }) }) }) };
  const out = await createAlertDelivery({ db }).forAlerts([A1]);
  assert.equal(out.size, 0);
});
