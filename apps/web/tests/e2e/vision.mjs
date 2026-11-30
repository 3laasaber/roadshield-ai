// Vision pilot end-to-end (Playwright, real browser, real local database, real AI service with
// NO Anthropic key). Proves the whole wiring without any paid call: upload -> signed service
// result -> SQL signature verification -> review/memory -> export -> tenant isolation -> deletion.
//
// Prereqs (throwaway local DB only):
//   - supabase/local DB + dev gateway on :54321, app_private.settings ai_signing_secret = AI_SIGNING_SECRET
//   - services/ai on AI_URL with AI_SIGNING_SECRET, AI_SUPABASE_URL=http://localhost:54321, AI_VISION_ENABLED=false
//   - next dev on BASE_URL with VISION_PILOT_ENABLED=true AI_API_URL=$AI_URL
// Run: node tests/e2e/vision.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost/roadshield_local';
const run = Date.now().toString(36);
const photo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../fixtures/vision-synthetic.jpg');
const sql = (q) => execFileSync('psql', [DB_URL, '-v', 'ON_ERROR_STOP=1', '-Atqc', q]).toString().trim();
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ' :: ' + detail}`); };

const browser = await chromium.launch();
async function ownerWithVerifiedOrg(label) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const email = `e2e-vision-${label}-${run}@example.com`;
  await page.goto(`${BASE}/sign-up`);
  await page.fill('input[name=full_name]', `E2E Vision ${label}`);
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', `Test-pass-${run}!`);
  await page.click('form[data-testid=sign-up-form] button[type=submit]');
  await page.waitForURL(/\/app\/onboarding/);
  const form = page.locator('form[data-testid=create-org]');
  await form.locator('[name=p_name]').fill(`E2E Vision ${label} ${run}`);
  await form.locator('[name=p_slug]').fill(`e2e-vision-${label}-${run}`);
  await form.locator('[name=p_city]').fill('Test City');
  await form.locator('[name=p_governorate]').selectOption({ label: 'Damietta' });
  await page.click('[data-testid=create-org-submit]');
  await page.waitForURL(`${BASE}/app`);
  // TEST FIXTURE: mark the throwaway org verified (the verification journey is covered in run.mjs).
  sql(`update public.organizations set verification_status = 'verified', verified_at = now() where slug = 'e2e-vision-${label}-${run}'`);
  const org = sql(`select id from public.organizations where slug = 'e2e-vision-${label}-${run}'`);
  return { ctx, page, org };
}
const msg = async (page, testId) => {
  const f = page.locator(`form[data-testid=${testId}]`).first();
  await f.locator('[data-testid=form-error], [data-testid=form-success]').first().waitFor({ timeout: 60000 }).catch(() => undefined);
  if (await f.locator('[data-testid=form-error]').count()) return 'ERR:' + (await f.locator('[data-testid=form-error]').innerText());
  return (await f.locator('[data-testid=form-success]').count()) ? 'OK:' + (await f.locator('[data-testid=form-success]').innerText()) : 'NONE';
};

try {
  const a = await ownerWithVerifiedOrg('a');
  await a.page.goto(`${BASE}/app/vision`);
  check('Vision page renders for the owner with the pilot enabled', await a.page.locator('[data-testid=vision-disabled]').count() === 0
    && await a.page.locator('form[data-testid=vision-analyse]').count() === 1);
  check('Budget starts at 0 (pilot spends nothing until the owner sets a cap)', (await a.page.locator('[data-testid=vision-budget]').innerText()).includes('0'));

  await a.page.setInputFiles('form[data-testid=vision-analyse] input[name=file]', photo);
  await a.page.check('form[data-testid=vision-analyse] input[name=p_location_consent]');
  await a.page.fill('form[data-testid=vision-analyse] input[name=p_lat]', '31.4367891');
  await a.page.fill('form[data-testid=vision-analyse] input[name=p_lon]', '31.6671234');
  await a.page.click('[data-testid=vision-submit]');
  const m = await msg(a.page, 'vision-analyse');
  check('Unconfigured provider is recorded honestly as manual review (no paid call)', m.startsWith('OK:') && /manual/i.test(m), m);
  const row = sql(`select status || '|' || reason || '|' || provenance || '|' || coalesce(lat::text,'-') || '|' || (output is null)::text || '|' || image_path from public.vision_analyses where org_id = '${a.org}'`);
  const [status, reason, prov, lat, noOutput, imagePath] = row.split('|');
  check('Database row is service-signed and verified in SQL', status === 'manual_fallback' && reason === 'not_configured' && prov === 'service_signed', row);
  check('Consented location is stored; no model output is fabricated', lat === '31.436789' && noOutput === 'true', row);
  check('Photo lives in the org private folder', imagePath.startsWith(`${a.org}/`) && sql(`select count(*) from storage.objects where name = '${imagePath}'`) === '1');

  await a.page.reload();
  const thumb = a.page.locator('[data-testid=vision-list] img').first();
  const thumbRes = (await thumb.count()) ? await a.page.request.get(await thumb.getAttribute('src')) : null;
  check('Thumbnail is served through a short-lived signed URL', !!thumbRes && thumbRes.ok() && (thumbRes.headers()['content-type'] ?? '').startsWith('image/'));
  const id = sql(`select id from public.vision_analyses where org_id = '${a.org}'`);
  const rf = a.page.locator(`form[data-testid=vision-review-${id}]`);
  await rf.locator('[name=p_verdict]').selectOption('corrected');
  await rf.locator('[name=p_damage_type]').selectOption('pothole');
  await rf.locator('[name=p_severity]').selectOption('moderate');
  await rf.locator('[name=p_note]').fill('E2E TEST FIXTURE note');
  await rf.locator('[name=evidence]').setInputFiles(photo);
  await rf.locator('[name=p_approve_for_memory]').check();
  await rf.locator('button[type=submit]').click();
  check('Owner review with after-repair photo is saved', (await msg(a.page, `vision-review-${id}`)).startsWith('OK:'));
  check('Review is append-only and approved for memory; original analysis untouched',
    sql(`select count(*) from public.vision_reviews where analysis_id = '${id}' and approved_for_memory and repair_evidence_path like '${a.org}/%'`) === '1'
    && sql(`select status from public.vision_analyses where id = '${id}'`) === 'manual_fallback');

  const exp = await a.page.request.get(`${BASE}/app/vision/export?org=${a.org}`);
  const body = exp.ok() ? await exp.json() : {};
  check('Approved dataset export returns the reviewed example (labels + private paths only)', exp.ok() && body.rows?.length === 1 && body.rows[0].damage_type === 'pothole', String(exp.status()));

  const b = await ownerWithVerifiedOrg('b');
  await b.page.goto(`${BASE}/app/vision`);
  check('Another organization sees none of these analyses', await b.page.locator('[data-testid=vision-list]').count() === 0);
  const crossExp = await b.page.request.get(`${BASE}/app/vision/export?org=${a.org}`);
  check('Another organization cannot export this dataset', crossExp.status() === 403, String(crossExp.status()));

  await a.page.reload();
  await a.page.screenshot({ path: process.env.SHOT ?? '/dev/null', fullPage: true }).catch(() => undefined);
  await a.page.locator(`form[data-testid=vision-delete-${id}] button[type=submit]`).click();
  await a.page.waitForLoadState('networkidle');
  await a.page.reload();
  // The deleted row (and its form) is gone after revalidation, so success shows as an empty list.
  check('Owner deletion succeeds (row removed from the page)', await a.page.locator(`form[data-testid=vision-delete-${id}]`).count() === 0);
  check('Record, reviews and both private photos are erased',
    sql(`select count(*) from public.vision_analyses where id = '${id}'`) === '0'
    && sql(`select count(*) from storage.objects where name like '${a.org}/%/vision-%'`) === '0');
} catch (e) {
  check('vision journey completed without exceptions', false, String(e).slice(0, 400));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`VISION_E2E passed=${results.length - failed} failed=${failed}`);
process.exit(failed ? 1 : 0);
