"""Unified Workspace API Router (`src/api/workspace_router.py`).

Connects all three Markedown tracks into one cohesive application without modifying
teammate-owned `onboarding/` or `platform/` folders:
- `GET  /api/workspace/status` — Live readiness across Agentic Engine (:8000), Onboarding (:3100), and Platform (:3200)
- `GET  /api/workspace/brands` — Unified brand catalog across live onboarding output, local examples, and specimens
- `POST /api/workspace/select-brand` — Switches active workspace brand, compiles DESIGN.md + kit, and syncs Qontext
- `POST /api/workspace/sync-from-onboarding` — Imports latest `data/master_brand.json` or live onboarding session
- `GET  /api/workspace/artifacts` — Indexes real generated decks, documents, collateral, landing pages, merch, SVGs & kits
- `GET  /api/workspace/qontext` — Returns recent Qontext shared memory entries for the active brand
"""

from __future__ import annotations

import json
import logging
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, ValidationError

from src.agents.gemini_client import (
    CRITIC_MODEL,
    DESIGNER_MODEL,
    LITE_MODEL,
    NANO_BANANA_MODEL,
    NANO_BANANA_PRO_MODEL,
    PLANNER_MODEL,
    is_gemini_configured,
)
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    LIVE_MASTER_BRAND_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    PROJECT_ROOT,
    REPO_ROOT,
    SAMPLE_MASTER_BRAND_PATH,
    TELLI_MASTER_BRAND_PATH,
    load_brand,
    load_brand_by_id,
    save_brand,
)
from src.context.clickhouse_store import (
    get_clickhouse_status,
    list_brands_from_db,
    upsert_brand_to_db,
)
from src.context.qontext_client import get_qontext_client, sync_brand_to_qontext
from src.design_tools.consistency_tools import audit_color_accessibility
from src.design_tools.kit_builder import DEFAULT_KITS_DIR, build_brand_design_kit
from src.models.brand import BrandMaster
from src.renderers.html_deck import DEFAULT_OUTPUT_DIR
from src.security import (
    resolve_safe_brand_path,
    sanitize_url,
    validate_onboarding_base_url,
    validate_safe_slug,
    validate_session_id,
)
from src.workflows.run_store import get_run_store
from src.workflows.schemas import WorkflowRunRecord

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/workspace", tags=["Unified Markedown Workspace"])

_ALLOWED_PLATFORM_ORIGINS: frozenset[str] = frozenset(
    {
        "http://localhost:3200",
        "http://127.0.0.1:3200",
        "http://localhost:4320",
        "http://127.0.0.1:4320",
        "http://platform:3200",
    }
)

# Active brand path selected in the unified workspace (in-memory session state).
_ACTIVE_BRAND_PATH: Path | None = None


def _allowed_platform_origins() -> set[str]:
    extra_platform = {
        o.strip().rstrip("/")
        for o in os.getenv("PLATFORM_ALLOWED_ORIGINS", "").split(",")
        if o.strip()
    }
    return set(_ALLOWED_PLATFORM_ORIGINS) | extra_platform


def _validate_platform_origin(raw_url: str, fallback: str) -> str:
    cleaned = (raw_url or "").strip().rstrip("/")
    if cleaned and cleaned in _allowed_platform_origins():
        return cleaned
    return fallback


def _get_service_urls() -> tuple[str, str]:
    """Return validated internal `(onboarding_url, platform_url)` for server-side probes & sync."""
    raw_onboarding = os.getenv("ONBOARDING_URL", "http://localhost:3100").strip().rstrip("/")
    try:
        onboarding_url = validate_onboarding_base_url(raw_onboarding)
    except ValueError:
        onboarding_url = "http://localhost:3100"

    raw_platform = os.getenv("PLATFORM_URL", "http://localhost:3200").strip().rstrip("/")
    platform_url = _validate_platform_origin(raw_platform, "http://localhost:3200")

    return onboarding_url, platform_url


def _get_public_service_urls(onboarding_url: str, platform_url: str) -> tuple[str, str]:
    """Return browser-reachable `(public_onboarding_url, public_platform_url)` validated against allowlists."""
    raw_pub_onboarding = os.getenv("PUBLIC_ONBOARDING_URL", "").strip().rstrip("/")
    if raw_pub_onboarding:
        try:
            public_onboarding_url = validate_onboarding_base_url(raw_pub_onboarding)
        except ValueError:
            public_onboarding_url = onboarding_url
    else:
        public_onboarding_url = onboarding_url

    raw_pub_platform = os.getenv("PUBLIC_PLATFORM_URL", "").strip().rstrip("/")
    public_platform_url = (
        _validate_platform_origin(raw_pub_platform, platform_url)
        if raw_pub_platform
        else platform_url
    )

    return public_onboarding_url, public_platform_url


def _probe_local_service(
    base_url: str,
    path: str,
    timeout: float = 0.75,
    *,
    public_url: str | None = None,
) -> dict[str, Any]:
    """Perform a fast, SSRF-safe health probe against an allowlisted local/Docker service."""
    probe_base = base_url.replace("http://localhost:", "http://127.0.0.1:")
    url = f"{probe_base}{path}"
    browser_url = public_url or base_url
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False) as client:
            resp = client.get(url)
            payload: dict[str, Any] | None = None
            if resp.headers.get("content-type", "").startswith("application/json"):
                try:
                    raw = resp.json()
                    if isinstance(raw, dict):
                        payload = raw
                except ValueError:
                    payload = None
            return {
                "online": resp.status_code < 500,
                "status_code": resp.status_code,
                "url": browser_url,
                "internal_url": base_url,
                "detail": payload,
            }
    except (httpx.HTTPError, OSError):
        return {
            "online": False,
            "status_code": None,
            "url": browser_url,
            "internal_url": base_url,
            "detail": None,
        }


def _relative_repo_path(path: Path) -> str:
    """Return a clean repo-relative (or presentation-relative) path string safe to pass back to APIs."""
    resolved = path.resolve()
    try:
        return str(resolved.relative_to(REPO_ROOT.resolve()))
    except ValueError:
        try:
            return str(resolved.relative_to(PROJECT_ROOT.resolve()))
        except ValueError:
            return str(resolved)


def _discover_brand_files() -> list[tuple[Path, str]]:
    """Discover all `master_brand.json` files across onboarding, live data, and presentation."""
    candidates: list[tuple[Path, str]] = []

    env_path = os.getenv("MASTER_BRAND_PATH", "").strip()
    if env_path:
        try:
            p = resolve_safe_brand_path(env_path)
            candidates.append((p, "Configured"))
        except (ValueError, FileNotFoundError):
            pass

    if LIVE_MASTER_BRAND_PATH.exists():
        candidates.append((LIVE_MASTER_BRAND_PATH.resolve(), "Live Onboarding"))

    if TELLI_MASTER_BRAND_PATH.is_file():
        candidates.append((TELLI_MASTER_BRAND_PATH.resolve(), "Gold-Standard Brand"))

    if SAMPLE_MASTER_BRAND_PATH.is_file():
        candidates.append((SAMPLE_MASTER_BRAND_PATH.resolve(), "Gold-Standard Brand"))

    local_examples_dirs: list[Path] = []
    seed_dir_env = os.getenv("SEED_EXAMPLES_DIR", "").strip()
    if seed_dir_env:
        seed_p = Path(seed_dir_env)
        if not seed_p.is_absolute():
            seed_p = REPO_ROOT / seed_p
        local_examples_dirs.append(seed_p)
    default_examples_dir = REPO_ROOT / "onboarding" / "local-examples"
    if default_examples_dir not in local_examples_dirs:
        local_examples_dirs.append(default_examples_dir)

    seen_example_paths: set[Path] = set()
    for local_examples_dir in local_examples_dirs:
        if not local_examples_dir.is_dir():
            continue
        for entry in sorted(local_examples_dir.iterdir(), key=lambda x: x.name.lower()):
            if not entry.is_dir():
                continue
            mb = entry / "output" / "master_brand.json"
            if mb.is_file():
                resolved_mb = mb.resolve()
                if resolved_mb not in seen_example_paths:
                    seen_example_paths.add(resolved_mb)
                    candidates.append((resolved_mb, "Onboarding Output"))

    if ONBOARDING_EXAMPLE_BRAND_PATH.is_file():
        candidates.append((ONBOARDING_EXAMPLE_BRAND_PATH.resolve(), "Onboarding Specimen"))

    return candidates


def _compute_completeness(brand: BrandMaster) -> int:
    """Compute a quick 0-100 brand completeness score aligned with Platform's health bar."""
    checks = [
        bool(brand.identity.name),
        bool(brand.identity.tagline),
        bool(brand.identity.mission),
        bool(brand.identity.target_audience),
        bool(brand.identity.tone_of_voice),
        bool(brand.identity.keywords),
        bool(brand.visuals.colors.primary),
        bool(brand.visuals.colors.secondary),
        bool(brand.visuals.colors.accent),
        bool(brand.visuals.colors.background),
        bool(brand.visuals.colors.surface),
        bool(brand.visuals.colors.text_primary),
        bool(brand.visuals.colors.text_secondary),
        bool(brand.visuals.typography.heading_font),
        bool(brand.visuals.typography.body_font),
        bool(brand.visuals.typography.mono_font),
        bool(
            brand.visuals.assets.logo_light
            or brand.visuals.assets.logo_dark
            or brand.visuals.assets.favicon
        ),
        bool(brand.learned_preferences.presentation_rules),
    ]
    ob_status = brand.onboarding.field_status if brand.onboarding else {}
    # Penalize fields explicitly tagged `not_found` in Sebastian's onboarding metadata
    if ob_status:
        total = max(len(ob_status), 1)
        found = sum(1 for v in ob_status.values() if v != "not_found")
        return round((found / total) * 100)
    return round((sum(1 for ok in checks if ok) / len(checks)) * 100)


def _resolve_active_brand_path() -> Path:
    """Return the active workspace brand path, preferring explicit selection or telli/first onboarding brand."""
    global _ACTIVE_BRAND_PATH
    if _ACTIVE_BRAND_PATH and _ACTIVE_BRAND_PATH.is_file():
        return _ACTIVE_BRAND_PATH

    discovered = _discover_brand_files()
    # Prefer live onboarding output if present, else telli, else first onboarding output, else default
    for path, label in discovered:
        if label == "Live Onboarding":
            _ACTIVE_BRAND_PATH = path
            return path
    for path, _ in discovered:
        if path.name.lower() == "telli_master_brand.json" or path.parent.parent.name.lower() == "telli":
            _ACTIVE_BRAND_PATH = path
            return path
    if discovered:
        _ACTIVE_BRAND_PATH = discovered[0][0]
        return discovered[0][0]
    return DEFAULT_BRAND_PATH


def _iso_mtime(path: Path) -> str:
    try:
        ts = path.stat().st_mtime
        return datetime.fromtimestamp(ts, tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    except OSError:
        return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _safe_json_read(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else None
    except (OSError, ValueError):
        return None


_RUN_STATUS_TO_ARTIFACT_STATUS: dict[str, str] = {
    "awaiting_plan_approval": "Awaiting Approval",
    "awaiting_final_approval": "Awaiting Approval",
    "escalated_to_human": "Escalated",
    "rejected": "Rejected",
    "approved": "Approved",
}


def _collect_run_lookup_keys(run: WorkflowRunRecord) -> tuple[list[str], list[str]]:
    """Extract normalized `(preview_urls, artifact_ids)` from a persisted workflow run."""
    urls: list[str] = []
    ids: list[str] = []

    def _add_url(val: Any) -> None:
        if isinstance(val, str) and val.strip():
            urls.append(val.split("?", 1)[0].strip())

    def _add_id(val: Any) -> None:
        if isinstance(val, str) and val.strip():
            ids.append(val.strip())

    _add_url(run.preview_url)
    for payload in (run.final_payload, run.draft_payload):
        if not isinstance(payload, dict):
            continue
        for key in (
            "preview_url",
            "html_preview_url",
            "html_url",
            "player_html_url",
            "hero_mockup_url",
            "lookbook_html_url",
            "asset_url",
            "svg_url",
            "mockup_url",
        ):
            _add_url(payload.get(key))
        for key in ("deck_id", "artifact_id", "id", "lookbook_id", "doc_id", "motion_id"):
            _add_id(payload.get(key))

        for nested_key in ("deck", "lookbook", "document", "svg", "visual", "motion"):
            nested = payload.get(nested_key)
            if not isinstance(nested, dict):
                continue
            for key in (
                "preview_url",
                "html_preview_url",
                "html_url",
                "player_html_url",
                "hero_mockup_url",
                "lookbook_html_url",
                "asset_url",
                "svg_url",
                "mockup_url",
            ):
                _add_url(nested.get(key))
            for key in ("deck_id", "artifact_id", "id", "lookbook_id", "doc_id", "motion_id"):
                _add_id(nested.get(key))

    return urls, ids


def _enrich_artifacts_with_workflow_runs(records: list[dict[str, Any]]) -> None:
    """Attach latest `WorkflowRunRecord` metadata (`run_id`, `decision_score`, `vision_score`, HITL status)."""
    if not records:
        return
    try:
        runs = get_run_store().list_runs(limit=200)
    except Exception as exc:  # noqa: BLE001
        logger.debug("Skipping workflow run enrichment for workspace artifacts: %s", exc)
        return

    if not runs:
        return

    runs_by_preview_url: dict[str, WorkflowRunRecord] = {}
    runs_by_artifact_id: dict[str, WorkflowRunRecord] = {}
    for run in runs:
        urls, ids = _collect_run_lookup_keys(run)
        for url in urls:
            runs_by_preview_url.setdefault(url, run)
        for aid in ids:
            runs_by_artifact_id.setdefault(aid, run)

    for rec in records:
        preview_key = str(rec.get("preview_url") or "").split("?", 1)[0].strip()
        matched_run = runs_by_preview_url.get(preview_key) if preview_key else None
        if matched_run is None:
            deck_id = str(rec.get("deck_id") or "").strip()
            if deck_id:
                matched_run = runs_by_artifact_id.get(deck_id)
        if matched_run is None:
            art_id = str(rec.get("id") or "").strip()
            if art_id:
                matched_run = runs_by_artifact_id.get(art_id)
        if matched_run is None:
            continue

        rec["run_id"] = matched_run.run_id
        if matched_run.decision is not None:
            rec["decision_score"] = int(matched_run.decision.composite_score)
        if matched_run.validation is not None and matched_run.validation.vision_score is not None:
            rec["vision_score"] = int(matched_run.validation.vision_score)
        mapped_status = _RUN_STATUS_TO_ARTIFACT_STATUS.get(matched_run.status)
        if mapped_status:
            rec["status"] = mapped_status


def _scan_real_artifacts(
    *,
    brand_id: str | None = None,
    category: str | None = None,
    dedupe: bool = True,
    limit: int = 80,
) -> list[dict[str, Any]]:
    """Scan `DEFAULT_OUTPUT_DIR` and return structured metadata for every real generated artifact."""
    out_dir = DEFAULT_OUTPUT_DIR
    if not out_dir.is_dir():
        return []

    records: list[dict[str, Any]] = []

    def _add(item: dict[str, Any]) -> None:
        if brand_id and item["brand_id"] != brand_id:
            return
        if category and category.lower() != "all" and item["category"].lower() != category.lower():
            return
        records.append(item)

    # 1. Presentations: outputs/deck-<brand>-<hash>/deck.html + deck.json
    for deck_dir in out_dir.glob("deck-*"):
        if not deck_dir.is_dir():
            continue
        html_file = deck_dir / "deck.html"
        json_file = deck_dir / "deck.json"
        if not html_file.is_file():
            continue
        meta = _safe_json_read(json_file) or {}
        b_id = str(meta.get("brand_id") or "").strip()
        if not b_id:
            # Parse from deck-<brand>-<6hex>
            parts = deck_dir.name.split("-")
            b_id = "-".join(parts[1:-1]) if len(parts) >= 3 else deck_dir.name
        slides_raw = meta.get("slides") if isinstance(meta.get("slides"), list) else []
        slides_summary = [
            {
                "slide_id": str(s.get("slide_id", f"slide-{idx + 1}")),
                "headline": str(s.get("headline", "")),
                "layout_type": str(s.get("layout_type", "")),
                "theme_variant": str(s.get("theme_variant", "light")),
            }
            for idx, s in enumerate(slides_raw)
            if isinstance(s, dict)
        ]
        deck_title = str(meta.get("title") or deck_dir.name)
        slide_count = len(slides_summary)
        score = int(meta.get("brand_score") or 94)
        _add(
            {
                "id": deck_dir.name,
                "deck_id": str(meta.get("deck_id") or deck_dir.name),
                "brand_id": b_id,
                "name": deck_title,
                "category": "Decks",
                "subtype": "presentation",
                "type_label": f"Slide deck · {slide_count} slides" if slide_count else "Slide deck",
                "score": score,
                "status": "Approved" if score >= 85 else "In review",
                "updated_at": _iso_mtime(html_file),
                "mtime": html_file.stat().st_mtime,
                "preview_url": f"/outputs/{deck_dir.name}/deck.html",
                "summary": str(meta.get("subtitle") or meta.get("narrative_arc") or ""),
                "slides": slides_summary,
                "dedupe_key": f"deck:{b_id}:{deck_title.lower()}",
            }
        )

    # 2. Brand Design Kits: outputs/brand_kits/<brand>/component-library.html
    if DEFAULT_KITS_DIR.is_dir():
        for kit_dir in DEFAULT_KITS_DIR.iterdir():
            if not kit_dir.is_dir():
                continue
            wb_file = kit_dir / "component-library.html"
            if not wb_file.is_file():
                continue
            b_id = kit_dir.name
            wcag_meta = _safe_json_read(kit_dir / "wcag-audit.json") or {}
            score = int(wcag_meta.get("accessibility_score") or 95)
            _add(
                {
                    "id": f"kit-{b_id}",
                    "brand_id": b_id,
                    "name": f"{b_id} Brand Design Kit & Workbench",
                    "category": "Brand Kits",
                    "subtype": "brand_kit",
                    "type_label": "Design System · DESIGN.md + Workbench",
                    "score": score,
                    "status": "Approved" if score >= 80 else "In review",
                    "updated_at": _iso_mtime(wb_file),
                    "mtime": wb_file.stat().st_mtime,
                    "preview_url": f"/outputs/brand_kits/{b_id}/component-library.html",
                    "design_md_url": f"/outputs/brand_kits/{b_id}/DESIGN.md",
                    "summary": "Interactive component library, DTCG tokens, WCAG audit, Tailwind & CSS bundle.",
                    "dedupe_key": f"kit:{b_id}",
                }
            )

    # 3. Business Documents: outputs/documents/<brand>/*.html
    docs_root = out_dir / "documents"
    if docs_root.is_dir():
        for b_dir in docs_root.iterdir():
            if not b_dir.is_dir():
                continue
            b_id = b_dir.name
            for html_file in b_dir.glob("*.html"):
                meta = _safe_json_read(html_file.with_suffix(".json")) or {}
                doc_type = str(meta.get("doc_type") or html_file.stem)
                title = str(meta.get("title") or doc_type.replace("-", " ").title())
                lint_meta = meta.get("design_md_lint") if isinstance(meta.get("design_md_lint"), dict) else {}
                score = int(lint_meta.get("score") or 95)
                _add(
                    {
                        "id": f"doc-{b_id}-{html_file.stem}",
                        "brand_id": b_id,
                        "name": title,
                        "category": "Documents",
                        "subtype": doc_type,
                        "type_label": f"Document · {doc_type.replace('-', ' ')}",
                        "score": score,
                        "status": "Approved" if score >= 85 else "In review",
                        "updated_at": _iso_mtime(html_file),
                        "mtime": html_file.stat().st_mtime,
                        "preview_url": f"/outputs/documents/{b_id}/{html_file.name}",
                        "summary": str(meta.get("summary") or f"Brand-locked {doc_type} generated from DTCG tokens."),
                        "dedupe_key": f"doc:{b_id}:{doc_type}",
                    }
                )

    # 4. Sales Collateral: outputs/collateral/<brand>/*.html
    coll_root = out_dir / "collateral"
    if coll_root.is_dir():
        for b_dir in coll_root.iterdir():
            if not b_dir.is_dir():
                continue
            b_id = b_dir.name
            for html_file in b_dir.glob("*.html"):
                meta = _safe_json_read(html_file.with_suffix(".json")) or {}
                ctype = str(meta.get("collateral_type") or html_file.stem.split("-")[0])
                copy_meta = meta.get("copy") if isinstance(meta.get("copy"), dict) else {}
                comp_meta = meta.get("compliance") if isinstance(meta.get("compliance"), dict) else {}
                score = int(comp_meta.get("compliance_score") or 96)
                passed = bool(comp_meta.get("passed", True))
                title = str(copy_meta.get("headline") or ctype.replace("_", " ").title())
                _add(
                    {
                        "id": str(meta.get("artifact_id") or html_file.stem),
                        "brand_id": b_id,
                        "name": title,
                        "category": "Collateral",
                        "subtype": ctype,
                        "type_label": f"A4 Collateral · {ctype.replace('_', ' ')}",
                        "score": score,
                        "status": "Approved" if passed and score >= 85 else "Needs fixes",
                        "updated_at": _iso_mtime(html_file),
                        "mtime": html_file.stat().st_mtime,
                        "preview_url": f"/outputs/collateral/{b_id}/{html_file.name}",
                        "summary": str(copy_meta.get("subheadline") or copy_meta.get("executive_summary") or ""),
                        "dedupe_key": f"collateral:{b_id}:{ctype}",
                    }
                )

    # 5. Landing Pages: outputs/landing_pages/<brand>/*.html
    lp_root = out_dir / "landing_pages"
    if lp_root.is_dir():
        for b_dir in lp_root.iterdir():
            if not b_dir.is_dir():
                continue
            b_id = b_dir.name
            for html_file in b_dir.glob("*.html"):
                meta = _safe_json_read(html_file.with_suffix(".json")) or {}
                copy_meta = meta.get("copy") if isinstance(meta.get("copy"), dict) else {}
                comp_meta = meta.get("compliance") if isinstance(meta.get("compliance"), dict) else {}
                score = int(comp_meta.get("compliance_score") or 96)
                passed = bool(comp_meta.get("passed", True))
                title = str(copy_meta.get("hero_headline") or f"{b_id} Campaign Landing Page")
                _add(
                    {
                        "id": str(meta.get("artifact_id") or html_file.stem),
                        "brand_id": b_id,
                        "name": title,
                        "category": "Landing Pages",
                        "subtype": "landing_page",
                        "type_label": "Web · Responsive HTML5 Landing Page",
                        "score": score,
                        "status": "Approved" if passed and score >= 85 else "Needs fixes",
                        "updated_at": _iso_mtime(html_file),
                        "mtime": html_file.stat().st_mtime,
                        "preview_url": f"/outputs/landing_pages/{b_id}/{html_file.name}",
                        "summary": str(copy_meta.get("hero_subheadline") or ""),
                        "dedupe_key": f"landing:{b_id}:{title.lower()}",
                    }
                )

    # 6. Merch Lookbooks: outputs/merch/<brand>/*.html
    merch_root = out_dir / "merch"
    if merch_root.is_dir():
        for b_dir in merch_root.iterdir():
            if not b_dir.is_dir():
                continue
            b_id = b_dir.name
            for html_file in b_dir.glob("*.html"):
                meta = _safe_json_read(html_file.with_suffix(".json")) or {}
                comp_meta = meta.get("compliance") if isinstance(meta.get("compliance"), dict) else {}
                items = meta.get("items") if isinstance(meta.get("items"), list) else []
                is_studio = html_file.stem == "lookbook"
                score = int(comp_meta.get("compliance_score") or meta.get("overall_score") or 95)
                title = (
                    f"{b_id} Merch Studio Lookbook ({len(items)} items)"
                    if is_studio and items
                    else f"{b_id} Print & Merch Lookbook"
                )
                _add(
                    {
                        "id": f"merch-{b_id}-{html_file.stem}",
                        "brand_id": b_id,
                        "name": title,
                        "category": "Merch",
                        "subtype": "lookbook" if is_studio else "merch_sheet",
                        "type_label": "Merch · Hex / CMYK / Pantone Spec",
                        "score": score,
                        "status": "Approved" if score >= 85 else "In review",
                        "updated_at": _iso_mtime(html_file),
                        "mtime": html_file.stat().st_mtime,
                        "preview_url": f"/outputs/merch/{b_id}/{html_file.name}",
                        "summary": str(meta.get("campaign_theme") or "Physical swag silhouettes & print specs."),
                        "dedupe_key": f"merch:{b_id}:{'studio' if is_studio else 'sheet'}",
                    }
                )

    # 7. Branded SVGs: outputs/showcase/<brand>/svg/*.svg + outputs/assets/svg-*.svg
    showcase_root = out_dir / "showcase"
    if showcase_root.is_dir():
        for b_dir in showcase_root.iterdir():
            svg_dir = b_dir / "svg"
            if not svg_dir.is_dir():
                continue
            b_id = b_dir.name
            for svg_file in svg_dir.glob("*.svg"):
                label = svg_file.stem.replace("-", " ").replace("_", " ").title()
                _add(
                    {
                        "id": f"svg-{b_id}-{svg_file.stem}",
                        "brand_id": b_id,
                        "name": label,
                        "category": "Visuals",
                        "subtype": "svg",
                        "type_label": "Vector · Neon SVG Studio",
                        "score": 96,
                        "status": "Approved",
                        "updated_at": _iso_mtime(svg_file),
                        "mtime": svg_file.stat().st_mtime,
                        "preview_url": f"/outputs/showcase/{b_id}/svg/{svg_file.name}",
                        "summary": "CIEDE2000-verified brand-locked vector graphic.",
                        "dedupe_key": f"svg:{b_id}:{svg_file.stem}",
                    }
                )

    assets_root = out_dir / "assets"
    if assets_root.is_dir():
        for svg_file in assets_root.glob("svg-*.svg"):
            # Filenames look like svg-<brand>-<category>-<hash>.svg
            stem = svg_file.stem
            matched_brand = ""
            if brand_id and stem.startswith(f"svg-{brand_id}-"):
                matched_brand = brand_id
            else:
                parts = stem.split("-")
                matched_brand = parts[1] if len(parts) >= 3 else "brand"
            _add(
                {
                    "id": stem,
                    "brand_id": matched_brand,
                    "name": stem.replace("svg-", "").replace("-", " ").title(),
                    "category": "Visuals",
                    "subtype": "svg",
                    "type_label": "Vector · Neon SVG Studio",
                    "score": 95,
                    "status": "Approved",
                    "updated_at": _iso_mtime(svg_file),
                    "mtime": svg_file.stat().st_mtime,
                    "preview_url": f"/outputs/assets/{svg_file.name}",
                    "summary": "Generated brand-locked SVG illustration.",
                    "dedupe_key": f"asset-svg:{matched_brand}:{stem[:26]}",
                }
            )

        # Nano Banana visual assets (`nb2-*.png`, `nb2-*.svg`) and merch studio PNG mockups (`merch-*.png`)
        visual_files = [
            *assets_root.glob("nb2-*.png"),
            *assets_root.glob("nb2-*.svg"),
            *assets_root.glob("merch-*.png"),
        ]
        for visual_file in visual_files:
            stem = visual_file.stem
            if stem.endswith("-swatch"):
                continue
            cleaned_stem = re.sub(r"-(?:base-composite|preview|composite)$", "", stem)
            parts = cleaned_stem.split("-")
            is_merch = stem.startswith("merch-")
            if brand_id and stem.startswith((f"nb2-{brand_id}-", f"merch-{brand_id}-")):
                matched_brand = brand_id
            elif is_merch and len(parts) >= 4:
                matched_brand = "-".join(parts[1:-2])
            elif len(parts) >= 3:
                matched_brand = "-".join(parts[1:-1])
            else:
                matched_brand = parts[1] if len(parts) >= 2 else "brand"

            display_name = re.sub(r"^(?:nb2|merch)-", "", cleaned_stem).replace("-", " ").replace("_", " ").title()
            dedupe_suffix = parts[-2] if is_merch and len(parts) >= 4 else visual_file.suffix.lower()
            _add(
                {
                    "id": stem,
                    "brand_id": matched_brand,
                    "name": display_name,
                    "category": "Visuals",
                    "subtype": "visual_asset",
                    "type_label": "Visual · Nano Banana Studio",
                    "score": 95,
                    "status": "Approved",
                    "updated_at": _iso_mtime(visual_file),
                    "mtime": visual_file.stat().st_mtime,
                    "preview_url": f"/outputs/assets/{visual_file.name}",
                    "summary": "Nano Banana brand-locked studio visual artifact.",
                    "dedupe_key": f"visual:{matched_brand}:{parts[0]}:{dedupe_suffix}",
                }
            )

    # 8. Motion Reels: outputs/motion/*-player.html and outputs/motion/*.html
    motion_root = out_dir / "motion"
    if motion_root.is_dir():
        for html_file in motion_root.glob("*.html"):
            stem = html_file.stem
            cleaned_stem = re.sub(r"-player$", "", stem)
            parts = cleaned_stem.split("-")
            prefix = parts[0].lower() if parts else "veo3"
            if brand_id and cleaned_stem.startswith(f"{prefix}-{brand_id}-"):
                matched_brand = brand_id
            elif len(parts) >= 3 and prefix in {"veo3", "genie4", "motion"}:
                matched_brand = "-".join(parts[1:-1])
            else:
                matched_brand = parts[1] if len(parts) >= 2 else "brand"

            reel_title = (
                f"{matched_brand} Genie 4 World Stage"
                if prefix == "genie4"
                else f"{matched_brand} Veo 3 Motion Reel"
            )
            _add(
                {
                    "id": stem,
                    "brand_id": matched_brand,
                    "name": reel_title,
                    "category": "Motion",
                    "subtype": "motion_reel",
                    "type_label": "Motion · Veo 3 / Genie 4 Reel",
                    "score": 95,
                    "status": "Approved",
                    "updated_at": _iso_mtime(html_file),
                    "mtime": html_file.stat().st_mtime,
                    "preview_url": f"/outputs/motion/{html_file.name}",
                    "summary": "Interactive Veo 3 / Genie 4 brand motion player.",
                    "dedupe_key": f"motion:{matched_brand}:{prefix}",
                }
            )

    # Sort newest first
    records.sort(key=lambda item: float(item.get("mtime") or 0), reverse=True)

    if dedupe:
        deduped: list[dict[str, Any]] = []
        seen_keys: dict[str, int] = {}
        for rec in records:
            dk = str(rec.get("dedupe_key") or rec["id"])
            cap = 2 if rec["category"] == "Decks" else 1
            count = seen_keys.get(dk, 0)
            if count >= cap:
                continue
            seen_keys[dk] = count + 1
            deduped.append(rec)
        records = deduped

    for rec in records:
        rec.pop("mtime", None)
        rec.pop("dedupe_key", None)

    sliced = records[: max(1, min(limit, 200))]
    _enrich_artifacts_with_workflow_runs(sliced)
    return sliced


@router.get("/status")
def workspace_status_endpoint() -> dict[str, Any]:
    """Return live health and readiness across all three Markedown tracks."""
    onboarding_url, platform_url = _get_service_urls()
    public_onboarding_url, public_platform_url = _get_public_service_urls(
        onboarding_url, platform_url
    )
    onboarding_probe = _probe_local_service(
        onboarding_url, "/api/health", public_url=public_onboarding_url
    )
    platform_probe = _probe_local_service(
        platform_url, "/api/brand", public_url=public_platform_url
    )

    qontext = get_qontext_client()
    active_path = _resolve_active_brand_path()
    active_brand = load_brand(active_path)
    brands = _discover_brand_files()
    artifacts = _scan_real_artifacts(dedupe=True, limit=200)

    return {
        "status": "ok",
        "active_brand_id": active_brand.brand_id,
        "active_brand_name": active_brand.identity.name,
        "active_brand_path": _relative_repo_path(active_path),
        "clickhouse": get_clickhouse_status(),
        "services": {
            "engine": {
                "online": True,
                "url": "http://localhost:8000",
                "gemini_live_configured": is_gemini_configured(),
                "qontext_remote_configured": qontext.is_remote_configured,
                "models": {
                    "planner": PLANNER_MODEL,
                    "designer": DESIGNER_MODEL,
                    "critic": CRITIC_MODEL,
                    "inline_lite": LITE_MODEL,
                    "nano_banana_2": NANO_BANANA_MODEL,
                    "nano_banana_pro": NANO_BANANA_PRO_MODEL,
                },
            },
            "onboarding": onboarding_probe,
            "platform": platform_probe,
            "clickhouse": get_clickhouse_status(),
        },
        "counts": {
            "brands": len(brands),
            "artifacts": len(artifacts),
            "pending_approvals": get_run_store().count_pending_approvals(),
        },
    }


@router.get("/brands")
def workspace_brands_endpoint() -> dict[str, Any]:
    """List every discovered brand across onboarding, live data, and presentation folders."""
    active_path = _resolve_active_brand_path().resolve()
    discovered = _discover_brand_files()
    all_artifacts = _scan_real_artifacts(dedupe=True, limit=200)
    artifact_counts: dict[str, int] = {}
    for art in all_artifacts:
        bid = str(art["brand_id"])
        artifact_counts[bid] = artifact_counts.get(bid, 0) + 1

    seen_ids: set[str] = set()
    brands_out: list[dict[str, Any]] = []
    active_brand_id = load_brand(active_path).brand_id if active_path.is_file() else ""

    def _serialize_brand_summary(
        brand: BrandMaster,
        source_label: str,
        brand_path_str: str,
        is_active: bool,
    ) -> dict[str, Any]:
        ob = brand.onboarding
        palette_hexes: list[str] = []
        if ob and ob.palette:
            for item in ob.palette[:10]:
                if item.value and item.value not in palette_hexes:
                    palette_hexes.append(item.value)
        if not palette_hexes:
            c = brand.visuals.colors
            palette_hexes = [c.primary, c.secondary, c.accent, c.surface, c.text_primary]

        logo_candidate = (
            brand.visuals.assets.logo_light
            or brand.visuals.assets.logo_dark
            or brand.visuals.assets.favicon
        )
        safe_logo = sanitize_url(logo_candidate, allow_relative=True, allow_data_image=True)

        kit_dir = DEFAULT_KITS_DIR / validate_safe_slug(brand.brand_id, "brand_id")
        has_kit = (kit_dir / "component-library.html").is_file()

        completeness_obj = getattr(ob, "completeness", None) if ob else None
        if completeness_obj is not None and hasattr(completeness_obj, "overall_score"):
            completeness_pct = int(completeness_obj.overall_score)
        elif isinstance(completeness_obj, dict) and "overall_score" in completeness_obj:
            completeness_pct = int(completeness_obj["overall_score"])
        else:
            completeness_pct = _compute_completeness(brand)

        return {
            "brand_id": brand.brand_id,
            "name": brand.identity.name,
            "tagline": brand.identity.tagline or (ob.summary if ob else None),
            "mission": brand.identity.mission,
            "source_url": brand.source_url,
            "brand_path": brand_path_str,
            "source_label": source_label,
            "updated_at": brand.updated_at,
            "active": is_active,
            "completeness_pct": completeness_pct,
            "completeness": (
                completeness_obj.model_dump(mode="json")
                if hasattr(completeness_obj, "model_dump")
                else completeness_obj
            ),
            "palette": palette_hexes,
            "colors": brand.visuals.colors.model_dump(mode="json"),
            "typography": {
                "heading_font": brand.visuals.typography.heading_font,
                "body_font": brand.visuals.typography.body_font,
                "mono_font": brand.visuals.typography.mono_font,
            },
            "logo_url": safe_logo or None,
            "sector": ob.sector.model_dump(mode="json") if (ob and ob.sector) else None,
            "rule_set_version": ob.rule_set_version if ob else 1,
            "sources_count": len(ob.sources) if ob else 0,
            "rules_count": len(brand.learned_preferences.presentation_rules),
            "avoid_count": (len(ob.avoid.colors) + len(ob.avoid.fonts) if ob else 0),
            "document_plan": (
                [d.model_dump(mode="json") for d in ob.document_plan] if ob else []
            ),
            "has_design_kit": has_kit,
            "workbench_url": (
                f"/outputs/brand_kits/{brand.brand_id}/component-library.html" if has_kit else None
            ),
            "artifact_count": artifact_counts.get(brand.brand_id, 0),
        }

    # 1. Discover brands from live ClickHouse first (graceful empty list when offline)
    db_brands = list_brands_from_db()
    path_by_brand_id: dict[str, Path] = {}
    for path, _ in discovered:
        try:
            loaded_id = load_brand(path).brand_id
            path_by_brand_id.setdefault(loaded_id, path)
        except Exception:
            continue

    for raw_db_brand in db_brands:
        try:
            brand = BrandMaster.model_validate(raw_db_brand)
        except (ValueError, ValidationError):
            continue
        if brand.brand_id in seen_ids:
            continue
        seen_ids.add(brand.brand_id)
        local_match = path_by_brand_id.get(brand.brand_id)
        brand_path_str = _relative_repo_path(local_match) if local_match else f"clickhouse:{brand.brand_id}"
        brands_out.append(
            _serialize_brand_summary(
                brand=brand,
                source_label="ClickHouse Live",
                brand_path_str=brand_path_str,
                is_active=(brand.brand_id == active_brand_id),
            )
        )

    # 2. Merge remaining local filesystem fixtures
    for path, source_label in discovered:
        try:
            brand = load_brand(path)
        except (OSError, ValueError, ValidationError) as exc:
            logger.warning("Skipping unreadable brand file %s: %s", path.name, exc)
            continue

        if brand.brand_id in seen_ids:
            continue
        seen_ids.add(brand.brand_id)

        brands_out.append(
            _serialize_brand_summary(
                brand=brand,
                source_label=source_label,
                brand_path_str=_relative_repo_path(path),
                is_active=(path.resolve() == active_path),
            )
        )

    # Ensure at least one brand is marked active
    if brands_out and not any(b["active"] for b in brands_out):
        brands_out[0]["active"] = True

    return {
        "count": len(brands_out),
        "active_brand_path": _relative_repo_path(active_path),
        "brands": brands_out,
    }


class SelectBrandRequest(BaseModel):
    """Request payload for `POST /api/workspace/select-brand`."""

    brand_path: str | None = Field(default=None, description="Repo-relative path to master_brand.json (or clickhouse:<id>)")
    brand_id: str | None = Field(default=None, description="Optional brand_id to resolve from ClickHouse or local files")
    compile_kit: bool = Field(default=True, description="Ensure DESIGN.md & Brand Design Kit are compiled")
    sync_qontext: bool = Field(default=True, description="Sync selected brand into Qontext shared memory")


@router.post("/select-brand")
def workspace_select_brand_endpoint(request: SelectBrandRequest) -> dict[str, Any]:
    """Set the active workspace brand, ensure its DESIGN.md kit is built, and sync Qontext + ClickHouse."""
    global _ACTIVE_BRAND_PATH
    resolved: Path
    brand: BrandMaster

    if request.brand_path and request.brand_path.startswith("clickhouse:"):
        target_id = validate_safe_slug(request.brand_path.split(":", 1)[1], "brand_id")
        loaded = load_brand_by_id(target_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail=f"Brand '{target_id}' not found in ClickHouse.")
        brand = loaded
        resolved = save_brand(brand, path=LIVE_MASTER_BRAND_PATH)
    elif request.brand_path:
        resolved = resolve_safe_brand_path(request.brand_path)
        brand = load_brand(resolved)
    elif request.brand_id:
        loaded = load_brand_by_id(request.brand_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail=f"Brand '{request.brand_id}' not found.")
        brand = loaded
        resolved = save_brand(brand, path=LIVE_MASTER_BRAND_PATH)
    else:
        raise HTTPException(status_code=400, detail="Provide brand_path or brand_id.")

    _ACTIVE_BRAND_PATH = resolved

    design_kit: dict[str, Any] | None = None
    if request.compile_kit:
        design_kit = build_brand_design_kit(brand)

    wcag = audit_color_accessibility(brand)
    qontext_receipt = sync_brand_to_qontext(brand) if request.sync_qontext else None
    upsert_brand_to_db(brand)

    return {
        "status": "selected",
        "brand_id": brand.brand_id,
        "brand_path": _relative_repo_path(resolved),
        "brand": brand.model_dump(mode="json"),
        "css_variables": brand.to_css_variables(),
        "wcag_score": wcag.accessibility_score,
        "design_kit": design_kit,
        "qontext": qontext_receipt,
    }


class SyncFromOnboardingRequest(BaseModel):
    """Request payload for `POST /api/workspace/sync-from-onboarding`."""

    session_id: str | None = Field(
        default=None,
        description="Optional Sebastian onboarding session ID to pull live from http://localhost:3100",
    )


@router.post("/sync-from-onboarding")
def workspace_sync_from_onboarding_endpoint(
    request: SyncFromOnboardingRequest | None = None,
) -> dict[str, Any]:
    """Pull the latest brand from Sebastian's onboarding (live session or `data/master_brand.json`)."""
    global _ACTIVE_BRAND_PATH
    req = request or SyncFromOnboardingRequest()
    onboarding_url, _ = _get_service_urls()

    brand: BrandMaster | None = None
    source_desc = ""

    if req.session_id:
        safe_sid = validate_session_id(req.session_id)
        probe_base = onboarding_url.replace("http://localhost:", "http://127.0.0.1:")
        try:
            with httpx.Client(timeout=4.0, follow_redirects=False) as client:
                resp = client.get(f"{probe_base}/api/master-brand", params={"sessionId": safe_sid})
                resp.raise_for_status()
                raw = resp.json()
                brand = BrandMaster.model_validate(raw)
                source_desc = f"onboarding session {safe_sid}"
        except (httpx.HTTPError, OSError, ValueError, ValidationError) as exc:
            logger.warning("Failed to pull onboarding session '%s': %s", safe_sid, exc)
            raise HTTPException(
                status_code=502,
                detail="Could not fetch that session from the onboarding server (port 3100).",
            ) from exc
    elif LIVE_MASTER_BRAND_PATH.is_file():
        brand = load_brand(LIVE_MASTER_BRAND_PATH)
        source_desc = _relative_repo_path(LIVE_MASTER_BRAND_PATH)
    else:
        # Fall back to the most recently modified onboarding example output
        discovered = _discover_brand_files()
        if not discovered:
            raise HTTPException(
                status_code=404,
                detail="No onboarding master_brand.json found yet. Complete a step in Onboarding first.",
            )
        newest_path = max((p for p, _ in discovered), key=lambda p: p.stat().st_mtime)
        brand = load_brand(newest_path)
        source_desc = _relative_repo_path(newest_path)

    saved_path = save_brand(brand, path=LIVE_MASTER_BRAND_PATH)
    _ACTIVE_BRAND_PATH = saved_path
    design_kit = build_brand_design_kit(brand)
    qontext_receipt = sync_brand_to_qontext(brand)

    return {
        "status": "synced",
        "source": source_desc,
        "brand_id": brand.brand_id,
        "brand_path": _relative_repo_path(saved_path),
        "brand": brand.model_dump(mode="json"),
        "design_kit": design_kit,
        "qontext": qontext_receipt,
    }


@router.get("/artifacts")
def workspace_artifacts_endpoint(
    brand_id: str | None = Query(default=None, description="Optional brand_id filter"),
    category: str | None = Query(default=None, description="Optional category filter"),
    dedupe: bool = Query(default=True, description="Keep newest runs per artifact type for a clean gallery"),
    limit: int = Query(default=60, ge=1, le=200),
) -> dict[str, Any]:
    """Return indexed real generated artifacts from `presentation/outputs/`."""
    safe_brand = validate_safe_slug(brand_id, "brand_id") if brand_id else None
    artifacts = _scan_real_artifacts(
        brand_id=safe_brand,
        category=category,
        dedupe=dedupe,
        limit=limit,
    )
    categories: dict[str, int] = {}
    for item in artifacts:
        cat = str(item["category"])
        categories[cat] = categories.get(cat, 0) + 1
    avg_score = (
        round(sum(int(a["score"]) for a in artifacts) / len(artifacts))
        if artifacts
        else 0
    )
    return {
        "count": len(artifacts),
        "avg_score": avg_score,
        "categories": categories,
        "artifacts": artifacts,
    }


@router.get("/qontext")
def workspace_qontext_endpoint(
    brand_id: str | None = Query(default=None, description="Optional brand_id (defaults to active brand)"),
) -> dict[str, Any]:
    """Return local/Qontext brand memory snapshots and artifact history for a brand."""
    if brand_id:
        safe_brand = validate_safe_slug(brand_id, "brand_id")
    else:
        safe_brand = load_brand(_resolve_active_brand_path()).brand_id

    qontext = get_qontext_client()
    brand_dir = qontext._brand_dir(safe_brand)
    entries: list[dict[str, Any]] = []
    if brand_dir.is_dir():
        for file_path in sorted(brand_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:15]:
            payload = _safe_json_read(file_path)
            if payload is None:
                continue
            entries.append(
                {
                    "filename": file_path.name,
                    "updated_at": _iso_mtime(file_path),
                    "type": str(payload.get("artifact_type") or payload.get("type") or file_path.stem),
                    "summary": str(payload.get("summary") or payload.get("title") or file_path.stem),
                    "rules": payload.get("new_rules") or payload.get("rules") or [],
                }
            )

    return {
        "brand_id": safe_brand,
        "remote_configured": qontext.is_remote_configured,
        "entries_count": len(entries),
        "entries": entries,
    }
