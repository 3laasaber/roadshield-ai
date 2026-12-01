import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Approved (human-verified) examples only: labels and private storage paths, never image bytes. */
export async function GET(req: NextRequest) {
  const org = req.nextUrl.searchParams.get('org') ?? '';
  if (!UUID.test(org)) return NextResponse.json({ error: 'INVALID_INPUT' }, { status: 400 });
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc('export_vision_approved_dataset', { p_org: org });
  if (error) return NextResponse.json({ error: /^[A-Z_]+$/.test(error.message) ? error.message : 'generic' }, { status: 403 });
  const body = JSON.stringify({
    exported_at: new Date().toISOString(),
    note: 'Human-approved review labels for retrieval-assisted memory. Not a trained-model dataset card; no accuracy claim.',
    rows: data ?? [],
  }, null, 2);
  return new NextResponse(body, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="vision-approved-${org.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.json"`,
      'cache-control': 'no-store',
    },
  });
}
