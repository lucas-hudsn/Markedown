"""Brand-Aware Omnichannel Artifact Generators (`src/generators/omnichannel_artifacts.py`).

Generates 3 high-impact omnichannel marketing & sales artifacts built on the unified
`BrandDesignContext` spine (`src/design_tools/brand_context.py`), real Gemini structured copy
generation (`generate_structured` with clean brand-adaptive fallback), and deterministic
Brand Compliance Firewall verification:

1. **A4 Sales Collateral (`generate_sales_collateral`)** — `executive_one_pager`,
   `competitor_battlecard`, and `case_study` rendered as print-ready A4 HTML.
2. **Digital Growth Landing Page (`generate_landing_page`)** — Responsive branded HTML5 landing
   page with hero, verified proof metric strip, value pillars, persona use-cases, and interactive
   lead-capture CTA.
3. **Physical Merch & Print Spec Lookbook (`generate_merch_lookbook`)** — Brand-locked apparel,
   packaging, tote, and hardware lookbook with exact Hex/CMYK/Pantone print swatches, enriched
   Nano Banana prompts, brand-safe inline SVG product flats, and optional live `composite_brand_logo`.
"""

from __future__ import annotations

import html
import json
import logging
import os
import re
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import DESIGNER_MODEL, generate_structured
from src.context.qontext_client import record_artifact_memory
from src.design_tools.brand_audit import (
    GENERIC_COPY_CLICHES,
    ComplianceFirewallRequest,
    audit_external_vendor_asset,
)
from src.design_tools.brand_context import (
    BrandDesignContext,
    best_contrast_text,
    build_brand_design_context,
)
from src.design_tools.consistency_tools import contrast_ratio
from src.design_tools.design_md import lint_html_document_against_design_md
from src.models.brand import BrandMaster
from src.security import (
    resolve_contained_path,
    sanitize_css_token,
    sanitize_url,
    validate_safe_slug,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")
logger = logging.getLogger(__name__)

CollateralType = Literal["executive_one_pager", "competitor_battlecard", "case_study"]
MerchItemKind = Literal["apparel", "tote_bag", "packaging_box", "matte_notebook"]


def _esc(val: str | None) -> str:
    return html.escape(val or "")


def _is_dark_surface(hex_color: str) -> bool:
    return contrast_ratio("#FFFFFF", hex_color) > contrast_ratio("#1F2933", hex_color)


def _muted_ink_for_surface(brand: BrandMaster, surface_hex: str, fallback_ink: str) -> str:
    sec = brand.visuals.colors.text_secondary
    if contrast_ratio(sec, surface_hex) >= 4.5:
        return sec
    return fallback_ink


def _primary_ink_for_surface(brand: BrandMaster, surface_hex: str, fallback_ink: str) -> str:
    prim = brand.visuals.colors.primary
    if contrast_ratio(prim, surface_hex) >= 4.5:
        return prim
    return fallback_ink


def _first_safe_font(font_stack: str) -> str:
    for part in font_stack.split(","):
        cleaned = part.strip().strip("'\"")
        if cleaned:
            return cleaned
    return "Inter"


def _scrub_copy_text(brand: BrandMaster, ctx: BrandDesignContext, text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    banned = list(ctx.voice_guardrails.get("banned_phrases", []))
    for cliche in GENERIC_COPY_CLICHES:
        if cliche.lower() not in [b.lower() for b in banned]:
            banned.append(cliche)
    for phrase in banned:
        p = phrase.strip()
        if p:
            cleaned = re.sub(rf"\b{re.escape(p)}\b", "verified", cleaned, flags=re.IGNORECASE)
    for bad_hex in ctx.avoid_colors:
        if bad_hex and bad_hex.strip():
            cleaned = re.sub(re.escape(bad_hex.strip()), brand.visuals.colors.primary, cleaned, flags=re.IGNORECASE)
    safe_font = _first_safe_font(ctx.heading_font_stack)
    for bad_font in ctx.avoid_fonts:
        if bad_font and bad_font.strip():
            cleaned = re.sub(rf"\b{re.escape(bad_font.strip())}\b", safe_font, cleaned, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", cleaned).strip()


def _css_vars_block(ctx: BrandDesignContext) -> str:
    c = ctx.brand.visuals.colors
    safe_heading = _first_safe_font(ctx.heading_font_stack)
    merged: dict[str, str] = dict(ctx.css_variables)
    merged["--brand-font-heading"] = ctx.heading_font_stack
    merged["--brand-font-body"] = ctx.body_font_stack
    merged["--brand-font-editorial"] = ctx.editorial_font_stack
    merged["--brand-font-mono"] = ctx.mono_font_stack
    merged["--brand-on-canvas"] = ctx.on_canvas_hex

    lines = [":root {"]
    for key, raw_val in sorted(merged.items()):
        val = str(raw_val)
        for bad_hex in ctx.avoid_colors:
            if bad_hex and bad_hex.strip():
                rep = ctx.on_canvas_hex if bad_hex.strip().upper() == "#000000" else c.primary
                val = re.sub(re.escape(bad_hex.strip()), rep, val, flags=re.IGNORECASE)
        for bad_font in ctx.avoid_fonts:
            if bad_font and bad_font.strip():
                val = re.sub(rf"\b{re.escape(bad_font.strip())}\b", safe_heading, val, flags=re.IGNORECASE)
        lines.append(f"  {key}: {sanitize_css_token(val)};")
    lines.append(f"  --artifact-font-heading: {sanitize_css_token(ctx.heading_font_stack)};")
    lines.append(f"  --artifact-font-body: {sanitize_css_token(ctx.body_font_stack)};")
    lines.append(f"  --artifact-font-editorial: {sanitize_css_token(ctx.editorial_font_stack)};")
    lines.append(f"  --artifact-font-mono: {sanitize_css_token(ctx.mono_font_stack)};")
    lines.append(f"  --artifact-radius: {sanitize_css_token(ctx.border_radius)};")
    lines.append("}")
    return "\n".join(lines)


def _brand_mark_html(brand: BrandMaster, *, on_dark: bool = False) -> str:
    """Render the brand's real inline SVG logo lockup when available, falling back to web image or wordmark."""
    from src.agents.nodes.visual_editor import ensure_brand_logo_assets
    from src.design_tools.brand_context import resolve_local_asset_path
    from src.design_tools.design_md import sanitize_svg_tokens

    try:
        ensure_brand_logo_assets(brand)
    except (ImportError, OSError, ValueError, RuntimeError) as exc:
        logger.debug("Brand logo synthesis skipped for %s: %s", brand.brand_id, exc)

    logo = brand.visuals.assets.logo_dark if on_dark else brand.visuals.assets.logo_light
    if not logo:
        logo = brand.visuals.assets.logo_light or brand.visuals.assets.logo_dark

    local_path = resolve_local_asset_path(logo)
    if local_path and local_path.suffix.lower() == ".svg":
        try:
            svg_raw = sanitize_svg_tokens(brand, local_path.read_text(encoding="utf-8").strip())
            return f'<span class="brand-logo-svg" style="display:inline-flex;align-items:center;height:30px;">{svg_raw}</span>'
        except (OSError, ValueError) as exc:
            logger.debug("Inline brand SVG fallback for %s: %s", brand.brand_id, exc)

    safe_logo = sanitize_url(logo, allow_relative=True, allow_data_image=True)
    if safe_logo:
        return (
            f'<img src="{_esc(safe_logo)}" alt="{_esc(brand.identity.name)}" '
            f'style="height:30px;max-width:160px;object-fit:contain;display:block;" />'
        )
    return (
        f'<span style="font-family:var(--artifact-font-heading);font-weight:700;'
        f'letter-spacing:-0.02em;font-size:1.05rem;">{_esc(brand.identity.name)}</span>'
    )


def _brand_pillars_fallback(brand: BrandMaster, ctx: BrandDesignContext) -> list[dict[str, str]]:
    """Derive 3 domain-authentic value pillars from `BrandMaster` without hardcoding any single company."""
    if brand.identity.messaging_pillars:
        return [
            {
                "title": p.title,
                "metric": p.example_metric or (ctx.verified_metrics[i]["value"] if i < len(ctx.verified_metrics) else ""),
                "body": p.value_claim or ("; ".join(p.proof_points[:2]) if p.proof_points else brand.identity.mission or ""),
            }
            for i, p in enumerate(brand.identity.messaging_pillars[:3])
        ]

    metrics = ctx.verified_metrics
    kws = brand.identity.keywords or ["Reliability", "Precision", "Delivery"]
    pillars: list[dict[str, str]] = []
    for i in range(3):
        m = metrics[i] if i < len(metrics) else {"value": "100%", "label": kws[i % len(kws)]}
        kw = kws[i] if i < len(kws) else m["label"]
        pillars.append(
            {
                "title": kw if len(kw) <= 38 else m["label"][:38],
                "metric": m["value"],
                "body": f"{brand.identity.name} delivers {m['label'].lower()} built for {brand.identity.target_audience or 'modern teams'}.",
            }
        )
    return pillars


def _save_html_and_meta(
    subdir: str,
    brand_id: str,
    artifact_id: str,
    html_text: str,
    meta: dict[str, Any],
) -> tuple[str, str, str]:
    safe_subdir = validate_safe_slug(subdir, "subdir")
    safe_brand_id = validate_safe_slug(brand_id, "brand_id")
    safe_artifact_id = validate_safe_slug(artifact_id, "artifact_id")
    out_dir = resolve_contained_path(DEFAULT_OUTPUT_DIR, safe_subdir, safe_brand_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    html_path = resolve_contained_path(out_dir, f"{safe_artifact_id}.html")
    json_path = resolve_contained_path(out_dir, f"{safe_artifact_id}.json")
    html_path.write_text(html_text, encoding="utf-8")
    json_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    html_url = f"/outputs/{safe_subdir}/{safe_brand_id}/{safe_artifact_id}.html"
    return str(html_path), html_url, str(json_path)


def _verify_generated_artifact(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    *,
    asset_name: str,
    asset_type: Literal["collateral", "landing_page", "merch"],
    headlines: list[str],
    body_copy: str,
    brand_path: str | Path | None = None,
) -> dict[str, Any]:
    c = brand.visuals.colors
    rendered_heading_font = ctx.heading_font_stack.split(",")[0].strip().strip("'\"")
    rendered_body_font = ctx.body_font_stack.split(",")[0].strip().strip("'\"")
    report = audit_external_vendor_asset(
        brand=brand,
        request=ComplianceFirewallRequest(
            vendor_name="Markedown Omnichannel Generator",
            asset_name=asset_name,
            asset_type=asset_type,
            submitted_colors=[c.primary, c.secondary, c.accent, ctx.canvas_hex, ctx.dark_surface_hex],
            submitted_fonts=[f for f in (rendered_heading_font, rendered_body_font) if f],
            submitted_headlines=headlines,
            submitted_body_copy=body_copy,
            submitted_color_pairs=[
                (ctx.on_primary_hex, c.primary),
                (ctx.on_dark_surface_hex, ctx.dark_surface_hex),
                (ctx.on_canvas_hex, ctx.canvas_hex),
            ],
        ),
        brand_path=brand_path,
    )
    return {
        "passed": report.passed,
        "compliance_score": report.compliance_score,
        "blocking_count": report.blocking_count,
        "certificate_id": report.certificate.certificate_id,
    }


# ---------------------------------------------------------------------------
# 1. A4 Sales Collateral (`executive_one_pager`, `competitor_battlecard`, `case_study`)
# ---------------------------------------------------------------------------


class CollateralRow(BaseModel):
    label: str
    brand_position: str
    status_quo_or_outcome: str


class SalesCollateralCopy(BaseModel):
    eyebrow: str
    headline: str
    subheadline: str
    executive_summary: str
    key_points: list[str] = Field(min_length=3, max_length=5)
    comparison_or_proof_rows: list[CollateralRow] = Field(min_length=3, max_length=5)
    cta_title: str
    cta_detail: str


class OmnichannelArtifactResponse(BaseModel):
    """Unified output payload returned by all 3 omnichannel generators."""

    artifact_id: str
    brand_id: str
    brand_name: str
    artifact_type: str
    subtype: str
    title: str
    generation_mode: Literal["gemini_live", "deterministic_fallback"]
    model_used: str
    html_path: str
    html_url: str
    json_path: str
    compliance: dict[str, Any]
    metadata: dict[str, Any] = Field(default_factory=dict)


def _build_collateral_fallback(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    collateral_type: CollateralType,
    focus: str,
    recipient_or_competitor: str,
) -> SalesCollateralCopy:
    name = brand.identity.name
    tagline = brand.identity.tagline or brand.identity.mission or f"Verified capabilities from {name}"
    audience = brand.identity.target_audience or "Commercial & operational decision-makers"
    pillars = _brand_pillars_fallback(brand, ctx)
    focus_suffix = f" — {focus.strip()}" if focus.strip() else ""

    if collateral_type == "competitor_battlecard":
        rival = recipient_or_competitor.strip() or "Legacy / Status-Quo Alternative"
        return SalesCollateralCopy(
            eyebrow=f"COMPETITIVE BATTLECARD · {name.upper()} VS. {rival.upper()}",
            headline=f"Why buyers choose {name} over {rival}{focus_suffix}",
            subheadline=tagline,
            executive_summary=(
                f"Prepared for {audience}. Highlights verified operational differentiators where "
                f"{name} outperforms {rival} without generic hype."
            ),
            key_points=[
                f"{p['title']} ({p['metric']}): {p['body']}" for p in pillars
            ],
            comparison_or_proof_rows=[
                CollateralRow(
                    label=p["title"],
                    brand_position=f"{p['metric']} — {p['body']}",
                    status_quo_or_outcome=f"{rival}: manual handoffs, inconsistent SLAs, slower iteration.",
                )
                for p in pillars
            ],
            cta_title=f"Run a side-by-side {name} benchmark",
            cta_detail="Schedule a 20-minute technical comparison scoped to your team's live KPIs.",
        )

    if collateral_type == "case_study":
        customer = recipient_or_competitor.strip() or f"Enterprise {audience.split(',')[0]}"
        return SalesCollateralCopy(
            eyebrow=f"CUSTOMER PROOF CASE STUDY · {name.upper()}",
            headline=f"How {customer} delivered measurable impact with {name}{focus_suffix}",
            subheadline=tagline,
            executive_summary=(
                f"{customer} partnered with {name} to replace fragmented workflows with verified, "
                f"repeatable execution aligned to strict operational targets."
            ),
            key_points=[
                f"Challenge: Eliminating bottlenecks and inconsistent quality for {audience.lower()}.",
                f"Solution: Deployed {name}'s core system across {pillars[0]['title'].lower()} and {pillars[1]['title'].lower()}.",
                f"Outcome: Achieved {pillars[0]['metric']} and {pillars[1]['metric']} in production.",
            ],
            comparison_or_proof_rows=[
                CollateralRow(
                    label=p["title"],
                    brand_position=p["metric"],
                    status_quo_or_outcome=p["body"],
                )
                for p in pillars
            ],
            cta_title=f"Replicate these results with {name}",
            cta_detail="Request a tailored scoping call with reference metrics for your environment.",
        )

    # executive_one_pager
    return SalesCollateralCopy(
        eyebrow=f"EXECUTIVE ONE-PAGER · {name.upper()}",
        headline=f"{name}: {tagline}{focus_suffix}"[:110],
        subheadline=brand.identity.mission or f"Built for {audience}.",
        executive_summary=(
            f"{name} equips {audience} with verifiable standards across "
            f"{', '.join(p['title'] for p in pillars)}."
        ),
        key_points=[f"{p['title']} ({p['metric']}): {p['body']}" for p in pillars],
        comparison_or_proof_rows=[
            CollateralRow(
                label=p["title"],
                brand_position=p["metric"],
                status_quo_or_outcome=p["body"],
            )
            for p in pillars
        ],
        cta_title=f"Start a focused {name} pilot",
        cta_detail=f"Connect with {name} to review specifications, commercial terms, and rollout timeline.",
    )


def revise_sales_collateral_copy(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    copy: SalesCollateralCopy,
    directives: list[dict[str, Any]],
    human_feedback: str = "",
    model_used: str = "gemini-4-hydrogen",
) -> SalesCollateralCopy:
    """Surgically revise `SalesCollateralCopy` from QA directives or human feedback (live Gemini + deterministic fallback)."""
    system_prompt = (
        f"You are a senior B2B brand copy editor revising `SalesCollateralCopy` for {brand.identity.name}. "
        f"Fix ONLY the issues raised in the directives or human feedback while keeping valid sections intact. "
        f"Obey tone ({', '.join(ctx.voice_guardrails['tone_of_voice'])}), avoid banned phrases "
        f"({', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}), keep headline <= 12 words, "
        f"and maintain 3-5 key_points and 3-5 comparison_or_proof_rows."
    )
    user_prompt = (
        f"Current SalesCollateralCopy:\n{copy.model_dump_json(indent=2)}\n\n"
        f"Directives:\n{json.dumps(directives, indent=2, ensure_ascii=False)}\n\n"
        f"Human Feedback: {human_feedback or 'None'}\n\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:1600]}"
    )
    revised_llm = generate_structured(
        model_name=model_used,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=SalesCollateralCopy,
        temperature=0.2,
    )
    if isinstance(revised_llm, SalesCollateralCopy):
        revised_llm.headline = _scrub_copy_text(brand, ctx, revised_llm.headline) or copy.headline
        revised_llm.subheadline = _scrub_copy_text(brand, ctx, revised_llm.subheadline) or copy.subheadline
        revised_llm.executive_summary = (
            _scrub_copy_text(brand, ctx, revised_llm.executive_summary) or copy.executive_summary
        )
        revised_llm.cta_title = _scrub_copy_text(brand, ctx, revised_llm.cta_title) or copy.cta_title
        revised_llm.cta_detail = _scrub_copy_text(brand, ctx, revised_llm.cta_detail) or copy.cta_detail
        revised_llm.key_points = [
            _scrub_copy_text(brand, ctx, pt) or pt for pt in revised_llm.key_points[:5]
        ]
        return revised_llm

    repaired = copy.model_copy(deep=True)
    repaired.eyebrow = _scrub_copy_text(brand, ctx, repaired.eyebrow) or copy.eyebrow
    repaired.headline = _scrub_copy_text(brand, ctx, repaired.headline) or copy.headline
    repaired.subheadline = _scrub_copy_text(brand, ctx, repaired.subheadline) or copy.subheadline
    repaired.executive_summary = _scrub_copy_text(brand, ctx, repaired.executive_summary) or copy.executive_summary
    repaired.cta_title = _scrub_copy_text(brand, ctx, repaired.cta_title) or copy.cta_title
    repaired.cta_detail = _scrub_copy_text(brand, ctx, repaired.cta_detail) or copy.cta_detail
    repaired.key_points = [_scrub_copy_text(brand, ctx, pt) or pt for pt in repaired.key_points]
    repaired.comparison_or_proof_rows = [
        CollateralRow(
            label=_scrub_copy_text(brand, ctx, r.label) or r.label,
            brand_position=_scrub_copy_text(brand, ctx, r.brand_position) or r.brand_position,
            status_quo_or_outcome=_scrub_copy_text(brand, ctx, r.status_quo_or_outcome) or r.status_quo_or_outcome,
        )
        for r in repaired.comparison_or_proof_rows
    ]

    directive_blob = " ".join(
        str(d.get("instruction") or d.get("message") or d.get("remediation") or d.get("description") or "")
        for d in (directives or [])
        if isinstance(d, dict)
    ).lower()

    for directive in directives or []:
        if not isinstance(directive, dict):
            continue
        field_name = str(directive.get("field") or directive.get("target") or "").strip()
        replacement = directive.get("replacement") or directive.get("value") or directive.get("suggested_value")
        if field_name in {"eyebrow", "headline", "subheadline", "executive_summary", "cta_title", "cta_detail"} and isinstance(replacement, str) and replacement.strip():
            setattr(repaired, field_name, _scrub_copy_text(brand, ctx, replacement))

    if len(repaired.headline.split()) > 12 or "shorter" in directive_blob or "headline" in directive_blob:
        words = repaired.headline.split()
        if len(words) > 12:
            repaired.headline = " ".join(words[:12]).rstrip(",;:-—")

    if ctx.verified_metrics and any(k in directive_blob for k in ("metric", "proof", "specific")):
        top_m = ctx.verified_metrics[0]
        if top_m["value"] not in repaired.executive_summary:
            repaired.executive_summary = (
                f"{repaired.executive_summary.rstrip('. ')}. Verified proof: {top_m['value']} ({top_m['label']})."
            )

    if any(k in directive_blob for k in ("cta", "friction", "call to action")):
        repaired.cta_title = f"Book a 15-minute {brand.identity.name} walkthrough"
        repaired.cta_detail = (
            f"Review verified {brand.identity.name} benchmarks scoped to your team with zero setup lift."
        )

    fb = _scrub_copy_text(brand, ctx, human_feedback)
    if fb:
        low_fb = fb.lower()
        if any(k in low_fb for k in ("headline", "title")):
            repaired.headline = " ".join(fb.split()[:12])
        elif any(k in low_fb for k in ("cta", "call to action")):
            repaired.cta_detail = fb[:160]
        else:
            if fb.lower() not in repaired.executive_summary.lower():
                repaired.executive_summary = f"{repaired.executive_summary.rstrip('. ')}. {fb.rstrip('.')}."

    return repaired


def render_sales_collateral_from_copy(
    brand: BrandMaster,
    copy: SalesCollateralCopy,
    *,
    collateral_type: CollateralType = "executive_one_pager",
    ctx: BrandDesignContext | None = None,
    generation_mode: Literal["gemini_live", "deterministic_fallback"] = "deterministic_fallback",
    model_used: str = "deterministic-brand-context",
    brand_path: str | Path | None = None,
    record_memory: bool = True,
) -> OmnichannelArtifactResponse:
    """Render, compliance-verify, DESIGN.md-lint, and persist an A4 Sales Collateral HTML document from `copy`."""
    doc_alias = "one-pager" if collateral_type == "executive_one_pager" else "offer"
    resolved_ctx = ctx or build_brand_design_context(brand, brand_path=brand_path, doc_type=doc_alias)

    metrics_html = "".join(
        f"""
        <div class="metric-box">
          <div class="metric-val">{_esc(m['value'])}</div>
          <div class="metric-lbl">{_esc(m['label'])}</div>
        </div>"""
        for m in resolved_ctx.verified_metrics[:3]
    )
    bullets_html = "".join(f"<li>{_esc(pt)}</li>" for pt in copy.key_points)
    col2_header = (
        "vs. Alternative"
        if collateral_type == "competitor_battlecard"
        else "Verified Impact & Detail"
    )
    rows_html = "".join(
        f"""
        <tr>
          <td class="col-label">{_esc(r.label)}</td>
          <td class="col-brand">{_esc(r.brand_position)}</td>
          <td class="col-alt">{_esc(r.status_quo_or_outcome)}</td>
        </tr>"""
        for r in copy.comparison_or_proof_rows
    )

    c = brand.visuals.colors
    radius = resolved_ctx.border_radius
    canvas_ink = resolved_ctx.on_canvas_hex
    canvas_muted = _muted_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    eyebrow_ink = _primary_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    surface_ink = best_contrast_text(c.surface, brand)
    canvas_is_dark = _is_dark_surface(resolved_ctx.canvas_hex)

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{_esc(copy.headline)} — {_esc(brand.identity.name)}</title>
{resolved_ctx.google_fonts_link}
  <style>
    {_css_vars_block(resolved_ctx)}
    @page {{ size: A4; margin: 14mm; }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 28px;
      background: var(--brand-surface, #F5F5F5);
      color: {canvas_ink};
      font-family: var(--artifact-font-body);
      line-height: 1.5;
    }}
    .sheet {{
      max-width: 210mm;
      min-height: 297mm;
      margin: 0 auto;
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 42px 46px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }}
    .topbar {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 16px;
      border-bottom: 2px solid {c.primary};
    }}
    .eyebrow {{
      font-family: var(--artifact-font-mono);
      font-size: 11px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: {eyebrow_ink};
      font-weight: 600;
    }}
    h1 {{
      font-family: var(--artifact-font-heading);
      font-size: 32px;
      line-height: 1.12;
      letter-spacing: -0.02em;
      margin: 8px 0 10px 0;
      color: {canvas_ink};
    }}
    .subhead {{
      font-family: var(--artifact-font-editorial);
      font-size: 16px;
      color: {canvas_muted};
      margin: 0;
    }}
    .metrics-grid {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 14px;
    }}
    .metric-box {{
      background: {resolved_ctx.dark_surface_hex};
      color: {resolved_ctx.on_dark_surface_hex};
      padding: 16px 18px;
      border-radius: {radius};
    }}
    .metric-val {{
      font-family: var(--artifact-font-heading);
      font-size: 24px;
      font-weight: 700;
      line-height: 1.15;
    }}
    .metric-lbl {{
      font-size: 12px;
      opacity: 0.85;
      margin-top: 4px;
    }}
    .summary-box {{
      background: {c.surface};
      color: {surface_ink};
      border-left: 4px solid {c.accent};
      padding: 16px 20px;
      border-radius: {radius};
      font-size: 14px;
    }}
    ul.key-points {{
      margin: 0;
      padding-left: 20px;
      display: grid;
      gap: 8px;
      font-size: 14px;
    }}
    table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }}
    th {{
      text-align: left;
      padding: 10px 12px;
      background: {c.primary};
      color: {resolved_ctx.on_primary_hex};
      font-family: var(--artifact-font-heading);
      font-weight: 600;
    }}
    td {{
      padding: 11px 12px;
      border-bottom: 1px solid {resolved_ctx.border_hex};
      vertical-align: top;
    }}
    .col-label {{ font-weight: 600; width: 22%; color: {canvas_ink}; }}
    .col-brand {{ width: 38%; }}
    .col-alt {{ width: 40%; color: {canvas_muted}; }}
    .cta-banner {{
      margin-top: auto;
      background: {c.primary};
      color: {resolved_ctx.on_primary_hex};
      padding: 20px 24px;
      border-radius: {radius};
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }}
    .cta-banner h3 {{ margin: 0 0 4px 0; font-family: var(--artifact-font-heading); font-size: 18px; }}
    .cta-banner p {{ margin: 0; font-size: 13px; opacity: 0.92; }}
    .cta-pill {{
      background: {c.accent};
      color: {resolved_ctx.on_accent_hex};
      padding: 10px 16px;
      border-radius: {radius};
      font-family: var(--artifact-font-heading);
      font-weight: 700;
      font-size: 12px;
      white-space: nowrap;
    }}
    footer {{
      display: flex;
      justify-content: space-between;
      font-family: var(--artifact-font-mono);
      font-size: 10px;
      color: {canvas_muted};
      border-top: 1px solid {resolved_ctx.border_hex};
      padding-top: 12px;
    }}
    @media print {{
      body {{ background: #FFFFFF; padding: 0; }}
      .sheet {{ border: none; max-width: none; min-height: auto; padding: 0; }}
    }}
  </style>
</head>
<body>
  <article class="sheet">
    <header class="topbar">
      {_brand_mark_html(brand, on_dark=canvas_is_dark)}
      <span class="eyebrow">{_esc(copy.eyebrow)}</span>
    </header>
    <section>
      <h1>{_esc(copy.headline)}</h1>
      <p class="subhead">{_esc(copy.subheadline)}</p>
    </section>
    <section class="metrics-grid">{metrics_html}</section>
    <section class="summary-box">{_esc(copy.executive_summary)}</section>
    <section>
      <div class="eyebrow" style="margin-bottom:8px;">Core Differentiators</div>
      <ul class="key-points">{bullets_html}</ul>
    </section>
    <section>
      <table>
        <thead>
          <tr>
            <th>Dimension</th>
            <th>{_esc(brand.identity.name)}</th>
            <th>{col2_header}</th>
          </tr>
        </thead>
        <tbody>{rows_html}</tbody>
      </table>
    </section>
    <section class="cta-banner">
      <div>
        <h3>{_esc(copy.cta_title)}</h3>
        <p>{_esc(copy.cta_detail)}</p>
      </div>
      <div class="cta-pill">{_esc(brand.identity.name)}</div>
    </section>
    <footer>
      <span>{_esc(brand.identity.name)} · {_esc(brand.source_url)}</span>
      <span>DESIGN.md Verified · Primary {_esc(c.primary)} · Accent {_esc(c.accent)}</span>
    </footer>
  </article>
</body>
</html>
"""

    artifact_id = f"{collateral_type}-{uuid.uuid4().hex[:8]}"
    design_md_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_doc,
        artifact_label=f"{artifact_id}.html",
    ).model_dump(mode="json")
    compliance = _verify_generated_artifact(
        brand,
        resolved_ctx,
        asset_name=f"{artifact_id}.html",
        asset_type="collateral",
        headlines=[copy.headline, copy.cta_title],
        body_copy=" ".join([copy.subheadline, copy.executive_summary, *copy.key_points]),
        brand_path=brand_path,
    )
    compliance["design_md_lint"] = design_md_lint
    compliance["passed"] = bool(compliance["passed"] and design_md_lint["passed"])
    meta = {
        "artifact_id": artifact_id,
        "brand_id": brand.brand_id,
        "collateral_type": collateral_type,
        "generation_mode": generation_mode,
        "model_used": model_used,
        "copy": copy.model_dump(mode="json"),
        "compliance": compliance,
        "design_md_lint": design_md_lint,
    }
    html_path, html_url, json_path = _save_html_and_meta("collateral", brand.brand_id, artifact_id, html_doc, meta)

    if record_memory:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type=f"collateral_{collateral_type}",
            summary=f"Generated {collateral_type} '{copy.headline}' ({generation_mode}, compliance={compliance['compliance_score']}/100, url={html_url}).",
        )

    return OmnichannelArtifactResponse(
        artifact_id=artifact_id,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type="collateral",
        subtype=collateral_type,
        title=copy.headline,
        generation_mode=generation_mode,
        model_used=model_used,
        html_path=html_path,
        html_url=html_url,
        json_path=json_path,
        compliance=compliance,
        metadata={
            "slot_copy": copy.model_dump(mode="json"),
            "design_md_lint": design_md_lint,
        },
    )


def generate_sales_collateral(
    brand: BrandMaster,
    *,
    collateral_type: CollateralType = "executive_one_pager",
    focus: str = "",
    recipient_or_competitor: str = "",
    brand_path: str | Path | None = None,
) -> OmnichannelArtifactResponse:
    """Generate a print-ready A4 Sales Collateral HTML document (`executive_one_pager`, `competitor_battlecard`, `case_study`)."""
    doc_alias = "one-pager" if collateral_type == "executive_one_pager" else "offer"
    ctx = build_brand_design_context(brand, brand_path=brand_path, doc_type=doc_alias)

    system_prompt = (
        "You are a senior B2B brand copywriter generating structured slot copy for an A4 sales collateral piece. "
        "Obey the brand's tone_of_voice, verified metrics, and banned_phrases strictly. "
        "Keep every headline <= 12 words and every bullet concise, concrete, and scannable."
    )
    user_prompt = (
        f"Brand: {brand.identity.name} ({brand.brand_id})\n"
        f"Collateral Type: {collateral_type}\n"
        f"Focus / Topic: {focus or 'Core value proposition'}\n"
        f"Recipient / Competitor / Customer: {recipient_or_competitor or 'Primary target market'}\n"
        f"Tagline: {brand.identity.tagline or ''}\n"
        f"Mission: {brand.identity.mission or ''}\n"
        f"Target Audience: {brand.identity.target_audience or ''}\n"
        f"Tone: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
        f"Banned Phrases: {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:2000]}"
    )

    llm_copy = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=SalesCollateralCopy,
        temperature=0.25,
    )
    if llm_copy is not None:
        copy = llm_copy
        gen_mode: Literal["gemini_live", "deterministic_fallback"] = "gemini_live"
        model_used = DESIGNER_MODEL
    else:
        copy = _build_collateral_fallback(brand, ctx, collateral_type, focus, recipient_or_competitor)
        gen_mode = "deterministic_fallback"
        model_used = "deterministic-brand-context"

    return render_sales_collateral_from_copy(
        brand,
        copy,
        collateral_type=collateral_type,
        ctx=ctx,
        generation_mode=gen_mode,
        model_used=model_used,
        brand_path=brand_path,
    )


# ---------------------------------------------------------------------------
# 2. Brand-Locked Digital Growth Landing Page
# ---------------------------------------------------------------------------


class LandingPagePillar(BaseModel):
    title: str
    metric: str
    description: str


class LandingPageCopy(BaseModel):
    eyebrow: str
    hero_headline: str
    hero_subheadline: str
    primary_cta: str
    secondary_cta: str
    pillars: list[LandingPagePillar] = Field(min_length=3, max_length=3)
    use_case_heading: str
    use_case_bullets: list[str] = Field(min_length=3, max_length=4)
    lead_form_title: str
    lead_form_subtitle: str


def _build_landing_fallback(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    campaign_goal: str,
    focus: str,
) -> LandingPageCopy:
    name = brand.identity.name
    tagline = brand.identity.tagline or brand.identity.mission or f"Built with precision by {name}"
    audience = brand.identity.target_audience or "High-performing enterprise teams"
    pillars = _brand_pillars_fallback(brand, ctx)
    goal = campaign_goal.strip() or f"Evaluate {name}"
    headline = f"{focus.strip()} — powered by {name}" if focus.strip() else tagline

    return LandingPageCopy(
        eyebrow=f"{name.upper()} · {(brand.onboarding.sector.category if brand.onboarding and brand.onboarding.sector else 'OFFICIAL LANDING PAGE').upper()}",
        hero_headline=headline[:105],
        hero_subheadline=brand.identity.mission or f"Designed for {audience} who demand measurable standards.",
        primary_cta=f"Request a {name} Demo",
        secondary_cta="Review Verified Metrics",
        pillars=[
            LandingPagePillar(title=p["title"], metric=p["metric"], description=p["body"])
            for p in pillars
        ],
        use_case_heading=f"Built for {audience}",
        use_case_bullets=[
            f"Deploy {pillars[0]['title'].lower()} with {pillars[0]['metric']} verifiable performance.",
            f"Standardize {pillars[1]['title'].lower()} across every customer touchpoint.",
            f"Scale {pillars[2]['title'].lower()} with transparent operational governance.",
        ],
        lead_form_title=f"{goal}: Start with {name}",
        lead_form_subtitle=f"Share your work email to receive a tailored {name} overview and rollout plan.",
    )


def _resolve_landing_hero_visual_url(
    brand: BrandMaster,
    *,
    hero_visual_url: str | None = None,
    base_template_id: str | None = None,
    enable_hero_visual: bool = False,
) -> str | None:
    """Resolve and sanitize a landing page hero showcase URL from explicit URL, base template, or brand assets."""
    if hero_visual_url:
        cleaned = sanitize_url(hero_visual_url, allow_relative=True, allow_data_image=True)
        return cleaned or None

    if base_template_id:
        raw_tpl = base_template_id.strip()
        if raw_tpl.startswith(("/base-templates/", "/outputs/", "https://", "http://")):
            cleaned = sanitize_url(raw_tpl, allow_relative=True, allow_data_image=True)
            return cleaned or None
        try:
            safe_slug = validate_safe_slug(raw_tpl, "base_template_id")
            base_dir = (PROJECT_ROOT / "assets" / "base_templates").resolve()
            for ext in (".png", ".webp", ".jpg", ".jpeg", ".svg"):
                cand = base_dir / f"{safe_slug}{ext}"
                if cand.is_file():
                    return sanitize_url(f"/base-templates/{cand.name}", allow_relative=True) or None
            return sanitize_url(f"/base-templates/{safe_slug}.png", allow_relative=True) or None
        except ValueError:
            return None

    if enable_hero_visual:
        for candidate in [*brand.visuals.assets.hero_images, *brand.visuals.assets.generated_assets]:
            if not candidate or "example.com" in candidate:
                continue
            cleaned = sanitize_url(candidate, allow_relative=True, allow_data_image=True)
            if cleaned:
                return cleaned
    return None


def _render_landing_hero_media_card(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    copy: LandingPageCopy,
    *,
    safe_hero_url: str | None,
    base_template_id: str | None,
    surface_ink: str,
) -> str:
    """Render a clean, flat-token brand-locked hero media showcase card beside the hero copy."""
    c = brand.visuals.colors
    top_metric = ctx.verified_metrics[0] if ctx.verified_metrics else {"value": "100%", "label": brand.identity.name}
    caption_label = (
        f"Template: {base_template_id}"
        if base_template_id
        else f"{top_metric['value']} · {top_metric['label']}"
    )

    if safe_hero_url:
        media_inner = (
            f'<img src="{_esc(safe_hero_url)}" alt="{_esc(copy.hero_headline)}" '
            f'class="hero-media-img" />'
        )
    else:
        # Clean inline brand-locked device showcase frame (zero gradients, zero slop hexes)
        frame_bg = ctx.dark_surface_hex
        frame_fg = ctx.on_dark_surface_hex
        accent_fg = ctx.on_accent_hex
        font_h = _esc(ctx.heading_font_stack)
        font_m = _esc(ctx.mono_font_stack)
        media_inner = f"""
        <svg viewBox="0 0 520 340" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{_esc(brand.identity.name)} hero device preview">
          <rect width="520" height="340" fill="{frame_bg}" />
          <rect x="0" y="0" width="520" height="6" fill="{c.accent}" />
          <rect x="24" y="28" width="472" height="284" fill="{ctx.canvas_hex}" stroke="{ctx.border_hex}" stroke-width="1" />
          <rect x="24" y="28" width="472" height="38" fill="{c.primary}" />
          <text x="42" y="52" font-family="{font_m}" font-size="11" font-weight="700" fill="{ctx.on_primary_hex}">{_esc(brand.identity.name.upper())} · LIVE SHOWCASE</text>
          <text x="42" y="108" font-family="{font_h}" font-size="22" font-weight="700" fill="{ctx.on_canvas_hex}">{_esc(copy.hero_headline[:34])}</text>
          <rect x="42" y="132" width="210" height="78" fill="{c.surface}" stroke="{ctx.border_hex}" stroke-width="1" />
          <text x="58" y="168" font-family="{font_h}" font-size="26" font-weight="700" fill="{surface_ink}">{_esc(top_metric['value'][:12])}</text>
          <text x="58" y="192" font-family="{font_m}" font-size="10" fill="{surface_ink}">{_esc(top_metric['label'][:26])}</text>
          <rect x="268" y="132" width="210" height="78" fill="{frame_bg}" />
          <rect x="284" y="152" width="120" height="10" fill="{c.accent}" />
          <rect x="284" y="172" width="166" height="8" fill="{frame_fg}" fill-opacity="0.7" />
          <rect x="284" y="188" width="134" height="8" fill="{frame_fg}" fill-opacity="0.45" />
          <rect x="42" y="232" width="196" height="40" fill="{c.accent}" />
          <text x="58" y="257" font-family="{font_h}" font-size="12" font-weight="700" fill="{accent_fg}">{_esc(copy.primary_cta[:24])}</text>
        </svg>"""

    return f"""
      <aside class="hero-media-card" aria-label="{_esc(brand.identity.name)} visual showcase">
        <div class="hero-media-frame">{media_inner}</div>
        <div class="hero-media-caption">
          <span>{_esc(brand.identity.name)}</span>
          <span>{_esc(caption_label[:48])}</span>
        </div>
      </aside>"""


def revise_landing_page_copy(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    copy: LandingPageCopy,
    directives: list[dict[str, Any]],
    human_feedback: str = "",
    model_used: str = "gemini-4-hydrogen",
) -> LandingPageCopy:
    """Surgically revise `LandingPageCopy` from QA directives or human feedback (live Gemini + deterministic fallback)."""
    system_prompt = (
        f"You are a conversion-focused brand copy editor revising `LandingPageCopy` for {brand.identity.name}. "
        f"Fix ONLY the issues raised in the directives or human feedback while preserving valid sections. "
        f"Obey tone ({', '.join(ctx.voice_guardrails['tone_of_voice'])}), avoid banned phrases "
        f"({', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}), keep hero_headline <= 11 words, "
        f"primary_cta specific and low-friction, exactly 3 pillars, and 3-4 use_case_bullets."
    )
    user_prompt = (
        f"Current LandingPageCopy:\n{copy.model_dump_json(indent=2)}\n\n"
        f"Directives:\n{json.dumps(directives, indent=2, ensure_ascii=False)}\n\n"
        f"Human Feedback: {human_feedback or 'None'}\n\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
        f"DESIGN.md excerpt:\n{ctx.design_md[:1600]}"
    )
    revised_llm = generate_structured(
        model_name=model_used,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=LandingPageCopy,
        temperature=0.2,
    )
    if isinstance(revised_llm, LandingPageCopy):
        revised_llm.hero_headline = _scrub_copy_text(brand, ctx, revised_llm.hero_headline) or copy.hero_headline
        revised_llm.hero_subheadline = (
            _scrub_copy_text(brand, ctx, revised_llm.hero_subheadline) or copy.hero_subheadline
        )
        revised_llm.primary_cta = _scrub_copy_text(brand, ctx, revised_llm.primary_cta) or copy.primary_cta
        revised_llm.secondary_cta = _scrub_copy_text(brand, ctx, revised_llm.secondary_cta) or copy.secondary_cta
        revised_llm.use_case_bullets = [
            _scrub_copy_text(brand, ctx, b) or b for b in revised_llm.use_case_bullets[:4]
        ]
        return revised_llm

    repaired = copy.model_copy(deep=True)
    repaired.eyebrow = _scrub_copy_text(brand, ctx, repaired.eyebrow) or copy.eyebrow
    repaired.hero_headline = _scrub_copy_text(brand, ctx, repaired.hero_headline) or copy.hero_headline
    repaired.hero_subheadline = _scrub_copy_text(brand, ctx, repaired.hero_subheadline) or copy.hero_subheadline
    repaired.primary_cta = _scrub_copy_text(brand, ctx, repaired.primary_cta) or copy.primary_cta
    repaired.secondary_cta = _scrub_copy_text(brand, ctx, repaired.secondary_cta) or copy.secondary_cta
    repaired.use_case_heading = _scrub_copy_text(brand, ctx, repaired.use_case_heading) or copy.use_case_heading
    repaired.lead_form_title = _scrub_copy_text(brand, ctx, repaired.lead_form_title) or copy.lead_form_title
    repaired.lead_form_subtitle = _scrub_copy_text(brand, ctx, repaired.lead_form_subtitle) or copy.lead_form_subtitle
    repaired.use_case_bullets = [_scrub_copy_text(brand, ctx, b) or b for b in repaired.use_case_bullets]
    repaired.pillars = [
        LandingPagePillar(
            title=_scrub_copy_text(brand, ctx, p.title) or p.title,
            metric=_scrub_copy_text(brand, ctx, p.metric) or p.metric,
            description=_scrub_copy_text(brand, ctx, p.description) or p.description,
        )
        for p in repaired.pillars
    ]

    directive_blob = " ".join(
        str(d.get("instruction") or d.get("message") or d.get("remediation") or d.get("description") or "")
        for d in (directives or [])
        if isinstance(d, dict)
    ).lower()

    for directive in directives or []:
        if not isinstance(directive, dict):
            continue
        field_name = str(directive.get("field") or directive.get("target") or "").strip()
        replacement = directive.get("replacement") or directive.get("value") or directive.get("suggested_value")
        if (
            field_name
            in {
                "eyebrow",
                "hero_headline",
                "hero_subheadline",
                "primary_cta",
                "secondary_cta",
                "use_case_heading",
                "lead_form_title",
                "lead_form_subtitle",
            }
            and isinstance(replacement, str)
            and replacement.strip()
        ):
            setattr(repaired, field_name, _scrub_copy_text(brand, ctx, replacement))

    if len(repaired.hero_headline.split()) > 11 or "shorter" in directive_blob:
        words = repaired.hero_headline.split()
        if len(words) > 11:
            repaired.hero_headline = " ".join(words[:11]).rstrip(",;:-—")

    if ctx.verified_metrics and any(k in directive_blob for k in ("metric", "proof", "specific")):
        top_m = ctx.verified_metrics[0]
        if top_m["value"] not in repaired.hero_subheadline:
            repaired.hero_subheadline = (
                f"{repaired.hero_subheadline.rstrip('. ')}. Proven impact: {top_m['value']} ({top_m['label']})."
            )

    if any(k in directive_blob for k in ("cta", "friction", "conversion")):
        repaired.primary_cta = f"Book a 15-min {brand.identity.name} Demo"

    fb = _scrub_copy_text(brand, ctx, human_feedback)
    if fb:
        low_fb = fb.lower()
        if any(k in low_fb for k in ("headline", "hero title")):
            repaired.hero_headline = " ".join(fb.split()[:11])
        elif any(k in low_fb for k in ("cta", "button")):
            repaired.primary_cta = fb[:48]
        else:
            if fb.lower() not in repaired.hero_subheadline.lower():
                repaired.hero_subheadline = f"{repaired.hero_subheadline.rstrip('. ')}. {fb.rstrip('.')}."

    return repaired


def render_landing_page_from_copy(
    brand: BrandMaster,
    copy: LandingPageCopy,
    *,
    campaign_goal: str = "",
    ctx: BrandDesignContext | None = None,
    generation_mode: Literal["gemini_live", "deterministic_fallback"] = "deterministic_fallback",
    model_used: str = "deterministic-brand-context",
    enable_hero_visual: bool = False,
    base_template_id: str | None = None,
    hero_visual_url: str | None = None,
    brand_path: str | Path | None = None,
    record_memory: bool = True,
) -> OmnichannelArtifactResponse:
    """Render, compliance-verify, DESIGN.md-lint, and persist a responsive HTML5 landing page from `copy`."""
    resolved_ctx = ctx or build_brand_design_context(brand, brand_path=brand_path, doc_type="one-pager")
    c = brand.visuals.colors
    radius = resolved_ctx.border_radius

    canvas_ink = resolved_ctx.on_canvas_hex
    canvas_muted = _muted_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    eyebrow_ink = _primary_ink_for_surface(brand, resolved_ctx.canvas_hex, canvas_ink)
    surface_ink = best_contrast_text(c.surface, brand)
    surface_muted = _muted_ink_for_surface(brand, c.surface, surface_ink)
    surface_metric_ink = _primary_ink_for_surface(brand, c.surface, surface_ink)
    canvas_is_dark = _is_dark_surface(resolved_ctx.canvas_hex)

    safe_hero_url = _resolve_landing_hero_visual_url(
        brand,
        hero_visual_url=hero_visual_url,
        base_template_id=base_template_id,
        enable_hero_visual=enable_hero_visual,
    )
    has_hero_visual = bool(safe_hero_url or enable_hero_visual or base_template_id)
    hero_media_html = (
        _render_landing_hero_media_card(
            brand,
            resolved_ctx,
            copy,
            safe_hero_url=safe_hero_url,
            base_template_id=base_template_id,
            surface_ink=surface_ink,
        )
        if has_hero_visual
        else ""
    )

    metrics_strip = "".join(
        f"""
        <div class="stat-item">
          <div class="stat-val">{_esc(m['value'])}</div>
          <div class="stat-lbl">{_esc(m['label'])}</div>
        </div>"""
        for m in resolved_ctx.verified_metrics[:4]
    )
    pillars_html = "".join(
        f"""
        <article class="pillar-card">
          <div class="pillar-metric">{_esc(p.metric)}</div>
          <h3>{_esc(p.title)}</h3>
          <p>{_esc(p.description)}</p>
        </article>"""
        for p in copy.pillars
    )
    use_cases_html = "".join(f"<li>{_esc(b)}</li>" for b in copy.use_case_bullets)

    hero_inner_html = (
        f"""
    <div class="wrap hero-grid">
      <div class="hero-copy">
        <div class="eyebrow">{_esc(copy.eyebrow)}</div>
        <h1>{_esc(copy.hero_headline)}</h1>
        <p>{_esc(copy.hero_subheadline)}</p>
        <div class="cta-row">
          <a class="btn-primary" href="#lead-capture">{_esc(copy.primary_cta)}</a>
          <a class="btn-secondary" href="#proof">{_esc(copy.secondary_cta)}</a>
        </div>
      </div>
      {hero_media_html}
    </div>"""
        if has_hero_visual
        else f"""
    <div class="wrap">
      <div class="eyebrow">{_esc(copy.eyebrow)}</div>
      <h1>{_esc(copy.hero_headline)}</h1>
      <p>{_esc(copy.hero_subheadline)}</p>
      <div class="cta-row">
        <a class="btn-primary" href="#lead-capture">{_esc(copy.primary_cta)}</a>
        <a class="btn-secondary" href="#proof">{_esc(copy.secondary_cta)}</a>
      </div>
    </div>"""
    )

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{_esc(copy.hero_headline)} — {_esc(brand.identity.name)}</title>
{resolved_ctx.google_fonts_link}
  <style>
    {_css_vars_block(resolved_ctx)}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      font-family: var(--artifact-font-body);
      line-height: 1.55;
    }}
    .wrap {{ max-width: 1120px; margin: 0 auto; padding: 0 24px; }}
    nav {{
      border-bottom: 1px solid {resolved_ctx.border_hex};
      background: {resolved_ctx.canvas_hex};
      position: sticky;
      top: 0;
      z-index: 10;
    }}
    .nav-inner {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      height: 70px;
    }}
    .btn-primary {{
      background: {c.primary};
      color: {resolved_ctx.on_primary_hex};
      border: none;
      padding: 12px 20px;
      border-radius: {radius};
      font-family: var(--artifact-font-heading);
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
      cursor: pointer;
      display: inline-block;
    }}
    .btn-secondary {{
      background: transparent;
      color: {canvas_ink};
      border: 1px solid {resolved_ctx.border_hex};
      padding: 12px 20px;
      border-radius: {radius};
      font-family: var(--artifact-font-heading);
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
      display: inline-block;
    }}
    .hero {{ padding: 76px 0 56px; }}
    .hero-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 36px;
      align-items: center;
    }}
    .hero-media-card {{
      background: {c.surface};
      color: {surface_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      overflow: hidden;
      padding: 14px;
    }}
    .hero-media-frame {{
      overflow: hidden;
      border-radius: {radius};
    }}
    .hero-media-img {{
      display: block;
      width: 100%;
      height: auto;
      max-height: 360px;
      object-fit: cover;
      border-radius: {radius};
    }}
    .hero-media-caption {{
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding-top: 10px;
      font-family: var(--artifact-font-mono);
      font-size: 11px;
      color: {surface_muted};
    }}
    .eyebrow {{
      font-family: var(--artifact-font-mono);
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: {eyebrow_ink};
      font-weight: 600;
      margin-bottom: 14px;
    }}
    .hero h1 {{
      font-family: var(--artifact-font-heading);
      font-size: clamp(34px, 5vw, 56px);
      line-height: 1.07;
      letter-spacing: -0.025em;
      max-width: 820px;
      margin: 0 0 18px 0;
      color: {canvas_ink};
    }}
    .hero p {{
      font-family: var(--artifact-font-editorial);
      font-size: 20px;
      color: {canvas_muted};
      max-width: 680px;
      margin: 0 0 28px 0;
    }}
    .cta-row {{ display: flex; flex-wrap: wrap; gap: 12px; }}
    .stats-band {{
      background: {resolved_ctx.dark_surface_hex};
      color: {resolved_ctx.on_dark_surface_hex};
      padding: 36px 0;
    }}
    .stats-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 24px;
    }}
    .stat-val {{
      font-family: var(--artifact-font-heading);
      font-size: 32px;
      font-weight: 700;
      line-height: 1.1;
    }}
    .stat-lbl {{ font-size: 13px; opacity: 0.85; margin-top: 6px; }}
    .section {{ padding: 64px 0; }}
    .pillars-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(270px, 1fr));
      gap: 20px;
    }}
    .pillar-card {{
      background: {c.surface};
      color: {surface_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 26px;
    }}
    .pillar-metric {{
      font-family: var(--artifact-font-mono);
      font-size: 13px;
      font-weight: 700;
      color: {surface_metric_ink};
      margin-bottom: 10px;
    }}
    .pillar-card h3 {{
      font-family: var(--artifact-font-heading);
      font-size: 20px;
      margin: 0 0 8px 0;
      color: {surface_ink};
    }}
    .pillar-card p {{ margin: 0; color: {surface_muted}; font-size: 14px; }}
    .split-panel {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 32px;
      align-items: start;
      background: {c.surface};
      color: {surface_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 36px;
    }}
    .split-panel h2 {{
      font-family: var(--artifact-font-heading);
      font-size: 28px;
      margin: 0 0 14px 0;
      color: {surface_ink};
    }}
    .split-panel ul {{ margin: 0; padding-left: 18px; display: grid; gap: 10px; }}
    .lead-box {{
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      padding: 24px;
    }}
    .lead-box input {{
      width: 100%;
      padding: 12px 14px;
      border: 1px solid {resolved_ctx.border_hex};
      border-radius: {radius};
      background: {resolved_ctx.canvas_hex};
      color: {canvas_ink};
      font-family: var(--artifact-font-body);
      font-size: 14px;
      margin: 12px 0;
    }}
    .form-msg {{
      margin-top: 10px;
      font-size: 13px;
      color: {eyebrow_ink};
      font-weight: 600;
      display: none;
    }}
    footer {{
      border-top: 1px solid {resolved_ctx.border_hex};
      padding: 28px 0;
      font-family: var(--artifact-font-mono);
      font-size: 12px;
      color: {canvas_muted};
    }}
  </style>
</head>
<body>
  <nav>
    <div class="wrap nav-inner">
      {_brand_mark_html(brand, on_dark=canvas_is_dark)}
      <a class="btn-primary" href="#lead-capture">{_esc(copy.primary_cta)}</a>
    </div>
  </nav>

  <header class="hero">
    {hero_inner_html}
  </header>

  <section id="proof" class="stats-band">
    <div class="wrap stats-grid">{metrics_strip}</div>
  </section>

  <section class="section">
    <div class="wrap">
      <div class="eyebrow">Why {_esc(brand.identity.name)}</div>
      <div class="pillars-grid">{pillars_html}</div>
    </div>
  </section>

  <section id="lead-capture" class="section" style="padding-top:0;">
    <div class="wrap split-panel">
      <div>
        <h2>{_esc(copy.use_case_heading)}</h2>
        <ul>{use_cases_html}</ul>
      </div>
      <div class="lead-box">
        <h3 style="margin:0 0 6px 0;font-family:var(--artifact-font-heading);color:{canvas_ink};">{_esc(copy.lead_form_title)}</h3>
        <p style="margin:0;font-size:13px;color:{canvas_muted};">{_esc(copy.lead_form_subtitle)}</p>
        <form id="brand-lead-form">
          <input type="email" id="lead-email" required placeholder="name@company.com" aria-label="Work email" />
          <button type="submit" class="btn-primary" style="width:100%;">{_esc(copy.primary_cta)}</button>
          <div id="lead-confirm" class="form-msg">Request received — {_esc(brand.identity.name)} will follow up shortly.</div>
        </form>
      </div>
    </div>
  </section>

  <footer>
    <div class="wrap" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;">
      <span>{_esc(brand.identity.name)} · {_esc(brand.source_url)}</span>
      <span>DESIGN.md Locked · Style: {_esc(resolved_ctx.style_archetype)}</span>
    </div>
  </footer>

  <script>
    document.getElementById('brand-lead-form').addEventListener('submit', function (e) {{
      e.preventDefault();
      document.getElementById('lead-confirm').style.display = 'block';
    }});
  </script>
</body>
</html>
"""

    artifact_id = f"landing-{uuid.uuid4().hex[:8]}"
    design_md_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_doc,
        artifact_label=f"{artifact_id}.html",
    ).model_dump(mode="json")
    compliance = _verify_generated_artifact(
        brand,
        resolved_ctx,
        asset_name=f"{artifact_id}.html",
        asset_type="landing_page",
        headlines=[copy.hero_headline, copy.use_case_heading, copy.lead_form_title],
        body_copy=" ".join(
            [copy.hero_subheadline, *(p.description for p in copy.pillars), *copy.use_case_bullets]
        ),
        brand_path=brand_path,
    )
    compliance["design_md_lint"] = design_md_lint
    compliance["passed"] = bool(compliance["passed"] and design_md_lint["passed"])
    meta = {
        "artifact_id": artifact_id,
        "brand_id": brand.brand_id,
        "campaign_goal": campaign_goal,
        "generation_mode": generation_mode,
        "model_used": model_used,
        "enable_hero_visual": has_hero_visual,
        "base_template_id": base_template_id,
        "hero_visual_url": safe_hero_url,
        "copy": copy.model_dump(mode="json"),
        "compliance": compliance,
        "design_md_lint": design_md_lint,
    }
    html_path, html_url, json_path = _save_html_and_meta("landing_pages", brand.brand_id, artifact_id, html_doc, meta)

    if record_memory:
        record_artifact_memory(
            brand_id=brand.brand_id,
            artifact_type="landing_page",
            summary=f"Generated landing page '{copy.hero_headline}' ({generation_mode}, compliance={compliance['compliance_score']}/100, url={html_url}).",
        )

    return OmnichannelArtifactResponse(
        artifact_id=artifact_id,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type="landing_page",
        subtype="digital_growth",
        title=copy.hero_headline,
        generation_mode=generation_mode,
        model_used=model_used,
        html_path=html_path,
        html_url=html_url,
        json_path=json_path,
        compliance=compliance,
        metadata={
            "slot_copy": copy.model_dump(mode="json"),
            "design_md_lint": design_md_lint,
            "enable_hero_visual": has_hero_visual,
            "base_template_id": base_template_id,
            "hero_visual_url": safe_hero_url,
        },
    )


def generate_landing_page(
    brand: BrandMaster,
    *,
    campaign_goal: str = "",
    focus: str = "",
    enable_hero_visual: bool = False,
    base_template_id: str | None = None,
    hero_visual_url: str | None = None,
    brand_path: str | Path | None = None,
) -> OmnichannelArtifactResponse:
    """Generate a responsive, brand-locked HTML5 landing page bound to `BrandDesignContext`."""
    ctx = build_brand_design_context(brand, brand_path=brand_path, doc_type="one-pager")

    system_prompt = (
        "You are a conversion-focused brand copywriter writing structured copy for a responsive landing page. "
        "Obey the brand's tone_of_voice, verified metrics, and banned_phrases strictly. "
        "Keep the hero_headline crisp (<= 11 words) and primary_cta specific and low-friction."
    )
    user_prompt = (
        f"Brand: {brand.identity.name} ({brand.brand_id})\n"
        f"Campaign Goal: {campaign_goal or 'Product overview & qualified demo capture'}\n"
        f"Focus: {focus or brand.identity.tagline or ''}\n"
        f"Mission: {brand.identity.mission or ''}\n"
        f"Target Audience: {brand.identity.target_audience or ''}\n"
        f"Tone: {', '.join(ctx.voice_guardrails['tone_of_voice'])}\n"
        f"Banned Phrases: {', '.join(ctx.voice_guardrails['banned_phrases']) or 'None'}\n"
        f"Verified Metrics: {ctx.verified_metrics}\n"
    )

    llm_copy = generate_structured(
        model_name=DESIGNER_MODEL,
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        schema=LandingPageCopy,
        temperature=0.25,
    )
    if llm_copy is not None:
        copy = llm_copy
        gen_mode: Literal["gemini_live", "deterministic_fallback"] = "gemini_live"
        model_used = DESIGNER_MODEL
    else:
        copy = _build_landing_fallback(brand, ctx, campaign_goal, focus)
        gen_mode = "deterministic_fallback"
        model_used = "deterministic-brand-context"

    return render_landing_page_from_copy(
        brand,
        copy,
        campaign_goal=campaign_goal,
        ctx=ctx,
        generation_mode=gen_mode,
        model_used=model_used,
        enable_hero_visual=enable_hero_visual,
        base_template_id=base_template_id,
        hero_visual_url=hero_visual_url,
        brand_path=brand_path,
    )


# ---------------------------------------------------------------------------
# 3. Physical Merch & Print Spec Lookbook
# ---------------------------------------------------------------------------


class MerchSpecItem(BaseModel):
    item_id: str
    kind: MerchItemKind
    title: str
    material_spec: str
    surface_hex: str
    mark_hex: str
    accent_hex: str
    logo_mode: Literal["apparel_stitch", "product_emboss", "ui_header_badge"]
    print_method: str
    nano_banana_prompt: str
    rendered_asset_url: str | None = None


def _render_merch_flat_svg(brand: BrandMaster, ctx: BrandDesignContext, item: MerchSpecItem) -> str:
    """Render a studio-grade contoured merch vector mockup using `merch_studio` with real embedded brand logo."""
    try:
        from src.design_tools.consistency_tools import contrast_ratio
        from src.generators.merch_studio import (
            MerchProductionSpec,
            _lookup_print_meta,
            render_merch_mockup_svg,
        )

        kind_map = {
            "apparel": "apparel",
            "tote_bag": "tote_bag",
            "packaging_box": "packaging_box",
            "matte_notebook": "notebook_stationery",
        }
        mapped_type = kind_map.get(item.kind, "apparel")
        cr = contrast_ratio(item.mark_hex, item.surface_hex)
        cmyk, spot = _lookup_print_meta(ctx, item.surface_hex)
        logo_variant = "logo_dark" if item.surface_hex.upper() == ctx.dark_surface_hex.upper() else "logo_light"
        spec = MerchProductionSpec(
            item_type=mapped_type,  # type: ignore[arg-type]
            product_name=item.title,
            material_spec=item.material_spec,
            fabric_or_body_hex=item.surface_hex,
            ink_or_thread_hex=item.mark_hex,
            accent_detail_hex=item.accent_hex,
            finish_mode="apparel_stitch" if item.logo_mode == "apparel_stitch" else "product_emboss",
            logo_variant_used=logo_variant,  # type: ignore[arg-type]
            logo_placement="Left chest" if mapped_type == "apparel" else "Centered front",
            logo_width_mm=85 if mapped_type == "apparel" else 110,
            clear_space_mm=18,
            cmyk_breakdown=cmyk,
            spot_ink_ref=spot,
            surface_contrast_ratio=cr,
            wcag_contrast_passed=cr >= 4.5,
            care_or_print_note=item.print_method,
        )
        return render_merch_mockup_svg(brand, ctx, spec)
    except (ImportError, OSError, ValueError, TypeError, RuntimeError) as exc:
        logger.debug("Merch studio SVG render fallback for %s: %s", item.title, exc)
        mark = _esc(brand.identity.name)
        surf = item.surface_hex
        fg = item.mark_hex
        border = ctx.border_hex
        font_h = _esc(ctx.heading_font_stack)
        font_m = _esc(ctx.mono_font_stack)
        return (
            f'<svg viewBox="0 0 360 250" width="100%" height="210" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{_esc(item.title)}">'
            f'<rect width="360" height="250" fill="{brand.visuals.colors.surface}" />'
            f'<rect x="76" y="42" width="208" height="160" fill="{surf}" stroke="{border}" stroke-width="2" />'
            f'<text x="180" y="128" text-anchor="middle" fill="{fg}" font-family="{font_h}" font-size="16" font-weight="700">{mark[:18]}</text>'
            f'<text x="16" y="236" fill="{brand.visuals.colors.text_secondary}" font-family="{font_m}" font-size="10">{_esc(item.surface_hex)} · {_esc(item.print_method)}</text>'
            f"</svg>"
        )


def generate_merch_lookbook(
    brand: BrandMaster,
    *,
    item_kinds: list[MerchItemKind] | None = None,
    enable_nano_banana: bool = False,
    brand_path: str | Path | None = None,
) -> OmnichannelArtifactResponse:
    """Delegate Physical Merch & Print Spec Lookbook generation to `merch_studio.generate_merch_lookbook`."""
    from src.generators.merch_studio import (
        MerchItemType,
    )
    from src.generators.merch_studio import (
        generate_merch_lookbook as studio_generate_merch_lookbook,
    )

    ctx = build_brand_design_context(brand, brand_path=brand_path)
    kinds: list[MerchItemKind] = item_kinds or ["apparel", "tote_bag", "packaging_box", "matte_notebook"]
    kind_to_studio: dict[str, MerchItemType] = {
        "apparel": "apparel",
        "tote_bag": "tote_bag",
        "packaging_box": "packaging_box",
        "matte_notebook": "notebook_stationery",
        "notebook_stationery": "notebook_stationery",
        "drinkware": "drinkware",
        "event_signage": "event_signage",
        "sticker_lanyard": "sticker_lanyard",
    }
    studio_to_kind: dict[str, MerchItemKind] = {
        "apparel": "apparel",
        "tote_bag": "tote_bag",
        "packaging_box": "packaging_box",
        "notebook_stationery": "matte_notebook",
    }
    mapped_types: list[MerchItemType] = [kind_to_studio.get(k, "apparel") for k in kinds]

    safe_brand_id = validate_safe_slug(brand.brand_id, "brand_id")
    out_dir = resolve_contained_path(DEFAULT_OUTPUT_DIR, "merch", safe_brand_id)
    out_dir.mkdir(parents=True, exist_ok=True)

    studio_lookbook = studio_generate_merch_lookbook(
        brand=brand,
        campaign_theme=f"{brand.identity.name} Merch & Print Spec Lookbook",
        item_types=mapped_types,
        use_pro=enable_nano_banana,
        output_dir=out_dir,
        brand_path=brand_path,
    )

    html_doc = Path(studio_lookbook.lookbook_html_path).read_text(encoding="utf-8")
    if "CMYK Process" not in html_doc:
        html_doc = html_doc.replace("<th>CMYK Breakdown</th>", "<th>CMYK Process</th>", 1)

    items: list[MerchSpecItem] = []
    used_live_image = False
    for st_item in studio_lookbook.items:
        spec = st_item.production_spec
        if st_item.mode == "gemini_live":
            used_live_image = True
        logo_mode: Literal["apparel_stitch", "product_emboss", "ui_header_badge"] = (
            "apparel_stitch"
            if spec.finish_mode in {"apparel_stitch", "screen_print", "woven_hem_tag"}
            else "product_emboss"
        )
        items.append(
            MerchSpecItem(
                item_id=st_item.item_id,
                kind=studio_to_kind.get(st_item.item_type, "apparel"),
                title=st_item.title,
                material_spec=spec.material_spec,
                surface_hex=spec.fabric_or_body_hex,
                mark_hex=spec.ink_or_thread_hex,
                accent_hex=spec.accent_detail_hex,
                logo_mode=logo_mode,
                print_method=spec.care_or_print_note or spec.finish_mode,
                nano_banana_prompt=st_item.prompt_applied,
                rendered_asset_url=st_item.asset_url,
            )
        )

    artifact_id = f"merch-{uuid.uuid4().hex[:8]}"
    design_md_lint = lint_html_document_against_design_md(
        brand=brand,
        html_content=html_doc,
        artifact_label=f"{artifact_id}.html",
    ).model_dump(mode="json")
    compliance = _verify_generated_artifact(
        brand,
        ctx,
        asset_name=f"{artifact_id}.html",
        asset_type="merch",
        headlines=[f"{brand.identity.name} Lookbook", *(i.title for i in items)],
        body_copy=" ".join(i.material_spec for i in items),
        brand_path=brand_path,
    )
    compliance["design_md_lint"] = design_md_lint
    compliance["passed"] = bool(compliance["passed"] and design_md_lint["passed"])

    gen_mode: Literal["gemini_live", "deterministic_fallback"] = (
        "gemini_live" if used_live_image else "deterministic_fallback"
    )
    model_used = (
        studio_lookbook.items[0].model
        if (used_live_image and studio_lookbook.items)
        else "deterministic-brand-context"
    )
    print_swatches = studio_lookbook.print_swatches[:8] or ctx.print_swatches[:8]
    meta = {
        "artifact_id": artifact_id,
        "studio_lookbook_id": studio_lookbook.lookbook_id,
        "brand_id": brand.brand_id,
        "generation_mode": gen_mode,
        "model_used": model_used,
        "items": [i.model_dump(mode="json") for i in items],
        "print_swatches": print_swatches,
        "compliance": compliance,
        "design_md_lint": design_md_lint,
        "sebastian_rules_passed": studio_lookbook.sebastian_rules_passed,
    }
    html_path, html_url, json_path = _save_html_and_meta("merch", brand.brand_id, artifact_id, html_doc, meta)

    return OmnichannelArtifactResponse(
        artifact_id=artifact_id,
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        artifact_type="merch_lookbook",
        subtype="print_and_merch",
        title=f"{brand.identity.name} Merch & Print Spec Lookbook",
        generation_mode=gen_mode,
        model_used=model_used,
        html_path=html_path,
        html_url=html_url,
        json_path=json_path,
        compliance=compliance,
        metadata={
            "items": [i.model_dump(mode="json") for i in items],
            "print_swatches": print_swatches,
            "design_md_lint": design_md_lint,
            "studio_lookbook_id": studio_lookbook.lookbook_id,
            "sebastian_rules_passed": studio_lookbook.sebastian_rules_passed,
        },
    )
