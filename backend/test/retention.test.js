import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRetention, retentionDays, sosDays, guestDays, auditDays, consentDays } from '../src/services/retention.service.js';
import { defaultChecks } from '../src/services/health.service.js';

// S5: old data is deleted once a day, in batches, by db/retention.sql.

test('defaults: 30 days of queue archive and statuses, 7 of codes and send plans, SOS forever', () => {
  assert.deepEqual(retentionDays({}), { p_queue_days: 30, p_whatsapp_days: 30, p_otp_days: 7, p_plan_days: 7, p_sos_days: 0 });
});

test('.env overrides the days; junk keeps the default; 0 keeps forever', () => {
  const d = retentionDays({ RETENTION_QUEUE_ARCHIVE_DAYS: '90', RETENTION_OTP_DAYS: '0', RETENTION_WHATSAPP_STATUS_DAYS: 'abc', RETENTION_SOS_DAYS: '365' });
  assert.equal(d.p_queue_days, 90);
  assert.equal(d.p_otp_days, 0);
  assert.equal(d.p_whatsapp_days, 30);
  // SOS history is deleted by the backend now (runSos, with its evidence): never by the database
  assert.equal(d.p_sos_days, 0);
  assert.equal(sosDays({ RETENTION_SOS_DAYS: '365' }), 365);
  assert.equal(sosDays({ RETENTION_SOS_DAYS: '-5' }), 0);
  assert.equal(guestDays({}), 0, 'guests are kept until a number is set');
  assert.equal(guestDays({ RETENTION_GUEST_DAYS: '90' }), 90);
});

test('send plans are kept at least a day, since they resume a cut-off SOS', () => {
  assert.equal(retentionDays({ RETENTION_SEND_PLAN_DAYS: '0' }).p_plan_days, 1);
});

const fakeDb = (answers) => {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      const next = answers.length ? answers.shift() : { data: { queueArchive: 0, whatsappStatuses: 0, otpCodes: 0, sendPlans: 0, sos: 0 }, error: null };
      return next;
    },
  };
};

const batch = (n) => ({ data: { queueArchive: n, whatsappStatuses: 1, otpCodes: 0, sendPlans: 2, sos: 0 }, error: null });

test('it calls again until a call deletes nothing, and adds up what went', async () => {
  const db = fakeDb([batch(5000), batch(10)]);
  const r = await createRetention({ db, env: {} }).run();
  assert.equal(r.ok, true);
  assert.equal(db.calls.filter((c) => c.name === 'run_retention').length, 3);
  assert.equal(db.calls[0].name, 'run_retention');
  assert.equal(db.calls[0].args.p_batch, 5000);
  assert.equal(db.calls[0].args.p_sos_days, 0);
  assert.deepEqual(r.totals, { queueArchive: 5010, whatsappStatuses: 2, otpCodes: 0, sendPlans: 4, sos: 0 });
});

test('a huge first clean-up stops after 50 rounds and goes on tomorrow', async () => {
  const db = fakeDb(Array.from({ length: 100 }, () => batch(5000)));
  await createRetention({ db, env: {} }).run();
  assert.equal(db.calls.filter((c) => c.name === 'run_retention').length, 50);
});

test('before db/retention.sql it deletes nothing and says so', async () => {
  const db = fakeDb([{ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }]);
  const r = createRetention({ db, env: {} });
  assert.equal((await r.run()).ok, false);
  assert.equal(r.status().last.missing, true);
});

test('audit log: kept 365 days by default, never under 180, never forever (privacy policy)', () => {
  assert.equal(auditDays({}), 365);
  assert.equal(auditDays({ RETENTION_AUDIT_DAYS: '400' }), 400);
  assert.equal(auditDays({ RETENTION_AUDIT_DAYS: '30' }), 180);
  assert.equal(auditDays({ RETENTION_AUDIT_DAYS: '0' }), 365);
  assert.equal(auditDays({ RETENTION_AUDIT_DAYS: 'x' }), 365);
});

const routed = (audit) => {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'run_audit_retention') return audit.length ? audit.shift() : { data: { adminAudit: 0 }, error: null };
      return { data: { queueArchive: 0, whatsappStatuses: 0, otpCodes: 0, sendPlans: 0, sos: 0 }, error: null };
    },
  };
};

test('audit log is trimmed after the rest, in batches, with the audit days', async () => {
  const db = routed([{ data: { adminAudit: 5000 }, error: null }, { data: { adminAudit: 3 }, error: null }]);
  const r = createRetention({ db, env: { RETENTION_AUDIT_DAYS: '200' } });
  assert.equal((await r.run()).ok, true);
  const audit = db.calls.filter((c) => c.name === 'run_audit_retention');
  assert.equal(audit.length, 3);
  assert.deepEqual(audit[0].args, { p_days: 200, p_batch: 5000 });
  assert.deepEqual(r.status().last.audit, { ok: true, removed: 5003 });
  assert.equal(r.status().days.p_audit_days, 200);
});

test('audit function not run yet: the rest still counts as ok, health warns', async () => {
  const db = routed([{ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }]);
  const r = createRetention({ db, env: {} });
  assert.equal((await r.run()).ok, true);
  assert.equal(r.status().last.audit.missing, true);
  const h = await healthOf(r);
  assert.equal(h.status, 'warn');
  assert.match(h.detail, /run_audit_retention missing/);
});

const healthOf = async (retain, now = Date.now()) => defaultChecks({
  db: {}, notify: { status: () => ({}) }, offline: {}, env: {}, fetchImpl: async () => ({}), retain, now: () => now,
}).retention();

test('health: retention warns when it is missing, failing or late, never fails', async () => {
  const at = Date.parse('2026-11-10T10:00:00Z');
  const status = (last, sosDays = 0) => ({ status: () => ({ last, days: { p_sos_days: sosDays } }) });
  assert.equal((await healthOf(status(null))).status, 'ok');
  assert.equal((await healthOf(status({ at, ok: false, missing: true }))).status, 'warn');
  assert.equal((await healthOf(status({ at, ok: false, error: 'x' }))).status, 'warn');
  assert.equal((await healthOf(status({ at, ok: true }), at + 27 * 60 * 60 * 1000)).status, 'warn');
  const fresh = await healthOf(status({ at, ok: true }, 365), at + 60_000);
  assert.equal(fresh.status, 'ok');
  assert.match(fresh.detail, /SOS kept 365 days/);
});

// Privacy Policy 12.1(f): consent and deletion records go 3 years after the withdrawal or deletion
test('consent records: 1095 days by default, never sooner, 0 turns it off', () => {
  assert.equal(consentDays({}), 1095);
  assert.equal(consentDays({ RETENTION_CONSENT_DAYS: '2000' }), 2000);
  assert.equal(consentDays({ RETENTION_CONSENT_DAYS: '30' }), 1095);
  assert.equal(consentDays({ RETENTION_CONSENT_DAYS: '0' }), 0);
  assert.equal(consentDays({ RETENTION_CONSENT_DAYS: 'x' }), 1095);
});

const consentRouted = (answers) => {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'run_consent_retention') return answers.length ? answers.shift() : { data: { consent: 0, deletionLog: 0 }, error: null };
      if (name === 'run_audit_retention') return { data: { adminAudit: 0 }, error: null };
      return { data: { queueArchive: 0, whatsappStatuses: 0, otpCodes: 0, sendPlans: 0, sos: 0 }, error: null };
    },
  };
};

test('consent records are deleted in batches with the consent days', async () => {
  const db = consentRouted([{ data: { consent: 5000, deletionLog: 2 }, error: null }, { data: { consent: 4, deletionLog: 0 }, error: null }]);
  const r = createRetention({ db, env: {} });
  assert.equal((await r.run()).ok, true);
  const calls = db.calls.filter((c) => c.name === 'run_consent_retention');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].args, { p_days: 1095, p_batch: 5000 });
  assert.deepEqual(r.status().last.consent, { ok: true, consent: 5004, deletionLog: 2 });
  assert.equal(r.status().days.consent_days, 1095);
});

test('consent retention off at 0: the function is not called', async () => {
  const db = consentRouted([]);
  const r = createRetention({ db, env: { RETENTION_CONSENT_DAYS: '0' } });
  await r.run();
  assert.equal(db.calls.filter((c) => c.name === 'run_consent_retention').length, 0);
  assert.deepEqual(r.status().last.consent, { ok: true, off: true });
});

test('consent function not run yet: the rest still counts as ok, health warns', async () => {
  const db = consentRouted([{ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }]);
  const r = createRetention({ db, env: {} });
  assert.equal((await r.run()).ok, true);
  assert.equal(r.status().last.consent.missing, true);
  const h = await healthOf(r);
  assert.equal(h.status, 'warn');
  assert.match(h.detail, /run_consent_retention missing/);
});

test('health shows the real SOS period (RETENTION_SOS_DAYS)', async () => {
  const r = createRetention({ db: consentRouted([]), env: { RETENTION_SOS_DAYS: '730' } });
  r.runSos = async () => ({ ok: true });
  await r.run();
  assert.match((await healthOf(r)).detail, /SOS kept 730 days/);
});
