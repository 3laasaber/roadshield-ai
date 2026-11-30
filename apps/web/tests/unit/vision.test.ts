import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { consentedLocation, parseVisionResponse, visionConfig } from '../../src/lib/vision.ts';

const payload = JSON.stringify({ kind: 'vision', status: 'ok', output: { damage_type: 'pothole' } });
const signature = createHmac('sha256', 'k').update(payload).digest('hex');

test('vision pilot is off unless the server explicitly enables it', () => {
  assert.equal(visionConfig({}).enabled, false);
  assert.equal(visionConfig({ VISION_PILOT_ENABLED: '1' }).enabled, false);
  assert.equal(visionConfig({ VISION_PILOT_ENABLED: 'true' }).enabled, true);
  assert.equal(visionConfig({ VISION_PILOT_ENABLED: 'true', AI_API_URL: 'https://x.example/' }).url, 'https://x.example');
});

test('only a signed vision response the database can verify is accepted', () => {
  assert.deepEqual(parseVisionResponse({ status: 'ok', reason: null, payload, signature }), { status: 'ok', reason: null, payload, signature });
  assert.equal(parseVisionResponse({ status: 'ok', payload }), null, 'unsigned');
  assert.equal(parseVisionResponse({ status: 'ok', payload, signature: 'nothex' }), null, 'malformed signature');
  assert.equal(parseVisionResponse({ status: 'manual_fallback', payload, signature }), null, 'status must match the signed payload');
  assert.equal(parseVisionResponse({ status: 'ok', payload: JSON.stringify({ kind: 'detector', status: 'ok' }), signature }), null, 'wrong kind');
  assert.equal(parseVisionResponse({ status: 'ok', payload: '{', signature }), null, 'payload not JSON');
  assert.equal(parseVisionResponse('nope'), null);
});

test('location is stored only with consent and valid coordinates', () => {
  assert.deepEqual(consentedLocation(false, '31.43', '31.66'), { lat: null, lon: null });
  assert.deepEqual(consentedLocation(true, '', '31.66'), { lat: null, lon: null });
  assert.deepEqual(consentedLocation(true, '91', '31.66'), { lat: null, lon: null });
  assert.deepEqual(consentedLocation(true, '31.4367891', '31.6671234'), { lat: 31.436789, lon: 31.667123 });
});
