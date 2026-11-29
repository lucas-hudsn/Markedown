"""Local `master_brand.json` store, patcher, and JSON Schema exporter (Step 1.1)."""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.context.clickhouse_store import get_brand_from_db, upsert_brand_to_db
from src.models.brand import BrandMaster, BrandPatchRequest
from src.security import resolve_safe_brand_path, validate_safe_slug

PROJECT_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = PROJECT_ROOT.parent
ONBOARDING_EXAMPLE_BRAND_PATH = (
    REPO_ROOT / "onboarding" / "data" / "examples" / "example-master_brand.json"
)
ONBOARDING_EXAMPLE_PROFILE_PATH = (
    REPO_ROOT / "onboarding" / "data" / "examples" / "example-output.json"
)
LIVE_MASTER_BRAND_PATH = (
    REPO_ROOT / "data" / "master_brand.json"
    if (REPO_ROOT / "data" / "master_brand.json").exists()
    else PROJECT_ROOT / "data" / "master_brand.json"
)
SAMPLE_MASTER_BRAND_PATH = PROJECT_ROOT / "data" / "sample_master_brand.json"
TELLI_MASTER_BRAND_PATH = PROJECT_ROOT / "data" / "telli_master_brand.json"


def _resolve_default_brand_path() -> Path:
    env_path = os.getenv("MASTER_BRAND_PATH", "").strip()
    if env_path:
        p = Path(env_path)
        return p if p.is_absolute() else PROJECT_ROOT / p
    if LIVE_MASTER_BRAND_PATH.exists():
        return LIVE_MASTER_BRAND_PATH
    return SAMPLE_MASTER_BRAND_PATH


DEFAULT_BRAND_PATH = _resolve_default_brand_path()
DEFAULT_SCHEMA_PATH = PROJECT_ROOT / "data" / "master_brand.schema.json"


def _deep_merge(base: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        elif value is not None:
            merged[key] = value
    return merged


def _is_neutral_hex(hex_color: str) -> bool:
    """Return True if a `#RRGGBB` color has very low saturation (neutral black/white/grey)."""
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    if len(cleaned) != 6:
        return True
    try:
        r, g, b = int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)
    except ValueError:
        return True
    return (max(r, g, b) - min(r, g, b)) <= 18


def convert_onboarding_profile_to_master_dict(raw: dict[str, Any]) -> dict[str, Any]:
    """Convert Sebastian's raw `markedown.onboarding/v0.1` (`example-output.json` / `brand-file.json`) to a `BrandMaster` dict.

    Follows the same non-inventing rules as `onboarding/src/lib/master-brand.ts`:
    - Skips tokens marked `status == "accident"`.
    - Derives missing `secondary`/`accent` from `primary` (or first chromatic declared palette token for `secondary`),
      and `surface` from `background`, recording provenance in `onboarding.field_status`.
    - Extracts rejected colors/fonts from confirmed rule `check_spec.banned` and answered A/B `questions`.
    - Preserves `palette`, `document_plan`, `sources`, `sector`, `summary`, `open_questions`, and confirmed rules.
    """
    brand_meta = raw.get("brand") if isinstance(raw.get("brand"), dict) else {}
    raw_tokens = [
        t for t in raw.get("tokens", []) if isinstance(t, dict) and t.get("status") != "accident"
    ]
    tokens_by_path: dict[str, dict[str, Any]] = {
        str(t.get("path")): t for t in raw_tokens if t.get("path")
    }

    def _tok(path: str) -> dict[str, Any] | None:
        return tokens_by_path.get(path)

    def _tok_val(path: str) -> str | None:
        t = _tok(path)
        val = t.get("value") if t else None
        return str(val).strip() if val is not None and str(val).strip() else None

    def _tok_status(t: dict[str, Any] | None) -> str:
        if not t:
            return "not_found"
        st = str(t.get("status", "")).lower()
        if st == "confirmed":
            return "confirmed"
        if st == "flexible":
            return "flexible"
        if st in {"conflict", "question"}:
            return "open_question"
        return "declared" if t.get("declared") else "measured"

    field_status: dict[str, str] = {}

    def _pick(field: str, path: str) -> str | None:
        t = _tok(path)
        field_status[field] = _tok_status(t)
        return _tok_val(path)

    # Chromatic declared palette tokens beyond the standard semantic slots (matches master-brand.ts)
    core_color_paths = {
        "color.primary",
        "color.secondary",
        "color.accent",
        "color.background",
        "color.surface",
        "color.text",
        "color.text_secondary",
    }
    chromatic_declared = [
        t
        for t in raw_tokens
        if t.get("$type") == "color"
        and t.get("declared")
        and str(t.get("path", "")) not in core_color_paths
        and isinstance(t.get("value"), str)
        and str(t["value"]).startswith("#")
        and not _is_neutral_hex(str(t["value"]))
    ]

    primary = _pick("visuals.colors.primary", "color.primary")
    secondary = _pick("visuals.colors.secondary", "color.secondary")
    if not secondary and _tok("color.primary") and _tok("color.primary").get("declared") and chromatic_declared:
        secondary = str(chromatic_declared[0]["value"]).strip()
        field_status["visuals.colors.secondary"] = "palette_order"
    accent = _pick("visuals.colors.accent", "color.accent")
    background = _pick("visuals.colors.background", "color.background") or "#FFFFFF"
    surface = _pick("visuals.colors.surface", "color.surface")
    text_primary = _pick("visuals.colors.text_primary", "color.text")

    # Derive secondary text from `color.text` score_breakdown when not explicitly present
    text_secondary = _pick("visuals.colors.text_secondary", "color.text_secondary")
    if not text_secondary:
        text_tok = _tok("color.text")
        if text_tok and isinstance(text_tok.get("score_breakdown"), list):
            for cand in text_tok["score_breakdown"]:
                if not isinstance(cand, dict):
                    continue
                val = str(cand.get("value", "")).strip()
                share = float(cand.get("share") or 0.0)
                if val.startswith("#") and val.upper() != (text_primary or "").upper() and share >= 0.005:
                    text_secondary = val
                    field_status["visuals.colors.text_secondary"] = "measured"
                    break

    # Apply Sebastian's deterministic non-stock fallback rules for missing semantic slots
    if primary:
        if not secondary:
            secondary = primary
            field_status["visuals.colors.secondary"] = "derived"
        if not accent:
            accent = primary
            field_status["visuals.colors.accent"] = "derived"
    if background and not surface:
        surface = background
        field_status["visuals.colors.surface"] = "derived"

    heading_font = _pick("visuals.typography.heading_font", "font.heading")
    body_font = _pick("visuals.typography.body_font", "font.body")
    mono_font = _pick("visuals.typography.mono_font", "font.mono")
    scale_h1 = _pick("visuals.typography.scale.h1", "scale.h1")
    scale_h2 = _pick("visuals.typography.scale.h2", "scale.h2")
    scale_body = _pick("visuals.typography.scale.body", "scale.body")

    # Extract rejected tokens and confirmed rules
    avoid_colors: list[str] = []
    avoid_fonts: list[str] = []
    rules_list: list[str] = []

    def _add_avoid(val: str) -> None:
        cleaned = val.strip()
        if not cleaned:
            return
        if cleaned.startswith("#"):
            up = cleaned.upper()
            if up not in avoid_colors:
                avoid_colors.append(up)
        elif cleaned not in avoid_fonts:
            avoid_fonts.append(cleaned)

    for r in raw.get("rules", []):
        if not isinstance(r, dict):
            continue
        stmt = str(r.get("statement") or "").strip()
        if stmt and r.get("status") == "confirmed" and stmt not in rules_list:
            rules_list.append(stmt)
        spec = r.get("check_spec") if isinstance(r.get("check_spec"), dict) else {}
        for banned in spec.get("banned", []):
            if isinstance(banned, str):
                _add_avoid(banned)

    open_questions = 0
    for q in raw.get("questions", []):
        if not isinstance(q, dict):
            continue
        if q.get("status") != "answered":
            open_questions += 1
            continue
        ans = q.get("answer") if isinstance(q.get("answer"), dict) else {}
        choice = ans.get("choice")
        if choice in {"A", "B"} and isinstance(q.get("options"), list):
            for opt in q["options"]:
                if isinstance(opt, dict) and opt.get("key") != choice and isinstance(opt.get("value"), str):
                    _add_avoid(opt["value"])

    # Palette swatches (all non-accident color tokens)
    palette = [
        {
            "token": str(t.get("path", "")),
            "name": t.get("name"),
            "value": str(t["value"]).strip(),
            "status": str(t.get("status", "declared")),
        }
        for t in raw_tokens
        if t.get("$type") == "color" and isinstance(t.get("value"), str) and str(t["value"]).startswith("#")
    ]

    # Document plan
    document_plan = []
    for item in raw.get("document_plan", []):
        if not isinstance(item, dict) or not item.get("id"):
            continue
        covered = item.get("covered_by") if isinstance(item.get("covered_by"), list) else []
        has_example = bool(covered) or str(item.get("status", "")).lower() == "example uploaded"
        document_plan.append(
            {
                "id": str(item["id"]),
                "label": str(item.get("label") or item["id"]),
                "has_example": has_example,
            }
        )

    # Sources
    sources = []
    for src in raw.get("sources", []):
        if not isinstance(src, dict):
            continue
        name = str(src.get("name") or "")
        labels = src.get("labels") if isinstance(src.get("labels"), list) else []
        is_web = any(
            isinstance(lbl, dict) and lbl.get("doc_type") == "website" for lbl in labels
        ) or ("." in name and not name.lower().endswith((".pdf", ".pptx", ".docx")))
        sources.append(
            {
                "name": name,
                "pages": int(src.get("pages") or 1),
                "sha256": str(src.get("sha256") or ""),
                "kind": "web" if is_web else "pdf",
            }
        )

    sector_raw = brand_meta.get("sector") if isinstance(brand_meta.get("sector"), dict) else None
    sector = (
        {
            "sector": str(sector_raw.get("sector") or ""),
            "family": str(sector_raw.get("family") or ""),
            "category": str(sector_raw.get("category") or ""),
            "confidence": float(sector_raw.get("confidence") or 0.0),
        }
        if sector_raw
        else None
    )

    website = brand_meta.get("website")
    if isinstance(website, str) and website.strip() and not website.startswith(("http://", "https://")):
        website = f"https://{website.strip()}"

    field_status.setdefault("visuals.layout_preferences", "not_found")

    return {
        "brand_id": str(brand_meta.get("slug") or "onboarding-brand"),
        "source_url": website or "https://example.com",
        "updated_at": str(
            raw.get("generated_at") or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        ),
        "identity": {
            "name": str(brand_meta.get("name") or "Onboarding Brand"),
            "tagline": None,
            "mission": None,
            "target_audience": None,
            "tone_of_voice": [],
            "keywords": [],
        },
        "visuals": {
            "colors": {
                "primary": primary,
                "secondary": secondary,
                "accent": accent,
                "background": background,
                "surface": surface,
                "text_primary": text_primary,
                "text_secondary": text_secondary,
            },
            "typography": {
                "heading_font": heading_font,
                "body_font": body_font,
                "mono_font": mono_font,
                "scale": {
                    "h1": scale_h1,
                    "h2": scale_h2,
                    "body": scale_body,
                },
            },
            "assets": {
                "logo_light": None,
                "logo_dark": None,
                "favicon": None,
                "hero_images": [],
                "generated_assets": [],
            },
            "layout_preferences": {},
        },
        "learned_preferences": {
            "presentation_rules": rules_list,
            "visual_edit_rules": [],
            "document_rules": [],
            "copywriting_rules": [],
        },
        "onboarding": {
            "summary": brand_meta.get("summary"),
            "sector": sector,
            "palette": palette,
            "document_plan": document_plan,
            "field_status": field_status,
            "avoid": {
                "colors": avoid_colors,
                "fonts": avoid_fonts,
            },
            "open_questions": open_questions,
            "sources": sources,
            "rule_set_version": int(brand_meta.get("rule_set_version") or 1),
        },
    }


def load_brand(path: str | Path | None = None) -> BrandMaster:
    """Load and validate `master_brand.json` or Sebastian's raw `markedown.onboarding/v0.1` profile from disk."""
    target = resolve_safe_brand_path(path) if path else DEFAULT_BRAND_PATH
    raw = json.loads(target.read_text(encoding="utf-8"))
    if (
        isinstance(raw, dict)
        and "brand_id" not in raw
        and ("brand" in raw or str(raw.get("schema", "")).startswith("markedown.onboarding"))
    ):
        raw = convert_onboarding_profile_to_master_dict(raw)
    return BrandMaster.model_validate(raw)


def load_brand_by_id(brand_id: str) -> BrandMaster | None:
    """Resolve a `BrandMaster` by `brand_id`, checking ClickHouse first then local fixtures."""
    safe_id = validate_safe_slug(brand_id, "brand_id")
    db_row = get_brand_from_db(safe_id)
    if isinstance(db_row, dict):
        try:
            return BrandMaster.model_validate(db_row)
        except Exception:
            pass

    candidates: list[Path] = [LIVE_MASTER_BRAND_PATH]
    seed_dir = os.getenv("SEED_EXAMPLES_DIR", "").strip()
    if seed_dir:
        seed_root = Path(seed_dir)
        if not seed_root.is_absolute():
            seed_root = REPO_ROOT / seed_root
        candidates.append(seed_root / safe_id / "output" / "master_brand.json")
    candidates.extend(
        [
            REPO_ROOT / "onboarding" / "local-examples" / safe_id / "output" / "master_brand.json",
            PROJECT_ROOT / "data" / f"{safe_id}_master_brand.json",
            TELLI_MASTER_BRAND_PATH,
            SAMPLE_MASTER_BRAND_PATH,
            ONBOARDING_EXAMPLE_BRAND_PATH,
        ]
    )
    for candidate in candidates:
        if not candidate.is_file():
            continue
        try:
            loaded = load_brand(candidate)
            if loaded.brand_id == safe_id:
                return loaded
        except Exception:
            continue
    return None


def save_brand(brand: BrandMaster, path: str | Path | None = None) -> Path:
    """Validate and write `BrandMaster` to disk with an updated timestamp and mirror to ClickHouse."""
    validate_safe_slug(brand.brand_id, "brand_id")
    target = resolve_safe_brand_path(path, allow_missing=True) if path else DEFAULT_BRAND_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    brand.updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = brand.model_dump(mode="json")
    target.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    try:
        upsert_brand_to_db(brand)
    except Exception:
        pass
    return target


def patch_brand(
    patch: BrandPatchRequest | dict[str, Any],
    path: str | Path | None = None,
) -> BrandMaster:
    """Apply a partial update from Ivan's dashboard or the Brand Advisor to `master_brand.json`."""
    current = load_brand(path)
    current_dict = current.model_dump(mode="json")

    patch_model = (
        patch
        if isinstance(patch, BrandPatchRequest)
        else BrandPatchRequest.model_validate(patch)
    )
    patch_dict = patch_model.model_dump(
        exclude_none=True,
        exclude={"append_presentation_rules", "append_visual_edit_rules"},
    )
    merged = _deep_merge(current_dict, patch_dict)

    if patch_model.append_presentation_rules:
        existing_rules = merged.setdefault("learned_preferences", {}).setdefault(
            "presentation_rules", []
        )
        for rule in patch_model.append_presentation_rules:
            if rule not in existing_rules:
                existing_rules.append(rule)

    if patch_model.append_visual_edit_rules:
        existing_visual_rules = merged.setdefault("learned_preferences", {}).setdefault(
            "visual_edit_rules", []
        )
        for rule in patch_model.append_visual_edit_rules:
            if rule not in existing_visual_rules:
                existing_visual_rules.append(rule)

    updated_brand = BrandMaster.model_validate(merged)
    save_brand(updated_brand, path)
    return updated_brand


def export_brand_schema(schema_path: str | Path | None = None) -> dict[str, Any]:
    """Export the canonical JSON Schema for `BrandMaster` to share with Sebastian and Ivan."""
    target = resolve_safe_brand_path(schema_path, allow_missing=True) if schema_path else DEFAULT_SCHEMA_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    schema = BrandMaster.model_json_schema()
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    schema["title"] = "MarkedownMasterBrand"
    target.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8")
    return schema


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage master_brand.json and export JSON Schema")
    parser.add_argument(
        "--export-schema",
        action="store_true",
        help="Export data/master_brand.schema.json from BrandMaster Pydantic model",
    )
    parser.add_argument(
        "--validate",
        type=str,
        default=str(DEFAULT_BRAND_PATH),
        help="Validate a master_brand.json file",
    )
    args = parser.parse_args()

    if args.export_schema:
        export_brand_schema()
        print(f"Exported JSON Schema to {DEFAULT_SCHEMA_PATH}")

    brand = load_brand(args.validate)
    print(f"Validated brand '{brand.identity.name}' ({brand.brand_id}) successfully.")


if __name__ == "__main__":
    main()
