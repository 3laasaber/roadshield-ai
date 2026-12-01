import { consentedCoords, parseVisionResponse } from '@/lib/visionPilot';

const payload = JSON.stringify({ kind: 'vision', status: 'manual_fallback', output: null });
const signature = 'a'.repeat(64);

describe('vision pilot client', () => {
  it('accepts only a signed vision payload the database can verify', () => {
    expect(parseVisionResponse({ status: 'manual_fallback', reason: 'not_configured', payload, signature }))
      .toEqual({ status: 'manual_fallback', reason: 'not_configured', payload, signature });
    expect(parseVisionResponse({ status: 'manual_fallback', payload })).toBeNull();
    expect(parseVisionResponse({ status: 'ok', payload, signature })).toBeNull();
    expect(parseVisionResponse({ status: 'ok', payload: JSON.stringify({ kind: 'detector', status: 'ok' }), signature })).toBeNull();
    expect(parseVisionResponse({ status: 'ok', payload: '{', signature })).toBeNull();
    expect(parseVisionResponse(null)).toBeNull();
  });

  it('sends location only with consent and valid coordinates', () => {
    expect(consentedCoords(false, 31.4, 31.6)).toBeNull();
    expect(consentedCoords(true, null, 31.6)).toBeNull();
    expect(consentedCoords(true, 120, 31.6)).toBeNull();
    expect(consentedCoords(true, 31.4367891, 31.6671234)).toEqual({ lat: 31.436789, lon: 31.667123 });
  });
});
