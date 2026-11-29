"""FastAPI Router for the Cross-Track Brand Advice Agent (`src/api/advisor_router.py`).

Exposes 3 focused endpoints across Onboarding, Platform, and Pre-Generation:
- `POST /api/advisor/advise` — 6-lens deterministic + Gemini strategic Brand Advice Report
- `POST /api/advisor/chat` — Grounded conversational brand-strategy Q&A
- `POST /api/advisor/apply` — Applies an executable `ProposedBrandPatch`, recompiles/diffs `DESIGN.md`, and syncs Qontext + ClickHouse
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, ValidationError, field_validator

from src.agents.advisor.brand_advisor import (
    AdvisorLens,
    ApplyAdviceResult,
    BrandAdviceReport,
    BrandAdvisorChatResponse,
    ContextStage,
    ProposedBrandPatch,
    advise_brand,
    apply_advisor_recommendation,
    chat_brand_advisor,
)
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    LIVE_MASTER_BRAND_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    PROJECT_ROOT,
    REPO_ROOT,
    SAMPLE_MASTER_BRAND_PATH,
    convert_onboarding_profile_to_master_dict,
    load_brand,
)
from src.context.clickhouse_store import get_brand_from_db, upsert_brand_to_db
from src.models.brand import BrandMaster
from src.security import (
    DEFAULT_OUTPUT_DIR,
    resolve_safe_brand_path,
    validate_safe_slug,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/advisor", tags=["Brand Advice Agent"])

_MAX_CHAT_MESSAGE_CHARS = 4000
_MAX_CHAT_HISTORY_TURNS = 20
_MAX_CHAT_TURN_CONTENT_CHARS = 4000
_ALLOWED_CHAT_ROLES: frozenset[str] = frozenset({"user", "assistant", "system"})
_OS_PATH_MARKERS: tuple[str, ...] = (
    "/Users/",
    "/home/",
    "/var/",
    "/private/",
    "/tmp/",
    "/etc/",
    "/opt/",
    "C:\\",
)


def _concise_validation_error(exc: ValidationError, prefix: str) -> str:
    """Build a short, single-line client-safe summary of a Pydantic ValidationError."""
    parts: list[str] = []
    for err in exc.errors()[:2]:
        loc = ".".join(str(segment) for segment in err.get("loc", ()) if segment != "__root__")
        msg = str(err.get("msg") or "Invalid value").replace("\n", " ").strip()
        parts.append(f"{loc}: {msg}" if loc else msg)
    detail = "; ".join(parts) if parts else "Schema validation failed."
    summary = f"{prefix}: {detail}"
    return summary[:240]


def _concise_error_message(exc: Exception, fallback: str) -> str:
    """Return a clean client-safe error string without tracebacks or host filesystem paths."""
    msg = " ".join(str(exc).splitlines()).strip()
    if (
        not msg
        or len(msg) > 240
        or any(marker in msg for marker in _OS_PATH_MARKERS)
        or "Traceback" in msg
    ):
        return fallback
    return msg


class AdviseBrandRequest(BaseModel):
    """Input payload for `POST /api/advisor/advise`."""

    brand_id: str | None = Field(
        default=None, description="Optional brand slug resolved across workspace brand files and ClickHouse"
    )
    brand_path: str | None = Field(
        default=None, description="Optional workspace-contained path to master_brand.json"
    )
    brand: dict[str, Any] | None = Field(
        default=None,
        description="Optional inline BrandMaster or onboarding profile dict (ideal for live Onboarding mid-session checks)",
    )
    focus_lenses: list[AdvisorLens] | None = Field(
        default=None,
        description="Optional subset of diagnostic lenses to run (defaults to all 6)",
    )
    context_stage: ContextStage = Field(
        default="platform",
        description="Lifecycle stage calling the advisor (`onboarding`, `platform`, or `pre_generation`)",
    )
    use_llm: bool = Field(
        default=True,
        description="When True, enriches deterministic findings with Gemini 4 strategic synthesis if configured",
    )
    recent_artifacts: list[dict[str, Any]] | None = Field(
        default=None,
        description="Optional recent generated artifact summaries (scores & findings) to detect cross-artifact drift",
    )


class AdvisorChatRequest(BaseModel):
    """Input payload for `POST /api/advisor/chat`."""

    brand_id: str | None = None
    brand_path: str | None = None
    brand: dict[str, Any] | None = None
    message: str = Field(
        ...,
        min_length=1,
        max_length=_MAX_CHAT_MESSAGE_CHARS,
        description="User question for the Brand Advice Agent",
    )
    history: list[dict[str, str]] | None = Field(
        default=None,
        description="Optional prior conversation turns (`[{role, content}]`, capped to last 20 turns)",
    )
    recent_artifacts: list[dict[str, Any]] | None = None
    use_llm: bool = True

    @field_validator("message", mode="before")
    @classmethod
    def _strip_and_validate_message(cls, value: Any) -> Any:
        if isinstance(value, str):
            cleaned = value.replace("\x00", "").strip()
            if not cleaned:
                raise ValueError("message must not be empty or whitespace-only.")
            return cleaned
        return value

    @field_validator("history")
    @classmethod
    def _cap_and_sanitize_history(
        cls,
        value: list[dict[str, str]] | None,
    ) -> list[dict[str, str]] | None:
        if value is None:
            return None
        sanitized: list[dict[str, str]] = []
        for turn in value:
            if not isinstance(turn, dict):
                continue
            role = str(turn.get("role", "user")).strip().lower()
            if role not in _ALLOWED_CHAT_ROLES:
                role = "user"
            content = str(turn.get("content", "")).replace("\x00", "").strip()
            if not content:
                continue
            sanitized.append(
                {
                    "role": role,
                    "content": content[:_MAX_CHAT_TURN_CONTENT_CHARS],
                }
            )
        return sanitized[-_MAX_CHAT_HISTORY_TURNS:]


class AdvisorApplyRequest(BaseModel):
    """Input payload for `POST /api/advisor/apply`."""

    brand_id: str | None = None
    brand_path: str | None = None
    brand: dict[str, Any] | None = None
    recommendation_id: str | None = Field(
        default=None, description="Optional ID of the recommendation being applied"
    )
    proposed_patch: ProposedBrandPatch = Field(
        ..., description="Executable patch proposed by the Brand Advice Agent"
    )
    persist: bool = Field(
        default=True,
        description="When True, persists changes safely to disk (if file-backed) and syncs ClickHouse",
    )


def _find_brand_path_by_id(brand_id: str) -> Path | None:
    """Locate a brand JSON file inside allowed workspace directories by `brand_id`."""
    safe_id = validate_safe_slug(brand_id, "brand_id")

    direct_candidates: list[Path] = [
        DEFAULT_OUTPUT_DIR / "learned_overrides" / f"{safe_id}.json",
        PROJECT_ROOT / "data" / f"{safe_id}_master_brand.json",
        REPO_ROOT / "onboarding" / "local-examples" / safe_id / "output" / "master_brand.json",
        LIVE_MASTER_BRAND_PATH,
        SAMPLE_MASTER_BRAND_PATH,
        ONBOARDING_EXAMPLE_BRAND_PATH,
    ]

    local_examples_dir = REPO_ROOT / "onboarding" / "local-examples"
    if local_examples_dir.is_dir():
        for entry in sorted(local_examples_dir.iterdir(), key=lambda p: p.name.lower()):
            mb = entry / "output" / "master_brand.json"
            if mb.is_file():
                direct_candidates.append(mb)

    data_dir = PROJECT_ROOT / "data"
    if data_dir.is_dir():
        for json_file in sorted(data_dir.glob("*.json")):
            if json_file.name.endswith(".schema.json"):
                continue
            direct_candidates.append(json_file)

    seen: set[Path] = set()
    for candidate in direct_candidates:
        try:
            resolved = candidate.resolve()
        except OSError:
            continue
        if resolved in seen or not resolved.is_file():
            continue
        seen.add(resolved)
        try:
            raw = json.loads(resolved.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(raw, dict) and str(raw.get("brand_id", "")).strip().lower() == safe_id.lower():
            return resolved
    return None


def _resolve_brand_input(
    *,
    brand_dict: dict[str, Any] | None,
    brand_path: str | None,
    brand_id: str | None,
) -> tuple[BrandMaster, Path | None]:
    """Resolve brand from inline dict, CWE-22-validated `brand_path`, `brand_id` (disk + ClickHouse), or default."""
    if brand_dict is not None:
        raw = dict(brand_dict)
        if (
            "brand_id" not in raw
            and ("brand" in raw or str(raw.get("schema", "")).startswith("markedown.onboarding"))
        ):
            raw = convert_onboarding_profile_to_master_dict(raw)
        try:
            return BrandMaster.model_validate(raw), None
        except ValidationError as exc:
            raise HTTPException(
                status_code=422,
                detail=_concise_validation_error(exc, "Invalid inline brand payload"),
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=_concise_error_message(exc, "Invalid inline brand payload."),
            ) from exc

    if brand_path:
        try:
            safe_path = resolve_safe_brand_path(brand_path)
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=_concise_error_message(exc, "Invalid brand_path."),
            ) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Brand file not found.") from exc
        try:
            return load_brand(safe_path), safe_path
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Brand file not found.") from exc
        except ValidationError as exc:
            raise HTTPException(
                status_code=422,
                detail=_concise_validation_error(exc, "Invalid stored brand file"),
            ) from exc
        except (OSError, ValueError) as exc:
            raise HTTPException(
                status_code=400,
                detail=_concise_error_message(exc, "Unable to load brand file."),
            ) from exc

    if brand_id:
        try:
            safe_id = validate_safe_slug(brand_id, "brand_id")
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=_concise_error_message(exc, "Invalid brand_id."),
            ) from exc

        matched = _find_brand_path_by_id(safe_id)
        if matched is not None:
            try:
                return load_brand(matched), matched
            except FileNotFoundError as exc:
                raise HTTPException(
                    status_code=404,
                    detail=f"Brand '{safe_id}' not found.",
                ) from exc
            except ValidationError as exc:
                raise HTTPException(
                    status_code=422,
                    detail=_concise_validation_error(exc, f"Stored brand '{safe_id}' is invalid"),
                ) from exc
            except (OSError, ValueError) as exc:
                raise HTTPException(
                    status_code=400,
                    detail=_concise_error_message(exc, f"Unable to load brand '{safe_id}'."),
                ) from exc

        # Fall back to ClickHouse so brands created by Onboarding or Platform without a local file work seamlessly.
        ch_brand: dict[str, Any] | None = None
        try:
            ch_brand = get_brand_from_db(safe_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "ClickHouse brand lookup fallback failed for '%s': %s",
                safe_id,
                type(exc).__name__,
            )
            ch_brand = None

        if isinstance(ch_brand, dict):
            raw_ch = dict(ch_brand)
            if (
                "brand_id" not in raw_ch
                and ("brand" in raw_ch or str(raw_ch.get("schema", "")).startswith("markedown.onboarding"))
            ):
                raw_ch = convert_onboarding_profile_to_master_dict(raw_ch)
            try:
                return BrandMaster.model_validate(raw_ch), None
            except ValidationError as exc:
                raise HTTPException(
                    status_code=422,
                    detail=_concise_validation_error(
                        exc,
                        f"ClickHouse brand '{safe_id}' failed validation",
                    ),
                ) from exc

        raise HTTPException(status_code=404, detail=f"Brand '{safe_id}' not found.")

    try:
        return load_brand(None), DEFAULT_BRAND_PATH
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Default brand file not found.") from exc
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=_concise_validation_error(exc, "Default brand file is invalid"),
        ) from exc
    except (OSError, ValueError) as exc:
        raise HTTPException(
            status_code=400,
            detail=_concise_error_message(exc, "Unable to load default brand."),
        ) from exc


@router.post("/advise", response_model=BrandAdviceReport)
def advise_brand_endpoint(request: AdviseBrandRequest | None = None) -> BrandAdviceReport:
    """Run the 6-lens Brand Advice Agent against a live inline brand or stored `master_brand.json`."""
    req = request or AdviseBrandRequest()
    brand, _ = _resolve_brand_input(
        brand_dict=req.brand,
        brand_path=req.brand_path,
        brand_id=req.brand_id,
    )
    try:
        return advise_brand(
            brand,
            context_stage=req.context_stage,
            focus_lenses=list(req.focus_lenses) if req.focus_lenses else None,
            recent_artifacts=req.recent_artifacts,
            use_llm=req.use_llm,
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=_concise_validation_error(exc, "Invalid advisor request"),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=_concise_error_message(exc, "Invalid advisor request."),
        ) from exc


@router.post("/chat", response_model=BrandAdvisorChatResponse)
def chat_brand_advisor_endpoint(request: AdvisorChatRequest) -> BrandAdvisorChatResponse:
    """Grounded conversational Q&A backed by deterministic brand diagnostics and Gemini 4."""
    brand, _ = _resolve_brand_input(
        brand_dict=request.brand,
        brand_path=request.brand_path,
        brand_id=request.brand_id,
    )
    try:
        return chat_brand_advisor(
            brand,
            request.message,
            history=request.history,
            recent_artifacts=request.recent_artifacts,
            use_llm=request.use_llm,
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=_concise_validation_error(exc, "Invalid advisor chat request"),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=_concise_error_message(exc, "Invalid advisor chat request."),
        ) from exc


@router.post("/apply", response_model=ApplyAdviceResult)
def apply_advisor_recommendation_endpoint(request: AdvisorApplyRequest) -> ApplyAdviceResult:
    """Apply a `ProposedBrandPatch`, recompile & diff `DESIGN.md`, and sync Qontext + ClickHouse."""
    brand, resolved_path = _resolve_brand_input(
        brand_dict=request.brand,
        brand_path=request.brand_path,
        brand_id=request.brand_id,
    )
    try:
        result = apply_advisor_recommendation(
            brand,
            request.proposed_patch,
            brand_path=resolved_path,
            save=bool(request.persist and resolved_path is not None),
            recommendation_id=request.recommendation_id,
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=_concise_validation_error(exc, "Invalid brand patch"),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=_concise_error_message(exc, "Invalid brand patch."),
        ) from exc

    if request.persist:
        try:
            upsert_brand_to_db(result.updated_brand)
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "ClickHouse brand sync skipped after advisor apply for '%s': %s",
                result.brand_id,
                type(exc).__name__,
            )

    return result
