import test from 'node:test';
import assert from 'node:assert/strict';
import { sosPressedAt, MIN_DELAY_MS, MAX_DELAY_MS } from '../src/utils/sosPressedAt.js';
import { sosTimeText } from '../src/services/whatsapp.service.js';

// Offline SOS test, 30 Nov 2026: pressed 3:58 PM with no internet, sent 4:10 PM, message said 4:11
const NOW = Date.parse('2026-11-30T10:41:00.000Z'); // 4:11 PM IST on the server

test('an SOS sent 13 minutes after the press is saved with the press time', () => {
  const at = sosPressedAt('2026-11-30T10:28:00.000Z', '2026-11-30T10:41:00.000Z', NOW);
  assert.equal(at, '2026-11-30T10:28:00.000Z');
  assert.equal(sosTimeText(at, NOW), '3:58 PM, 30 Nov (sent 13 min late)');
});

test('a wrong phone clock does not matter: only the gap between its two times is used', () => {
  // Phone clock 2 hours behind: same 13-minute gap, same answer on the server's clock
  const at = sosPressedAt('2026-11-30T08:28:00.000Z', '2026-11-30T08:41:00.000Z', NOW);
  assert.equal(at, '2026-11-30T10:28:00.000Z');
});

test('a normal send keeps the server time', () => {
  assert.equal(sosPressedAt('2026-11-30T10:40:50.000Z', '2026-11-30T10:41:00.000Z', NOW), null);
  const justUnder = new Date(NOW - MIN_DELAY_MS + 1000).toISOString();
  assert.equal(sosPressedAt(justUnder, new Date(NOW).toISOString(), NOW), null);
});

test('missing, unreadable, negative or over-a-day gaps keep the server time', () => {
  const sent = new Date(NOW).toISOString();
  assert.equal(sosPressedAt(undefined, sent, NOW), null);
  assert.equal(sosPressedAt('2026-11-30T10:28:00.000Z', undefined, NOW), null);
  assert.equal(sosPressedAt('not a time', sent, NOW), null);
  assert.equal(sosPressedAt('2026-11-30T10:50:00.000Z', sent, NOW), null); // pressed after sent
  assert.equal(sosPressedAt(new Date(NOW - MAX_DELAY_MS - 1000).toISOString(), sent, NOW), null);
  assert.equal(sosPressedAt(new Date(NOW - MAX_DELAY_MS).toISOString(), sent, NOW), new Date(NOW - MAX_DELAY_MS).toISOString());
});
