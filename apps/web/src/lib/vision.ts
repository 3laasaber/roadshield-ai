/**
 * Anthropic vision pilot — shared, dependency-free helpers (safe to unit test).
 * The feature is OFF unless the server sets VISION_PILOT_ENABLED=true. The AI service URL is the
 * same public endpoint the mobile app uses; no secret lives in the web app.
 */
export const VISION_DAMAGE = ['pothole', 'crack', 'alligator_crack', 'surface_damage', 'none_visible', 'unclear'] as const;
export const VISION_SEVERITY = ['low', 'moderate', 'high', 'unclear'] as const;
export const VISION_PRIORITY = ['routine', 'elevated', 'urgent_review'] as const;
export const VISION_IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
export const VISION_MAX_BYTES = 4 * 1024 * 1024;

export function visionConfig(env: Record<string, string | undefined> = process.env) {
  const url = (env.AI_API_URL ?? env.NEXT_PUBLIC_AI_API_URL ?? 'https://roadshield-vision-api.vercel.app').trim().replace(/\/+$/, '');
  return { enabled: env.VISION_PILOT_ENABLED === 'true' && /^https?:\/\//.test(url), url };
}

export type VisionServiceResponse = {
  status: 'ok' | 'manual_fallback';
  reason: string | null;
  payload: string;
  signature: string;
};

/** Accepts only a response the database can verify (signed payload). Anything else is null. */
export function parseVisionResponse(body: unknown): VisionServiceResponse | null {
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

/** Location is kept only with explicit consent and valid coordinates; otherwise both are null. */
export function consentedLocation(consent: boolean, lat: string, lon: string): { lat: number | null; lon: number | null } {
  const la = Number(lat), lo = Number(lon);
  if (!consent || lat.trim() === '' || lon.trim() === '' || !Number.isFinite(la) || !Number.isFinite(lo)
      || la < -90 || la > 90 || lo < -180 || lo > 180) return { lat: null, lon: null };
  return { lat: Math.round(la * 1e6) / 1e6, lon: Math.round(lo * 1e6) / 1e6 };
}
