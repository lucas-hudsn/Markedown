"""Local `master_brand.json` store, patcher, and JSON Schema exporter (Step 1.1)."""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.models.brand import BrandMaster, BrandPatchRequest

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


def load_brand(path: str | Path | None = None) -> BrandMaster:
    """Load and validate `master_brand.json` from disk."""
    target = Path(path) if path else DEFAULT_BRAND_PATH
    if not target.is_absolute():
        target = PROJECT_ROOT / target
    raw = json.loads(target.read_text(encoding="utf-8"))
    return BrandMaster.model_validate(raw)


def save_brand(brand: BrandMaster, path: str | Path | None = None) -> Path:
    """Validate and write `BrandMaster` to disk with an updated timestamp."""
    target = Path(path) if path else DEFAULT_BRAND_PATH
    if not target.is_absolute():
        target = PROJECT_ROOT / target
    target.parent.mkdir(parents=True, exist_ok=True)
    brand.updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = brand.model_dump(mode="json")
    target.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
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
    target = Path(schema_path) if schema_path else DEFAULT_SCHEMA_PATH
    if not target.is_absolute():
        target = PROJECT_ROOT / target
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
