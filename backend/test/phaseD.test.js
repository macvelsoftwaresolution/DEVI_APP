import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRetention } from '../src/services/retention.service.js';
import userRoutes from '../src/routes/user.routes.js';
import { UserService } from '../src/services/user.service.js';
import { accountDeletion } from '../src/services/accountDeletion.service.js';

// Phase D: SOS history and guest retention (off until days are set; legal hold never deleted),
// and a guest deleting their own data.

const NOW = Date.parse('2026-11-28T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

// sos_history / users rows with the filters runSos and runGuests use
const fakeDb = (tables) => {
  const from = (table) => {
    const rows = (tables[table] ||= []);
    const filters = [];
    let op = 'select';
    let max = Infinity;
    const match = (r) => filters.every((f) => f(r));
    const run = () => {
      if (op === 'delete') {
        for (let i = rows.length - 1; i >= 0; i -= 1) if (match(rows[i])) rows.splice(i, 1);
        return { data: null, error: null };
      }
      return { data: rows.filter(match).slice(0, max).map((r) => ({ ...r })), error: null };
    };
    const q = {
      select: () => q,
      delete: () => ((op = 'delete'), q),
      eq: (c, v) => (filters.push((r) => (r[c] ?? false) === v), q),
      in: (c, vs) => (filters.push((r) => vs.includes(r[c])), q),
      lt: (c, v) => (filters.push((r) => r[c] != null && r[c] < v), q),
      // or('last_seen_at.lt.X,and(last_seen_at.is.null,created_at.lt.X)')
      or: (expr) => {
        const cutoff = expr.match(/last_seen_at\.lt\.([^,]+),/)[1];
        filters.push((r) => (r.last_seen_at ? r.last_seen_at < cutoff : r.created_at < cutoff));
        return q;
      },
      limit: (n) => ((max = n), q),
      then: (resolve) => resolve(run()),
    };
    return q;
  };
  return { tables, from };
};

test('SOS history: off until RETENTION_SOS_DAYS is set', async () => {
  const db = fakeDb({ sos_history: [{ id: 'a1', created_at: iso(NOW - 999 * DAY), legal_hold: false }] });
  const out = await createRetention({ db, env: {}, now: () => NOW }).runSos();
  assert.deepEqual(out, { ok: true, off: true });
  assert.equal(db.tables.sos_history.length, 1);
});

test('SOS history: old alerts go with their evidence; held and recent alerts stay', async () => {
  const db = fakeDb({
    sos_history: [
      { id: 'old', created_at: iso(NOW - 400 * DAY), legal_hold: false, evidence_url: 'cld:x' },
      { id: 'held', created_at: iso(NOW - 400 * DAY), legal_hold: true, evidence_url: 'cld:y' },
      { id: 'new', created_at: iso(NOW - 10 * DAY), legal_hold: false },
      { id: 'stuck', created_at: iso(NOW - 400 * DAY), legal_hold: false, evidence_url: 'cld:fail' },
    ],
  });
  const removedEvidence = [];
  const evidence = async (a) => { if (a.evidence_url === 'cld:fail') return false; removedEvidence.push(a.id); return true; };
  const out = await createRetention({ db, env: { RETENTION_SOS_DAYS: '365' }, now: () => NOW, evidence }).runSos();
  assert.equal(out.removed, 1);
  assert.equal(out.kept, 1, 'evidence that could not be removed keeps its alert for the next run');
  assert.deepEqual(removedEvidence, ['old']);
  assert.deepEqual(db.tables.sos_history.map((a) => a.id).sort(), ['held', 'new', 'stuck']);
});

test('guests: off until RETENTION_GUEST_DAYS is set; then only guests not seen for that long', async () => {
  const db = fakeDb({
    users: [
      { id: 'g-old', is_guest: true, created_at: iso(NOW - 400 * DAY), last_seen_at: iso(NOW - 100 * DAY) },
      { id: 'g-never-seen', is_guest: true, created_at: iso(NOW - 100 * DAY), last_seen_at: null },
      { id: 'g-active', is_guest: true, created_at: iso(NOW - 400 * DAY), last_seen_at: iso(NOW - 2 * DAY) },
      { id: 'registered', is_guest: false, created_at: iso(NOW - 400 * DAY), last_seen_at: null },
    ],
  });
  const asked = [];
  const deletion = { deleteAccount: async (id, by) => (asked.push([id, by.requestedBy]), { ok: true }) };

  assert.deepEqual(await createRetention({ db, env: {}, now: () => NOW, deletion }).runGuests(), { ok: true, off: true });
  assert.equal(asked.length, 0);

  const out = await createRetention({ db, env: { RETENTION_GUEST_DAYS: '90' }, now: () => NOW, deletion }).runGuests();
  assert.deepEqual(out, { ok: true, removed: 2, skipped: 0 });
  assert.deepEqual(asked.sort(), [['g-never-seen', 'retention'], ['g-old', 'retention']]);
});

test('route: a guest deletes their own data; a registered number or a bad ID cannot', async () => {
  const GUEST = `GUEST_${'A'.repeat(32)}`;
  const realFind = UserService.findUserByPhone;
  const realDelete = accountDeletion.deleteAccount;
  const deleted = [];
  UserService.findUserByPhone = async (p) => (p === GUEST ? { id: 'g1', isGuest: true } : null);
  accountDeletion.deleteAccount = async (id, by) => (deleted.push([id, by.requestedBy]), { ok: true, deleted: 1, kept: 0 });
  const app = express();
  app.use(express.json());
  app.use('/user', userRoutes);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const post = (body) => fetch(`http://127.0.0.1:${server.address().port}/user/guest/delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    assert.equal((await post({ guestId: GUEST })).status, 200);
    assert.deepEqual(deleted, [['g1', 'user']]);
    assert.equal((await post({ guestId: '+919876543210' })).status, 400);
    // Never synced: nothing on the server, still a success for the app
    assert.equal((await post({ guestId: `GUEST_${'B'.repeat(32)}` })).status, 200);
    assert.equal(deleted.length, 1);
  } finally {
    server.close();
    UserService.findUserByPhone = realFind;
    accountDeletion.deleteAccount = realDelete;
  }
});
