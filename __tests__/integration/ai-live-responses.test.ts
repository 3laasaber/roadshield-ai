/**
 * Phone-side AI flows against REAL production responses (recorded 2026-12-07):
 * - citizen analysis (/v1/analyze, trained detector): request shape and signed-result parsing
 * - Field Vision (/v1/vision/analyze, Anthropic pilot): request shape, parsing, and the whole
 *   offline-outbox path (upload -> analyze -> record signed result) including failure handling.
 * Network, storage, Supabase and the on-device DB are fakes; the response bodies are real.
 */
type Row = { id: string; user_id: string; kind: string; label: string; payload: string; status: string; attempts: number; last_error: string | null; next_attempt_at: number; created_at: number };

const MOCK_UID = 'b51084eb-81cf-4c4b-9ea1-d8ccd1190c33';
const mockRows = new Map<string, Row>();
const mockFiles = new Set<string>();
let mockNextId = 0;

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => `2FBA8AC3-807B-4D9D-8056-BAE9499AB8${String(++mockNextId).padStart(2, '0')}`) }));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getUser: jest.fn(async () => ({ data: { user: { id: 'b51084eb-81cf-4c4b-9ea1-d8ccd1190c33' } } })),
      getSession: jest.fn(async () => ({ data: { session: { access_token: 'test-access-token' } } })),
    },
    rpc: jest.fn(),
  },
}));
jest.mock('@/lib/api/storage', () => ({ uploadJpeg: jest.fn(async (_b: string, path: string) => path) }));
jest.mock('@/lib/images', () => ({ fileExists: jest.fn((uri: string) => mockFiles.has(uri)) }));
jest.mock('@/lib/offline/db', () => ({
  getDb: jest.fn(async () => ({
    runAsync: async (sql: string, ...a: unknown[]) => {
      if (sql.startsWith('INSERT INTO field_outbox')) {
        const [id, user_id, kind, label, payload, created_at] = a as [string, string, string, string, string, number];
        mockRows.set(id, { id, user_id, kind, label, payload, status: 'queued', attempts: 0, last_error: null, next_attempt_at: 0, created_at });
      } else if (sql.includes("SET status = 'sent'")) {
        mockRows.get(a[0] as string)!.status = 'sent';
      } else if (sql.includes('attempts = attempts + 1')) {
        const [last_error, status, next, id] = a as [string, string, number, string];
        const r = mockRows.get(id)!;
        Object.assign(r, { attempts: r.attempts + 1, last_error, status, next_attempt_at: next });
      }
    },
    getAllAsync: async () => [...mockRows.values()].filter((r) => r.status !== 'sent'),
    getFirstAsync: async () => null,
  })),
}));

import live from '../fixtures/ai-live-responses.json';
import { analyzeImage, analyzeVision } from '@/lib/ai';
import { uploadJpeg } from '@/lib/api/storage';
import { supabase } from '@/lib/supabase';
import { enqueue, flushOutbox, useOutbox } from '@/lib/offline/fieldOutbox';

const ORG = '57a290e1-6b96-4443-aa5d-423c1a10a2bd';
const PHOTO = 'file:///var/mobile/Containers/Data/Application/X/Documents/drafts/vision-1/photo.jpg';
const rpc = supabase.rpc as jest.Mock;
const upload = uploadJpeg as jest.Mock;
const realFetch = global.fetch;
const realFormData = global.FormData;
// React Native's FormData keeps `{ uri, name, type }` file parts as objects in `_parts`
// (Node's FormData would stringify them); mirror RN so the test sees what the phone sends.
class RNFormData { _parts: [string, unknown][] = []; append(k: string, v: unknown) { this._parts.push([k, v]); } }
beforeAll(() => { global.FormData = RNFormData as unknown as typeof FormData; });
let calls: { url: string; init: RequestInit }[] = [];

function respond(status: number, body: unknown) {
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
  }) as unknown as typeof fetch;
}
const parts = (init: RequestInit) => (init.body as unknown as { _parts: [string, unknown][] })._parts;
const settle = async () => { for (let n = 0; n < 50 && useOutbox.getState().syncing; n++) await new Promise((r) => setTimeout(r, 0)); };

beforeEach(() => {
  calls = [];
  mockRows.clear();
  mockFiles.clear();
  rpc.mockReset();
  upload.mockClear();
});
afterAll(() => { global.fetch = realFetch; global.FormData = realFormData; });

describe('citizen AI analysis (trained detector)', () => {
  it('sends the photo the way iOS does and parses the real signed response', async () => {
    respond(200, live.citizen);
    const out = await analyzeImage(PHOTO);
    expect(calls[0]!.url).toMatch(/\/v1\/analyze$/);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer test-access-token');
    const image = parts(calls[0]!.init).find(([k]) => k === 'image')![1] as { uri: string; type: string };
    expect(image).toMatchObject({ uri: PHOTO, type: 'image/jpeg' });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.analysis.payload).toBe(live.citizen.payload); // forwarded unchanged for DB verification
      expect(out.analysis.signature).toMatch(/^[0-9a-f]{64}$/);
      expect(out.analysis.modelName).toBeTruthy();
      expect(Array.isArray(out.analysis.detections)).toBe(true);
    }
  });

  it('reports the service as unavailable instead of inventing a result', async () => {
    respond(503, { detail: 'model_not_loaded' });
    expect(await analyzeImage(PHOTO)).toEqual({ kind: 'unavailable', reason: 'model_not_loaded' });
  });
});

describe('Field Vision (Anthropic pilot)', () => {
  it('parses the real production response', async () => {
    respond(200, live.vision);
    const signed = await analyzeVision(PHOTO, ORG, 'C1D2', null);
    expect(signed).toEqual({ status: 'ok', reason: null, payload: live.vision.payload, signature: live.vision.signature });
    const p = parts(calls[0]!.init);
    expect(p.find(([k]) => k === 'org_id')![1]).toBe(ORG);
    expect(p.find(([k]) => k === 'client_id')![1]).toBe('C1D2');
    expect(p.some(([k]) => k === 'lat' || k === 'lon')).toBe(false); // no consent -> no location
  });

  it('outbox: uploads, analyzes, records the signed result and marks the item sent', async () => {
    mockFiles.add(PHOTO);
    respond(200, live.vision);
    rpc.mockResolvedValue({ data: 'analysis-id', error: null });
    const id = await enqueue('vision', 'AI triage', { org_id: ORG, photo: PHOTO, location_consent: false, latitude: null, longitude: null });
    await settle();
    expect(upload).toHaveBeenCalledWith('org-documents', `${ORG}/${MOCK_UID}/vision-${id}.jpg`, PHOTO);
    expect(rpc).toHaveBeenCalledWith('record_vision_analysis_signed', expect.objectContaining({
      p_org: ORG, p_client_id: id, p_payload: live.vision.payload, p_signature: live.vision.signature, p_location_consent: false, p_lat: null, p_lon: null,
    }));
    expect(mockRows.get(id)!.status).toBe('sent');
  });

  it('outbox: a service outage stays queued for retry; nothing is recorded', async () => {
    mockFiles.add(PHOTO);
    respond(502, {});
    const id = await enqueue('vision', 'AI triage', { org_id: ORG, photo: PHOTO, location_consent: false });
    await settle();
    expect(rpc).not.toHaveBeenCalled();
    expect(mockRows.get(id)).toMatchObject({ status: 'queued', last_error: 'VISION_UNAVAILABLE' });
  });

  it('outbox: an unsigned response is never recorded and stops for review', async () => {
    mockFiles.add(PHOTO);
    respond(200, { ...live.vision, signature: undefined });
    const id = await enqueue('vision', 'AI triage', { org_id: ORG, photo: PHOTO, location_consent: false });
    await settle();
    expect(rpc).not.toHaveBeenCalled();
    expect(mockRows.get(id)).toMatchObject({ status: 'failed', last_error: 'VISION_UNSIGNED' });
  });

  it('outbox: location goes to the service and DB only with consent', async () => {
    mockFiles.add(PHOTO);
    respond(200, live.vision);
    rpc.mockResolvedValue({ data: 'analysis-id', error: null });
    await enqueue('vision', 'AI triage', { org_id: ORG, photo: PHOTO, location_consent: true, latitude: 31.4367891, longitude: 31.6671234 });
    await settle();
    const p = parts(calls[0]!.init);
    expect(p.find(([k]) => k === 'lat')![1]).toBe('31.436789');
    expect(rpc).toHaveBeenCalledWith('record_vision_analysis_signed', expect.objectContaining({ p_location_consent: true, p_lat: 31.436789, p_lon: 31.667123 }));
  });
});
