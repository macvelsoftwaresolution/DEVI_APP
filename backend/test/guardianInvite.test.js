import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  createGuardianInvites, hashInviteToken, newInviteToken, isInviteTokenShape, inviteTemplate,
  inviteComponents, formatExpiry, INVITE_TTL_MS, MAX_INVITES_PER_NUMBER_PER_DAY,
} from '../src/services/guardianInvite.service.js';
import { createGuardianResponses } from '../src/services/guardianResponse.service.js';
import { createGuardianRouter } from '../src/routes/guardian.routes.js';
import { encryptField as enc, blindIndex } from '../src/utils/encryption.js';
import { TERMS_VERSION, PRIVACY_VERSION } from '../src/config/legal.js';

// Phase B Part 2: the WhatsApp invitation and the guardian's answer on the guardian page.

const USER = '11111111-1111-4111-8111-111111111111';
const RAVI = '+919876543212';
const NOW = Date.parse('2026-11-27T10:00:00Z');
const ENV = { WHATSAPP_GUARDIAN_INVITE_TEMPLATE: 'devi_guardian_invite' };

// Small in-memory Supabase stand-in: eq / in / gte filters, maybeSingle, insert, update, upsert, delete
const fakeDb = (tables) => {
  const keyOf = { guardian_invites: ['user_id', 'phone_hash'], guardian_blocklist: ['user_id', 'phone_hash'] };
  const query = (table) => {
    const rows = (tables[table] ||= []);
    const filters = [];
    const match = (r) => filters.every((f) => f(r));
    const q = {
      select: () => q,
      eq: (c, v) => (filters.push((r) => r[c] === v), q),
      in: (c, vs) => (filters.push((r) => vs.includes(r[c])), q),
      gte: (c, v) => (filters.push((r) => r[c] >= v), q),
      maybeSingle: async () => ({ data: rows.find(match) || null, error: null }),
      then: (resolve) => resolve({ data: rows.filter(match).map((r) => ({ ...r })), error: null }),
      update: (patch) => ({ eq: async (c, v) => (rows.filter((r) => r[c] === v).forEach((r) => Object.assign(r, patch)), { error: null }) }),
      delete: () => ({ eq: async (c, v) => { for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i][c] === v) rows.splice(i, 1); return { error: null }; } }),
      upsert: async (row) => {
        const keys = keyOf[table] || ['id'];
        const found = rows.find((r) => keys.every((k) => r[k] === row[k]));
        if (found) Object.assign(found, row); else rows.push({ ...row });
        return { error: null };
      },
    };
    return q;
  };
  return { tables, from: query };
};

const guardianRow = (extra = {}) => ({
  id: 'g1',
  user_id: USER,
  name: enc('Ravi Kumar', 'guardians.name', USER),
  mobile_number: enc(RAVI, 'guardians.mobile_number', USER),
  phone_hash: blindIndex(RAVI),
  status: 'pending',
  invited_at: null,
  ...extra,
});

const fakeWhatsApp = (result = { success: true, messageId: 'wamid.1' }) => {
  const sent = [];
  return { sent, sendTemplate: async (to, template) => (sent.push({ to, template }), result) };
};

test('tokens are long and random; only their hash is stored', () => {
  const a = newInviteToken();
  assert.ok(isInviteTokenShape(a));
  assert.notEqual(a, newInviteToken());
  assert.equal(hashInviteToken(a).length, 64);
  assert.equal(isInviteTokenShape('short'), false);
  assert.equal(isInviteTokenShape('<script>alert(1)</script>xxxxxxxx'), false);
});

test('on by default with the approved template; off with WHATSAPP_GUARDIAN_INVITE_TEMPLATE=off', async () => {
  assert.deepEqual(inviteTemplate({}), { name: 'devi_guardian_invite', language: 'en_US' });
  assert.equal(inviteTemplate({ WHATSAPP_GUARDIAN_INVITE_TEMPLATE: 'off' }), null);
  assert.equal(inviteTemplate({ WHATSAPP_GUARDIAN_INVITE_TEMPLATE: ' OFF ' }), null);
  const wa = fakeWhatsApp();
  const invites = createGuardianInvites({ db: fakeDb({ guardians: [guardianRow()] }), whatsapp: wa, env: { WHATSAPP_GUARDIAN_INVITE_TEMPLATE: 'off' } });
  assert.deepEqual(await invites.inviteAdded({ userId: USER, userName: 'Priya', phones: [RAVI] }), {});
  assert.equal(wa.sent.length, 0);
});

test('the template gets the names, the expiry date and the token as the button suffix', () => {
  const c = inviteComponents({ guardianName: 'Ravi', userName: 'Priya', expiresAt: NOW + INVITE_TTL_MS, token: 'tok' });
  assert.deepEqual(c[0].parameters.map((p) => [p.parameter_name, p.text]), [
    ['guardian_name', 'Ravi'], ['user_name', 'Priya'], ['expiry_date', '4 Dec 2026'],
  ]);
  assert.deepEqual(c[1], { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok' }] });
  assert.equal(formatExpiry('2026-12-04T05:00:00Z'), '4 Dec 2026');
});

test('a new guardian is invited once: link saved first, 7 days, counted; the number never stored in clear', async () => {
  const db = fakeDb({ guardians: [guardianRow()] });
  const wa = fakeWhatsApp();
  const invites = createGuardianInvites({ db, whatsapp: wa, env: ENV, now: () => NOW });
  const out = await invites.inviteAdded({ userId: USER, userName: 'Priya', phones: ['9876543212'] });
  assert.deepEqual(out, { [RAVI]: { sent: true } });
  assert.equal(wa.sent.length, 1);
  assert.equal(wa.sent[0].to, RAVI);
  assert.equal(wa.sent[0].template.name, 'devi_guardian_invite');

  const row = db.tables.guardians[0];
  const token = wa.sent[0].template.components[1].parameters[0].text;
  assert.equal(row.invite_token_hash, hashInviteToken(token), 'the link in the message matches the saved hash');
  assert.equal(row.invite_expires_at, new Date(NOW + INVITE_TTL_MS).toISOString());
  assert.deepEqual(db.tables.guardian_invites, [
    { user_id: USER, phone_hash: blindIndex(RAVI), invite_count: 1, last_sent_at: new Date(NOW).toISOString() },
  ]);
  assert.equal(JSON.stringify(db.tables.guardian_invites).includes('9876543212'), false);

  // Saving the list again does not invite again
  await invites.inviteAdded({ userId: USER, userName: 'Priya', phones: [RAVI] });
  assert.equal(wa.sent.length, 1);
});

test('no invitation without a real name: the guardian must see who is asking', async () => {
  const wa = fakeWhatsApp();
  const invites = createGuardianInvites({ db: fakeDb({ guardians: [guardianRow()] }), whatsapp: wa, env: ENV, now: () => NOW });
  for (const name of ['', 'Guest User', null, 'http://spam.example']) {
    const out = await invites.invite({ userId: USER, userName: name, guardian: { id: 'g1', phone: RAVI, name: 'Ravi' } });
    assert.equal(out.reason, 'NO_NAME', `name ${name}`);
  }
  assert.equal(wa.sent.length, 0);
});

test('the 5th invitation is the last one for this user and number', async () => {
  const db = fakeDb({ guardians: [guardianRow()], guardian_invites: [{ user_id: USER, phone_hash: blindIndex(RAVI), invite_count: 5 }] });
  const wa = fakeWhatsApp();
  const out = await createGuardianInvites({ db, whatsapp: wa, env: ENV, now: () => NOW })
    .invite({ userId: USER, userName: 'Priya', guardian: { id: 'g1', phone: RAVI, name: 'Ravi' } });
  assert.deepEqual(out, { sent: false, reason: 'LIMIT' });
  assert.equal(wa.sent.length, 0);
});

test('one number gets at most 3 invitations a day from everyone together (no spam through guests)', async () => {
  const recent = new Date(NOW - 60 * 60 * 1000).toISOString();
  const db = fakeDb({
    guardians: [guardianRow()],
    guardian_invites: Array.from({ length: MAX_INVITES_PER_NUMBER_PER_DAY }, (_, i) => ({
      user_id: `guest-${i}`, phone_hash: blindIndex(RAVI), invite_count: 1, last_sent_at: recent,
    })),
  });
  const wa = fakeWhatsApp();
  const out = await createGuardianInvites({ db, whatsapp: wa, env: ENV, now: () => NOW })
    .invite({ userId: USER, userName: 'Priya', guardian: { id: 'g1', phone: RAVI, name: 'Ravi' } });
  assert.deepEqual(out, { sent: false, reason: 'NUMBER_DAILY_LIMIT' });
  assert.equal(wa.sent.length, 0);
});

test('a guest invites only numbers in the Instant SOS countries; a failed send is not counted', async (t) => {
  // Signed-in users may add US numbers; guests only Indian ones (as for SOS)
  const saved = { ALLOWED_COUNTRIES: process.env.ALLOWED_COUNTRIES, GUEST_SOS_COUNTRIES: process.env.GUEST_SOS_COUNTRIES };
  process.env.ALLOWED_COUNTRIES = 'IN,US';
  process.env.GUEST_SOS_COUNTRIES = 'IN';
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  const wa = fakeWhatsApp();
  const db = fakeDb({ guardians: [] });
  const invites = createGuardianInvites({ db, whatsapp: wa, env: ENV, now: () => NOW });
  const abroad = await invites.invite({ userId: USER, userName: 'Priya', isGuest: true, guardian: { id: 'g2', phone: '+12025550123', name: 'Sam' } });
  assert.equal(abroad.reason, 'NOT_GUEST_COUNTRY');
  assert.equal(wa.sent.length, 0);

  const failing = createGuardianInvites({ db: fakeDb({ guardians: [guardianRow()] }), whatsapp: fakeWhatsApp({ success: false, reason: 'NOT_ON_WHATSAPP' }), env: ENV, now: () => NOW });
  const out = await failing.invite({ userId: USER, userName: 'Priya', guardian: { id: 'g1', phone: RAVI, name: 'Ravi' } });
  assert.deepEqual(out, { sent: false, reason: 'NOT_ON_WHATSAPP' });
});

// --- The guardian's answer ---

const withInvite = (extra = {}) => {
  const token = newInviteToken();
  const db = fakeDb({
    guardians: [guardianRow({ invite_token_hash: hashInviteToken(token), invited_at: new Date(NOW).toISOString(), invite_expires_at: new Date(NOW + INVITE_TTL_MS).toISOString(), ...extra })],
    users: [{ id: USER, full_name: enc('Priya Sharma', 'users.full_name', USER) }],
  });
  return { token, db };
};

test('the page shows who asked and the guardian\'s first name, never a number', async () => {
  const { token, db } = withInvite();
  const view = await createGuardianResponses({ db, now: () => NOW }).view(token);
  assert.deepEqual(view, { state: 'PENDING', userName: 'Priya Sharma', guardianName: 'Ravi', expiresAt: new Date(NOW + INVITE_TTL_MS).toISOString() });
  assert.equal(JSON.stringify(view).includes('98765'), false);
  assert.deepEqual(await createGuardianResponses({ db }).view('x'.repeat(24)), { state: 'NOT_FOUND' });
});

test('accept makes the guardian active with the consent record; the link then still works', async () => {
  const { token, db } = withInvite();
  const responses = createGuardianResponses({ db, now: () => NOW });
  assert.deepEqual(await responses.respond(token, 'accept'), { ok: true, state: 'ACTIVE' });
  const row = db.tables.guardians[0];
  assert.equal(row.status, 'active');
  assert.equal(row.consent_at, new Date(NOW).toISOString());
  assert.equal(row.consent_terms_version, TERMS_VERSION);
  assert.equal(row.consent_privacy_version, PRIVACY_VERSION);
  // A week later the accepted link still opens (to stop later)
  const later = createGuardianResponses({ db, now: () => NOW + 30 * 24 * 60 * 60 * 1000 });
  assert.equal((await later.view(token)).state, 'ACTIVE');
});

test('decline removes the guardian and marks it declined (no SOS, may be re-added); stop blocks for good', async () => {
  const a = withInvite();
  assert.deepEqual(await createGuardianResponses({ db: a.db, now: () => NOW }).respond(a.token, 'decline'), { ok: true, state: 'DECLINED' });
  assert.equal(a.db.tables.guardians.length, 0);
  assert.deepEqual(a.db.tables.guardian_blocklist, [{ user_id: USER, phone_hash: blindIndex(RAVI), reason: 'declined' }]);

  const b = withInvite({ status: 'active' });
  assert.deepEqual(await createGuardianResponses({ db: b.db, now: () => NOW }).respond(b.token, 'stop'), { ok: true, state: 'STOPPED' });
  assert.equal(b.db.tables.guardians.length, 0);
  assert.deepEqual(b.db.tables.guardian_blocklist, [{ user_id: USER, phone_hash: blindIndex(RAVI), reason: 'opted_out' }]);
});

test('an expired request cannot be accepted, but stop still works; an older row without a hash is blocked too', async () => {
  const { token, db } = withInvite({ phone_hash: null });
  const late = createGuardianResponses({ db, now: () => NOW + INVITE_TTL_MS + 1 });
  assert.deepEqual(await late.respond(token, 'accept'), { ok: false, state: 'EXPIRED' });
  assert.equal((await late.view(token)).state, 'EXPIRED');
  assert.deepEqual(await late.respond(token, 'stop'), { ok: true, state: 'STOPPED' });
  assert.equal(db.tables.guardian_blocklist[0].phone_hash, blindIndex(RAVI));
});

test('routes: 200 view, 404 unknown, 410 expired, 400 bad answer', async () => {
  const states = { good: { state: 'PENDING', userName: 'Priya', guardianName: 'Ravi', expiresAt: null }, old: { state: 'EXPIRED' } };
  const responses = {
    view: async (t) => states[t] || { state: 'NOT_FOUND' },
    respond: async (t, action) => (action === 'accept' ? { ok: true, state: 'ACTIVE' } : { ok: false, state: 'BAD_ACTION' }),
  };
  const app = express();
  app.use(express.json());
  app.use('/guardian', createGuardianRouter({ responses }));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/guardian`;
  try {
    assert.equal((await fetch(`${base}/invite?t=good`)).status, 200);
    assert.equal((await fetch(`${base}/invite?t=nope`)).status, 404);
    assert.equal((await fetch(`${base}/invite?t=old`)).status, 410);
    const post = (body) => fetch(`${base}/respond`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ t: 'good', action: 'accept' })).status, 200);
    assert.equal((await post({ t: 'good', action: 'delete-everything' })).status, 400);
  } finally {
    server.close();
  }
});
