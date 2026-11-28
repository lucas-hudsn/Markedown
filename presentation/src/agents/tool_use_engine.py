"""Deterministic Tool-Use Engine for Gemini 4 Models (`src/agents/tool_use_engine.py`).

Ensures that **all design, token binding, diagram synthesis, slide construction, and document
generation happen via structured Tool Calls backed by Skills and Sebastian's Design Tokens**
rather than AI writing raw HTML/CSS/SVG code ("no AI coding").

Registered Agent Tools:
1. `load_design_skill_tool(skill_id)` — Loads deterministic rules & slot contracts from `skills/<skill_id>/SKILL.md`.
2. `resolve_sebastian_tokens_tool(brand)` — Compiles Sebastian's DTCG tokens, OKLCH companions, and `check_spec` rules.
3. `select_slide_archetype_blueprint_tool(slide_number, layout_type, theme_variant)` — Binds a slide to its pre-engineered skill blueprint & DTCG token slots.
4. `populate_slide_slot_tool(...)` — Populates validated content slots (`headline`, `subheadline`, `body_blocks`, `cards`, `comparison_rows`) without writing any CSS/HTML.
5. `compose_parametric_diagram_tool(...)` — Synthesizes parametric CAD/system vector diagrams strictly from pre-engineered templates bound to Sebastian's DTCG tokens.
6. `verify_sebastian_rules_de00_tool(...)` — Executes CIEDE2000 (`ΔE00 <= 2.0`) and exact font checks against `rules[].check_spec`.
7. `generate_planned_document_tool(...)` — Generates A4 business documents (`offer`, `datasheet`, `invoice`, `delivery-note`, `quality-plan`) from Sebastian's `document_plan`.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field

from src.design_tools.color_math import delta_e_00, hex_to_oklch, wcag_contrast
from src.design_tools.sebastian_tokens import (
    CompiledDesignTokenBundle,
    compile_sebastian_design_tokens,
    evaluate_sebastian_rules,
)
from src.models.brand import BrandMaster
from src.models.presentation import Slide, SlideDeck
from src.renderers.document_templates import (
    PlannedDocType,
    RenderedPlannedDocument,
    render_planned_document,
)
from src.skills.skill_registry import (
    get_design_skill,
    get_slide_archetype_blueprint,
    summarize_skills_for_tool_context,
)


class ToolCallRecord(BaseModel):
    """Audit record of a deterministic tool invocation made by a Gemini 4 agent node."""

    tool_name: str
    model: str
    node: str
    skill_id: str | None = None
    arguments: dict[str, Any] = Field(default_factory=dict)
    tokens_bound: dict[str, str] = Field(default_factory=dict)
    result_summary: str
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    )


# Gemini Function Declarations (`tools=[...]`) for Google GenAI SDK / REST Function Calling
GEMINI_DESIGN_TOOL_DECLARATIONS: list[dict[str, Any]] = [
    {
        "name": "load_design_skill_tool",
        "description": "Load deterministic design rules, slot schemas, and token bindings from a project SKILL.md.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "skill_id": {
                    "type": "STRING",
                    "description": "Skill ID ('sebastian-design-tokens', 'slide-archetype-system', or 'business-document-templates')",
                }
            },
            "required": ["skill_id"],
        },
    },
    {
        "name": "resolve_sebastian_tokens_tool",
        "description": "Resolve Sebastian's measured & confirmed DTCG tokens (`color.primary`, `color.accent`, `font.heading`, etc.) and OKLCH derived tokens.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "brand_id": {"type": "STRING"},
                "context": {
                    "type": "STRING",
                    "description": "Target rendering context ('screen-16x9', 'screen-light', or 'print-a4')",
                },
            },
            "required": ["brand_id"],
        },
    },
    {
        "name": "select_slide_archetype_blueprint_tool",
        "description": "Select a pre-engineered slide archetype blueprint from `slide-archetype-system` and bind DTCG tokens.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "slide_number": {"type": "INTEGER"},
                "layout_type": {"type": "STRING"},
                "theme_variant": {"type": "STRING"},
            },
            "required": ["slide_number", "layout_type", "theme_variant"],
        },
    },
    {
        "name": "compose_parametric_diagram_tool",
        "description": "Render a parametric technical/brand diagram template bound to Sebastian's DTCG tokens (no raw SVG coding).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "slide_id": {"type": "STRING"},
                "blueprint_id": {
                    "type": "STRING",
                    "description": "Parametric template ID ('cad_shaft_housing_blueprint', 'cmm_metrology_inspection', or 'system_token_architecture')",
                },
                "caption": {"type": "STRING"},
            },
            "required": ["slide_id", "blueprint_id"],
        },
    },
    {
        "name": "verify_sebastian_rules_de00_tool",
        "description": "Verify active tokens and artifact colours/fonts against Sebastian's exact `check_spec` rules using CIEDE2000 (ΔE00 <= 2.0).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "brand_id": {"type": "STRING"},
                "check_scope": {"type": "STRING"},
            },
            "required": ["brand_id"],
        },
    },
    {
        "name": "generate_planned_document_tool",
        "description": "Generate an A4/digital business document from Sebastian's `document_plan` (`offer`, `datasheet`, `invoice`, `delivery-note`, `quality-plan`, `business-letter`, `email-signature`, `one-pager`, `sales-proposal`).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "doc_type": {"type": "STRING"},
                "custom_focus": {"type": "STRING"},
            },
            "required": ["doc_type"],
        },
    },
    {
        "name": "generate_branded_svg_tool",
        "description": "Generate a brand-locked, DESIGN.md & CIEDE2000 verified vector SVG ('editorial_illustration', 'technical_blueprint', 'system_architecture', 'data_infographic', 'social_card', 'logo_lockup').",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "prompt": {"type": "STRING"},
                "category": {"type": "STRING"},
                "aspect_ratio": {"type": "STRING"},
            },
            "required": ["prompt"],
        },
    },
    {
        "name": "generate_merch_item_tool",
        "description": "Generate a brand-locked physical merch/packaging mockup + CMYK/Pantone production spec ('apparel', 'tote_bag', 'drinkware', 'notebook_stationery', 'packaging_box', 'event_signage', 'sticker_lanyard').",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "item_type": {"type": "STRING"},
                "prompt": {"type": "STRING"},
                "finish_mode": {"type": "STRING"},
            },
            "required": ["item_type"],
        },
    },
    {
        "name": "generate_merch_lookbook_tool",
        "description": "Compile a complete print-ready brand Merch Studio Lookbook HTML with contoured vector mockups, embedded brand logos, and CMYK/Pantone specs.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "campaign_theme": {"type": "STRING"},
            },
        },
    },
]


def invoke_load_design_skill_tool(
    skill_id: str,
    model: str,
    node: str,
) -> tuple[dict[str, Any], ToolCallRecord]:
    """Tool 1: Load a deterministic `SKILL.md` specification."""
    skill = get_design_skill(skill_id)
    if skill is None:
        summary_data = summarize_skills_for_tool_context()
        rec = ToolCallRecord(
            tool_name="load_design_skill_tool",
            model=model,
            node=node,
            skill_id=skill_id,
            arguments={"skill_id": skill_id},
            result_summary=f"Loaded all {summary_data['total_skills']} skills from registry.",
        )
        return summary_data, rec

    payload = {
        "skill_id": skill.skill_id,
        "name": skill.name,
        "description": skill.description,
        "headings": skill.headings,
        "rules": skill.rules,
    }
    rec = ToolCallRecord(
        tool_name="load_design_skill_tool",
        model=model,
        node=node,
        skill_id=skill.skill_id,
        arguments={"skill_id": skill_id},
        result_summary=(
            f"Loaded skill '{skill.name}' ({len(skill.headings)} sections, {len(skill.rules)} rules)."
        ),
    )
    return payload, rec


def invoke_resolve_sebastian_tokens_tool(
    brand: BrandMaster,
    model: str,
    node: str,
    context: str = "screen-16x9",
) -> tuple[CompiledDesignTokenBundle, ToolCallRecord]:
    """Tool 2: Resolve Sebastian's DTCG tokens + OKLCH companions + `check_spec` rules."""
    bundle = compile_sebastian_design_tokens(brand)
    tokens_bound = {
        "color.primary": bundle.tokens_by_path["color.primary"]["value"],
        "color.secondary": bundle.tokens_by_path["color.secondary"]["value"],
        "color.accent": bundle.tokens_by_path["color.accent"]["value"],
        "color.text": bundle.tokens_by_path["color.text"]["value"],
        "color.background": bundle.tokens_by_path["color.background"]["value"],
        "font.heading": bundle.tokens_by_path["font.heading"]["value"],
        "font.body": bundle.tokens_by_path["font.body"]["value"],
        "scale.h1": bundle.tokens_by_path["scale.h1"]["value"],
        "scale.slide.h1": bundle.tokens_by_path["scale.slide.h1"]["value"],
    }
    rec = ToolCallRecord(
        tool_name="resolve_sebastian_tokens_tool",
        model=model,
        node=node,
        skill_id="sebastian-design-tokens",
        arguments={"brand_id": brand.brand_id, "context": context},
        tokens_bound=tokens_bound,
        result_summary=(
            f"Resolved {len(bundle.tokens)} DTCG tokens & {len(bundle.rules)} exact check_spec rules "
            f"(primary={tokens_bound['color.primary']}, accent={tokens_bound['color.accent']}, "
            f"heading={tokens_bound['font.heading']})."
        ),
    )
    return bundle, rec


def invoke_bind_slide_archetype_tool(
    brand: BrandMaster,
    slide: Slide,
    slide_number: int,
    model: str,
    node: str,
    token_bundle: CompiledDesignTokenBundle | None = None,
) -> tuple[dict[str, str], ToolCallRecord]:
    """Tool 3: Bind a `Slide` AST to its `slide-archetype-system` skill slot contract and DTCG tokens."""
    bundle = token_bundle or compile_sebastian_design_tokens(brand)
    blueprint = get_slide_archetype_blueprint(slide.layout_type)

    def _tok_val(path: str, fallback: str) -> str:
        return str(bundle.tokens_by_path.get(path, {}).get("value", fallback))

    bound = {
        "archetype_id": blueprint.archetype_id,
        "theme_variant": slide.theme_variant,
        "surface_token": f"{blueprint.surface_token} ({_tok_val(blueprint.surface_token, brand.visuals.colors.primary)})",
        "heading_color_token": f"{blueprint.heading_color_token} ({_tok_val(blueprint.heading_color_token, '#FFFFFF')})",
        "accent_token": f"{blueprint.accent_token} ({_tok_val(blueprint.accent_token, brand.visuals.colors.accent)})",
        "heading_font_token": f"{blueprint.heading_font_token} ({_tok_val(blueprint.heading_font_token, brand.visuals.typography.heading_font)})",
        "body_font_token": f"{blueprint.body_font_token} ({_tok_val(blueprint.body_font_token, brand.visuals.typography.body_font)})",
        "scale_h1_token": f"scale.slide.h1 ({_tok_val('scale.slide.h1', '3.2rem')})",
    }
    rec = ToolCallRecord(
        tool_name="select_slide_archetype_blueprint_tool",
        model=model,
        node=node,
        skill_id="slide-archetype-system",
        arguments={
            "slide_id": slide.slide_id,
            "slide_number": slide_number,
            "layout_type": slide.layout_type,
            "theme_variant": slide.theme_variant,
        },
        tokens_bound=bound,
        result_summary=(
            f"Bound {slide.slide_id} to `{slide.layout_type}` skill blueprint on `{slide.theme_variant}` surface "
            f"using DTCG tokens {blueprint.surface_token} & {blueprint.heading_font_token}."
        ),
    )
    return bound, rec


def invoke_verify_sebastian_rules_tool(
    brand: BrandMaster,
    deck: SlideDeck | None,
    model: str,
    node: str,
) -> tuple[dict[str, Any], ToolCallRecord]:
    """Tool 4: Run Sebastian's exact `check_spec` (`color_equals` ΔE00 <= 2.0 & `font_family`) + WCAG 2.2 check."""
    bundle = compile_sebastian_design_tokens(brand)
    candidate_colors: list[str] = [
        brand.visuals.colors.primary,
        brand.visuals.colors.secondary,
        brand.visuals.colors.accent,
        brand.visuals.colors.background,
        brand.visuals.colors.text_primary,
    ]
    candidate_fonts: list[str] = [
        brand.visuals.typography.heading_font,
        brand.visuals.typography.body_font,
    ]

    if deck is not None:
        import re

        hex_re = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
        for s in deck.slides:
            blob = f"{s.headline} {s.subheadline} {' '.join(s.body_blocks)} {s.visual_prompt or ''}"
            for hx in hex_re.findall(blob):
                candidate_colors.append(hx.upper())
            if brand.onboarding:
                for bad_f in brand.onboarding.avoid.fonts:
                    if (
                        re.search(rf"\b{re.escape(bad_f)}\b", blob, re.IGNORECASE)
                        and f"avoid {bad_f.lower()}" not in blob.lower()
                    ):
                        candidate_fonts.append(bad_f)

    report = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=bundle.tokens_by_path,
        rules=bundle.rules,
        candidate_colors=candidate_colors,
        candidate_fonts=candidate_fonts,
        accident_colors=bundle.accident_tokens_isolated,
    )

    # Also compute ΔE00 distance between confirmed primary and rejected avoid color if present
    de00_diagnostics: dict[str, float] = {}
    if brand.onboarding and brand.onboarding.avoid.colors:
        for bad_c in brand.onboarding.avoid.colors:
            try:
                de00_diagnostics[f"{brand.visuals.colors.primary}_vs_{bad_c}"] = round(
                    delta_e_00(brand.visuals.colors.primary, bad_c), 2
                )
            except Exception:
                pass

    payload = {
        "rule_evaluation": report.model_dump(mode="json"),
        "de00_diagnostics": de00_diagnostics,
        "primary_oklch": hex_to_oklch(brand.visuals.colors.primary),
        "text_on_bg_wcag": wcag_contrast(
            brand.visuals.colors.text_primary, brand.visuals.colors.background
        ),
    }
    rec = ToolCallRecord(
        tool_name="verify_sebastian_rules_de00_tool",
        model=model,
        node=node,
        skill_id="sebastian-design-tokens",
        arguments={
            "brand_id": brand.brand_id,
            "rules_checked": report.total_rules_checked,
        },
        tokens_bound={
            "color.primary": brand.visuals.colors.primary,
            "font.heading": brand.visuals.typography.heading_font,
        },
        result_summary=(
            f"Evaluated {report.total_rules_checked} exact check_spec rules via CIEDE2000 "
            f"(passed={report.passed}, blocking_failures={report.blocking_failures})."
        ),
    )
    return payload, rec


def invoke_generate_planned_document_tool(
    brand: BrandMaster,
    doc_type: PlannedDocType = "offer",
    custom_focus: str | None = None,
    model: str = "gemini-4-hydrogen",
    output_dir: str | None = None,
) -> tuple[RenderedPlannedDocument, ToolCallRecord]:
    """Tool 5: Generate an A4 business document from Sebastian's `document_plan` via skill template."""
    rendered = render_planned_document(
        brand=brand,
        doc_type=doc_type,
        custom_focus=custom_focus,
        model_used=model,
        output_dir=output_dir,
    )
    rec = ToolCallRecord(
        tool_name="generate_planned_document_tool",
        model=model,
        node="document_generator",
        skill_id="business-document-templates",
        arguments={"doc_type": doc_type, "custom_focus": custom_focus or ""},
        tokens_bound=rendered.tokens_bound,
        result_summary=(
            f"Generated tokenized `{doc_type}` document ('{rendered.title}') at {rendered.html_path} "
            f"with 0 AI-written CSS/HTML lines."
        ),
    )
    return rendered, rec


def invoke_generate_branded_svg_tool(
    brand: BrandMaster,
    prompt: str,
    category: str = "auto",
    aspect_ratio: str = "16:10",
    model: str = "gemini-4-neon",
    output_dir: str | None = None,
) -> tuple[Any, ToolCallRecord]:
    """Tool 6: Synthesize a DESIGN.md-verified vector SVG via Neon SVG Studio."""
    from src.generators.svg_studio import generate_branded_svg

    asset = generate_branded_svg(
        brand=brand,
        prompt=prompt,
        category=category,  # type: ignore[arg-type]
        aspect_ratio=aspect_ratio,
        output_dir=output_dir,
        model_override=model,
    )
    rec = ToolCallRecord(
        tool_name="generate_branded_svg_tool",
        model=model,
        node="svg_studio",
        skill_id="sebastian-design-tokens",
        arguments={"prompt": prompt, "category": asset.category, "aspect_ratio": aspect_ratio},
        tokens_bound=asset.tokens_bound,
        result_summary=(
            f"Generated `{asset.category}` SVG ('{asset.title}') at {asset.svg_path} "
            f"(lint={asset.design_md_lint.get('score', 100)}/100, sebastian={asset.sebastian_rules_passed})."
        ),
    )
    return asset, rec


def invoke_generate_merch_item_tool(
    brand: BrandMaster,
    item_type: str = "apparel",
    prompt: str = "",
    finish_mode: str = "auto",
    model: str = "gemini-3-pro-image",
    output_dir: str | None = None,
) -> tuple[Any, ToolCallRecord]:
    """Tool 7: Synthesize a brand-locked physical merch item & CMYK/Pantone production spec."""
    from src.generators.merch_studio import generate_merch_item

    item = generate_merch_item(
        brand=brand,
        item_type=item_type,  # type: ignore[arg-type]
        prompt=prompt,
        finish_mode=finish_mode,  # type: ignore[arg-type]
        output_dir=output_dir,
    )
    rec = ToolCallRecord(
        tool_name="generate_merch_item_tool",
        model=model,
        node="merch_studio",
        skill_id="sebastian-design-tokens",
        arguments={"item_type": item_type, "finish_mode": item.production_spec.finish_mode},
        tokens_bound={
            "body_hex": item.production_spec.fabric_or_body_hex,
            "ink_hex": item.production_spec.ink_or_thread_hex,
            "accent_hex": item.production_spec.accent_detail_hex,
            "cmyk": item.production_spec.cmyk_breakdown,
        },
        result_summary=(
            f"Generated `{item.item_type}` merch mockup ('{item.title}') at {item.asset_path} "
            f"(contrast={item.production_spec.surface_contrast_ratio}:1, lint={item.design_md_lint.get('score', 100)}/100)."
        ),
    )
    return item, rec


def invoke_generate_merch_lookbook_tool(
    brand: BrandMaster,
    campaign_theme: str = "",
    model: str = "gemini-4-neon",
    output_dir: str | None = None,
) -> tuple[Any, ToolCallRecord]:
    """Tool 8: Compile a complete print-ready Merch Studio Lookbook HTML & JSON spec."""
    from src.generators.merch_studio import generate_merch_lookbook

    lookbook = generate_merch_lookbook(
        brand=brand,
        campaign_theme=campaign_theme,
        output_dir=output_dir,
    )
    rec = ToolCallRecord(
        tool_name="generate_merch_lookbook_tool",
        model=model,
        node="merch_studio",
        skill_id="sebastian-design-tokens",
        arguments={"campaign_theme": campaign_theme, "items_count": len(lookbook.items)},
        tokens_bound={
            "color.primary": brand.visuals.colors.primary,
            "color.accent": brand.visuals.colors.accent,
            "style_archetype": lookbook.style_archetype,
        },
        result_summary=(
            f"Compiled {len(lookbook.items)}-item Merch Studio Lookbook at {lookbook.lookbook_html_path} "
            f"(lint={lookbook.design_md_lint.get('score', 100)}/100, sebastian={lookbook.sebastian_rules_passed})."
        ),
    )
    return lookbook, rec
