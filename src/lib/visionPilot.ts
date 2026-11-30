/**
 * Anthropic vision pilot (field app). OFF unless the build sets EXPO_PUBLIC_VISION_PILOT=true.
 * No key or secret is in the app: the phone sends the photo to the RoadShield AI service with the
 * user's own session token; the service signs the result and the database verifies the signature.
 */
export const isVisionPilotEnabled = (process.env.EXPO_PUBLIC_VISION_PILOT ?? '').trim() === 'true';

export type VisionSigned = { status: 'ok' | 'manual_fallback'; reason: string | null; payload: string; signature: string };

/** Accepts only a response the database can verify (signed vision payload). Anything else is null. */
export function parseVisionResponse(body: unknown): VisionSigned | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.status !== 'ok' && b.status !== 'manual_fallback') return null;
  if (typeof b.payload !== 'string' || typeof b.signature !== 'string' || !/^[0-9a-f]{64}$/i.test(b.signature)) return null;
  try {
    const p = JSON.parse(b.payload) as Record<string, unknown>;
    if (p.kind !== 'vision' || p.status !== b.status) return null;
  } catch {
    return null;
  }
  return { status: b.status, reason: typeof b.reason === 'string' ? b.reason : null, payload: b.payload, signature: b.signature };
}

/** Location travels only with explicit consent and valid coordinates. */
export function consentedCoords(consent: boolean, lat: number | null | undefined, lon: number | null | undefined) {
  if (!consent || lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)
      || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}
