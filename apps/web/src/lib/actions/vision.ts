'use server';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { getAppDict } from '@/lib/i18n/server';
import type { ActionResult } from '@/components/ui/client';
import { consentedLocation, parseVisionResponse, VISION_DAMAGE, VISION_IMAGE_TYPES, VISION_MAX_BYTES, VISION_SEVERITY, visionConfig } from '@/lib/vision';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = 'org-documents';
const code = (m: string) => (/^[A-Z_]+$/.test(m) ? m : 'generic');

/**
 * Uploads a road photo to the org's private folder, asks the AI service for a SIGNED triage
 * suggestion with the user's own session token, then records it through the signature-verifying
 * RPC. A failure removes the uploaded object, so nothing unrecorded stays in storage.
 */
export async function analyzeRoadPhoto(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const cfg = visionConfig();
  if (!cfg.enabled) return { ok: false, error: 'VISION_DISABLED' };
  const org = String(form.get('p_org') ?? '');
  const file = form.get('file');
  if (!UUID.test(org) || !(file instanceof File)) return { ok: false, error: 'INVALID_INPUT' };
  const ext = VISION_IMAGE_TYPES[file.type];
  if (!ext || file.size === 0 || file.size > VISION_MAX_BYTES) return { ok: false, error: 'UPLOAD_FAILED' };
  const consent = form.get('p_location_consent') === 'on';
  const loc = consentedLocation(consent, String(form.get('p_lat') ?? ''), String(form.get('p_lon') ?? ''));

  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: { session } } = await sb.auth.getSession();
  if (!user || !session?.access_token) return { ok: false, error: 'NOT_AUTHENTICATED' };

  const clientId = crypto.randomUUID();
  const path = `${org}/${user.id}/vision-${clientId}.${ext}`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: file.type, upsert: false });
  if (up.error) return { ok: false, error: 'UPLOAD_FAILED' };
  const discard = async (error: string): Promise<ActionResult> => {
    await sb.storage.from(BUCKET).remove([path]);
    return { ok: false, error };
  };

  const body = new FormData();
  body.append('image', new Blob([bytes], { type: file.type }), `road.${ext}`);
  body.append('org_id', org);
  body.append('client_id', clientId);
  if (loc.lat !== null && loc.lon !== null) { body.append('lat', String(loc.lat)); body.append('lon', String(loc.lon)); }
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/v1/vision/analyze`, {
      method: 'POST', body, headers: { Authorization: `Bearer ${session.access_token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(45_000), cache: 'no-store',
    });
  } catch {
    return discard('VISION_UNAVAILABLE');
  }
  if (res.status === 429) return discard('RATE_LIMITED');
  if (!res.ok) return discard('VISION_UNAVAILABLE');
  const parsed = parseVisionResponse(await res.json().catch(() => null));
  if (!parsed) return discard('VISION_UNSIGNED');

  const { error } = await sb.rpc('record_vision_analysis_signed', {
    p_org: org, p_client_id: clientId, p_image_path: path, p_location_consent: consent,
    p_lat: loc.lat, p_lon: loc.lon, p_payload: parsed.payload, p_signature: parsed.signature,
  });
  if (error) return discard(code(error.message));
  revalidatePath('/app/vision');
  const { t } = await getAppDict();
  return { ok: true, message: parsed.status === 'ok' ? t.vision.recorded : t.vision.recordedManual };
}

/** Append-only human review; an optional "after repair" photo goes to the org's private folder. */
export async function reviewVisionAnalysis(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const org = String(form.get('p_org') ?? '');
  const id = String(form.get('p_analysis') ?? '');
  const verdict = String(form.get('p_verdict') ?? '');
  const damage = String(form.get('p_damage_type') ?? '');
  const severity = String(form.get('p_severity') ?? '');
  const note = String(form.get('p_note') ?? '').trim().slice(0, 500);
  const approve = form.get('p_approve_for_memory') === 'on';
  if (!UUID.test(org) || !UUID.test(id) || !['confirmed', 'corrected', 'rejected'].includes(verdict)) return { ok: false, error: 'INVALID_INPUT' };
  if (damage && !(VISION_DAMAGE as readonly string[]).includes(damage)) return { ok: false, error: 'INVALID_INPUT' };
  if (severity && !(VISION_SEVERITY as readonly string[]).includes(severity)) return { ok: false, error: 'INVALID_INPUT' };
  if (verdict === 'corrected' && !damage) return { ok: false, error: 'LABEL_REQUIRED' };

  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, error: 'NOT_AUTHENTICATED' };
  let evidence: string | null = null;
  const file = form.get('evidence');
  if (file instanceof File && file.size > 0) {
    const ext = VISION_IMAGE_TYPES[file.type];
    if (!ext || file.size > VISION_MAX_BYTES) return { ok: false, error: 'UPLOAD_FAILED' };
    evidence = `${org}/${user.id}/vision-repair-${crypto.randomUUID()}.${ext}`;
    const up = await sb.storage.from(BUCKET).upload(evidence, new Uint8Array(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (up.error) return { ok: false, error: 'UPLOAD_FAILED' };
  }
  const { error } = await sb.rpc('review_vision_analysis', {
    p_analysis: id, p_verdict: verdict, p_damage_type: damage || null, p_severity: severity || null,
    p_note: note || null, p_repair_evidence_path: evidence, p_approve_for_memory: approve && verdict !== 'rejected',
  });
  if (error) {
    if (evidence) await sb.storage.from(BUCKET).remove([evidence]);
    return { ok: false, error: code(error.message) };
  }
  revalidatePath('/app/vision');
  return { ok: true };
}

/** Owner deletion: the RPC removes the record (reviews cascade); then the private objects go. */
export async function deleteVisionAnalysis(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const id = String(form.get('p_analysis') ?? '');
  if (!UUID.test(id)) return { ok: false, error: 'INVALID_INPUT' };
  const sb = await supabaseServer();
  const [{ data: a }, { data: r }] = await Promise.all([
    sb.from('vision_analyses').select('image_path').eq('id', id).maybeSingle(),
    sb.from('vision_reviews').select('repair_evidence_path').eq('analysis_id', id),
  ]);
  const { error } = await sb.rpc('delete_vision_analysis', { p_analysis: id });
  if (error) return { ok: false, error: code(error.message) };
  const paths = [a?.image_path, ...((r ?? []) as { repair_evidence_path: string | null }[]).map((x) => x.repair_evidence_path)]
    .filter((p): p is string => !!p);
  // Storage policies only let the uploader delete; objects left behind are unreadable once their record is gone.
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  revalidatePath('/app/vision');
  return { ok: true };
}
