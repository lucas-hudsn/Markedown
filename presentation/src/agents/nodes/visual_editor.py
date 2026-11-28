"""Node 4 — `visual_editor` powered by Nano Banana 2 (`gemini-3.1-flash-image`), Pro (`gemini-3-pro-image`) & Neon SVG Studio.

Handles:
1. Optional LangGraph visual restyling node (`visual_editor`) that generates or harmonizes
   slide visuals to match `DESIGN.md` and `master_brand.json` hex colors.
2. Standalone conversational image/product edit endpoint (`edit_visual_asset`) for Ivan's
   dashboard (`POST /api/edit/visual`) with multimodal source-image/logo byte attachment
   and full `DESIGN.md` prompt locking.
3. Multi-Archetype Brand SVG Synthesis via `src.generators.svg_studio`:
   - Archetype-aware brand logo lockups (`ensure_brand_logo_assets`) for every brand sector.
   - Prompt-driven editorial illustrations, ISO technical blueprints, system architecture
     diagrams, data infographics, social cards, and logo lockups — all linted against
     `DESIGN.md` and Sebastian's CIEDE2000 rule engine.
"""

from __future__ import annotations

import base64
import logging
import os
import uuid
from pathlib import Path
from typing import Any

from src.agents.gemini_client import (
    MODEL_FALLBACKS,
    NANO_BANANA_MODEL,
    NANO_BANANA_PRO_MODEL,
    is_gemini_configured,
)
from src.agents.state import PresentationState
from src.assets.base_catalog import resolve_base_template
from src.design_tools.brand_context import (
    best_contrast_text,
    build_enriched_visual_prompt,
    is_editorial_modern_brand,
    load_multimodal_asset_bytes,
    pick_dark_surface,
    resolve_local_asset_path,
)
from src.generators.svg_studio import (
    build_brand_logo_svgs,
    generate_branded_svg,
)
from src.models.brand import BrandMaster

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ASSETS_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs") / "assets"


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def feather_cover_image_to_canvas(
    image_path: Path,
    canvas_hex: str = "#FCFAF5",
    fade_start: float = 0.44,
    fade_end: float = 0.68,
) -> Path:
    """Smoothly feather the right side of a full-bleed cover image into the slide canvas color.

    Produces the seamless painterly bleed-to-cream horizon transition (matching editorial decks
    like telli's Candidate Guide cover) without relying on CSS gradients.
    """
    try:
        from PIL import Image

        with Image.open(image_path) as im:
            rgb = im.convert("RGBA")
            w, h = rgb.size
            # Create a 16:9 crop/resize at 1440x810 for crisp full-bleed composition
            target_w, target_h = 1440, 810
            scale = max(target_w / w, target_h / h)
            resized = rgb.resize((round(w * scale), round(h * scale)), Image.Resampling.LANCZOS)
            rw, rh = resized.size
            left = max(0, (rw - target_w) // 2)
            top = max(0, (rh - target_h) // 2)
            cropped = resized.crop((left, top, left + target_w, top + target_h))

            # Shift artwork slightly left so subject sits comfortably in the left 58%
            r_bg, g_bg, b_bg = _hex_to_rgb(canvas_hex)
            canvas = Image.new("RGBA", (target_w, target_h), (r_bg, g_bg, b_bg, 255))

            # Build smooth cosine horizontal fade mask: opaque on left, fading smoothly into canvas_hex
            import math

            mask_strip = Image.new("L", (target_w, 1))
            px = mask_strip.load()
            x0 = int(target_w * fade_start)
            x1 = int(target_w * fade_end)
            span = max(1, x1 - x0)
            for x in range(target_w):
                if x <= x0:
                    alpha = 255
                elif x >= x1:
                    alpha = 0
                else:
                    t = (x - x0) / span
                    # Smoothstep cosine curve for natural atmospheric mist transition
                    alpha = round(255 * 0.5 * (1.0 + math.cos(math.pi * t)))
                px[x, 0] = alpha
            full_mask = mask_strip.resize((target_w, target_h), Image.Resampling.NEAREST)
            canvas.paste(cropped, (0, 0), full_mask)

            feathered_path = image_path.with_name(f"{image_path.stem}-feathered.png")
            canvas.convert("RGB").save(feathered_path, format="PNG", optimize=True)
            return feathered_path
    except Exception:  # noqa: BLE001
        return image_path


def ensure_brand_logo_assets(brand: BrandMaster) -> None:
    """Synthesize archetype-aware brand SVG logo lockups (light, dark, mark, mono, favicon) when missing on disk."""
    from src.security import resolve_contained_path, validate_safe_slug

    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")
    brand_dir = resolve_contained_path(DEFAULT_ASSETS_DIR, "brand", safe_brand_id)
    brand_dir.mkdir(parents=True, exist_ok=True)
    logo_svgs = build_brand_logo_svgs(brand)

    slot_specs = (
        ("logo_light", "logo-light.svg"),
        ("logo_dark", "logo-dark.svg"),
        ("logo_mark", "logo-mark.svg"),
        ("logo_mono_black", "logo-mono-black.svg"),
        ("favicon", "favicon.svg"),
    )
    for attr_name, filename in slot_specs:
        current_ref = getattr(brand.visuals.assets, attr_name, None)
        if not current_ref or not _resolve_existing_local_asset(current_ref):
            out_path = brand_dir / filename
            out_path.write_text(logo_svgs[attr_name], encoding="utf-8")
            setattr(
                brand.visuals.assets,
                attr_name,
                f"/outputs/assets/brand/{safe_brand_id}/{filename}",
            )


def _is_dark_surface_hex(hex_color: str) -> bool:
    from src.design_tools.consistency_tools import contrast_ratio

    return contrast_ratio("#FFFFFF", hex_color) > contrast_ratio("#1F2933", hex_color)


def _resolve_light_surface_hex(brand: BrandMaster, canvas_hex: str | None = None) -> str:
    c = brand.visuals.colors
    avoid = {
        hx.strip().upper()
        for hx in (brand.onboarding.avoid.colors if brand.onboarding else [])
        if hx and hx.strip()
    }
    bg = c.background.upper()
    if not _is_dark_surface_hex(bg) and bg not in avoid:
        return bg
    if canvas_hex:
        cand = canvas_hex.strip().upper()
        if cand.startswith("#") and cand not in avoid and not _is_dark_surface_hex(cand):
            return cand
    return "#FFFFFF" if "#FFFFFF" not in avoid else "#F8F9FA"


LOGO_APPLICATION_STYLES: dict[str, str] = {
    "auto": "Creatively integrate the brand logo where natural (e.g., subtle corner badge, product surface emboss, or UI header watermark) using the dark or light logo variant that contrasts with the surface.",
    "subtle_watermark": "Place a clean, semi-transparent brand logo watermark in the top-right or bottom-right safe zone.",
    "product_emboss": "Composite and emboss the brand logo onto the physical product, packaging, or hardware surface with realistic material lighting and perspective.",
    "apparel_stitch": "Apply the brand logo as high-detail embroidery or screen-print on merchandise/apparel fabric with natural folds and studio lighting.",
    "ui_header_badge": "Render the brand logo inside the application window header or title block.",
    "none": "Do not add a logo overlay.",
}


def _select_logo_for_theme(brand: BrandMaster, surface: str = "light") -> str | None:
    assets = brand.visuals.assets
    if surface == "light":
        return assets.logo_light or assets.logo_dark
    return assets.logo_dark or assets.logo_light


def _render_branded_svg_asset(
    brand: BrandMaster,
    prompt: str,
    asset_id: str,
    source_image: str | None = None,
    logo_mode: str = "auto",
) -> Path:
    """Delegate studio-grade brand SVG synthesis to `src.generators.svg_studio.generate_branded_svg`."""
    DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    generated = generate_branded_svg(
        brand=brand,
        prompt=prompt,
        category="auto",
        aspect_ratio="16:10",
        surface_theme="auto",
        asset_id=asset_id,
        output_dir=DEFAULT_ASSETS_DIR,
        record_memory=False,
    )
    return Path(generated.svg_path)


def edit_visual_asset(
    brand: BrandMaster,
    prompt: str,
    image_url: str | None = None,
    use_pro: bool = False,
    logo_mode: str = "auto",
    feather_to_canvas_hex: str | None = None,
    base_template_id: str | None = None,
    max_vision_retries: int = 2,
) -> dict[str, Any]:
    """Run Nano Banana 2.1 / Pro visual editing with base-template attachment, raster logo bytes, and 3-way Vision QA."""
    from src.workflows.decision_model import run_multimodal_base_comparison_qa

    ensure_brand_logo_assets(brand)
    model_id = NANO_BANANA_PRO_MODEL if use_pro else NANO_BANANA_MODEL
    is_dark_hint = "dark" in (prompt or "").lower()
    target_body_hex = (
        pick_dark_surface(brand)
        if is_dark_hint
        else _resolve_light_surface_hex(brand, canvas_hex=brand._resolve_canvas_hex())
    )
    surface_hint = "dark" if _is_dark_surface_hex(target_body_hex) else "light"
    logo_url = _select_logo_for_theme(brand, surface_hint)
    logo_instruction = LOGO_APPLICATION_STYLES.get(logo_mode, LOGO_APPLICATION_STYLES["auto"])

    before_image_url: str | None = image_url
    base_image_path: Path | None = resolve_local_asset_path(image_url) if image_url else None
    resolved_template_id: str | None = base_template_id
    resolved_template = None
    if base_template_id and not image_url:
        resolved_template = resolve_base_template(
            item_type="",
            surface_theme=surface_hint,
            template_id=base_template_id,
            brand_id=brand.brand_id,
        )
        if resolved_template is not None:
            before_image_url = resolved_template.image_url
            base_image_path = Path(resolved_template.image_path)
            resolved_template_id = resolved_template.template_id

    prompt_pack = build_enriched_visual_prompt(
        brand,
        prompt,
        kind="visual",
        surface_theme=surface_hint,
        logo_mode=logo_mode,
        include_design_md=True,
    )
    base_edit_clause = ""
    if resolved_template is not None:
        pz = resolved_template.print_zone
        base_edit_clause = (
            f" Base Template Edit Lock ({resolved_template.template_id} — {resolved_template.label}): "
            "Preserve the exact product/scene silhouette, camera angle, shadows, lighting, and folds from IMAGE 1. "
            f"Place the exact logo from IMAGE 2 cleanly inside '{pz.placement_label}' "
            f"(normalized zone x={pz.x:.2f}, y={pz.y:.2f}, w={pz.w:.2f}, h={pz.h:.2f}) "
            f"matching material physics ({resolved_template.material_physics})."
        )
    logo_clause = (
        f" Creative Logo Integration ({logo_mode} using {logo_url}): {logo_instruction}"
        if (logo_mode != "none" and logo_url)
        else ""
    )
    enriched_prompt = f"{prompt_pack['enforced_prompt']}{base_edit_clause}{logo_clause}"
    asset_id = f"nb2-{brand.brand_id}-{uuid.uuid4().hex[:8]}"

    target_ink_hex = best_contrast_text(target_body_hex, brand, min_ratio=4.5)
    resolved_logo_path = resolve_local_asset_path(logo_url) if (logo_mode != "none" and logo_url) else None
    sample_region = resolved_template.recolorable_region if resolved_template is not None else None

    if is_gemini_configured():
        try:
            from google import genai  # type: ignore
            from google.genai import types  # type: ignore

            client = genai.Client(
                api_key=os.getenv("GEMINI_API_KEY", "").strip(),
                http_options=types.HttpOptions(timeout=60000),
            )
            source_ref = str(base_image_path) if base_image_path is not None else image_url
            source_bytes = load_multimodal_asset_bytes(source_ref) if source_ref else None
            logo_bytes = (
                load_multimodal_asset_bytes(logo_url)
                if (logo_mode != "none" and logo_url)
                else None
            )

            max_attempts = max(1, int(max_vision_retries))
            attempt_prompt = enriched_prompt
            best_live: dict[str, Any] | None = None
            attempts_run = 0

            for attempt in range(1, max_attempts + 1):
                attempts_run = attempt
                attempt_model = (
                    NANO_BANANA_PRO_MODEL if (use_pro or attempt > 1) else NANO_BANANA_MODEL
                )
                candidates = MODEL_FALLBACKS.get(attempt_model, [attempt_model])

                contents_parts: list[Any] = [attempt_prompt]
                if source_bytes is not None:
                    raw_img, mime_type = source_bytes
                    contents_parts.append("IMAGE 1 — BASE TEMPLATE / SOURCE IMAGE (preserve silhouette, framing & lighting):")
                    contents_parts.append(types.Part.from_bytes(data=raw_img, mime_type=mime_type))
                if logo_bytes is not None:
                    raw_logo, logo_mime = logo_bytes
                    contents_parts.append("IMAGE 2 — OFFICIAL BRAND LOGO (preserve exact geometry & spelling):")
                    contents_parts.append(types.Part.from_bytes(data=raw_logo, mime_type=logo_mime))

                out_path: Path | None = None
                winning_model = attempt_model
                for candidate_model in candidates:
                    try:
                        response = client.models.generate_content(
                            model=candidate_model,
                            contents=contents_parts if len(contents_parts) > 1 else attempt_prompt,
                            config=types.GenerateContentConfig(
                                response_modalities=["IMAGE"],
                            ),
                        )
                        parts = (
                            response.candidates[0].content.parts
                            if response and response.candidates
                            else []
                        )
                        for part in parts:
                            inline = getattr(part, "inline_data", None)
                            if inline and getattr(inline, "data", None):
                                DEFAULT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
                                fname = f"{asset_id}.png" if attempt == 1 else f"{asset_id}-r{attempt}.png"
                                candidate_path = DEFAULT_ASSETS_DIR / fname
                                raw_bytes = (
                                    inline.data
                                    if isinstance(inline.data, bytes)
                                    else base64.b64decode(inline.data)
                                )
                                candidate_path.write_bytes(raw_bytes)
                                if feather_to_canvas_hex:
                                    candidate_path = feather_cover_image_to_canvas(
                                        candidate_path, canvas_hex=feather_to_canvas_hex
                                    )
                                out_path = candidate_path
                                winning_model = candidate_model
                                break
                        if out_path is not None:
                            break
                    except Exception as exc:  # noqa: BLE001
                        logger.debug("Nano Banana visual candidate %s failed: %s", candidate_model, exc)
                        continue

                if out_path is None:
                    break

                qa = run_multimodal_base_comparison_qa(
                    brand=brand,
                    output_image_path=out_path,
                    base_image_path=base_image_path,
                    logo_image_path=resolved_logo_path,
                    target_body_hex=target_body_hex,
                    target_ink_hex=target_ink_hex,
                    item_label=resolved_template.label if resolved_template else asset_id,
                    finish_mode=logo_mode,
                    sample_region=sample_region,
                )
                candidate_record = {
                    "out_path": out_path,
                    "model": winning_model,
                    "qa": qa,
                    "prompt_applied": attempt_prompt,
                    "attempt_count": attempts_run,
                }
                if (
                    best_live is None
                    or (qa.passed and not best_live["qa"].passed)
                    or (
                        qa.passed == best_live["qa"].passed
                        and qa.visual_score > best_live["qa"].visual_score
                    )
                ):
                    best_live = candidate_record

                if qa.passed:
                    break

                if attempt < max_attempts:
                    defect_fixes = [
                        str(iss.get("fix_instruction", "")).strip()
                        for iss in qa.issues
                        if str(iss.get("fix_instruction", "")).strip()
                    ]
                    addon = " ".join(
                        part for part in [qa.retry_prompt_addon.strip(), *defect_fixes[:3]] if part
                    ).strip()
                    if addon:
                        attempt_prompt = f"{enriched_prompt} | MANDATORY QA RETRY FIXES (Attempt {attempt + 1}): {addon}"

            if best_live is not None:
                final_path: Path = best_live["out_path"]
                final_qa = best_live["qa"]
                pixel_audit_dict = dict(final_qa.pixel_audit)
                avoid_hits = pixel_audit_dict.get("avoid_color_hits") or []
                lint_issues = [
                    {
                        "code": f"VISION_{str(iss.get('category', 'DEFECT')).upper()}",
                        "severity": "error" if iss.get("severity") == "blocking" else "warning",
                        "location": f"{final_path.name}:{iss.get('region', 'canvas')}",
                        "message": str(iss.get("description", "Visual QA defect detected.")),
                        "remediation": str(
                            iss.get("fix_instruction", "Regenerate asset adhering strictly to DESIGN.md.")
                        ),
                    }
                    for iss in final_qa.issues
                ]
                return {
                    "asset_id": asset_id,
                    "model": best_live["model"],
                    "mode": "gemini_live",
                    "logo_mode": logo_mode,
                    "logo_asset_used": logo_url,
                    "source_image": image_url,
                    "before_image_url": before_image_url,
                    "base_template_id": resolved_template_id,
                    "prompt_applied": best_live["prompt_applied"],
                    "asset_path": str(final_path),
                    "asset_url": f"/outputs/assets/{final_path.name}",
                    "design_md_lint": {
                        "brand_id": brand.brand_id,
                        "deck_id": final_path.name,
                        "passed": bool(final_qa.passed),
                        "score": int(final_qa.visual_score),
                        "checked_slides": 0,
                        "html_checked": False,
                        "issues": lint_issues,
                    },
                    "sebastian_rules_passed": len(avoid_hits) == 0,
                    "vision_qa": final_qa.model_dump(mode="json"),
                    "pixel_audit": pixel_audit_dict,
                    "attempt_count": int(attempts_run),
                }
        except Exception as exc:  # noqa: BLE001
            logger.debug("Live Nano Banana visual editing unavailable: %s", exc)

    generated = generate_branded_svg(
        brand=brand,
        prompt=prompt,
        category="auto",
        aspect_ratio="16:10",
        surface_theme="auto",
        asset_id=asset_id,
        output_dir=DEFAULT_ASSETS_DIR,
        record_memory=False,
    )
    fallback_qa = run_multimodal_base_comparison_qa(
        brand=brand,
        output_image_path=generated.svg_path,
        base_image_path=base_image_path,
        logo_image_path=resolved_logo_path,
        target_body_hex=target_body_hex,
        target_ink_hex=target_ink_hex,
        item_label=resolved_template.label if resolved_template else asset_id,
        finish_mode=logo_mode,
        sample_region=sample_region,
    )
    return {
        "asset_id": asset_id,
        "model": model_id,
        "mode": "studio_svg_fallback",
        "logo_mode": logo_mode,
        "logo_asset_used": logo_url,
        "source_image": image_url,
        "before_image_url": before_image_url,
        "base_template_id": resolved_template_id,
        "prompt_applied": enriched_prompt,
        "asset_path": generated.svg_path,
        "asset_url": generated.svg_url,
        "svg_category": generated.category,
        "design_md_lint": generated.design_md_lint,
        "sebastian_rules_passed": generated.sebastian_rules_passed,
        "vision_qa": fallback_qa.model_dump(mode="json"),
        "pixel_audit": dict(fallback_qa.pixel_audit),
        "attempt_count": 1,
    }


def _resolve_existing_local_asset(ref: str) -> Path | None:
    return resolve_local_asset_path(ref)


def visual_editor(state: PresentationState) -> dict[str, Any]:
    """Node 4 — Optional Nano Banana 2.1 pass over slides that include visual prompts or artwork slots."""
    enable_nb = state.get("enable_nano_banana", True)
    deck = state["deck"]
    brand = state["brand"]
    events = list(state.get("events", []))

    # Always ensure crisp SVG brand logo lockups exist on disk (e.g., when onboarding JSON has logo_light: null)
    ensure_brand_logo_assets(brand)

    if not enable_nb:
        events.append(
            {
                "node": "visual_editor",
                "model": NANO_BANANA_MODEL,
                "status": "skipped",
                "message": "Nano Banana 2 visual pass skipped (enable_nano_banana=False).",
            }
        )
        return {"deck": deck, "brand": brand, "events": events}

    is_editorial = is_editorial_modern_brand(brand)
    edited_count = 0
    for slide in deck.slides:
        # Handle bento_grid photo tile if a card specifies an image prompt or existing local asset
        if slide.layout_type == "bento_grid":
            for card in slide.cards:
                if card.icon_hint == "photo" and not _resolve_existing_local_asset(card.image_url or ""):
                    photo_prompt = card.body or f"Warm editorial portrait for {brand.identity.name}"
                    res = edit_visual_asset(
                        brand=brand,
                        prompt=photo_prompt,
                        logo_mode="none",
                    )
                    card.image_url = res["asset_url"]
                    if res["asset_url"] not in brand.visuals.assets.generated_assets:
                        brand.visuals.assets.generated_assets.append(res["asset_url"])
                    edited_count += 1

        needs_slide_visual = (
            slide.layout_type in {"hero_title", "split_feature"}
            or bool(slide.visual_prompt)
        )
        # Skip generating a generic SVG over split_feature slides that use a bespoke interactive UI card
        if slide.layout_type == "split_feature" and slide.visual_card_type and not slide.visual_prompt:
            continue

        if needs_slide_visual:
            # Preserve verified local brand studio photography & vector diagrams if already bound on the slide
            existing_ref = (slide.image_url or "").strip()
            existing_local = _resolve_existing_local_asset(existing_ref)
            if existing_local and existing_ref.startswith("/outputs/assets/brand/"):
                if (
                    slide.layout_type == "hero_title"
                    and is_editorial
                    and existing_local.suffix.lower() in {".png", ".jpg", ".jpeg"}
                    and not existing_local.stem.endswith("-feathered")
                ):
                    feathered = feather_cover_image_to_canvas(
                        existing_local, canvas_hex=brand.visuals.colors.background
                    )
                    rel = feathered.relative_to(PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs"))
                    slide.image_url = f"/outputs/{rel.as_posix()}"
                if slide.image_url and slide.image_url not in brand.visuals.assets.generated_assets:
                    brand.visuals.assets.generated_assets.append(slide.image_url)
                edited_count += 1
                continue

            prompt = slide.visual_prompt or f"{brand.identity.name} — {slide.headline}"
            feather_hex = (
                brand.visuals.colors.background
                if (slide.layout_type == "hero_title" and is_editorial)
                else None
            )
            result = edit_visual_asset(
                brand=brand,
                prompt=prompt,
                image_url=slide.image_url,
                logo_mode="none" if is_editorial else "auto",
                feather_to_canvas_hex=feather_hex,
            )
            slide.image_url = result["asset_url"]
            if result["asset_url"] not in brand.visuals.assets.generated_assets:
                brand.visuals.assets.generated_assets.append(result["asset_url"])
            edited_count += 1

    events.append(
        {
            "node": "visual_editor",
            "model": NANO_BANANA_MODEL,
            "status": "completed",
            "message": f"Styled {edited_count} slide visuals with Nano Banana 2 ({NANO_BANANA_MODEL}).",
        }
    )
    return {
        "deck": deck,
        "brand": brand,
        "events": events,
    }
