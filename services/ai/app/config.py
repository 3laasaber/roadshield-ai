"""Runtime configuration, read from environment variables (see .env.example)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

SERVICE_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AI_", env_file=".env", extra="ignore")

    # --- Model -----------------------------------------------------------------------------
    model_path: Path = Field(default=SERVICE_ROOT / "models" / "roadshield-rdd.onnx")
    """ONNX file exported from a YOLOv8 detector trained on road damage (see scripts/)."""
    model_card_path: Path = Field(default=SERVICE_ROOT / "models" / "model_card.json")
    """JSON with name, version, class names and provenance, written by scripts/export_onnx.py."""
    labels_path: Path = Field(default=SERVICE_ROOT / "labels.json")
    """Maps the model's own class names to RoadShield categories (pothole/crack/surface_damage)."""

    conf_threshold: float = 0.25
    """Detections below this confidence are discarded."""
    iou_threshold: float = 0.45
    low_confidence: float = 0.5
    """Top results below this are flagged so the app asks the user to double-check."""
    max_detections: int = 50
    onnx_threads: int = 2

    # --- Security ---------------------------------------------------------------------------
    signing_secret: str = ""
    """HMAC key shared ONLY with the database (app_private.settings.ai_signing_secret)."""
    supabase_url: str = ""
    """e.g. https://<ref>.supabase.co — used to verify the caller's session JWT."""
    supabase_publishable_key: str = ""
    """Publishable/anon key, used only for the /auth/v1/user fallback check."""
    jwt_audience: str = "authenticated"
    require_auth: bool = True
    """Never disable in production. Tests and local demos may set AI_REQUIRE_AUTH=false."""

    rate_limit_per_minute: int = 12
    max_upload_bytes: int = 8 * 1024 * 1024
    cors_origins: str = ""
    """Comma-separated. Native apps do not need CORS; leave empty unless a web client calls this."""

    # --- Anthropic vision (pilot alternative to a custom-trained detector) -------------------
    # Everything here is OFF until the owner configures it. No default model ID is baked in:
    # set AI_VISION_MODEL to a current vision-capable Claude model (see docs/VISION_PILOT.md).
    vision_enabled: bool = False
    anthropic_api_key: str = ""
    """Server secret. Never commit, log or return it. Set via the host's secret settings."""
    vision_model: str = ""
    anthropic_base_url: str = "https://api.anthropic.com"
    vision_timeout_s: float = 30.0
    vision_max_output_tokens: int = 1500
    """Covers short adaptive thinking plus the JSON reply; truncation -> manual fallback."""
    vision_effort: str = "low"
    """output_config.effort (low|medium|high|xhigh|max). Low keeps triage cheap and short."""
    vision_max_image_px: int = 1568
    """Longest side after redaction; bounds image tokens and cost."""
    vision_budget_tokens: int = 0
    """Hard application-side cap (input+output tokens, process lifetime). 0 = no calls allowed."""
    vision_rate_limit_per_minute: int = 4
    vision_send_coarse_location: bool = False
    """If true, lat/lon rounded to 2 decimals (~1 km) is sent as context. Default: no location."""

    # --- Privacy ----------------------------------------------------------------------------
    redact_faces: bool = True
    redact_plates: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()
