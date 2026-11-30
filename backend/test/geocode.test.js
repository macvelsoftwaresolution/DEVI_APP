import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeocodeService } from '../src/services/geocode.service.js';

// Phase E: the SOS location goes to Google only, never to free services with no contract.

const fakeFetch = (reply) => {
  const urls = [];
  const fn = async (url) => { urls.push(url); return reply; };
  return { fn, urls };
};

test('Google answers: its address is used and cached', async () => {
  GeocodeService.geocodeCache.clear();
  const f = fakeFetch({ ok: true, json: async () => ({ status: 'OK', results: [{ formatted_address: 'Anna Nagar, Chennai' }] }) });
  assert.equal(await GeocodeService.reverseGeocode(13.08, 80.21, { fetchImpl: f.fn, apiKey: 'k' }), 'Anna Nagar, Chennai');
  assert.equal(await GeocodeService.reverseGeocode(13.08, 80.21, { fetchImpl: f.fn, apiKey: 'k' }), 'Anna Nagar, Chennai');
  assert.equal(f.urls.length, 1);
  assert.match(f.urls[0], /^https:\/\/maps\.googleapis\.com\//);
});

test('Google fails: no place name, and no other service is asked', async () => {
  GeocodeService.geocodeCache.clear();
  const f = fakeFetch({ ok: false, json: async () => ({}) });
  assert.equal(await GeocodeService.reverseGeocode(13.09, 80.22, { fetchImpl: f.fn, apiKey: 'k' }), null);
  assert.equal(f.urls.length, 1);
  assert.ok(f.urls.every((u) => u.startsWith('https://maps.googleapis.com/')));
});

test('no Google key: nothing leaves the server', async () => {
  GeocodeService.geocodeCache.clear();
  const f = fakeFetch({ ok: true, json: async () => ({}) });
  assert.equal(await GeocodeService.reverseGeocode(13.1, 80.23, { fetchImpl: f.fn, apiKey: '' }), null);
  assert.equal(f.urls.length, 0);
});
