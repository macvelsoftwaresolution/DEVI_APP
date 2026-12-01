import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { parseConsent, consentSubject, createConsentLog } from '../src/services/consent.service.js';
import { createConsentRouter } from '../src/routes/consent.routes.js';
import { signUserToken } from '../src/middlewares/auth.middleware.js';
import { sessions } from '../src/services/sessions.service.js';
import { blindIndex } from '../src/utils/encryption.js';

// Consent log (legal review, Issue 1): Terms, Privacy and 18+ accepted separately, recorded with versions.

const GUEST = 'GUEST_0123456789ABCDEF0123456789ABCDEF';
const NOW = Date.parse('2026-11-27T10:00:00Z');
const EVENT = '3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a3b';
const GOOD = { eventId: EVENT, termsVersion: 'v5-draft', privacyVersion: 'v5-draft', ageConfirmed: true };

test('a full acceptance is stored with both versions and 18+', () => {
  const parsed = parseConsent({ ...GOOD, acceptedAt: '2026-11-27T09:59:00Z', platform: 'android', appVersion: '1.0.3+7' }, NOW);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.record, {
    event_id: EVENT,
    action: 'accept',
    terms_version: 'v5-draft',
    privacy_version: 'v5-draft',
    age_confirmed: true,
    client_accepted_at: '2026-11-27T09:59:00.000Z',
    platform: 'android',
    app_version: '1.0.3+7',
  });
});

test('no consent without both versions and an explicit 18+ true', () => {
  assert.equal(parseConsent({ ...GOOD, termsVersion: undefined }, NOW).ok, false);
  assert.equal(parseConsent({ ...GOOD, privacyVersion: '' }, NOW).ok, false);
  assert.equal(parseConsent({ ...GOOD, termsVersion: 'v5; drop table' }, NOW).ok, false);
  for (const age of [false, 'true', 1, undefined]) {
    assert.equal(parseConsent({ ...GOOD, ageConfirmed: age }, NOW).ok, false, `ageConfirmed ${age}`);
  }
  assert.equal(parseConsent(null, NOW).ok, false);
});

test('every record needs the event ID from the app, so a resend is stored once', () => {
  assert.equal(parseConsent({ ...GOOD, eventId: undefined }, NOW).ok, false);
  assert.equal(parseConsent({ ...GOOD, eventId: 'not-a-uuid' }, NOW).ok, false);
  assert.equal(parseConsent({ ...GOOD, eventId: EVENT.toUpperCase() }, NOW).record.event_id, EVENT);
});

test('a withdrawal names the versions withdrawn and needs no 18+; unknown actions are refused', () => {
  const w = parseConsent({ eventId: EVENT, action: 'withdraw', termsVersion: 'v5-draft', privacyVersion: 'v5-draft' }, NOW);
  assert.equal(w.ok, true);
  assert.equal(w.record.action, 'withdraw');
  assert.equal(w.record.age_confirmed, false);
  assert.equal(parseConsent({ eventId: EVENT, action: 'withdraw' }, NOW).ok, false, 'versions still required');
  assert.equal(parseConsent({ ...GOOD, action: 'delete' }, NOW).ok, false);
  assert.equal(parseConsent({ ...GOOD, action: 'accept', ageConfirmed: false }, NOW).ok, false);
});

test('an unbelievable phone time, platform or app version is dropped, not stored', () => {
  const r = parseConsent({ ...GOOD, acceptedAt: '2030-01-01T00:00:00Z', platform: 'windows', appVersion: 'x'.repeat(40) }, NOW).record;
  assert.equal(r.client_accepted_at, null);
  assert.equal(r.platform, null);
  assert.equal(r.app_version, null);
  assert.equal(parseConsent({ ...GOOD, acceptedAt: '1970-01-01T00:00:00Z' }, NOW).record.client_accepted_at, null);
});

test('the person is only a blind index: the user from the token, else the guest ID', () => {
  const user = consentSubject({ user: { id: 'u1', phone: '9876543210', isGuest: false }, guestId: GUEST });
  assert.deepEqual(user, { subject_type: 'user', subject_hash: blindIndex('+919876543210'), user_id: 'u1' });
  assert.equal(JSON.stringify(user).includes('9876543210'), false);

  assert.deepEqual(consentSubject({ guestId: GUEST }), { subject_type: 'guest', subject_hash: blindIndex(GUEST), user_id: null });
  assert.equal(consentSubject({ guestId: 'GUEST_123' }), null);
  assert.equal(consentSubject({}), null);
});

test('stored once: a resend of the same acceptance is still ok; a missing table is reported', async () => {
  const rows = [];
  const log = createConsentLog({ db: { from: () => ({ insert: async (row) => { rows.push(row); return { error: null }; } }) } });
  assert.deepEqual(await log.record({ subject_type: 'guest' }, { terms_version: 'v5' }), { ok: true });
  assert.deepEqual(rows, [{ subject_type: 'guest', terms_version: 'v5' }]);

  const dup = createConsentLog({ db: { from: () => ({ insert: async () => ({ error: { code: '23505', message: 'dup' } }) }) } });
  assert.deepEqual(await dup.record({}, {}), { ok: true });

  const missing = createConsentLog({ db: { from: () => ({ insert: async () => ({ error: { code: '42P01', message: 'missing' } }) }) } });
  assert.deepEqual(await missing.record({}, {}), { ok: false, reason: 'MISSING_TABLE' });

  const down = createConsentLog({ db: { from: () => { throw new Error('network'); } } });
  assert.deepEqual(await down.record({}, {}), { ok: false, reason: 'ERROR' });
});

test('POST /consent: 201 for a guest and a signed-in user, 400 bad body, 401 nobody, 503 not stored', async (t) => {
  t.mock.method(sessions, 'userTokenVersion', async () => 0);
  const stored = [];
  let fail = false;
  const log = { record: async (subject, record) => (fail ? { ok: false, reason: 'ERROR' } : (stored.push({ subject, record }), { ok: true })) };

  const app = express();
  app.use(express.json());
  app.use('/consent', createConsentRouter({ log }));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/consent`;
  const post = (body, headers = {}) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  try {
    assert.equal((await post({ ...GOOD, guestId: GUEST })).status, 201);
    assert.equal(stored.at(-1).subject.subject_type, 'guest');

    const token = signUserToken({ id: 'u1', name: 'Priya' }, '+919876543210');
    assert.equal((await post(GOOD, { Authorization: `Bearer ${token}` })).status, 201);
    assert.deepEqual(stored.at(-1).subject, { subject_type: 'user', subject_hash: blindIndex('+919876543210'), user_id: 'u1' });

    assert.equal((await post({ ...GOOD, ageConfirmed: false, guestId: GUEST })).status, 400);
    // Withdrawal from Settings, signed in
    const withdrawal = { eventId: '0b9e1d2c-3a4f-4b5c-9d6e-7f8a9b0c1d2e', action: 'withdraw', termsVersion: 'v5-draft', privacyVersion: 'v5-draft' };
    assert.equal((await post(withdrawal, { Authorization: `Bearer ${token}` })).status, 201);
    assert.equal(stored.at(-1).record.action, 'withdraw');
    assert.equal(stored.at(-1).subject.user_id, 'u1');
    assert.equal((await post(GOOD)).status, 401);
    assert.equal((await post(GOOD, { Authorization: 'Bearer not-a-token' })).status, 401);

    fail = true;
    assert.equal((await post({ ...GOOD, guestId: GUEST })).status, 503);
    assert.equal(stored.length, 3);
  } finally {
    server.close();
  }
});

// Delete my data / Delete account also withdraws the consent (the person is leaving DEVI)
const deletionDb = (last) => {
  const rows = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: last ? [last] : [], error: null }) }) }) }),
      insert: async (row) => { rows.push(row); return { error: null }; },
    }),
  };
  return { db, rows };
};

test('deletion withdraws the versions last accepted, with no user_id', async () => {
  const { db, rows } = deletionDb({ action: 'accept', terms_version: 'v5', privacy_version: 'v5' });
  const subject = consentSubject({ user: { id: 'u1', phone: '+919876543210' } });
  const out = await createConsentLog({ db }).withdrawOnDeletion(subject);
  assert.deepEqual(out, { ok: true, withdrawn: true });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].action, 'withdraw');
  assert.equal(rows[0].user_id, null);
  assert.equal(rows[0].subject_hash, subject.subject_hash);
  assert.equal(rows[0].terms_version, 'v5');
  assert.equal(rows[0].privacy_version, 'v5');
  assert.equal(rows[0].age_confirmed, false);
  assert.match(rows[0].event_id, /^[0-9a-f-]{36}$/);
});

test('deletion stores nothing when there was no acceptance or it was already withdrawn', async () => {
  const subject = consentSubject({ guestId: GUEST });
  for (const last of [null, { action: 'withdraw', terms_version: 'v5', privacy_version: 'v5' }]) {
    const { db, rows } = deletionDb(last);
    assert.deepEqual(await createConsentLog({ db }).withdrawOnDeletion(subject), { ok: true, withdrawn: false });
    assert.equal(rows.length, 0);
  }
  const down = createConsentLog({ db: { from: () => { throw new Error('network'); } } });
  assert.deepEqual(await down.withdrawOnDeletion(subject), { ok: false, withdrawn: false });
});
