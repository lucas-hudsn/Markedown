"""FigmaEval 22-Criterion Rubric Evaluator & Defect-Localized Repair Mapper (`src/design_tools/figma_eval.py`).

Implements the structured evaluation methodology from FigmaEval (arXiv:2611.32321,
"FigmaEval: A Benchmark for Evaluating Multimodal Agents on UI Design Tasks") across
all Markedown production artifact types (Presentations, Landing Pages, Business Documents,
Sales Collateral, Brand SVGs, Merch Lookbooks, and Motion Reels):

1. **Prerequisite Gate (`G0`, Pass/Fail):**
   Verifies viewable non-blank rendering, absence of severe widespread overlap/clipping/
   broken-image collapse, presence of required screens/sections, and preservation of native
   editable structure (HTML/SVG semantics vs flattened opaque raster dump). If `G0` fails,
   the aggregate score is forced to `0`.
2. **Exact 22 Expert-Grounded Criteria across 6 Dimensions (53-point scale, `100 * S / 53`):**
   - *User Experience* (`A1–A4`, 0–2 each, max 8)
   - *Information Organization* (`B1–B5`, 0–3 each, max 15)
   - *Deliverable Quality* (`G1–G2`, 0–2 each, max 4)
   - *Layout Quality* (`D1–D4`, 0–3 each, max 12)
   - *Consistency* (`E1–E2`, 0–2 each, max 4)
   - *Visual Presentation* (`F1–F5`, 0–2 each, max 10)
   Every criterion records concrete `observable evidence + consequence` (no generic praise).
3. **Top-5 Quantitative Agent Failure Mode Detectors (FigmaEval Figure 7):**
   - `excessive_empty_space` (70% baseline failure rate)
   - `data_visual_inconsistency` (68% baseline failure rate)
   - `misalignment_uneven_spacing` (65% baseline failure rate)
   - `overlapping_elements` (55% baseline failure rate)
   - `content_overflow_clipping` (54% baseline failure rate)
4. **Defect-Localized `TargetedRepairDirective` Synthesis:**
   Maps failing `G0` gates, low-scoring criteria, and detected failure modes directly into
   scoped `TargetedRepairDirective(target_id=..., gate_source="figma_eval:<KEY>")` so
   downstream `targeted_repair` fixes ONLY defective slides/sections without regressive
   global rewrites.
5. **Optional Live VLM-as-a-Judge (`gemini-4-neon`):**
   When `is_gemini_configured()` is True and raster/snapshot bytes exist, executes the
   FigmaEval Appendix B.2 structured VLM judge prompt while enforcing non-overridable
   deterministic `G0` and contrast/avoid-color guardrails.
"""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import MODEL_FALLBACKS, is_gemini_configured
from src.design_tools.color_math import delta_e_00, wcag_contrast
from src.models.brand import BrandMaster
from src.models.presentation import SlideDeck
from src.multimodal.model_registry import GEMINI_4_NEON_MODEL
from src.workflows.schemas import TargetedRepairDirective

logger = logging.getLogger(__name__)

FigmaEvalKey = Literal[
    "A1", "A2", "A3", "A4",
    "B1", "B2", "B3", "B4", "B5",
    "G1", "G2",
    "D1", "D2", "D3", "D4",
    "E1", "E2",
    "F1", "F2", "F3", "F4", "F5",
]

FIGMA_EVAL_MAX_SCORE = 53

# Exact ordered 22-criterion taxonomy from FigmaEval Table 1 & Appendix B.1/B.2
FIGMA_EVAL_CRITERIA_SPEC: tuple[tuple[FigmaEvalKey, str, str, Literal[2, 3]], ...] = (
    ("A1", "User Experience", "Immediate understanding of page/slide purpose", 2),
    ("A2", "User Experience", "Orientation and clear next steps", 2),
    ("A3", "User Experience", "Findability of core content and actions", 2),
    ("A4", "User Experience", "Recognizability and meaning of controls", 2),
    ("B1", "Information Organization", "Information grouping and semantic containment", 3),
    ("B2", "Information Organization", "Information sequencing and narrative flow", 3),
    ("B3", "Information Organization", "Logical consistency of data, metrics, and workflow", 3),
    ("B4", "Information Organization", "Icon, diagram, and visual semantics legibility", 3),
    ("B5", "Information Organization", "Visual priority of actions", 3),
    ("G1", "Deliverable Quality", "Meaningful structural naming and semantic tokens", 2),
    ("G2", "Deliverable Quality", "Structural hierarchy and native editable containment", 2),
    ("D1", "Layout Quality", "Layout within a single control", 3),
    ("D2", "Layout Quality", "Layout within a composite block", 3),
    ("D3", "Layout Quality", "Layout between major modules (alignment & non-overlap)", 3),
    ("D4", "Layout Quality", "Excess unused space and viewport density balance", 3),
    ("E1", "Consistency", "Consistency of equivalent UI elements", 2),
    ("E2", "Consistency", "Consistency across screens, slides, and sections", 2),
    ("F1", "Visual Presentation", "Typography, scale hierarchy, and reading comfort", 2),
    ("F2", "Visual Presentation", "Colour roles, contrast, and accent restraint", 2),
    ("F3", "Visual Presentation", "Semantic state and functional status colours", 2),
    ("F4", "Visual Presentation", "Tonal hierarchy of neutral colours", 2),
    ("F5", "Visual Presentation", "Overall visual polish and anti-slop discipline", 2),
)

_CRITERION_META: dict[str, tuple[str, str, Literal[2, 3]]] = {
    key: (dim, name, max_s) for key, dim, name, max_s in FIGMA_EVAL_CRITERIA_SPEC
}

HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
PLACEHOLDER_RE = re.compile(
    r"\b(?:lorem ipsum|dolor sit amet|placeholder|tbd|todo|insert text|sample headline|your company|xxx%|00\.00)\b",
    re.IGNORECASE,
)
TRUNCATION_RE = re.compile(r"\b[a-zA-Z]{1,3}\.\.\.$")
NEGATIVE_MARGIN_RE = re.compile(r"margin(?:-(?:top|left|right|bottom))?\s*:\s*-\d{2,}px", re.IGNORECASE)
BORDER_RADIUS_RE = re.compile(r"border-radius\s*:\s*([^;\"'}]+)", re.IGNORECASE)
SVG_RECT_RE = re.compile(
    r"<rect\b[^>]*?\bx=[\"']([\d.]+)[\"'][^>]*?\by=[\"']([\d.]+)[\"'][^>]*?\bwidth=[\"']([\d.]+)[\"'][^>]*?\bheight=[\"']([\d.]+)[\"']",
    re.IGNORECASE,
)
SVG_TEXT_RE = re.compile(
    r"<text\b([^>]*)>(.*?)</text>",
    re.IGNORECASE | re.DOTALL,
)


class FigmaEvalG0Gate(BaseModel):
    """Prerequisite Gate `G0` (pass/fail). Failure forces aggregate score to 0."""

    passed: bool
    reason: str
    failure_codes: list[str] = Field(default_factory=list)


class FigmaEvalCriterionScore(BaseModel):
    """Single scored rubric criterion (`A1..F5`, `G1..G2`) with concrete evidence."""

    key: FigmaEvalKey
    dimension: str
    name: str
    score: int = Field(ge=0, le=3)
    max_score: Literal[2, 3]
    evidence: str
    affected_targets: list[str] = Field(default_factory=list)


class FigmaEvalDimensionSummary(BaseModel):
    """Aggregated score across one of the 6 FigmaEval dimensions."""

    dimension: str
    score: int
    max_score: int
    percentage: float
    criteria_keys: list[FigmaEvalKey]


class FigmaEvalFailureModes(BaseModel):
    """Structured flags for FigmaEval's top-5 empirical agent UI failure modes (Figure 7)."""

    excessive_empty_space: bool = False
    data_visual_inconsistency: bool = False
    misalignment_uneven_spacing: bool = False
    overlapping_elements: bool = False
    content_overflow_clipping: bool = False
    details: list[str] = Field(default_factory=list)

    @property
    def active_modes(self) -> list[str]:
        modes: list[str] = []
        if self.excessive_empty_space:
            modes.append("excessive_empty_space")
        if self.data_visual_inconsistency:
            modes.append("data_visual_inconsistency")
        if self.misalignment_uneven_spacing:
            modes.append("misalignment_uneven_spacing")
        if self.overlapping_elements:
            modes.append("overlapping_elements")
        if self.content_overflow_clipping:
            modes.append("content_overflow_clipping")
        return modes


class FigmaEvalReport(BaseModel):
    """Complete FigmaEval `G0` + 22-criterion rubric report and repair directives."""

    artifact_type: str
    artifact_id: str
    brand_id: str
    evaluation_mode: Literal["gemini_vlm_judge_live", "deterministic_figma_eval"]
    model: str = GEMINI_4_NEON_MODEL
    g0: FigmaEvalG0Gate
    criteria: list[FigmaEvalCriterionScore]
    dimensions: list[FigmaEvalDimensionSummary]
    raw_score: int = Field(ge=0, le=FIGMA_EVAL_MAX_SCORE)
    max_score: int = FIGMA_EVAL_MAX_SCORE
    normalized_score_pct: float = Field(ge=0.0, le=100.0)
    normalized_score_int: int = Field(ge=0, le=100)
    passed: bool
    failure_modes: FigmaEvalFailureModes
    repair_directives: list[TargetedRepairDirective] = Field(default_factory=list)
    summary: str = ""


class _VlmCriterionLLM(BaseModel):
    key: FigmaEvalKey
    score: int = Field(ge=0, le=3)
    evidence: str


class _VlmJudgeOutputLLM(BaseModel):
    g0_passed: bool
    g0_reason: str
    criteria: list[_VlmCriterionLLM]


def _strip_tags_and_style(html_text: str) -> str:
    cleaned = re.sub(r"<style[^>]*>.*?</style>", " ", html_text, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<script[^>]*>.*?</script>", " ", cleaned, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _extract_attr(tag_attrs: str, attr: str) -> str | None:
    m = re.search(rf'\b{attr}=["\']([^"\']+)["\']', tag_attrs, re.IGNORECASE)
    return m.group(1) if m else None


def _detect_svg_overlaps_and_overflow(svg_text: str) -> tuple[list[str], list[str]]:
    """Detect SVG `<text>` bounding-box overflows past `viewBox` and colliding text baselines."""
    overlaps: list[str] = []
    overflows: list[str] = []
    vb_m = re.search(r'viewBox=["\']\s*([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)\s*["\']', svg_text)
    vb_w = float(vb_m.group(3)) if vb_m else 1280.0
    vb_h = float(vb_m.group(4)) if vb_m else 720.0

    text_boxes: list[tuple[float, float, float, float, str]] = []
    for attrs, raw_inner in SVG_TEXT_RE.findall(svg_text):
        inner = re.sub(r"<[^>]+>", "", raw_inner).strip()
        if not inner:
            continue
        try:
            x = float(_extract_attr(attrs, "x") or 0.0)
            y = float(_extract_attr(attrs, "y") or 0.0)
            fsize = float(re.sub(r"[^\d.]", "", _extract_attr(attrs, "font-size") or "16") or "16")
        except ValueError:
            continue
        anchor = (_extract_attr(attrs, "text-anchor") or "start").lower()
        est_w = len(inner) * fsize * 0.56
        x0 = x - est_w / 2.0 if anchor == "middle" else (x - est_w if anchor == "end" else x)
        x1 = x0 + est_w
        y0 = y - fsize
        y1 = y + fsize * 0.25
        if x1 > vb_w + 18.0 or x0 < -18.0 or y1 > vb_h + 18.0:
            overflows.append(
                f"SVG text '{inner[:36]}' extends beyond viewBox ({vb_w:.0f}x{vb_h:.0f}, x1={x1:.0f}, y1={y1:.0f})."
            )
        for ox0, oy0, ox1, oy1, other_txt in text_boxes:
            if x0 < ox1 - 4.0 and x1 > ox0 + 4.0 and y0 < oy1 - 4.0 and y1 > oy0 + 4.0:
                overlaps.append(
                    f"SVG text '{inner[:28]}' overlaps '{other_txt[:28]}' around y={y:.0f}."
                )
        text_boxes.append((x0, y0, x1, y1, inner))
    return overlaps[:6], overflows[:6]


def _detect_cross_section_metric_conflicts(texts: list[tuple[str, str]]) -> list[str]:
    """Detect contradictory numeric values paired with the same metric keyword across slides/sections."""
    conflicts: list[str] = []
    # Track canonical label -> set of (value, source_id)
    patterns: tuple[tuple[str, re.Pattern[str]], ...] = (
        ("tolerance", re.compile(r"±\s*\d+(?:\.\d+)?\s*(?:mm|µm|um)", re.IGNORECASE)),
        ("lead_time", re.compile(r"lead\s*time[^0-9]{0,12}(\d+\s*(?:days?|wks?|weeks?|months?))", re.IGNORECASE)),
        ("uptime_sla", re.compile(r"(?:uptime|sla|reliability)[^0-9]{0,12}(\d+(?:\.\d+)?%)", re.IGNORECASE)),
        ("founded_year", re.compile(r"(?:founded|since|established)\s*(?:in\s*)?(19\d\d|20\d\d)\b", re.IGNORECASE)),
    )
    for label, pat in patterns:
        seen_vals: dict[str, str] = {}
        for src_id, blob in texts:
            for m in pat.finditer(blob):
                val = (m.group(1) if m.lastindex else m.group(0)).strip().lower()
                val_norm = re.sub(r"\s+", " ", val)
                if val_norm not in seen_vals:
                    seen_vals[val_norm] = src_id
        if len(seen_vals) > 1:
            pairs = ", ".join(f"'{v}' ({sid})" for v, sid in list(seen_vals.items())[:3])
            conflicts.append(f"Conflicting {label} figures across views: {pairs}.")
    return conflicts


def _run_live_vlm_figma_eval(
    *,
    brand: BrandMaster,
    artifact_type: str,
    artifact_id: str,
    raster_bytes: tuple[bytes, str],
    structural_summary: str,
    model_name: str,
) -> _VlmJudgeOutputLLM | None:
    """Optional FigmaEval Appendix B.2 VLM-as-a-Judge call on Gemini 4 Neon."""
    if not is_gemini_configured():
        return None
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    candidates = MODEL_FALLBACKS.get(model_name, [model_name])

    rubric_lines = "\n".join(
        f"- {k} ({dim}, 0-{max_s}): {desc}"
        for k, dim, desc, max_s in FIGMA_EVAL_CRITERIA_SPEC
    )
    prompt = (
        "You are an expert UI/UX design judge applying the FigmaEval rubric (arXiv:2611.32321).\n"
        f"Brand: {brand.identity.name} ({brand.brand_id}) | Artifact: {artifact_type} ({artifact_id})\n"
        f"Structural & Token Context:\n{structural_summary[:2600]}\n\n"
        "Step 1 — Evaluate Prerequisite Gate G0 (pass/fail): viewable/non-blank, no severe widespread "
        "overlap/clipping/collapse, required screens/sections present, native editable structure preserved.\n"
        "Step 2 — Score ALL 22 criteria in exact order using observable evidence + consequence:\n"
        f"{rubric_lines}\n\n"
        "Avoid vague praise ('clean', 'good') without naming the specific region/element and user consequence. "
        "Return strict JSON matching the schema."
    )

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=60000),
        )
        img_part = types.Part.from_bytes(data=raster_bytes[0], mime_type=raster_bytes[1])
        for cand in candidates:
            try:
                resp = client.models.generate_content(
                    model=cand,
                    contents=[prompt, img_part],
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=_VlmJudgeOutputLLM,
                        temperature=0.1,
                    ),
                )
                if resp and resp.text:
                    return _VlmJudgeOutputLLM.model_validate_json(resp.text)
            except Exception as exc:  # noqa: BLE001
                logger.debug("Live FigmaEval VLM call failed for %s: %s", cand, exc)
                continue
    except Exception as exc:  # noqa: BLE001
        logger.debug("google.genai unavailable for FigmaEval VLM judge: %s", exc)
    return None


def _build_repair_directives(
    *,
    artifact_id: str,
    g0: FigmaEvalG0Gate,
    criteria: list[FigmaEvalCriterionScore],
    failure_modes: FigmaEvalFailureModes,
) -> list[TargetedRepairDirective]:
    """Synthesize defect-localized `TargetedRepairDirective` entries from failing criteria & G0."""
    directives: list[TargetedRepairDirective] = []

    if not g0.passed:
        directives.append(
            TargetedRepairDirective(
                target_id=artifact_id,
                gate_source="figma_eval:G0",
                severity="blocking",
                issue=f"FigmaEval Prerequisite Gate G0 failed: {g0.reason}",
                fix_instruction=(
                    "Restore valid viewable structure, remove severe blank/overlap/broken-image collapse, "
                    "and ensure all required semantic sections/slides render cleanly."
                ),
                suggested_model_tier="pro",
            )
        )

    remediation_by_key: dict[str, str] = {
        "A1": "Clarify the primary H1 headline and value proposition so purpose is obvious within 3 seconds.",
        "A2": "Add an unmistakable primary CTA or clear closing next step with actionable label.",
        "A3": "Elevate core sections, headings, and navigation hierarchy so key facts are immediately scannable.",
        "A4": "Style buttons, callouts, and interactive controls with distinct borders, labels, and contrast.",
        "B1": "Group related metrics, bullets, and specs into balanced semantic cards or structured blocks.",
        "B2": "Sequence sections logically from hero value proposition -> problem/context -> proof -> CTA.",
        "B3": "Reconcile conflicting metrics/figures and remove all placeholder/TBD strings across screens.",
        "B4": "Ensure SVG diagrams, visual prompts, and icons carry clear labels and non-colliding geometry.",
        "B5": "Limit primary focal accent to one CTA/callout per viewport so visual action priority is clear.",
        "G1": "Bind tokens via `--brand-*` / `--brand-adaptive-*` CSS variables and remove debug labels.",
        "G2": "Use semantic HTML landmarks (`<header>`, `<main>`, `<section>`) and CSS Grid/Flex containment.",
        "D1": "Fix control padding, label conciseness, and foreground/background contrast (>= 4.5:1).",
        "D2": "Balance internal card/table spacing and keep bullet/row counts within clean structural bounds.",
        "D3": "Eliminate overlapping elements, negative-margin collisions, and uneven module alignment.",
        "D4": "Populate sparse empty viewports/slides with substantive domain proof or tighten empty canvas gaps.",
        "E1": "Standardize corner radii, typography tokens, and card/button styling across equivalent elements.",
        "E2": "Keep header/chrome geometry, slide dimensions, and surface polarity conventions uniform across views.",
        "F1": "Tighten overflowing headlines (<= 12 words), dense bullets (<= 4 per slide, <= 22 words), and line-heights.",
        "F2": "Remove rejected onboarding colors, enforce >= 4.5:1 text contrast, and restrain accent usage.",
        "F3": "Ensure status badges/callouts use distinct contrast-verified semantic tokens.",
        "F4": "Preserve clear neutral tonal separation across canvas, card surface, primary ink, muted ink, and hairline border.",
        "F5": "Eliminate CSS/SVG gradients, 999px pills, broken asset URLs, and raw off-brand hex fallbacks.",
    }

    for crit in criteria:
        is_blocking = (crit.score == 0) or (crit.max_score == 3 and crit.score <= 1)
        is_warning = (not is_blocking) and (
            (crit.max_score == 2 and crit.score == 1)
            or (crit.max_score == 3 and crit.score == 2 and crit.key in {"B3", "D3", "D4"})
        )
        if not is_blocking and not is_warning:
            continue
        targets = crit.affected_targets or [artifact_id]
        for tgt in targets[:4]:
            directives.append(
                TargetedRepairDirective(
                    target_id=tgt,
                    gate_source=f"figma_eval:{crit.key}",
                    severity="blocking" if is_blocking else "warning",
                    issue=f"[{crit.key} {crit.score}/{crit.max_score}] {crit.evidence}",
                    fix_instruction=remediation_by_key.get(
                        crit.key, f"Repair FigmaEval {crit.key} ({crit.name}) defect."
                    ),
                    suggested_model_tier="pro" if is_blocking else "standard",
                )
            )

    if not directives and failure_modes.active_modes:
        directives.append(
            TargetedRepairDirective(
                target_id=artifact_id,
                gate_source="figma_eval:failure_modes",
                severity="warning",
                issue=f"FigmaEval flagged agent failure mode(s): {', '.join(failure_modes.active_modes)}.",
                fix_instruction="; ".join(failure_modes.details[:3]) or "Resolve spacing, alignment, and consistency defects.",
                suggested_model_tier="standard",
            )
        )
    return directives


def evaluate_artifact_figma_eval(
    brand: BrandMaster,
    *,
    artifact_type: str = "presentation",
    artifact_id: str | None = None,
    deck: SlideDeck | None = None,
    html_content: str | None = None,
    svg_content: str | None = None,
    raster_bytes: tuple[bytes, str] | None = None,
    snapshot_path: str | Path | None = None,
    enable_live_vlm: bool = True,
    model_override: str | None = None,
) -> FigmaEvalReport:
    """Run FigmaEval `G0` prerequisite gate + 22-criterion rubric evaluation on any Markedown artifact."""
    active_model = model_override or GEMINI_4_NEON_MODEL
    art_id = artifact_id or (deck.deck_id if deck else f"{brand.brand_id}-{artifact_type}")
    c = brand.visuals.colors
    avoid_colors = {x.strip().upper() for x in (brand.onboarding.avoid.colors if brand.onboarding else [])}
    avoid_fonts = [x.strip() for x in (brand.onboarding.avoid.fonts if brand.onboarding else [])]

    html_str = html_content or ""
    svg_str = svg_content or ""
    plain_text = _strip_tags_and_style(html_str) if html_str else ""
    if svg_str and not plain_text:
        plain_text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", svg_str)).strip()

    # Collect per-unit text pairs `(target_id, visible_copy)` for consistency & density checks
    unit_texts: list[tuple[str, str]] = []
    if deck is not None:
        for s in deck.slides:
            blob = " ".join(
                filter(
                    None,
                    [
                        s.headline,
                        s.subheadline,
                        *s.body_blocks,
                        *[f"{card.metric or ''} {card.title} {card.body}" for card in s.cards],
                        *[f"{r.dimension} {r.brand_value} {r.status_quo_value}" for r in s.comparison_rows],
                        *[f"{m.get('value', '')} {m.get('label', '')}" for m in s.big_metrics],
                        *[f"{row.get('label', '')} {row.get('value', '')}" for row in s.dark_panel_rows],
                        *s.contrast_left_bullets,
                        *s.contrast_right_bullets,
                        s.quote_author or "",
                        s.footer_note or "",
                        s.cta_label or "",
                    ],
                )
            )
            unit_texts.append((s.slide_id, blob))
    elif html_str:
        sec_matches = re.findall(r"<section\b[^>]*>(.*?)</section>", html_str, flags=re.IGNORECASE | re.DOTALL)
        if sec_matches:
            for idx, sec in enumerate(sec_matches, start=1):
                unit_texts.append((f"section-{idx}", _strip_tags_and_style(sec)))
        else:
            unit_texts.append((art_id, plain_text))
    elif svg_str:
        unit_texts.append((art_id, plain_text))

    all_visible_text = " ".join(txt for _, txt in unit_texts).strip()
    combined_markup = f"{html_str}\n{svg_str}"

    # ------------------------------------------------------------------
    # Step 1: Prerequisite Gate G0 (Pass/Fail)
    # ------------------------------------------------------------------
    g0_failures: list[str] = []

    is_missing = (deck is None) and (not html_str.strip()) and (not svg_str.strip()) and (raster_bytes is None)
    if is_missing:
        g0_failures.append("g0_missing_artifact")

    if deck is not None and len(deck.slides) == 0:
        g0_failures.append("g0_zero_slides")

    if svg_str and not html_str:
        if "<svg" not in svg_str.lower():
            g0_failures.append("g0_malformed_svg")
        else:
            try:
                from src.security import SVG_XML_PARSE_ERROR, parse_svg_xml_safely

                parse_svg_xml_safely(svg_str.strip())
            except SVG_XML_PARSE_ERROR:
                g0_failures.append("g0_malformed_svg_xml")

    if html_str:
        # Check for blank/unrendered HTML or opaque raster-only dump (no text & no semantic headings)
        has_img = bool(re.search(r"<img\b", html_str, re.IGNORECASE))
        if len(plain_text) < 40 and not has_img:
            g0_failures.append("g0_blank_html_viewport")
        elif len(plain_text) < 25 and has_img and "<h1" not in html_str.lower() and "<h2" not in html_str.lower():
            g0_failures.append("g0_flattened_opaque_raster")
        if re.search(r'<img[^>]+src=["\']/(?:Users|home|var|tmp)/', html_str):
            g0_failures.append("g0_broken_local_filesystem_image")

    # Detect severe fg == bg collapse in brand palette
    if c.text_primary.strip().upper() == c.background.strip().upper():
        g0_failures.append("g0_invisible_text_contrast")

    g0_passed = len(g0_failures) == 0
    g0 = FigmaEvalG0Gate(
        passed=g0_passed,
        reason=(
            "Artifact passed G0 prerequisite gate (viewable, non-blank, valid native editable structure)."
            if g0_passed
            else f"G0 prerequisite gate failed: {', '.join(g0_failures)}."
        ),
        failure_codes=g0_failures,
    )

    # ------------------------------------------------------------------
    # Step 2: Gather Deterministic Evidence for 22 Criteria & 5 Failure Modes
    # ------------------------------------------------------------------
    failure_modes = FigmaEvalFailureModes()

    # Empty space / sparse view detection (D4 — 70% failure mode)
    sparse_targets: list[str] = []
    if deck is not None:
        for s in deck.slides:
            content_units = (
                len(s.body_blocks)
                + len(s.cards)
                + len(s.comparison_rows)
                + len(s.big_metrics)
                + len(s.dark_panel_rows)
                + len(s.contrast_left_bullets)
                + len(s.contrast_right_bullets)
                + (1 if (s.quote_author and s.quote_author.strip()) else 0)
                + (1 if (s.cta_label and s.cta_label.strip()) else 0)
                + (1 if (s.visual_prompt and s.visual_prompt.strip()) else 0)
            )
            if content_units == 0 and len((s.subheadline or "").split()) < 6:
                sparse_targets.append(s.slide_id)
    elif html_str:
        for uid, txt in unit_texts:
            if len(txt.split()) < 8 and "<svg" not in html_str.lower() and "<img" not in html_str.lower():
                sparse_targets.append(uid)
        if re.search(r"min-height\s*:\s*(?:1[5-9]\d|2\d{2,})vh", html_str, re.IGNORECASE):
            sparse_targets.append(art_id)
    if sparse_targets:
        failure_modes.excessive_empty_space = True
        failure_modes.details.append(
            f"Sparse/empty viewport content detected in {', '.join(sparse_targets[:4])}."
        )

    # Data & logical consistency detection (B3 — 68% failure mode)
    placeholder_hits: list[str] = []
    for uid, txt in unit_texts:
        m = PLACEHOLDER_RE.search(txt)
        if m:
            placeholder_hits.append(f"{uid}:'{m.group(0)}'")
    metric_conflicts = _detect_cross_section_metric_conflicts(unit_texts)
    if placeholder_hits or metric_conflicts:
        failure_modes.data_visual_inconsistency = True
        failure_modes.details.extend(metric_conflicts[:3])
        if placeholder_hits:
            failure_modes.details.append(
                f"Unreplaced placeholder copy detected ({', '.join(placeholder_hits[:4])})."
            )

    # Overflow & clipping detection (F1 — 54% failure mode)
    overflow_targets: list[str] = []
    overflow_reasons: list[str] = []
    if deck is not None:
        for s in deck.slides:
            hw = len(s.headline.split())
            if hw > 12 or len(s.headline.strip()) > 82:
                overflow_targets.append(s.slide_id)
                overflow_reasons.append(f"{s.slide_id} headline ({hw}w/{len(s.headline)}ch) risks 3-line overflow")
            if len(s.body_blocks) > 4:
                overflow_targets.append(s.slide_id)
                overflow_reasons.append(f"{s.slide_id} has {len(s.body_blocks)} bullets (>4 limit)")
            for b in s.body_blocks:
                if len(b.split()) > 24:
                    overflow_targets.append(s.slide_id)
                    overflow_reasons.append(f"{s.slide_id} verbose bullet ({len(b.split())}w)")
                    break
            if TRUNCATION_RE.search(s.headline.strip()) or any(TRUNCATION_RE.search(b.strip()) for b in s.body_blocks):
                overflow_targets.append(s.slide_id)
                overflow_reasons.append(f"{s.slide_id} mid-word ellipsis truncation")
    svg_overlaps: list[str] = []
    svg_overflows: list[str] = []
    if svg_str:
        svg_overlaps, svg_overflows = _detect_svg_overlaps_and_overflow(svg_str)
        if svg_overflows:
            overflow_targets.append(art_id)
            overflow_reasons.extend(svg_overflows[:2])
    if html_str and re.search(r"overflow\s*:\s*hidden[^}]*max-height\s*:\s*(?:[1-4]\d)px", html_str, re.IGNORECASE):
        overflow_targets.append(art_id)
        overflow_reasons.append("Tight clipped max-height container with overflow:hidden")
    if overflow_targets:
        failure_modes.content_overflow_clipping = True
        failure_modes.details.extend(overflow_reasons[:3])

    # Overlapping elements detection (D3 — 55% failure mode)
    overlap_reasons: list[str] = list(svg_overlaps)
    if html_str:
        neg_margins = NEGATIVE_MARGIN_RE.findall(html_str)
        if len(neg_margins) >= 2:
            overlap_reasons.append(f"Detected {len(neg_margins)} large negative-margin overlap rules in CSS.")
        abs_count = len(re.findall(r"position\s*:\s*absolute", html_str, re.IGNORECASE))
        grid_flex_count = len(re.findall(r"display\s*:\s*(?:flex|grid)", html_str, re.IGNORECASE))
        if abs_count >= 8 and grid_flex_count == 0:
            overlap_reasons.append(
                f"Flat absolute positioning dump ({abs_count} absolute rules, 0 flex/grid containers)."
            )
    if overlap_reasons:
        failure_modes.overlapping_elements = True
        failure_modes.details.extend(overlap_reasons[:3])

    # Misalignment & uneven spacing / inconsistent radii (D3 / E1 — 65% failure mode)
    misalign_reasons: list[str] = []
    distinct_radii: set[str] = set()
    if html_str:
        for rad_val in BORDER_RADIUS_RE.findall(html_str):
            norm_r = rad_val.strip().lower()
            if "var(" not in norm_r and norm_r not in {"50%", "0", "0px", "inherit"}:
                distinct_radii.add(norm_r)
        if len(distinct_radii) > 5:
            misalign_reasons.append(
                f"Inconsistent component corner radii ({len(distinct_radii)} hardcoded values: {', '.join(sorted(distinct_radii)[:4])})."
            )
        # Check slide dimension uniformity for rendered decks
        if any(m in html_str for m in ("slide-section", "slides-container", "editorial-deck-body", "swiss-deck-body")):
            from src.design_tools.slide_layout_extractor import (
                audit_slide_dimensions_and_uniformity,
            )

            dim_audit = audit_slide_dimensions_and_uniformity(brand, html_str, deck=deck)
            if not dim_audit["passed"]:
                for iss in dim_audit["issues"][:2]:
                    misalign_reasons.append(iss["message"])
    if misalign_reasons:
        failure_modes.misalignment_uneven_spacing = True
        failure_modes.details.extend(misalign_reasons[:3])

    # Helper to construct criterion score cleanly
    def _crit(
        key: FigmaEvalKey,
        score: int,
        evidence: str,
        affected: list[str] | None = None,
    ) -> FigmaEvalCriterionScore:
        dim, name, max_s = _CRITERION_META[key]
        clamped = 0 if not g0_passed else max(0, min(max_s, score))
        return FigmaEvalCriterionScore(
            key=key,
            dimension=dim,
            name=name,
            score=clamped,
            max_score=max_s,
            evidence=evidence,
            affected_targets=list(dict.fromkeys(affected or [])),
        )

    criteria: list[FigmaEvalCriterionScore] = []

    # ---- Dimension 1: User Experience (A1–A4, 0–2 each) ----
    # A1: Immediate understanding
    has_clear_h1 = False
    if deck is not None and deck.slides:
        first_hl = deck.slides[0].headline.strip()
        has_clear_h1 = bool(first_hl and 2 <= len(first_hl.split()) <= 14 and not PLACEHOLDER_RE.search(first_hl))
        a1_score = 2 if has_clear_h1 else (1 if first_hl else 0)
        a1_ev = (
            f"Opening slide '{deck.slides[0].slide_id}' establishes immediate purpose via headline '{first_hl[:60]}'."
            if a1_score == 2
            else f"Opening slide '{deck.slides[0].slide_id}' headline is weak/missing/placeholder, delaying immediate comprehension."
        )
        criteria.append(_crit("A1", a1_score, a1_ev, [] if a1_score == 2 else [deck.slides[0].slide_id]))
    elif html_str:
        h1_m = re.search(r"<h1[^>]*>(.*?)</h1>", html_str, re.IGNORECASE | re.DOTALL)
        h1_txt = _strip_tags_and_style(h1_m.group(1)) if h1_m else ""
        has_clear_h1 = bool(h1_txt and len(h1_txt.split()) >= 2 and not PLACEHOLDER_RE.search(h1_txt))
        a1_score = 2 if has_clear_h1 else (1 if "<h2" in html_str.lower() or "<title" in html_str.lower() else 0)
        a1_ev = (
            f"Primary `<h1` heading ('{h1_txt[:55]}') communicates page purpose immediately."
            if a1_score == 2
            else "Missing clear top-level `<h1>` hero heading, reducing immediate comprehension of viewport purpose."
        )
        criteria.append(_crit("A1", a1_score, a1_ev, [] if a1_score == 2 else [art_id]))
    else:
        has_svg_title = bool(re.search(r"<(?:title|text)\b", svg_str, re.IGNORECASE))
        a1_score = 2 if has_svg_title else 1
        criteria.append(
            _crit(
                "A1",
                a1_score,
                "Vector graphic provides explicit semantic `<title>`/`<text>` framing."
                if a1_score == 2
                else "SVG lacks explicit `<title>`/`<text>` descriptor; viewer relies solely on shape cues.",
            )
        )

    # A2: Orientation and clear next steps
    if deck is not None and deck.slides:
        has_cta = any(
            (s.cta_label and s.cta_label.strip()) or s.layout_type == "closing_cta"
            for s in deck.slides
        )
        a2_score = 2 if has_cta else 1
        a2_ev = (
            "Deck includes explicit CTA/closing orientation guiding audience to clear next steps."
            if has_cta
            else "No dedicated `closing_cta` or CTA label detected, leaving audience next steps ambiguous."
        )
        criteria.append(_crit("A2", a2_score, a2_ev, [] if has_cta else [deck.slides[-1].slide_id]))
    elif html_str:
        has_action = bool(
            re.search(r"<(?:button|a\b[^>]*class=[\"'][^\"']*(?:btn|cta)|footer|nav)\b", html_str, re.IGNORECASE)
            or re.search(r"\b(?:contact|request|quote|demo|schedule|total|valid until|next step)\b", plain_text, re.IGNORECASE)
        )
        a2_score = 2 if has_action else 1
        criteria.append(
            _crit(
                "A2",
                a2_score,
                "HTML viewport provides clear navigational/action orientation (CTA, footer, or next-step cue)."
                if has_action
                else "Viewport lacks explicit CTA button, navigation anchor, or closing next-step orientation.",
                [] if has_action else [art_id],
            )
        )
    else:
        criteria.append(_crit("A2", 2 if g0_passed else 0, "Standalone visual asset requires no multi-step navigation; orientation is self-contained."))

    # A3: Findability of core content & actions
    has_headings = (
        (deck is not None and all(bool(s.headline.strip()) for s in deck.slides))
        or bool(re.search(r"<h[1-3]\b", html_str, re.IGNORECASE))
        or bool(svg_str and "<svg" in svg_str.lower())
    )
    a3_score = 2 if (has_headings and not sparse_targets) else (1 if has_headings else 0)
    criteria.append(
        _crit(
            "A3",
            a3_score,
            "Structured headings/landmarks make core content and focal actions immediately findable."
            if a3_score == 2
            else "Missing heading anchors or sparse content zones hinder rapid scanning of core information.",
            sparse_targets,
        )
    )

    # A4: Recognizability & meaning of controls
    has_bad_debug = any(
        dbg in combined_markup for dbg in ("DTCG Token Lock:", "Verified Specimen Asset", "SYSTEM ARCHITECTURE SPECIMEN")
    )
    a4_score = 0 if has_bad_debug else (2 if not placeholder_hits else 1)
    criteria.append(
        _crit(
            "A4",
            a4_score,
            "Controls, labels, and badges use domain-authentic customer copy with recognizable visual affordances."
            if a4_score == 2
            else "Internal debug or placeholder labels reduce control recognizability and user trust.",
            [] if a4_score == 2 else [art_id],
        )
    )

    # ---- Dimension 2: Information Organization (B1–B5, 0–3 each) ----
    # B1: Information grouping
    if deck is not None:
        well_grouped = sum(
            1
            for s in deck.slides
            if (
                s.cards
                or s.comparison_rows
                or s.big_metrics
                or s.dark_panel_rows
                or s.contrast_left_bullets
                or (1 <= len(s.body_blocks) <= 4)
                or s.quote_author
            )
        )
        ratio_grp = well_grouped / max(1, len(deck.slides))
        b1_score = 3 if ratio_grp >= 0.85 else (2 if ratio_grp >= 0.6 else 1)
        b1_ev = f"{well_grouped}/{len(deck.slides)} slides organize facts into structured cards, tables, or <=4 concise bullets."
        bad_grp = [s.slide_id for s in deck.slides if len(s.body_blocks) > 4]
        criteria.append(_crit("B1", b1_score, b1_ev, bad_grp))
    elif html_str:
        group_els = len(re.findall(r"<(?:section|article|table|aside|div[^>]*class=[\"'][^\"']*(?:card|grid|row|col|sheet|block))", html_str, re.IGNORECASE))
        b1_score = 3 if group_els >= 3 else (2 if group_els >= 1 else 1)
        criteria.append(
            _crit(
                "B1",
                b1_score,
                f"Detected {group_els} semantic grouping containers (sections/cards/tables) structuring related content.",
                [] if b1_score >= 2 else [art_id],
            )
        )
    else:
        svg_groups = len(re.findall(r"<g\b", svg_str, re.IGNORECASE))
        b1_score = 3 if svg_groups >= 2 else 2
        criteria.append(_crit("B1", b1_score, f"SVG organizes geometry across {svg_groups} semantic `<g>` container group(s)."))

    # B2: Information sequencing
    if deck is not None and len(deck.slides) >= 2:
        consec_repeats = [
            deck.slides[i].slide_id
            for i in range(1, len(deck.slides))
            if deck.slides[i].layout_type == deck.slides[i - 1].layout_type
        ]
        cover_ok = deck.slides[0].theme_variant == "dark" or deck.slides[0].layout_type == "hero_title"
        b2_score = 3 if (not consec_repeats and cover_ok) else (2 if len(consec_repeats) <= 1 else 1)
        b2_ev = (
            f"Deck sequences {len(deck.slides)} slides with varied layouts and clear hero-to-close narrative arc."
            if b2_score == 3
            else f"Consecutive layout repeats ({', '.join(consec_repeats[:3])}) or cover theme break weakens pacing."
        )
        criteria.append(_crit("B2", b2_score, b2_ev, consec_repeats))
    elif html_str:
        has_flow = bool(re.search(r"<(?:header|h1).*<(?:section|table|main|article)", html_str, re.IGNORECASE | re.DOTALL))
        b2_score = 3 if has_flow else 2
        criteria.append(
            _crit(
                "B2",
                b2_score,
                "Document progresses top-to-bottom from primary header/hero into structured detail modules."
                if has_flow
                else "Document section hierarchy could follow a clearer hero-to-detail progression.",
            )
        )
    else:
        criteria.append(_crit("B2", 3 if g0_passed else 0, "Single-frame visual graphic maintains clear focal-to-detail reading order."))

    # B3: Logical consistency of data & workflow (68% failure mode)
    if metric_conflicts and placeholder_hits:
        b3_score = 0
    elif metric_conflicts or len(placeholder_hits) >= 2:
        b3_score = 1
    elif placeholder_hits:
        b3_score = 2
    else:
        b3_score = 3
    b3_ev = (
        "All numeric figures, metrics, and labels are internally consistent with zero unreplaced placeholders."
        if b3_score == 3
        else f"Data/copy inconsistency detected: {'; '.join((metric_conflicts + placeholder_hits)[:3])}."
    )
    criteria.append(_crit("B3", b3_score, b3_ev, [] if b3_score == 3 else [art_id]))

    # B4: Icon / visual semantics legibility
    has_broken_img = bool(re.search(r'<img[^>]+src=["\']/(?:Users|home|var|tmp)/', combined_markup))
    has_visuals = bool(
        re.search(r"<(?:svg|img)\b", combined_markup, re.IGNORECASE)
        or (deck is not None and any(s.visual_prompt for s in deck.slides))
    )
    if has_broken_img:
        b4_score = 0
        b4_ev = "Broken local filesystem image path prevents visual icons/media from rendering."
    elif svg_overlaps or svg_overflows:
        b4_score = 1
        b4_ev = f"Visual diagram exhibits text collision or bounds overflow: {'; '.join((svg_overlaps + svg_overflows)[:2])}."
    elif has_visuals:
        b4_score = 3
        b4_ev = "Embedded SVGs, logos, and visual slots render cleanly with domain-relevant semantics."
    else:
        b4_score = 2
        b4_ev = "Artifact is primarily typographic with clean text legibility; adding visual diagrams could aid scanning."
    criteria.append(_crit("B4", b4_score, b4_ev, [] if b4_score >= 2 else [art_id]))

    # B5: Visual priority of actions (accent rationing)
    accent_hex = c.accent.strip().upper()
    accent_hits = len(re.findall(re.escape(accent_hex), combined_markup, re.IGNORECASE)) if combined_markup else 0
    # Account for CSS :root definitions vs excessive inline accent flooding
    if accent_hits > 40 and artifact_type in {"presentation", "landing_page", "business_document"}:
        b5_score = 2
        b5_ev = f"Accent hex `{accent_hex}` appears {accent_hits} times, potentially diluting primary action focal priority."
    else:
        b5_score = 3
        b5_ev = f"Focal accent `{accent_hex}` is rationed cleanly to establish unmistakable primary action priority."
    criteria.append(_crit("B5", b5_score, b5_ev))

    # ---- Dimension 3: Deliverable Quality (G1–G2, 0–2 each) ----
    # G1: Meaningful structural naming & token bindings
    has_brand_vars = (
        ("--brand-primary" in html_str or "--token-color-primary" in html_str or "--brand-adaptive-" in html_str)
        if html_str
        else (bool(re.search(r'\bid=["\'][a-zA-Z][a-zA-Z0-9_-]+["\']', svg_str)) if svg_str else True)
    )
    g1_score = 0 if has_bad_debug else (2 if has_brand_vars else 1)
    g1_ev = (
        "Artifact binds semantic `--brand-*` / `--brand-adaptive-*` tokens and meaningful structural IDs."
        if g1_score == 2
        else (
            "Artifact exposes raw debug labels in customer-visible output."
            if g1_score == 0
            else "Artifact lacks semantic CSS custom property bindings or descriptive layer/element IDs."
        )
    )
    criteria.append(_crit("G1", g1_score, g1_ev, [] if g1_score == 2 else [art_id]))

    # G2: Structural hierarchy & native editable containment
    if html_str:
        has_grid_flex = bool(re.search(r"display\s*:\s*(?:grid|flex)", html_str, re.IGNORECASE))
        has_semantic_tags = bool(re.search(r"<(?:section|main|header|footer|article|table|nav)\b", html_str, re.IGNORECASE))
        if has_grid_flex and has_semantic_tags and not failure_modes.overlapping_elements:
            g2_score = 2
            g2_ev = "Native editable HTML uses semantic landmarks paired with CSS Grid/Flex containment."
        elif has_semantic_tags or has_grid_flex:
            g2_score = 1
            g2_ev = "Partial semantic containment; some elements rely on raw blocks or absolute layout."
        else:
            g2_score = 0
            g2_ev = "Flat ungrouped markup lacks CSS Grid/Flex auto-layout and semantic landmarks."
    elif svg_str:
        has_vb = bool(re.search(r'viewBox=["\'][^"\']+["\']', svg_str, re.IGNORECASE))
        g2_score = 2 if has_vb else 1
        g2_ev = (
            "Native editable SVG declares responsive `viewBox` with grouped vector primitives."
            if has_vb
            else "SVG omits `viewBox`, degrading responsive scaling and container fit."
        )
    else:
        g2_score = 2 if deck is not None else 1
        g2_ev = "Structured `SlideDeck` AST preserves native editable slide/card/table containment."
    criteria.append(_crit("G2", g2_score, g2_ev, [] if g2_score == 2 else [art_id]))

    # ---- Dimension 4: Layout Quality (D1–D4, 0–3 each) ----
    # D1: Layout within a single control
    btn_cr = wcag_contrast("#FFFFFF", c.primary)
    btn_alt_cr = wcag_contrast(c.text_primary, c.primary)
    best_btn_cr = max(btn_cr, btn_alt_cr)
    if best_btn_cr >= 4.5:
        d1_score = 3
        d1_ev = f"Primary control surface `{c.primary}` supports crisp >=4.5:1 label contrast ({best_btn_cr}:1)."
    elif best_btn_cr >= 3.0:
        d1_score = 2
        d1_ev = f"Primary control contrast ({best_btn_cr}:1) clears 3:1 large text but benefits from adaptive `on-origin` token."
    else:
        d1_score = 1
        d1_ev = f"Primary control surface `{c.primary}` yields weak contrast ({best_btn_cr}:1); switch to adaptive origin token."
    criteria.append(_crit("D1", d1_score, d1_ev, [] if d1_score >= 2 else [art_id]))

    # D2: Layout within a composite block
    crowded_slides: list[str] = []
    if deck is not None:
        for s in deck.slides:
            if len(s.body_blocks) > 4 or (len(s.body_blocks) >= 4 and len(s.cards) >= 3):
                crowded_slides.append(s.slide_id)
    d2_score = 1 if len(crowded_slides) >= 2 else (2 if crowded_slides else 3)
    d2_ev = (
        "Composite cards, tables, and bullet blocks maintain balanced internal rhythm and safe density."
        if d2_score == 3
        else f"Overcrowded composite blocks on {', '.join(crowded_slides[:3])} risk vertical clipping inside 720px canvas."
    )
    criteria.append(_crit("D2", d2_score, d2_ev, crowded_slides))

    # D3: Layout between major modules (65% misalignment + 55% overlap)
    if failure_modes.overlapping_elements and failure_modes.misalignment_uneven_spacing:
        d3_score = 0
    elif failure_modes.overlapping_elements or failure_modes.misalignment_uneven_spacing:
        d3_score = 1
    else:
        d3_score = 3
    d3_ev = (
        "Major modules align cleanly on the spatial grid with zero detected element overlap or dimension drift."
        if d3_score == 3
        else f"Inter-module alignment/overlap issue: {'; '.join((overlap_reasons + misalign_reasons)[:2])}."
    )
    criteria.append(_crit("D3", d3_score, d3_ev, [] if d3_score == 3 else [art_id]))

    # D4: Excess unused space (70% failure mode)
    if len(sparse_targets) >= 2:
        d4_score = 1
    elif len(sparse_targets) == 1:
        d4_score = 2
    else:
        d4_score = 3
    d4_ev = (
        "Viewport area is well-proportioned across all modules with intentional breathing room and no dead voids."
        if d4_score == 3
        else f"Excess unused space detected on sparse module(s): {', '.join(sparse_targets[:4])}."
    )
    criteria.append(_crit("D4", d4_score, d4_ev, sparse_targets))

    # ---- Dimension 5: Consistency (E1–E2, 0–2 each) ----
    # E1: Consistency of equivalent UI elements
    e1_score = 1 if len(distinct_radii) > 5 else 2
    e1_ev = (
        "Equivalent cards, buttons, and typographic components share consistent radii, borders, and tokens."
        if e1_score == 2
        else f"Detected {len(distinct_radii)} distinct hardcoded border-radius values breaking component uniformity."
    )
    criteria.append(_crit("E1", e1_score, e1_ev, [] if e1_score == 2 else [art_id]))

    # E2: Consistency across screens / slides
    if deck is not None and len(deck.slides) >= 2:
        e2_score = 1 if failure_modes.misalignment_uneven_spacing else 2
        e2_ev = (
            f"All {len(deck.slides)} slides share uniform 16:9 geometry, topbar chrome, and token bindings."
            if e2_score == 2
            else "Cross-slide canvas geometry or spacing tokens drifted across slides."
        )
    else:
        e2_score = 1 if failure_modes.misalignment_uneven_spacing else 2
        e2_ev = (
            "Cross-section rhythm, header styling, and typographic scale stay consistent across the artifact."
            if e2_score == 2
            else "Cross-section visual styling drifted between regions."
        )
    criteria.append(_crit("E2", e2_score, e2_ev, [] if e2_score == 2 else [art_id]))

    # ---- Dimension 6: Visual Presentation (F1–F5, 0–2 each) ----
    # F1: Typography & reading comfort (54% overflow failure mode)
    avoid_font_hit = any(
        re.search(rf"font-family\s*:[^;\"']*\b{re.escape(bf)}\b", combined_markup, re.IGNORECASE)
        for bf in avoid_fonts
    )
    if avoid_font_hit or len(overflow_targets) >= 2:
        f1_score = 0
    elif overflow_targets:
        f1_score = 1
    else:
        f1_score = 2
    f1_ev = (
        f"Typography pairs `{brand.visuals.typography.heading_font}` and `{brand.visuals.typography.body_font}` with zero headline overflow or banned font leaks."
        if f1_score == 2
        else (
            "Detected onboarding-rejected font in rendered CSS."
            if avoid_font_hit
            else f"Text overflow/wrapping risk: {'; '.join(overflow_reasons[:2])}."
        )
    )
    criteria.append(_crit("F1", f1_score, f1_ev, overflow_targets or ([art_id] if avoid_font_hit else [])))

    # F2: Colour roles & emphasis
    stripped_avoid_doc = re.sub(
        r'<div class="avoid-strip">.*?</div>', "", combined_markup, flags=re.IGNORECASE | re.DOTALL
    )
    avoid_color_hits = [
        hx for hx in avoid_colors if re.search(rf"{re.escape(hx)}\b", stripped_avoid_doc, re.IGNORECASE)
    ]
    body_cr = wcag_contrast(c.text_primary, c.background)
    if avoid_color_hits or body_cr < 3.0:
        f2_score = 0
    elif body_cr < 4.5:
        f2_score = 1
    else:
        f2_score = 2
    f2_ev = (
        f"Color roles honor brand palette with {body_cr}:1 primary text contrast and zero rejected onboarding colors."
        if f2_score == 2
        else (
            f"Artifact emits onboarding-rejected color(s): {', '.join(avoid_color_hits)}."
            if avoid_color_hits
            else f"Primary text on canvas measures {body_cr}:1 (< 4.5:1 WCAG AA)."
        )
    )
    criteria.append(_crit("F2", f2_score, f2_ev, [] if f2_score == 2 else [art_id]))

    # F3: Semantic state colours
    has_semantic_status = bool(
        brand.visuals.color_system
        or "--brand-adaptive-critical" in combined_markup
        or "--brand-adaptive-successful" in combined_markup
        or c.accent.upper() != c.primary.upper()
    )
    f3_score = 2 if has_semantic_status else 1
    criteria.append(
        _crit(
            "F3",
            f3_score,
            "Distinct semantic accent/status color tokens preserve unmistakable state signaling."
            if f3_score == 2
            else "Accent and primary share identical hex without distinct semantic status differentiation.",
        )
    )

    # F4: Tonal hierarchy of neutral colours
    surf_bg_de = delta_e_00(c.surface, c.background)
    sec_cr = wcag_contrast(c.text_secondary, c.background)
    ink_distinct = delta_e_00(c.text_primary, c.text_secondary) >= 5.0
    if surf_bg_de >= 1.0 and sec_cr >= 4.0 and ink_distinct:
        f4_score = 2
        f4_ev = f"Clear neutral tonal ladder: canvas/surface ΔE={surf_bg_de:.1f}, primary vs secondary ink distinct ({sec_cr}:1 muted contrast)."
    elif sec_cr >= 3.0:
        f4_score = 1
        f4_ev = f"Neutral hierarchy is compressed (surface ΔE={surf_bg_de:.1f}, secondary text {sec_cr}:1); bind DB UX emphasis-100/80/60 tokens."
    else:
        f4_score = 0
        f4_ev = f"Secondary neutral ink `{c.text_secondary}` on `{c.background}` is too faint ({sec_cr}:1)."
    criteria.append(_crit("F4", f4_score, f4_ev, [] if f4_score == 2 else [art_id]))

    # F5: Overall visual polish (anti-slop discipline)
    has_gradient = any(
        g in combined_markup for g in ("linear-gradient(", "radial-gradient(", "<linearGradient", "<radialGradient")
    )
    has_pill = bool(re.search(r"border-radius\s*:\s*999\d*px", combined_markup))
    if has_gradient or has_pill:
        f5_score = 0
        f5_ev = "Anti-slop violation detected (forbidden CSS/SVG gradient or 999px pill badge) degrading brand polish."
    elif failure_modes.active_modes:
        f5_score = 1
        f5_ev = f"Visual polish reduced by active failure mode(s): {', '.join(failure_modes.active_modes)}."
    else:
        f5_score = 2
        f5_ev = "Flat, disciplined brand surface geometry with zero AI-slop gradients, pills, or broken media."
    criteria.append(_crit("F5", f5_score, f5_ev, [] if f5_score == 2 else [art_id]))

    # ------------------------------------------------------------------
    # Step 3: Optional Live VLM-as-a-Judge Merge (non-overridable G0 & hard defects)
    # ------------------------------------------------------------------
    eval_mode: Literal["gemini_vlm_judge_live", "deterministic_figma_eval"] = "deterministic_figma_eval"
    img_payload = raster_bytes
    if img_payload is None and snapshot_path is not None:
        from src.design_tools.brand_context import load_multimodal_asset_bytes

        img_payload = load_multimodal_asset_bytes(str(snapshot_path))

    if enable_live_vlm and g0_passed and img_payload is not None and is_gemini_configured():
        struct_summary = (
            f"Brand={brand.identity.name}, primary={c.primary}, accent={c.accent}, bg={c.background}, "
            f"text={c.text_primary}, archetype={brand.visuals.layout_preferences.style_archetype}, "
            f"active_failure_modes={failure_modes.active_modes}, visible_chars={len(all_visible_text)}"
        )
        vlm_out = _run_live_vlm_figma_eval(
            brand=brand,
            artifact_type=artifact_type,
            artifact_id=art_id,
            raster_bytes=img_payload,
            structural_summary=struct_summary,
            model_name=active_model,
        )
        if vlm_out is not None and vlm_out.criteria:
            eval_mode = "gemini_vlm_judge_live"
            vlm_map = {item.key: item for item in vlm_out.criteria}
            if not vlm_out.g0_passed:
                g0 = FigmaEvalG0Gate(
                    passed=False,
                    reason=f"VLM Judge failed G0 gate: {vlm_out.g0_reason}",
                    failure_codes=list(dict.fromkeys([*g0.failure_codes, "vlm_g0_failed"])),
                )
            else:
                merged: list[FigmaEvalCriterionScore] = []
                for det_c in criteria:
                    vlm_c = vlm_map.get(det_c.key)
                    if vlm_c is not None:
                        # Conservative merge: take the stricter score so VLM never waives hard deterministic defects
                        eff_score = min(det_c.score, max(0, min(det_c.max_score, vlm_c.score)))
                        eff_ev = vlm_c.evidence.strip() if eff_score < det_c.score else det_c.evidence
                        merged.append(det_c.model_copy(update={"score": eff_score, "evidence": eff_ev}))
                    else:
                        merged.append(det_c)
                criteria = merged

    # ------------------------------------------------------------------
    # Step 4: Aggregate Dimensions, 100*S/53 Normalization & Repair Directives
    # ------------------------------------------------------------------
    if not g0.passed:
        criteria = [crit.model_copy(update={"score": 0}) for crit in criteria]

    dim_order = (
        "User Experience",
        "Information Organization",
        "Deliverable Quality",
        "Layout Quality",
        "Consistency",
        "Visual Presentation",
    )
    dimensions: list[FigmaEvalDimensionSummary] = []
    for dim_name in dim_order:
        dim_items = [cr for cr in criteria if cr.dimension == dim_name]
        d_score = sum(cr.score for cr in dim_items)
        d_max = sum(cr.max_score for cr in dim_items)
        dimensions.append(
            FigmaEvalDimensionSummary(
                dimension=dim_name,
                score=d_score,
                max_score=d_max,
                percentage=round((100.0 * d_score) / max(1, d_max), 1),
                criteria_keys=[cr.key for cr in dim_items],
            )
        )

    raw_score = 0 if not g0.passed else sum(cr.score for cr in criteria)
    norm_pct = 0.0 if not g0.passed else round((100.0 * raw_score) / FIGMA_EVAL_MAX_SCORE, 1)
    norm_int = round(norm_pct)

    has_zero_criterion = any(cr.score == 0 for cr in criteria)
    passed = g0.passed and (not has_zero_criterion) and norm_pct >= 75.0

    directives = _build_repair_directives(
        artifact_id=art_id,
        g0=g0,
        criteria=criteria,
        failure_modes=failure_modes,
    )

    summary = (
        f"FigmaEval PASSED for '{art_id}' ({raw_score}/{FIGMA_EVAL_MAX_SCORE} = {norm_pct:.1f}%, G0=PASS, mode={eval_mode})."
        if passed
        else (
            f"FigmaEval FAILED for '{art_id}' ({raw_score}/{FIGMA_EVAL_MAX_SCORE} = {norm_pct:.1f}%, "
            f"G0={'PASS' if g0.passed else 'FAIL'}, failure_modes={failure_modes.active_modes or ['rubric_threshold']})."
        )
    )

    return FigmaEvalReport(
        artifact_type=artifact_type,
        artifact_id=art_id,
        brand_id=brand.brand_id,
        evaluation_mode=eval_mode,
        model=active_model,
        g0=g0,
        criteria=criteria,
        dimensions=dimensions,
        raw_score=raw_score,
        max_score=FIGMA_EVAL_MAX_SCORE,
        normalized_score_pct=norm_pct,
        normalized_score_int=norm_int,
        passed=passed,
        failure_modes=failure_modes,
        repair_directives=directives,
        summary=summary,
    )
