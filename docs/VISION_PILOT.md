# Anthropic vision pilot (alternative to custom detector training)

Status: **server provider + mocked tests + additive migration only.** Web/mobile wiring, DB wiring of the
service, and any real call are NOT done. Nothing here is a RoadShield-trained model, and **no accuracy
claim is made or allowed** until the evaluation below is done.

## What exists
| Piece | Path |
|---|---|
| Provider, schema validation, budget, dedupe | `services/ai/app/vision.py` |
| Endpoint `POST /v1/vision/analyze` | `services/ai/app/main.py` |
| Settings (all off by default) | `services/ai/app/config.py` (`AI_VISION_*`, `AI_ANTHROPIC_*`) |
| Mocked tests | `services/ai/tests/test_vision.py` |
| Tables/RPCs (unapplied) | `supabase/migrations/20261130100000_vision_analyses_and_case_memory.sql` |

## Behaviour
- Server-only Messages API call (`POST {base}/v1/messages`, headers `x-api-key`, `anthropic-version`).
  The model ID is **not defaulted**: owner sets `AI_VISION_MODEL` from Anthropic's current model docs.
- Image is face/plate-redacted, re-encoded (EXIF/GPS dropped) and downscaled to `AI_VISION_MAX_IMAGE_PX`
  before leaving the server. Location is **not sent** unless `AI_VISION_SEND_COARSE_LOCATION=true` (rounded ~1 km).
- Output must match a strict schema (damage type, qualitative severity, description, suggested review
  priority, uncertainty). Extra fields such as depth/size/confidence make the result malformed -> manual fallback.
- Any failure (unconfigured, budget, timeout, 429, malformed) returns `status: manual_fallback` with a reason;
  the existing detector and manual reporting remain available.
- Budget: `AI_VISION_BUDGET_TOKENS` (default 0 = disabled). Tokens are reserved atomically before the call
  and settled to actual usage; a timeout charges the full reservation. The in-process cap is per replica and
  per process lifetime; the DB budget (`reserve_vision_budget`) is the intended durable control once wired.
- Dedupe: identical (caller, org, redacted image, model, version, context) returns the cached success without a call.
- Retrieved cases are reduced to three allow-listed short text fields and placed in the prompt as quoted
  untrusted data. This is retrieval-assisted memory, **not retraining**.

## Secure setup (owner)
1. Set `AI_ANTHROPIC_API_KEY` only as a host secret (Render/Vercel/etc.). Never commit it or put it in the app.
2. Set `AI_VISION_MODEL`, `AI_VISION_BUDGET_TOKENS`, then `AI_VISION_ENABLED=true`. Keep `AI_REQUIRE_AUTH=true`.
3. Apply the migration to **staging first** after review. Do not apply to production without approval.

## Known gaps (do not hide)
- Vision output is **not HMAC-signed**; the migration stores `provenance = 'client_reported_unsigned'`.
  A client could submit a fabricated analysis to `record_vision_analysis`. Sign it and verify in SQL before relying on it.
- The service does not call the DB: `similar_cases` is supplied by the client (from `vision_similar_cases`)
  and is therefore only trusted as low-priority context. Per-org budget is not yet enforced by the endpoint.
- No web/mobile UI, offline queue entry, or storage deletion hook for vision yet.
- SQL tests for the new tables/RPCs (cross-tenant denial, immutability, budget) are **not written/not run**.
- Face/plate redaction is best-effort (OpenCV); it can miss. Review before real-photo pilots.

## iOS client (prepared, not built)
The existing Expo app talks to the service over HTTPS multipart, so no native SDK is needed: call
`/v1/vision/analyze` exactly as `/v1/analyze` is called today (same bearer token). Build with the existing
`ios-build.yml`/`eas.json` flow; **do not trigger paid EAS builds** until the owner approves.

## Evaluation before any accuracy claim
Held-out real road photos from the pilot area (not used as retrieval examples), labelled by two staff,
per-class precision/recall and agreement on severity/priority, with model ID, `analysis_version` and date
recorded. Until then the UI must show "AI suggestion - staff must review".

## Proposed wording for #13 / #15 (issues not edited from this session)
> Pilot acceptance evaluates the Anthropic vision API with human review against a held-out real photo set,
> instead of requiring custom model training. Training remains optional. Neither issue is complete.
