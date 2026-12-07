"""RoadShield AI inference service.

POST /v1/analyze  — signed road-damage detection for a signed-in RoadShield user
GET  /health      — liveness + whether a trained model is loaded

The response's `payload` is a canonical JSON string and `signature` its HMAC-SHA256. The
mobile app forwards both, unchanged, to the `submit_hazard_report` database function, which
re-computes the HMAC with the same secret and only stores the AI result if it matches. A
client therefore cannot fabricate or edit a detection.
"""

from __future__ import annotations

import json
import logging
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Annotated, Any

import numpy as np
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import Settings, get_settings
from . import vision, vision_db
from .detector import Detection, Detector, ModelUnavailable
from .imaging import BadImage, decode_image, encode_jpeg, face_detector_name, redact, sha256_hex, to_b64
from .security import AuthError, Caller, RateLimiter, SupabaseVerifier, canonical_json, sign

log = logging.getLogger("roadshield.ai")


class State:
    vision_provider: vision.Provider | None = None
    vision_budget: vision.TokenBudget = vision.TokenBudget(0)
    vision_cache: vision.DedupeCache = vision.DedupeCache()
    vision_limiter: RateLimiter | None = None
    vision_http: Any = None  # optional httpx.Client for DB calls (tests inject a mock transport)
    detector: Detector | None = None
    load_error: str | None = None
    verifier: SupabaseVerifier | None = None
    limiter: RateLimiter | None = None


state = State()


def init_state(settings: Settings) -> None:
    try:
        state.detector = Detector.load(settings.model_path, settings.model_card_path, settings.labels_path, settings.onnx_threads)
        state.load_error = None
        log.info("model loaded: %s %s classes=%s", state.detector.name, state.detector.version, state.detector.class_names)
    except ModelUnavailable as exc:
        state.detector = None
        state.load_error = str(exc)
        log.warning("AI model unavailable: %s", exc)
    state.verifier = SupabaseVerifier(settings) if settings.supabase_url else None
    state.limiter = RateLimiter(settings.rate_limit_per_minute)
    state.vision_limiter = RateLimiter(settings.vision_rate_limit_per_minute)
    state.vision_budget = vision.TokenBudget(settings.vision_budget_tokens)
    state.vision_cache = vision.DedupeCache()
    state.vision_provider = None
    state.vision_http = None
    if settings.vision_enabled:
        try:
            state.vision_provider = vision.AnthropicProvider(
                api_key=settings.anthropic_api_key, model=settings.vision_model,
                base_url=settings.anthropic_base_url, timeout=settings.vision_timeout_s,
                max_tokens=settings.vision_max_output_tokens, effort=settings.vision_effort,
            )
        except vision.VisionError:
            log.warning("vision enabled but key/model missing: manual fallback only")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_state(get_settings())
    yield


app = FastAPI(title="RoadShield AI", version="1.0.0", lifespan=lifespan)
_origins = [o.strip() for o in get_settings().cors_origins.split(",") if o.strip()]
if _origins:
    app.add_middleware(CORSMiddleware, allow_origins=_origins, allow_methods=["GET", "POST"], allow_headers=["Authorization"])


@app.exception_handler(BadImage)
async def _bad_image(_: Request, exc: BadImage) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": "bad_image", "message": str(exc)})


def current_caller(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> Caller:
    if not settings.require_auth:
        return Caller(user_id="00000000-0000-0000-0000-000000000000")
    if state.verifier is None:
        raise HTTPException(status_code=503, detail="auth_not_configured")
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="missing_token")
    try:
        return state.verifier.verify(authorization.split(" ", 1)[1].strip())
    except AuthError as exc:
        raise HTTPException(status_code=401, detail="invalid_token") from exc


@app.get("/health")
def health(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, Any]:
    d = state.detector
    return {
        "status": "ok",
        "model_loaded": d is not None,
        "model_name": d.name if d else None,
        "model_version": d.version if d else None,
        "classes": d.class_names if d else [],
        "face_detector": face_detector_name(),
        "signing_configured": bool(settings.signing_secret),
        "auth_configured": state.verifier is not None or not settings.require_auth,
        "error": None if d else state.load_error,
    }


def _annotate(rgb: np.ndarray, detections: list[Detection]) -> bytes:
    import cv2

    colors = {"pothole": (240, 68, 82), "crack": (255, 155, 53), "surface_damage": (0, 214, 255)}
    out = rgb.copy()
    h, w = out.shape[:2]
    thick = max(2, int(round(min(h, w) / 300)))
    for det in detections:
        x1, y1, x2, y2 = (int(det.box[0] * w), int(det.box[1] * h), int(det.box[2] * w), int(det.box[3] * h))
        c = colors.get(det.category, (40, 123, 255))
        cv2.rectangle(out, (x1, y1), (x2, y2), c, thick)
        text = f"{det.label} {det.confidence:.0%}"
        scale = max(0.5, min(h, w) / 900)
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, max(1, thick - 1))
        cv2.rectangle(out, (x1, max(0, y1 - th - 8)), (x1 + tw + 8, y1), c, -1)
        cv2.putText(out, text, (x1 + 4, max(th, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, scale, (7, 15, 30), max(1, thick - 1), cv2.LINE_AA)
    return encode_jpeg(out, quality=80)


@app.post("/v1/analyze")
async def analyze(
    settings: Annotated[Settings, Depends(get_settings)],
    caller: Annotated[Caller, Depends(current_caller)],
    image: Annotated[UploadFile, File(description="JPEG/PNG/HEIC photo of the road")],
    annotate: Annotated[bool, Query(description="Also return an annotated JPEG")] = False,
) -> dict[str, Any]:
    if state.limiter and not state.limiter.allow(caller.user_id):
        raise HTTPException(status_code=429, detail="rate_limited")
    if state.detector is None:
        raise HTTPException(status_code=503, detail="model_not_loaded")
    if not settings.signing_secret:
        raise HTTPException(status_code=503, detail="signing_not_configured")

    data = await image.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="image_too_large")
    decoded = decode_image(data)

    try:
        detections, inference_ms = state.detector.detect(
            decoded.rgb, settings.conf_threshold, settings.iou_threshold, settings.max_detections
        )
    except Exception as exc:  # noqa: BLE001 — surface as an honest failure, never a guess
        log.exception("inference failed")
        raise HTTPException(status_code=500, detail="inference_failed") from exc

    detections.sort(key=lambda d: d.confidence, reverse=True)
    top = detections[0] if detections else None
    privacy = redact(decoded.rgb, faces=settings.redact_faces, plates=settings.redact_plates)

    result = {
        "detection_id": str(uuid.uuid4()),
        "requested_by": caller.user_id,
        "model_name": state.detector.name,
        "model_version": state.detector.version,
        "image_sha256": sha256_hex(data),
        "image_width": decoded.width,
        "image_height": decoded.height,
        "top_category": top.category if top else None,
        "top_confidence": round(top.confidence, 4) if top else None,
        "low_confidence": bool(top is None or top.confidence < settings.low_confidence),
        "conf_threshold": settings.conf_threshold,
        "detections": [d.as_dict() for d in detections],
        "inference_ms": inference_ms,
        "analyzed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    payload = canonical_json(result)
    body: dict[str, Any] = {
        "payload": payload,
        "signature": sign(payload, settings.signing_secret),
        "privacy": {"faces": privacy.faces, "plates": privacy.plates, "applied": privacy.applied},
        "redacted_image_b64": to_b64(encode_jpeg(privacy.rgb)) if privacy.applied else None,
    }
    if annotate:
        body["annotated_image_b64"] = to_b64(_annotate(privacy.rgb, detections))
    return body


@app.post("/v1/vision/analyze")
async def vision_analyze(
    settings: Annotated[Settings, Depends(get_settings)],
    caller: Annotated[Caller, Depends(current_caller)],
    image: Annotated[UploadFile, File(description="JPEG/PNG/HEIC photo of the road")],
    org_id: Annotated[str | None, Form()] = None,
    similar_cases: Annotated[str | None, Form(description="JSON list of human-verified cases from the DB")] = None,
    lat: Annotated[float | None, Form()] = None,
    lon: Annotated[float | None, Form()] = None,
    client_id: Annotated[str | None, Form(description="UUID of the app's queue entry; binds the signature")] = None,
    authorization: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    """Pilot: Anthropic vision triage suggestion. Returns status ok|manual_fallback once the
    caller is authenticated, so clients can fall back to manual/detector mode."""
    if state.vision_limiter and not state.vision_limiter.allow(caller.user_id):
        raise HTTPException(status_code=429, detail="rate_limited")
    data = await image.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="image_too_large")
    decoded = decode_image(data)

    # Redact BEFORE anything leaves the server; re-encoding drops EXIF/GPS.
    privacy = redact(decoded.rgb, faces=settings.redact_faces, plates=settings.redact_plates)
    import cv2

    rgb = privacy.rgb
    h, w = rgb.shape[:2]
    scale = settings.vision_max_image_px / max(h, w)
    if scale < 1:
        rgb = cv2.resize(rgb, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
    jpeg = encode_jpeg(rgb)

    # Server-authenticated DB mode: needs an org id and the caller's own token. Budget and cases
    # then come from Postgres (RLS + role checks run AS THE CALLER). Client-supplied
    # `similar_cases` is ignored in that mode and only honoured when auth is disabled (local tests).
    db_mode = bool(
        settings.supabase_url and settings.supabase_publishable_key and vision_db.valid_uuid(org_id)
        and authorization and authorization.lower().startswith("bearer ")
    )
    budget: Any = state.vision_budget
    cases: list[Any] = []
    if db_mode:
        db = vision_db.DbClient(settings.supabase_url, settings.supabase_publishable_key,
                                authorization.split(" ", 1)[1].strip(), client=state.vision_http)
        budget = vision_db.DbBudget(db, str(org_id), settings.signing_secret)
        cases = vision_db.fetch_cases(db, str(org_id))
    elif similar_cases and not settings.require_auth:
        try:
            parsed = json.loads(similar_cases)
            cases = parsed if isinstance(parsed, list) else []
        except json.JSONDecodeError:
            cases = []
    coarse = None
    if settings.vision_send_coarse_location and lat is not None and lon is not None:
        coarse = (round(lat, 2), round(lon, 2))
    user_text = vision.build_user_text(cases, coarse)
    image_sha = sha256_hex(jpeg)

    key = sha256_hex(
        f"{caller.user_id}|{org_id}|{image_sha}|{settings.vision_model}|{vision.ANALYSIS_VERSION}|{user_text}".encode()
    )
    def finish(res: dict[str, Any], dedup: bool) -> dict[str, Any]:
        out = {**res, "deduplicated": dedup}
        # Signed per request (binds user, org, client_id) so the DB can verify provenance.
        if settings.signing_secret and vision_db.valid_uuid(org_id) and vision_db.valid_uuid(client_id):
            payload = canonical_json({
                "kind": "vision", "user_id": caller.user_id, "org_id": str(org_id).lower(),
                "client_id": str(client_id).lower(), "image_sha256": res["image_sha256"],
                "analysis_version": res["analysis_version"], "model": res.get("model"),
                "status": res["status"], "reason": res.get("reason"), "output": res.get("output"),
                "usage": res.get("usage"),
                "analyzed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            })
            out["payload"], out["signature"] = payload, sign(payload, settings.signing_secret)
        return out

    with state.vision_cache.key_lock(key):
        cached = state.vision_cache.get(key)
        if cached is not None:
            # A cached result is only served after the same authorization a paid call needs:
            # in DB mode a 1-token reservation proves the caller still holds a role in this org
            # (and that the org's pilot is enabled); it is released at zero immediately.
            if db_mode:
                if not budget.reserve(1):
                    return finish({**cached, **vision._manual("budget_exhausted_or_disabled")}, False)
                budget.settle(1, 0)
            return finish(cached, True)
        result = vision.run_analysis(
            state.vision_provider, budget, to_b64(jpeg), user_text,
            settings.vision_max_image_px, settings.vision_max_output_tokens,
        )
        result = {
            **result,
            "analysis_version": vision.ANALYSIS_VERSION,
            "requested_model": settings.vision_model or None,
            "image_sha256": image_sha,
            "privacy": {"faces": privacy.faces, "plates": privacy.plates, "applied": privacy.applied},
            "location_sent": coarse is not None,
            "notice": "AI suggestion from a third-party model, not RoadShield-trained. Staff must review.",
            "analyzed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        # Cache only successes; failures stay retryable.
        if result["status"] == "ok":
            state.vision_cache.put(key, result)
    return finish(result, False)
