import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createGuardianStatus, guardianStatus } from '../src/services/guardianStatus.service.js';
import userRoutes from '../src/routes/user.routes.js';
import { UserService } from '../src/services/user.service.js';
import { encryptField as enc, blindIndex } from '../src/utils/encryption.js';

// Phase B Part 4: the app asks where each guardian in its list stands.

const USER = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = `GUEST_${'A'.repeat(32)}`;
const nums = ['+919876543210', '+919876543211', '+919876543212', '+919876543213', '+919876543214', '+919876543215'];
const [AMMA, APPA, RAVI, MEENA, SELVA, NEW] = nums;

const fakeDb = (tables) => ({
  from: (table) => ({
    select: () => ({ eq: async (c, v) => ({ data: (tables[table] || []).filter((r) => r[c] === v), error: null }) }),
  }),
});

const row = (phone, extra = {}) => ({
  id: phone,
  user_id: USER,
  mobile_number: enc(phone, 'guardians.mobile_number', USER),
  status: 'pending',
  invited_at: null,
  ...extra,
});

test('one status per number sent, in order, and nothing else', async () => {
  const db = fakeDb({
    guardians: [
      row(AMMA, { status: 'active', invited_at: '2026-11-28T05:00:00Z' }),
      row(APPA, { invited_at: '2026-11-28T05:00:00Z', invite_expires_at: '2026-12-05T05:00:00Z' }),
      row(RAVI),
    ],
    guardian_blocklist: [
      { user_id: USER, phone_hash: blindIndex(MEENA), reason: 'declined' },
      { user_id: USER, phone_hash: blindIndex(SELVA), reason: 'opted_out' },
    ],
  });
  const out = await createGuardianStatus({ db }).statuses(USER, ['9876543210', APPA, RAVI, MEENA, SELVA, NEW, 'junk']);
  assert.deepEqual(out, [
    { phone: '9876543210', status: 'accepted' },
    { phone: APPA, status: 'waiting', expiresAt: '2026-12-05T05:00:00Z' },
    { phone: RAVI, status: 'not_asked' },
    { phone: MEENA, status: 'declined' },
    { phone: SELVA, status: 'stopped' },
    { phone: NEW, status: 'not_saved' },
    { phone: 'junk', status: 'not_saved' },
  ]);
});

test('a number re-added after declining shows as saved, not declined', async () => {
  const db = fakeDb({ guardians: [row(MEENA, { invited_at: '2026-11-28T05:00:00Z' })], guardian_blocklist: [] });
  assert.equal((await createGuardianStatus({ db }).statuses(USER, [MEENA]))[0].status, 'waiting');
});

test('route: a guest by its ID, nobody without a token or guest ID, only statuses come back', async () => {
  const realFind = UserService.findUserByPhone;
  const realStatuses = guardianStatus.statuses;
  UserService.findUserByPhone = async (p) => (p === GUEST_ID ? { id: USER, isGuest: true, guardians: [{ name: 'Ravi', phone: RAVI }] } : null);
  guardianStatus.statuses = async (userId, phones) => phones.map((phone) => ({ phone, status: userId === USER ? 'accepted' : 'x' }));
  const app = express();
  app.use(express.json());
  app.use('/user', userRoutes);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const post = (body) => fetch(`http://127.0.0.1:${server.address().port}/user/guardian-status`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    const ok = await post({ guestId: GUEST_ID, phones: [RAVI] });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.deepEqual(body.data, { statuses: [{ phone: RAVI, status: 'accepted' }] });
    assert.equal(JSON.stringify(body).includes('Ravi'), false, 'no guardian names');

    assert.equal((await post({ phones: [RAVI] })).status, 401);
    assert.equal((await post({ guestId: GUEST_ID, phones: 'x' })).status, 400);
    const unknown = await (await post({ guestId: `GUEST_${'B'.repeat(32)}`, phones: [RAVI] })).json();
    assert.deepEqual(unknown.data.statuses, [{ phone: RAVI, status: 'not_saved' }]);
  } finally {
    server.close();
    UserService.findUserByPhone = realFind;
    guardianStatus.statuses = realStatuses;
  }
});
