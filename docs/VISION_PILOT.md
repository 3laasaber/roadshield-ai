# Anthropic vision pilot (alternative to custom detector training)

Status (30 Nov 2026): **implemented end to end and switched OFF by default.** No real Anthropic
call has been made, no key exists anywhere in the repository, and none of the vision migrations
are applied to any live database. This is **not** a RoadShield-trained model and **no accuracy
claim is made or allowed** until the evaluation at the end of this page is done.

## How it works

```
phone (field app, offline outbox) ──┐
                                    ├─ photo → Supabase Storage org-documents/<org>/<uid>/vision-<id>.jpg (private)
web (RoadShield OS /app/vision) ────┘
        │  POST /v1/vision/analyze  (user's own Supabase session token, org_id, client_id)
        ▼
AI service (services/ai, FastAPI)
  · verifies the session, redacts faces/plates, strips metadata, downscales
  · reserves tokens in Postgres (as the caller) → refuses when no cap / cap reached
  · Claude Messages API via the official `anthropic` SDK: structured JSON output, effort "low",
    no SDK retries, refusal / truncation → manual fallback
  · settles the real usage with an HMAC only the service can produce
  · returns a SIGNED payload (status ok | manual_fallback)
        ▼
record_vision_analysis_signed (Postgres) verifies the HMAC, binds user + org + client_id,
rejects >24 h old payloads, stores the ORIGINAL output immutably.
        ▼
Engineers review (append-only), optionally add an after-repair photo and approve the case
for "memory". Approved cases of the SAME organisation are retrieved as quoted, untrusted
context for later analyses (retrieval-assisted memory — not retraining).
```

| Piece | Path |
|---|---|
| Provider, schema, budget, dedupe | `services/ai/app/vision.py` |
| DB budget ledger + case retrieval (caller's token, no service key) | `services/ai/app/vision_db.py` |
| Endpoint | `services/ai/app/main.py` → `POST /v1/vision/analyze` |
| Settings (all off by default) | `services/ai/app/config.py` (`AI_VISION_*`, `AI_ANTHROPIC_*`) |
| Tables, RLS, RPCs, storage policies | `supabase/migrations/20261130100000…`, `…100100…`, `…100200…` |
| Web page, actions, export | `apps/web/src/app/app/vision/`, `apps/web/src/lib/actions/vision.ts`, `apps/web/src/lib/vision.ts` |
| Field app screen + offline outbox | `src/app/field/vision.tsx`, `src/lib/offline/fieldOutbox.ts` (`kind: 'vision'`), `src/lib/visionPilot.ts` |

## Safety properties (enforced in code, covered by tests)
- **No key outside the AI service.** The web app and the phone never see it. The AI service holds no
  Supabase service-role key either: every DB call runs as the signed-in user, so RLS decides.
- **Fail closed.** No cap row, cap 0, a DB error, a cross-tenant request, a missing signing secret or a
  missing model ID → no paid call, an honest `manual_fallback` record with its reason.
- **Signed provenance.** Only rows produced by the service can be recorded (`provenance = service_signed`).
- **Budget cannot be gamed by clients.** Reservations are rows; only a service-signed settlement releases
  them; stale ones are charged in full (`expire_vision_reservations`).
- **Privacy.** Faces/plates blurred and EXIF removed before sending; location stored only with explicit
  consent and sent to the model only if `AI_VISION_SEND_COARSE_LOCATION=true` (rounded ~1 km).
  Photos are in a private bucket; members read only objects their own org's records reference.
- **No fabricated measurements.** The output schema has no depth, size, confidence or safety fields;
  extra fields make the result malformed → manual fallback.
- **Deletion and export.** Owners delete a record and its photos; engineers export approved labels as JSON.

## Secure setup (owner, in this order — staging first)
1. **Review and merge** PR #1. Nothing below happens automatically.
2. **Apply the three vision migrations to a staging Supabase project**, then run the SQL suites there.
   Do not apply to production until staging has been checked.
3. **AI service host (Vercel project `roadshield-vision-api`)** → Settings → Environment Variables
   (`https://vercel.com/<team>/roadshield-vision-api/settings/environment-variables`). Mark secrets
   *Sensitive*:
   - `AI_ANTHROPIC_API_KEY` — secret, from the Anthropic Console. Never commit or paste it anywhere else.
   - `AI_VISION_MODEL` — a current vision-capable Claude model ID. The current default Opus is
     `claude-opus-5-5`; `claude-sonnet-5-5` and `claude-haiku-5-5` are lower-cost options. Choose by
     running the evaluation below, not by assumption.
   - `AI_VISION_EFFORT=low` (default), `AI_VISION_MAX_OUTPUT_TOKENS=1500` (default).
   - `AI_SIGNING_SECRET` must already match `app_private.settings.ai_signing_secret` in the database.
   - Keep `AI_REQUIRE_AUTH=true`. Set `AI_VISION_ENABLED=true` last.
   - The Vercel project currently deploys from branch `deploy/roadshield-vercel-ai-demo`
     (see `services/ai/VERCEL_AI_DEPLOY.md`); that branch must be updated with this code
     (it now depends on the `anthropic` package) before the endpoint exists there.
4. **Per-organisation cap.** The owner sets a token cap on `/app/vision`. 0 keeps everything off.
5. **Web (Vercel project `roadshield-ai`)**: `VISION_PILOT_ENABLED=true`, optionally `AI_API_URL`
   (defaults to `https://roadshield-vision-api.vercel.app`).
6. **Field app**: build with `EXPO_PUBLIC_VISION_PILOT=true` (EAS environment variable or `eas.json`
   profile `env`). It is public configuration, not a secret.

## iOS / Android build (prepared, not triggered)
No native module was added (camera, image picker, file system and SQLite were already in the app),
so the existing build paths work unchanged:
- Local check: `npm run validate` (typecheck, Jest, iOS + Android bundle export).
- iOS: `.github/workflows/ios-build.yml` (unsigned IPA on `main` or manual run) or
  `npx eas-cli@latest build --platform ios --profile preview` with `EXPO_PUBLIC_VISION_PILOT=true`.
  EAS builds can cost money on paid plans — the owner decides when to run one.
- Android: `.github/workflows/android-apk.yml`.

## Evaluation before any accuracy claim
Held-out real road photos from the pilot area (never used as memory examples), labelled
independently by two staff. Report per-class precision/recall, agreement on severity and priority,
the manual-fallback rate and reasons, tokens per photo, with model ID, `analysis_version` and date.
Until then the UI says "AI suggestion from a third-party model — staff must review".

## Proposed wording for #13 / #15 (issues not edited from this session)
> Pilot acceptance evaluates the Anthropic vision API with human review against a held-out real
> photo set, instead of requiring custom model training. Training remains optional. Neither issue
> is complete.

## Known limits
- Face/plate redaction is best-effort OpenCV; review before real-photo pilots.
- The service's dedupe cache and per-user rate limit are per process (Vercel instances do not share
  them); the DB budget is the authoritative spend control.
- Memory retrieval is by organisation and recency (no embeddings); it can be extended later.
