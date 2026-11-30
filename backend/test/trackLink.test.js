import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackLink, trackCode, readTrackCode } from '../src/utils/trackLink.js';
import { verifySosViewToken, signSosViewToken } from '../src/middlewares/auth.middleware.js';
import { sosTimeText } from '../src/services/whatsapp.service.js';

// The SOS WhatsApp carries a short DEVI link that expires, never a Google Maps link,
// and the time she pressed SOS (with the date), saying when the message is late.

const ALERT = '3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f';

test('short link: no coordinates, reads back to the alert and a key the API accepts', () => {
  const link = trackLink(ALERT);
  assert.match(link, /^https:\/\/devi\.macvelsoftware\.com\/t\/[A-Za-z0-9_-]{38}$/);
  assert.doesNotMatch(link, /maps|\d+\.\d+,\d+\.\d+/);
  const { alertId, key } = readTrackCode(trackCode(ALERT));
  assert.equal(alertId, ALERT);
  assert.equal(verifySosViewToken(alertId, key), true);
});

test('the short key is checked like the full one: a wrong or too-short key is refused', () => {
  const full = signSosViewToken(ALERT);
  assert.equal(verifySosViewToken(ALERT, full), true, 'old full-length links still work');
  assert.equal(verifySosViewToken(ALERT, full.slice(0, 16)), true);
  assert.equal(verifySosViewToken(ALERT, full.slice(0, 15)), false);
  assert.equal(verifySosViewToken(ALERT, `${full.slice(0, 15)}x`.replace(/x$/, full[15] === 'x' ? 'y' : 'x')), false);
  assert.equal(verifySosViewToken('11111111-1111-4111-8111-111111111111', full.slice(0, 16)), false);
  assert.equal(verifySosViewToken(ALERT, undefined), false);
  assert.equal(verifySosViewToken(ALERT, `${full}extra`), false);
});

test('no DEVI link for an id that is not a UUID; bad codes read as nothing', () => {
  assert.equal(trackLink('12345'), null);
  assert.equal(readTrackCode('short'), null);
  assert.equal(readTrackCode('<script>alert(1)</script>xxxxxxxxxxxxx'), null);
});

test('message time: when SOS was pressed, with the date; late ones say so', () => {
  const sosAt = '2026-11-26T17:12:00Z'; // 10:42 PM IST
  const at = Date.parse(sosAt);
  assert.equal(sosTimeText(sosAt, at + 60_000), '10:42 PM, 26 Nov');
  assert.equal(sosTimeText(sosAt, at + 25 * 60_000), '10:42 PM, 26 Nov (sent 25 min late)');
  assert.equal(sosTimeText(sosAt, at + 3 * 60 * 60_000), '10:42 PM, 26 Nov (sent 3 hours late)');
  // Unknown SOS time: the send time, never "late"
  assert.doesNotMatch(sosTimeText(null, at), /late/);
});
