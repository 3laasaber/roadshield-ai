import { Download, ImageUp, ScanSearch, Sparkles, Wallet } from 'lucide-react';
import { requireOrg, can } from '@/lib/session';
import { getAppDict } from '@/lib/i18n/server';
import { supabaseServer } from '@/lib/supabase/server';
import { date, num } from '@/lib/format';
import { Badge, Card, CardHeader, EmptyState, Field, Notice, PageHeader } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ui/client';
import { RpcForm } from '@/components/app/RpcForm';
import { analyzeRoadPhoto, deleteVisionAnalysis, reviewVisionAnalysis } from '@/lib/actions/vision';
import { VISION_DAMAGE, VISION_SEVERITY, visionConfig } from '@/lib/vision';

export const metadata = { title: 'AI triage pilot' };
type Output = { damage_type: string; severity: string; description: string; suggested_review_priority: string; uncertainty: string };
type Analysis = { id: string; image_path: string; status: 'ok' | 'manual_fallback'; reason: string | null; output: Output | null; model: string | null;
  analysis_version: string; provenance: string; created_at: string; location_consent: boolean };
type Review = { id: string; analysis_id: string; verdict: 'confirmed' | 'corrected' | 'rejected'; damage_type: string | null; severity: string | null;
  reviewer_note: string | null; repair_evidence_path: string | null; approved_for_memory: boolean; created_at: string };

export default async function Vision() {
  const { org } = await requireOrg();
  const { t, locale } = await getAppDict();
  const v = t.vision;
  const cfg = visionConfig();
  const sb = await supabaseServer();
  const [{ data: rows }, { data: budget }] = await Promise.all([
    sb.from('vision_analyses').select('id, image_path, status, reason, output, model, analysis_version, provenance, created_at, location_consent')
      .eq('org_id', org.org_id).order('created_at', { ascending: false }).limit(25),
    sb.from('vision_budgets').select('token_cap, tokens_used, tokens_reserved').eq('org_id', org.org_id).maybeSingle(),
  ]);
  const list = (rows ?? []) as Analysis[];
  const { data: revs } = list.length
    ? await sb.from('vision_reviews').select('id, analysis_id, verdict, damage_type, severity, reviewer_note, repair_evidence_path, approved_for_memory, created_at')
        .in('analysis_id', list.map((a) => a.id)).order('created_at', { ascending: false })
    : { data: [] };
  const reviews = (revs ?? []) as Review[];
  const paths = [...list.map((a) => a.image_path), ...reviews.map((r) => r.repair_evidence_path).filter((p): p is string => !!p)];
  const { data: signed } = paths.length ? await sb.storage.from('org-documents').createSignedUrls(paths, 600) : { data: [] };
  const url = new Map((signed ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl as string] as const));
  const canAnalyse = can.inspect(org.role);
  const canReview = can.engineer(org.role);
  const isOwner = can.owner(org.role);
  const b = budget as { token_cap: number; tokens_used: number; tokens_reserved: number } | null;
  const label = <K extends string>(m: Record<string, string>, k: K | null | undefined) => (k ? m[k] ?? k : '—');

  return (
    <>
      <PageHeader title={v.title} subtitle={v.subtitle} actions={<Badge tone="amber">{v.notice}</Badge>} />
      {!cfg.enabled ? <div className="mb-5" data-testid="vision-disabled"><Notice tone="amber">{v.disabled}</Notice></div> : null}
      <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
        {canAnalyse ? (
          <Card>
            <CardHeader title={v.analyse} icon={ImageUp} />
            <ActionForm action={analyzeRoadPhoto} errors={t.errors} resetOnSuccess className="grid gap-3 sm:grid-cols-2" testId="vision-analyse">
              <fieldset disabled={!cfg.enabled} className="contents">
                <input type="hidden" name="p_org" value={org.org_id} />
                <div className="sm:col-span-2"><Field label={v.photo} name="file" required><input id="file" name="file" type="file" required accept="image/jpeg,image/png" className="input py-1.5" /></Field></div>
                <label className="sm:col-span-2 flex items-start gap-2 text-sm"><input type="checkbox" name="p_location_consent" className="mt-1" />{v.consent}</label>
                <Field label={v.lat} name="p_lat"><input id="p_lat" name="p_lat" inputMode="decimal" className="input" /></Field>
                <Field label={v.lon} name="p_lon"><input id="p_lon" name="p_lon" inputMode="decimal" className="input" /></Field>
                <div className="sm:col-span-2 flex justify-end"><SubmitButton testId="vision-submit">{v.submit}</SubmitButton></div>
              </fieldset>
            </ActionForm>
            <p className="mt-3 text-xs text-ink-3">{v.privacy}</p>
          </Card>
        ) : null}
        <Card>
          <CardHeader title={v.budget} icon={Wallet} subtitle={v.budgetHelp} />
          <dl className="grid grid-cols-3 gap-3 text-sm" data-testid="vision-budget">
            <div><dt className="text-xs text-ink-3">{v.cap}</dt><dd className="tabular font-[600]">{num(b?.token_cap ?? 0, locale, 0)}</dd></div>
            <div><dt className="text-xs text-ink-3">{v.used}</dt><dd className="tabular font-[600]">{num(b?.tokens_used ?? 0, locale, 0)}</dd></div>
            <div><dt className="text-xs text-ink-3">{v.held}</dt><dd className="tabular font-[600]">{num(b?.tokens_reserved ?? 0, locale, 0)}</dd></div>
          </dl>
          {isOwner ? (
            <RpcForm rpc="set_vision_budget" t={t} hidden={{ p_org: org.org_id }} revalidate="/app/vision" className="mt-4 flex items-end gap-2" testId="vision-budget-form">
              <Field label={v.cap} name="p_token_cap"><input id="p_token_cap" name="p_token_cap" type="number" min={0} step={1000} defaultValue={b?.token_cap ?? 0} className="input" /></Field>
              <SubmitButton size="sm" variant="secondary">{v.setCap}</SubmitButton>
            </RpcForm>
          ) : null}
          {canAnalyse ? (
            <RpcForm rpc="expire_vision_reservations" t={t} hidden={{ p_org: org.org_id }} revalidate="/app/vision" className="mt-3">
              <SubmitButton size="sm" variant="secondary">{v.expire}</SubmitButton>
            </RpcForm>
          ) : null}
          {canReview ? (
            <a href={`/app/vision/export?org=${org.org_id}`} className="mt-4 inline-flex items-center gap-1.5 text-sm font-[600] text-brand hover:underline" data-testid="vision-export"><Download size={15} />{v.export}</a>
          ) : null}
          <p className="mt-3 text-xs text-ink-3">{v.memoryNote}</p>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title={v.recent} icon={ScanSearch} />
        {list.length === 0 ? <EmptyState compact icon={Sparkles} title={v.none} /> : (
          <ul className="divide-y divide-line" data-testid="vision-list">
            {list.map((a) => {
              const mine = reviews.filter((r) => r.analysis_id === a.id);
              const img = url.get(a.image_path);
              return (
                <li key={a.id} className="grid gap-4 py-4 lg:grid-cols-[180px_1fr_320px]">
                  <div>
                    {img ? <a href={img} target="_blank" rel="noreferrer"><img src={img} alt="" className="aspect-[4/3] w-full rounded-lg border border-line object-cover" /></a> : null}
                    <p className="mt-1 text-xs text-ink-3">{date(a.created_at, locale)}</p>
                  </div>
                  <div className="min-w-0 space-y-1.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={a.status === 'ok' ? 'blue' : 'amber'}>{v.status[a.status]}</Badge>
                      {a.status === 'manual_fallback' ? <span className="text-xs text-ink-3">{v.reason}: <code>{a.reason}</code></span> : null}
                      <span className="text-xs text-ink-3">{v.model}: {a.model ?? '—'} · {a.analysis_version}</span>
                    </div>
                    {a.output ? (
                      <>
                        <p><span className="text-ink-3">{v.damage}:</span> <b>{label(v.damageTypes, a.output.damage_type)}</b> · <span className="text-ink-3">{v.severity}:</span> {label(v.severities, a.output.severity)} · <span className="text-ink-3">{v.priority}:</span> {label(v.priorities, a.output.suggested_review_priority)}</p>
                        <p className="text-ink-2">{a.output.description}</p>
                        <p className="text-xs text-ink-3">{v.uncertainty}: {a.output.uncertainty}</p>
                      </>
                    ) : null}
                    {mine.length ? (
                      <ul className="mt-2 space-y-1 border-s-2 border-line ps-3 text-xs">
                        {mine.map((r) => (
                          <li key={r.id}>
                            <b>{v.verdicts[r.verdict]}</b>{r.damage_type ? ` · ${label(v.damageTypes, r.damage_type)}` : ''}{r.severity ? ` · ${label(v.severities, r.severity)}` : ''}
                            {r.approved_for_memory ? <Badge tone="green" className="ms-2">{v.memory}</Badge> : null}
                            {r.reviewer_note ? <span className="block text-ink-2">{r.reviewer_note}</span> : null}
                            {r.repair_evidence_path && url.get(r.repair_evidence_path) ? <a className="text-brand hover:underline" href={url.get(r.repair_evidence_path) ?? undefined} target="_blank" rel="noreferrer">{v.openEvidence}</a> : null}
                            <span className="ms-2 text-ink-3">{date(r.created_at, locale)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  <div className="space-y-3">
                    {canReview ? (
                      <ActionForm action={reviewVisionAnalysis} errors={t.errors} success={t.common.saved} resetOnSuccess className="grid gap-2 rounded-xl border border-line p-3" testId={`vision-review-${a.id}`}>
                        <input type="hidden" name="p_org" value={org.org_id} />
                        <input type="hidden" name="p_analysis" value={a.id} />
                        <select name="p_verdict" className="select h-8 text-xs" defaultValue="confirmed" aria-label={v.verdict}>
                          {Object.entries(v.verdicts).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                        <div className="grid grid-cols-2 gap-2">
                          <select name="p_damage_type" className="select h-8 text-xs" defaultValue={a.output?.damage_type ?? ''} aria-label={v.damage}>
                            <option value="">{v.damage}</option>
                            {VISION_DAMAGE.map((k) => <option key={k} value={k}>{v.damageTypes[k]}</option>)}
                          </select>
                          <select name="p_severity" className="select h-8 text-xs" defaultValue={a.output?.severity ?? ''} aria-label={v.severity}>
                            <option value="">{v.severity}</option>
                            {VISION_SEVERITY.map((k) => <option key={k} value={k}>{v.severities[k]}</option>)}
                          </select>
                        </div>
                        <input name="p_note" maxLength={500} className="input h-8 text-xs" placeholder={v.note} />
                        <label className="text-xs text-ink-3">{v.evidence}<input name="evidence" type="file" accept="image/jpeg,image/png" className="input mt-1 py-1 text-xs" /></label>
                        <label className="flex items-start gap-2 text-xs"><input type="checkbox" name="p_approve_for_memory" className="mt-0.5" />{v.approve}</label>
                        <SubmitButton size="sm">{v.saveReview}</SubmitButton>
                      </ActionForm>
                    ) : null}
                    {isOwner ? (
                      <ActionForm action={deleteVisionAnalysis} errors={t.errors} success={t.common.saved} testId={`vision-delete-${a.id}`}>
                        <input type="hidden" name="p_analysis" value={a.id} />
                        <SubmitButton size="sm" variant="secondary">{v.deleteRecord}</SubmitButton>
                      </ActionForm>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
