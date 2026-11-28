import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuardianOptOut, parseStopReplies, isStopReply } from '../src/services/guardianOptOut.service.js';
import { createGuardianReminders, REMIND_AFTER_MS } from '../src/services/guardianReminder.service.js';
import { createGuardianResponses } from '../src/services/guardianResponse.service.js';
import { hashInviteToken, INVITE_TTL_MS } from '../src/services/guardianInvite.service.js';
import { buildNotifyPlan } from '../src/services/sosDispatch.service.js';
import { createSosNotify } from '../src/services/sosNotify.service.js';
import { encryptField as enc, blindIndex } from '../src/utils/encryption.js';

// Phase B Part 3: WhatsApp STOP, the blocklist on SOS, reminder after 2 days, expiry after 7.

const PRIYA = '11111111-1111-4111-8111-111111111111';
const ANU = '22222222-2222-4222-8222-222222222222';
const ALERT = '33333333-3333-4333-8333-333333333333';
const RAVI = '+919876543212';
const MEENA = '+919876543213';
const NOW = Date.parse('2026-11-28T10:00:00Z');
const ENV = { WHATSAPP_GUARDIAN_INVITE_TEMPLATE: 'devi_guardian_invite' };
const iso = (ms) => new Date(ms).toISOString();

// In-memory Supabase stand-in with the filters these services use
const fakeDb = (tables, { failOn = null } = {}) => {
  const keyOf = { guardian_invites: ['user_id', 'phone_hash'], guardian_blocklist: ['user_id', 'phone_hash'] };
  const from = (table) => {
    const rows = (tables[table] ||= []);
    const filters = [];
    let op = 'select';
    let patch = null;
    let wantRows = false;
    let max = Infinity;
    const match = (r) => filters.every((f) => f(r));
    const run = () => {
      if (failOn === table) return { data: null, error: { code: 'XX000', message: 'boom' } };
      if (op === 'update') {
        const hit = rows.filter(match);
        hit.forEach((r) => Object.assign(r, patch));
        return { data: wantRows ? hit.map((r) => ({ id: r.id })) : null, error: null };
      }
      if (op === 'delete') {
        for (let i = rows.length - 1; i >= 0; i -= 1) if (match(rows[i])) rows.splice(i, 1);
        return { data: null, error: null };
      }
      return { data: rows.filter(match).slice(0, max).map((r) => ({ ...r })), error: null };
    };
    const q = {
      select: () => { if (op !== 'select') wantRows = true; return q; },
      eq: (c, v) => (filters.push((r) => r[c] === v), q),
      in: (c, vs) => (filters.push((r) => vs.includes(r[c])), q),
      is: (c, v) => (filters.push((r) => (r[c] ?? null) === v), q),
      lt: (c, v) => (filters.push((r) => r[c] != null && r[c] < v), q),
      lte: (c, v) => (filters.push((r) => r[c] != null && r[c] <= v), q),
      gt: (c, v) => (filters.push((r) => r[c] != null && r[c] > v), q),
      gte: (c, v) => (filters.push((r) => r[c] != null && r[c] >= v), q),
      limit: (n) => ((max = n), q),
      update: (p) => ((op = 'update'), (patch = p), q),
      delete: () => ((op = 'delete'), q),
      maybeSingle: async () => {
        const out = run();
        return { data: out.data?.[0] || null, error: out.error };
      },
      upsert: async (row) => {
        if (failOn === table) return { error: { code: 'XX000', message: 'boom' } };
        const keys = keyOf[table] || ['id'];
        const found = rows.find((r) => keys.every((k) => r[k] === row[k]));
        if (found) Object.assign(found, row); else rows.push({ ...row });
        return { error: null };
      },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  };
  return { tables, from };
};

const guardian = (id, userId, phone, extra = {}) => ({
  id,
  user_id: userId,
  name: enc('Ravi Kumar', 'guardians.name', userId),
  mobile_number: enc(phone, 'guardians.mobile_number', userId),
  phone_hash: blindIndex(phone),
  status: 'pending',
  ...extra,
});

// --- WhatsApp STOP reply ---

test('only a clear stop word counts as STOP', () => {
  for (const t of ['STOP', 'stop', ' Stop ', 'stop.', 'STOP!', 'Unsubscribe', 'stop all', 'cancel']) assert.equal(isStopReply(t), true, t);
  for (const t of ['ok', 'who is this?', 'dont stop', 'stop it please', '', null, 'Stopped']) assert.equal(isStopReply(t), false, String(t));
});

test('STOP replies are read from text and quick-reply buttons, statuses are ignored', () => {
  const body = {
    entry: [{
      changes: [{
        value: {
          statuses: [{ id: 'wamid.s', status: 'delivered' }],
          messages: [
            { from: '919876543212', id: 'm1', type: 'text', text: { body: 'STOP' } },
            { from: '919876543213', id: 'm2', type: 'text', text: { body: 'who is this' } },
            { from: '919876543214', id: 'm3', type: 'button', button: { text: 'Stop', payload: 'Stop' } },
          ],
        },
      }],
    }],
  };
  assert.deepEqual(parseStopReplies(body), [
    { from: '+919876543212', messageId: 'm1' },
    { from: '+919876543214', messageId: 'm3' },
  ]);
  assert.deepEqual(parseStopReplies({}), []);
});

test('STOP from WhatsApp stops this number for every user who saved it, and nobody else', async () => {
  const db = fakeDb({
    guardians: [guardian('g1', PRIYA, RAVI, { status: 'active' }), guardian('g2', ANU, RAVI), guardian('g3', ANU, MEENA)],
  });
  const optOut = createGuardianOptOut({ db });
  assert.equal(await optOut.stopEverywhere(RAVI, 'test'), 2);
  assert.deepEqual(db.tables.guardians.map((g) => g.id), ['g3']);
  assert.deepEqual(db.tables.guardian_blocklist.map((b) => [b.user_id, b.reason]).sort(), [[PRIYA, 'opted_out'], [ANU, 'opted_out']].sort());
  assert.equal(JSON.stringify(db.tables.guardian_blocklist).includes('9876543212'), false, 'only the hash is kept');

  // A number nobody saved: nothing to stop
  assert.equal(await optOut.stopEverywhere('+919999999999', 'test'), 0);
});

// --- the blocklist on SOS ---

test('the blocklist is written even with no saved row (a guardian kept only on the phone)', async () => {
  const db = fakeDb({ guardians: [] });
  const optOut = createGuardianOptOut({ db });
  assert.equal(await optOut.stopForUser(PRIYA, '9876543212', 'test'), true);
  assert.deepEqual([...(await optOut.optedOutPhones(PRIYA, [RAVI, MEENA]))], [RAVI]);
  assert.equal((await optOut.optedOutPhones(ANU, [RAVI])).size, 0, 'only for that user');
  assert.equal(await optOut.isOptedOut(PRIYA, '+91 98765 43212'), true);
});

test('a blocklist read failure never holds back an SOS: nobody is treated as stopped', async () => {
  const optOut = createGuardianOptOut({ db: fakeDb({}, { failOn: 'guardian_blocklist' }) });
  assert.equal((await optOut.optedOutPhones(PRIYA, [RAVI])).size, 0);
  await assert.rejects(optOut.stopForUser(PRIYA, RAVI, 'test'), /guardian block/);
});

test('SOS plan: a number that said stop is not sent to, and uses up no limit', () => {
  const plan = buildNotifyPlan({
    account: null,
    requestContacts: [RAVI, MEENA],
    victimName: 'Priya',
    optedOut: new Set([RAVI]),
  });
  assert.deepEqual(plan.recipients.map((r) => [r.phone, r.blocked]), [[RAVI, 'OPTED_OUT'], [MEENA, null]]);
});

// --- retries and redials stop once the guardian said stop ---

test('a guardian who said stop during an SOS is not redialled and gets no queued retry', async () => {
  const jobs = new Map();
  let next = 1;
  const placed = [];
  const stopped = new Set([RAVI]);
  const notify = createSosNotify({
    queue: {
      async send(_q, message) { const id = next++; jobs.set(id, { msg_id: id, read_ct: 0, message }); return id; },
      async read() { return [...jobs.values()].map((j) => ({ ...j, read_ct: j.read_ct + 1 })); },
      async delete(_q, id) { jobs.delete(id); },
      async archive(_q, id) { jobs.delete(id); },
    },
    random: () => 0.5,
    senders: {
      ivr: async (job) => { placed.push(job.phone); return { success: true, provider: 'plivo', callId: `call-${placed.length}` }; },
      whatsapp: async (job) => { placed.push(`wa:${job.phone}`); return { success: false, reason: 'TIMEOUT' }; },
    },
    getAlertStatus: async () => 'ACTIVE',
    hasAck: async () => false,
    isOptedOut: async (_alertId, phone) => stopped.has(phone),
    page: () => {},
    recordSend: () => {},
  });

  await notify.dispatch('ivr', { alertId: ALERT, phone: RAVI, victimName: 'Priya', location: {} });
  assert.equal(await notify.callEnded({ callId: 'call-1', status: 'completed', answered: true }), 'opted-out');

  // A retry queued before the stop is dropped, not sent
  jobs.clear();
  const { Encryption } = await import('../src/utils/encryption.js');
  const data = Encryption.encrypt(JSON.stringify({ alertId: ALERT, phone: RAVI, victimName: 'Priya', location: {} }), 'pgmq.sos_notify', ALERT);
  jobs.set(90, { msg_id: 90, read_ct: 0, message: { kind: 'whatsapp', alertId: ALERT, data, attempt: 1 } });
  placed.length = 0;
  await notify.processBatch();
  assert.deepEqual(placed, []);
  assert.equal(jobs.size, 0);
});

// --- reminder after 2 days, expiry after 7 ---

const invited = (id, userId, phone, invitedAt, extra = {}) =>
  guardian(id, userId, phone, {
    invited_at: iso(invitedAt),
    invite_expires_at: iso(invitedAt + INVITE_TTL_MS),
    invite_token_hash: hashInviteToken(`first-link-token-${id}-xxxxxxxx`),
    reminded_at: null,
    ...extra,
  });

const users = () => [
  { id: PRIYA, full_name: enc('Priya', 'users.full_name', PRIYA), is_guest: false },
  { id: ANU, full_name: enc('Anu', 'users.full_name', ANU), is_guest: false },
];

const fakeWhatsApp = () => {
  const sent = [];
  return { sent, sendTemplate: async (to, template) => (sent.push({ to, template }), { success: true }) };
};

test('one reminder after 2 days, with its own link; the first link keeps working', async () => {
  const db = fakeDb({
    users: users(),
    guardians: [
      invited('g1', PRIYA, RAVI, NOW - REMIND_AFTER_MS - 1000), // due
      invited('g2', ANU, MEENA, NOW - REMIND_AFTER_MS + 60_000), // not yet
    ],
    guardian_invites: [{ user_id: PRIYA, phone_hash: blindIndex(RAVI), invite_count: 1, last_sent_at: iso(NOW - REMIND_AFTER_MS) }],
  });
  const wa = fakeWhatsApp();
  const reminders = createGuardianReminders({ db, whatsapp: wa, env: ENV, now: () => NOW });

  assert.deepEqual(await reminders.remind(), { sent: 1, skipped: 0 });
  assert.equal(wa.sent.length, 1);
  assert.equal(wa.sent[0].to, RAVI);
  const params = wa.sent[0].template.components[0].parameters.map((p) => p.text);
  assert.deepEqual(params, ['Ravi Kumar', 'Priya', '3 Dec 2026'], 'expiry date stays that of the first invitation');

  const row = db.tables.guardians.find((g) => g.id === 'g1');
  const token = wa.sent[0].template.components[1].parameters[0].text;
  assert.equal(row.reminder_token_hash, hashInviteToken(token));
  assert.equal(row.reminded_at, iso(NOW));
  assert.equal(db.tables.guardian_invites[0].invite_count, 1, 'a reminder is not one of the user\'s 5 invitations');
  assert.equal(db.tables.guardian_invites[0].last_sent_at, iso(NOW), 'but it counts for the daily limit');

  // Both links open the same guardian
  const responses = createGuardianResponses({ db, now: () => NOW });
  assert.equal((await responses.view(token)).state, 'PENDING');
  assert.equal((await responses.view('first-link-token-g1-xxxxxxxx')).state, 'PENDING');

  // Never a second reminder
  assert.deepEqual(await reminders.remind(), { sent: 0, skipped: 0 });
  assert.equal(wa.sent.length, 1);
});

test('no reminder when invitations are off, or for an accepted guardian', async () => {
  const db = fakeDb({ users: users(), guardians: [invited('g1', PRIYA, RAVI, NOW - REMIND_AFTER_MS - 1000)] });
  const wa = fakeWhatsApp();
  await createGuardianReminders({ db, whatsapp: wa, env: { WHATSAPP_GUARDIAN_INVITE_TEMPLATE: 'off' }, now: () => NOW }).remind();
  assert.equal(wa.sent.length, 0);

  db.tables.guardians[0].status = 'active';
  await createGuardianReminders({ db, whatsapp: wa, env: ENV, now: () => NOW }).remind();
  assert.equal(wa.sent.length, 0);
});

test('reminder respects the number\'s daily limit', async () => {
  const db = fakeDb({
    users: users(),
    guardians: [invited('g1', PRIYA, RAVI, NOW - REMIND_AFTER_MS - 1000)],
    guardian_invites: ['a', 'b', 'c'].map((u) => ({ user_id: u, phone_hash: blindIndex(RAVI), invite_count: 1, last_sent_at: iso(NOW - 1000) })),
  });
  const wa = fakeWhatsApp();
  assert.deepEqual(await createGuardianReminders({ db, whatsapp: wa, env: ENV, now: () => NOW }).remind(), { sent: 0, skipped: 1 });
  assert.equal(wa.sent.length, 0);
});

test('a pending invitation not answered in 7 days is removed and gets no SOS; accepted and never-invited guardians stay', async () => {
  const db = fakeDb({
    users: users(),
    guardians: [
      invited('old', PRIYA, RAVI, NOW - INVITE_TTL_MS - 1000),
      invited('fresh', PRIYA, MEENA, NOW - 1000),
      invited('accepted', ANU, RAVI, NOW - INVITE_TTL_MS - 1000, { status: 'active' }),
      guardian('before-phase-b', ANU, MEENA), // no invitation: keeps getting SOS as today
    ],
  });
  const reminders = createGuardianReminders({ db, whatsapp: fakeWhatsApp(), env: ENV, now: () => NOW });
  const last = await reminders.run();
  assert.equal(last.ok, true);
  assert.equal(last.expired, 1);
  assert.deepEqual(db.tables.guardians.map((g) => g.id).sort(), ['accepted', 'before-phase-b', 'fresh']);
  assert.deepEqual(db.tables.guardian_blocklist, [{ user_id: PRIYA, phone_hash: blindIndex(RAVI), reason: 'declined' }]);
  // The app may still send the number with an SOS: it is not sent to
  const optOut = createGuardianOptOut({ db });
  assert.deepEqual([...(await optOut.optedOutPhones(PRIYA, [RAVI, MEENA]))], [RAVI]);
});

test('a guardian who declined gets no SOS even if the app still sends the number', async () => {
  const db = fakeDb({ guardian_blocklist: [{ user_id: PRIYA, phone_hash: blindIndex(RAVI), reason: 'declined' }] });
  const optedOut = await createGuardianOptOut({ db }).optedOutPhones(PRIYA, [RAVI, MEENA]);
  const plan = buildNotifyPlan({ account: { id: PRIYA, guardians: [] }, requestContacts: [RAVI, MEENA], victimName: 'Priya', optedOut });
  assert.deepEqual(plan.recipients.map((r) => [r.phone, r.blocked]), [[RAVI, 'OPTED_OUT'], [MEENA, null]]);
});

test('a failing pass is logged and reported, never thrown', async () => {
  const reminders = createGuardianReminders({ db: fakeDb({}, { failOn: 'guardians' }), whatsapp: fakeWhatsApp(), env: ENV, now: () => NOW });
  const last = await reminders.run();
  assert.equal(last.ok, false);
});
