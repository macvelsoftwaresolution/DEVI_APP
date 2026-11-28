import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { planGuardianSync, cleanGuardianList, createGuardianSync, guardianSync } from '../src/services/guardianSync.service.js';
import { encryptField as enc, blindIndex } from '../src/utils/encryption.js';
import userRoutes from '../src/routes/user.routes.js';
import { UserService } from '../src/services/user.service.js';
import { sessions } from '../src/services/sessions.service.js';
import { signUserToken } from '../src/middlewares/auth.middleware.js';

// Phase B: saving the guardian list must not wipe what each guardian said (accepted / pending).

const AMMA = '+919876543210';
const APPA = '+919876543211';
const RAVI = '+919876543212';
const USER = '11111111-1111-4111-8111-111111111111';

test('plan: a saved number keeps its row, a new one is added, a dropped one is removed', () => {
  const saved = [
    { id: 'g1', phone: AMMA, name: 'Amma' },
    { id: 'g2', phone: APPA, name: 'Appa' },
  ];
  const plan = planGuardianSync(saved, [{ phone: AMMA, name: 'Amma' }, { phone: RAVI, name: 'Ravi' }]);
  assert.deepEqual(plan.keep, [{ id: 'g1', phone: AMMA, name: 'Amma', rename: false }]);
  assert.deepEqual(plan.add, [{ phone: RAVI, name: 'Ravi' }]);
  assert.deepEqual(plan.remove, ['g2']);
});

test('plan: a new name keeps the row; the same number saved twice by an older app is cleaned up', () => {
  const saved = [
    { id: 'g1', phone: AMMA, name: 'Amma' },
    { id: 'g9', phone: AMMA, name: 'Amma again' },
  ];
  const plan = planGuardianSync(saved, [{ phone: AMMA, name: 'Mom' }]);
  assert.deepEqual(plan.keep, [{ id: 'g1', phone: AMMA, name: 'Mom', rename: true }]);
  assert.deepEqual(plan.add, []);
  assert.deepEqual(plan.remove, ['g9']);
});

test('clean list: valid numbers only, each once, never the user, emergency numbers refused', () => {
  const list = [
    { name: ' Amma ', phone: '9876543210' },
    { name: 'Amma dup', phone: '+91 98765 43210' },
    { name: 'Me', phone: '9876543299' },
    { name: 'Police', phone: '112' },
    { name: 'Helpline', phone: '181' },
    { name: 'Ambulance', phone: '108' },
    { name: '', phone: APPA },
    null,
  ];
  assert.deepEqual(cleanGuardianList(list, '+919876543299'), [
    { phone: AMMA, name: 'Amma' },
    { phone: APPA, name: 'Guardian' },
  ]);
});

// In-memory stand-in for the two Supabase tables, recording the order of writes
const fakeDb = ({ guardians = [], blocklist = [], invites = [], noConsentColumns = false } = {}) => {
  const log = [];
  let nextId = 100;
  const tables = { guardians, guardian_blocklist: blocklist, guardian_invites: invites };
  const NEW_COLUMNS = ['phone_hash', 'status'];
  const db = {
    log,
    tables,
    from(table) {
      const rows = tables[table];
      return {
        select: () => ({
          eq: async (col, val) => ({ data: rows.filter((r) => r[col] === val).map((r) => ({ ...r })), error: null }),
        }),
        insert: async (list) => {
          if (noConsentColumns && list.some((r) => NEW_COLUMNS.some((c) => c in r))) {
            return { error: { code: 'PGRST204', message: "Could not find the 'phone_hash' column" } };
          }
          log.push(['insert', list.length]);
          for (const r of list) rows.push({ id: `g${nextId++}`, status: noConsentColumns ? undefined : 'pending', ...r });
          return { error: null };
        },
        update: (patch) => ({
          eq: async (col, val) => {
            log.push(['update', val]);
            rows.filter((r) => r[col] === val).forEach((r) => Object.assign(r, patch));
            return { error: null };
          },
        }),
        delete: () => {
          const filters = [];
          const q = {
            eq: (col, val) => (filters.push((r) => r[col] === val), q),
            in: (col, vals) => (filters.push((r) => vals.includes(r[col])), q),
            then: (resolve) => {
              log.push([table === 'guardians' ? 'delete' : `delete ${table}`, rows.filter((r) => filters.every((f) => f(r))).length]);
              for (let i = rows.length - 1; i >= 0; i -= 1) if (filters.every((f) => f(rows[i]))) rows.splice(i, 1);
              return resolve({ error: null });
            },
          };
          return q;
        },
      };
    },
  };
  return db;
};

const savedRow = (id, phone, name, extra = {}) => ({
  id,
  user_id: USER,
  name: enc(name, 'guardians.name', USER),
  mobile_number: enc(phone, 'guardians.mobile_number', USER),
  phone_hash: blindIndex(phone),
  status: 'pending',
  ...extra,
});

test('saving the same list again keeps an accepted guardian accepted (the old code deleted it)', async () => {
  const db = fakeDb({ guardians: [savedRow('g1', AMMA, 'Amma', { status: 'active', consent_at: '2026-11-27T10:00:00Z' })] });
  const sync = createGuardianSync({ db });
  const out = await sync.sync(USER, [{ name: 'Amma', phone: '9876543210' }]);
  assert.deepEqual(out, { added: [], removed: 0, blocked: [], limited: [] });
  assert.equal(db.tables.guardians.length, 1);
  assert.equal(db.tables.guardians[0].id, 'g1');
  assert.equal(db.tables.guardians[0].status, 'active');
  assert.equal(db.tables.guardians[0].consent_at, '2026-11-27T10:00:00Z');
  assert.deepEqual(db.log, [], 'nothing written');
});

test('a new guardian is added as pending with its phone hash, before the removed one is deleted', async () => {
  const db = fakeDb({ guardians: [savedRow('g1', AMMA, 'Amma', { status: 'active' }), savedRow('g2', APPA, 'Appa')] });
  const out = await createGuardianSync({ db }).sync(USER, [{ name: 'Amma', phone: AMMA }, { name: 'Ravi', phone: RAVI }]);
  assert.deepEqual(out.added, [RAVI]);
  assert.equal(out.removed, 1);
  const ravi = db.tables.guardians.find((g) => g.phone_hash === blindIndex(RAVI));
  assert.equal(ravi.status, 'pending');
  assert.equal(JSON.stringify(ravi).includes('9876543212'), false, 'number stored encrypted only');
  assert.equal(db.tables.guardians.find((g) => g.id === 'g1').status, 'active');
  assert.deepEqual(db.log.map((l) => l[0]), ['insert', 'delete'], 'insert first: never zero guardians');
});

test('a number that chose stop is never added again by this user; other numbers still are', async () => {
  const db = fakeDb({ blocklist: [{ user_id: USER, phone_hash: blindIndex(RAVI), reason: 'opted_out' }] });
  const sync = createGuardianSync({ db });
  const out = await sync.sync(USER, [{ name: 'Ravi', phone: RAVI }, { name: 'Amma', phone: AMMA }]);
  assert.deepEqual(out.blocked, [RAVI]);
  assert.deepEqual(out.added, [AMMA]);
  assert.equal(db.tables.guardians.length, 1);
  assert.deepEqual(await sync.blockedPhones(USER, [{ phone: '9876543212' }, { phone: AMMA }]), [RAVI]);
  // Another user may still ask Ravi
  assert.deepEqual(await sync.blockedPhones('another-user', [{ phone: RAVI }]), []);
});

test('after 5 invitations a number cannot be added again; a guardian already saved is kept', async () => {
  const invites = [
    { user_id: USER, phone_hash: blindIndex(RAVI), invite_count: 5 },
    { user_id: USER, phone_hash: blindIndex(APPA), invite_count: 4 },
    { user_id: USER, phone_hash: blindIndex(AMMA), invite_count: 5 },
  ];
  const db = fakeDb({ guardians: [savedRow('g1', AMMA, 'Amma')], invites });
  const sync = createGuardianSync({ db });
  const out = await sync.sync(USER, [{ name: 'Amma', phone: AMMA }, { name: 'Ravi', phone: RAVI }, { name: 'Appa', phone: APPA }]);
  assert.deepEqual(out.limited, [RAVI], '5th invite was the last');
  assert.deepEqual(out.added, [APPA], '4 so far: one more is allowed');
  assert.ok(db.tables.guardians.some((g) => g.id === 'g1'), 'Amma stays although her count is 5');
  assert.deepEqual(await sync.limitedPhones(USER, [{ phone: RAVI }, { phone: AMMA }], [AMMA]), [RAVI]);
  // Declining does not block: under 5 the user may simply add the number again
  assert.deepEqual(await sync.blockedPhones(USER, [{ phone: APPA }]), []);
});

test('an older guardian without a phone hash gets one on the next save', async () => {
  const db = fakeDb({ guardians: [savedRow('g1', AMMA, 'Amma', { phone_hash: null })] });
  await createGuardianSync({ db }).sync(USER, [{ name: 'Amma', phone: AMMA }]);
  assert.equal(db.tables.guardians[0].phone_hash, blindIndex(AMMA));
});

test('before db/guardian-consent.sql is run, guardians are still saved the old way', async () => {
  const old = savedRow('g1', AMMA, 'Amma');
  delete old.phone_hash;
  delete old.status;
  const db = fakeDb({ guardians: [old], noConsentColumns: true });
  db.from = ((from) => (table) => {
    if (table === 'guardian_blocklist') return { select: () => ({ eq: async () => ({ data: null, error: { code: '42P01', message: 'missing' } }) }) };
    return from(table);
  })(db.from.bind(db));
  const out = await createGuardianSync({ db }).sync(USER, [{ name: 'Amma', phone: AMMA }, { name: 'Ravi', phone: RAVI }]);
  assert.deepEqual(out.added, [RAVI]);
  assert.equal(db.tables.guardians.length, 2);
  assert.equal('phone_hash' in db.tables.guardians[0], false, 'no update to a column that does not exist');
});

test('PUT /profile refuses a guardian who declined, by name, before saving anything', async () => {
  const realVersion = sessions.userTokenVersion;
  const realFind = UserService.findUserByPhone;
  const realUpdate = UserService.updateUserProfile;
  const realBlocked = guardianSync.blockedPhones;
  const saved = [];
  sessions.userTokenVersion = async () => 0;
  UserService.findUserByPhone = async () => ({ id: USER, isGuest: false, guardians: [] });
  UserService.updateUserProfile = async (phone, fields) => { saved.push(fields); return { id: USER, phone }; };
  guardianSync.blockedPhones = async (userId, list) => list.map((g) => g.phone).filter((p) => p === RAVI);

  const app = express();
  app.use(express.json());
  app.use('/api/user', userRoutes);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const token = signUserToken({ id: USER, name: 'Priya' }, '+919876543299', 0);
    const put = (guardians) => fetch(`http://127.0.0.1:${server.address().port}/api/user/profile`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ phone: '+919876543299', guardians }),
    });

    const refused = await put([{ name: 'Amma', phone: AMMA }, { name: 'Ravi', phone: RAVI }]);
    assert.equal(refused.status, 400);
    const body = await refused.json();
    assert.equal(body.code, 'GUARDIAN_DECLINED');
    assert.match(body.message, /^Ravi chose not to be your guardian/);
    assert.equal(saved.length, 0);

    assert.equal((await put([{ name: 'Amma', phone: AMMA }])).status, 200);
    assert.equal(saved.length, 1);
  } finally {
    server.close();
    sessions.userTokenVersion = realVersion;
    UserService.findUserByPhone = realFind;
    UserService.updateUserProfile = realUpdate;
    guardianSync.blockedPhones = realBlocked;
  }
});

test('a number that declined may be added again: it is added as pending and its no-SOS mark is cleared', async () => {
  const db = fakeDb({
    blocklist: [
      { user_id: USER, phone_hash: blindIndex(RAVI), reason: 'declined' },
      { user_id: USER, phone_hash: blindIndex(APPA), reason: 'opted_out' },
      { user_id: 'someone-else', phone_hash: blindIndex(RAVI), reason: 'declined' },
    ],
  });
  const sync = createGuardianSync({ db });
  assert.deepEqual(await sync.blockedPhones(USER, [{ phone: RAVI }, { phone: APPA }]), [APPA], 'only stop blocks a re-add');
  const out = await sync.sync(USER, [{ name: 'Ravi', phone: RAVI }, { name: 'Appa', phone: APPA }]);
  assert.deepEqual(out.added, [RAVI]);
  assert.deepEqual(out.blocked, [APPA]);
  assert.equal(db.tables.guardians[0].status, 'pending');
  assert.deepEqual(
    db.tables.guardian_blocklist.map((b) => [b.user_id, b.reason]),
    [[USER, 'opted_out'], ['someone-else', 'declined']],
    "this user's declined mark for Ravi is gone; stop and other users are untouched",
  );
});
